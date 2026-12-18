// Package studylist adds a Mined Sentence's Target Words to one of the Learner's MaruMori
// Study Lists, when they ask for it (issue #154, docs/adr/0018). It is the only code that
// writes to MaruMori.
//
// MaruMori adds an item to a list by its form id and cannot look a word up by its text, so
// each Target Word is found through MaruMori's public dictionary search: the result whose
// JMdict `ent_seq` equals the Target Word's, never a guess from the text, and in it the
// form the Learner mined, or the main form. A word that cannot be found or added is not an
// error of the request: it gets an outcome and a link to open on MaruMori instead, because
// Mining itself never fails because of MaruMori.
package studylist

import (
	"context"
	"errors"
	"log/slog"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/marumori"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/marumorisync"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/refdata"
)

// Connector hands out the MaruMori client of one Learner. *marumorisync.Service
// implements it. It answers marumorisync.ErrNoKey when the Learner has no MaruMori key
// and marumorisync.ErrKeyUnreadable when the stored one cannot be decrypted.
type Connector interface {
	StudyListClient(ctx context.Context, userID uuid.UUID) (marumorisync.StudyListUpstream, error)
}

// Dictionary is the JMdict lookup the dictionary form of a word is taken from.
// *refdata.Store implements it.
type Dictionary interface {
	VocabularyByEntSeq(ctx context.Context, entSeq int64) ([]refdata.Vocabulary, error)
}

// Status is what happened to one Target Word.
type Status string

const (
	// Added: the word is on the Study List.
	Added Status = "added"
	// NotFound: MaruMori's search has no result with the word's ent_seq.
	NotFound Status = "not_found"
	// Failed: the search or the add failed.
	Failed Status = "failed"
)

// Target is one Target Word: a JMdict entry and the spelling the Learner mined, which is
// the word as it stands in the sentence and so may be inflected (食べた, 高かった).
type Target struct {
	EntSeq   int64
	Spelling string
}

// Result is the outcome for one Target Word, in the order the words were sent.
type Result struct {
	Target
	Status Status
	// URL is where the Learner can open the word on MaruMori and add it by hand: the
	// word's page when the search found it, else the dictionary search for its spelling.
	URL string
	// MaybeAdded is set on a Failed word whose add timed out or was not confirmed:
	// MaruMori may have written it, so the Learner should look on MaruMori before adding
	// it by hand.
	MaybeAdded bool
}

// Limits, the same as a Mined Sentence's Target Words have.
const (
	MaxTargets       = 50
	MaxSpellingRunes = 100
	MaxListKeyRunes  = 100
)

// Errors of a request that cannot be served; match with errors.Is. Not being connected is
// marumorisync.ErrNoKey or ErrKeyUnreadable.
var (
	// ErrInvalidListKey: the list key is empty or over MaxListKeyRunes.
	ErrInvalidListKey = errors.New("the Study List key must be 1 to 100 characters")
	// ErrUnknownList: the key is not one of the Learner's own vocabulary Study Lists (it is
	// MaruMori's own, a grammar list, or does not exist).
	ErrUnknownList = errors.New("the Study List is not one of the Learner's own vocabulary lists")
	// ErrInvalidTargets: no Target Word, more than MaxTargets, or one without an entry or
	// with a spelling that is empty or over MaxSpellingRunes.
	ErrInvalidTargets = errors.New("a request needs 1 to 50 Target Words, each with an entry and a spelling")
)

// Timing of one Add. The whole request is bounded below the server's write timeout, so
// the Learner always gets an answer even when the write to MaruMori went through.
const (
	// DefaultDeadline bounds one Add when WithDeadline is not used.
	DefaultDeadline = 25 * time.Second
	// maxAddBudget is the most of the deadline kept back for the write itself, so slow
	// searches cannot leave it no time.
	maxAddBudget = 10 * time.Second
	// listsTTL is how long a Learner's own Study Lists are remembered for checking the
	// list an Add names; a key that is not among them is always looked up again.
	listsTTL = 2 * time.Minute
)

// searchConcurrency bounds the searches in flight for one request. They go to MaruMori's
// website, not its API, so they are kept few.
const searchConcurrency = 4

// Service resolves Target Words and adds them to Study Lists.
type Service struct {
	connect  Connector
	dict     Dictionary
	log      *slog.Logger
	deadline time.Duration
	now      func() time.Time

	mu    sync.Mutex
	lists map[uuid.UUID]listsSeen
}

// listsSeen is the keys of a Learner's own vocabulary lists, as last read.
type listsSeen struct {
	keys map[string]bool
	at   time.Time
}

// Option configures a Service.
type Option func(*Service)

// WithLogger overrides the logger.
func WithLogger(l *slog.Logger) Option { return func(s *Service) { s.log = l } }

// WithDictionary lets the Service find the dictionary form of an inflected spelling
// (食べた, 高かった) from the word's JMdict headwords. Without it only the spelling itself
// is searched and matched.
func WithDictionary(d Dictionary) Option { return func(s *Service) { s.dict = d } }

// WithDeadline bounds one Add, from its first call to MaruMori to its answer. Searches get
// what is left of it after the write's share; when they run out, the words found so far
// are added and the rest fail. It should sit safely below the server's write timeout.
func WithDeadline(d time.Duration) Option { return func(s *Service) { s.deadline = d } }

// WithClock replaces the clock the list cache uses (tests).
func WithClock(now func() time.Time) Option { return func(s *Service) { s.now = now } }

// NewService returns a Service that reaches MaruMori through connect.
func NewService(connect Connector, opts ...Option) *Service {
	s := &Service{connect: connect, log: slog.Default(), deadline: DefaultDeadline, now: time.Now, lists: map[uuid.UUID]listsSeen{}}
	for _, o := range opts {
		o(s)
	}
	if s.deadline <= 0 {
		s.deadline = DefaultDeadline
	}
	return s
}

// Lists returns the Learner's own Study Lists that take vocabulary, in MaruMori's order:
// the lists MaruMori ships to everyone (the main course, the grammar course, the
// graveyard) and grammar lists are left out. A failure is a *marumori.Error, or
// marumorisync.ErrNoKey / ErrKeyUnreadable when the Learner is not connected.
func (s *Service) Lists(ctx context.Context, userID uuid.UUID) ([]marumori.StudyList, error) {
	client, err := s.connect.StudyListClient(ctx, userID)
	if err != nil {
		return nil, err
	}
	return s.ownLists(ctx, client, userID)
}

// ownLists reads the Learner's own vocabulary lists and remembers their keys.
func (s *Service) ownLists(ctx context.Context, client marumorisync.StudyListUpstream, userID uuid.UUID) ([]marumori.StudyList, error) {
	all, err := client.StudyLists(ctx)
	if err != nil {
		s.logFailure("study lists", userID, err)
		return nil, err
	}
	own := make([]marumori.StudyList, 0, len(all))
	keys := make(map[string]bool, len(all))
	for _, l := range all {
		if !l.BuiltIn() && !l.Grammar {
			own = append(own, l)
			keys[l.Key] = true
		}
	}
	now := s.now()
	s.mu.Lock()
	for id, seen := range s.lists {
		if now.Sub(seen.at) > listsTTL {
			delete(s.lists, id)
		}
	}
	s.lists[userID] = listsSeen{keys: keys, at: now}
	s.mu.Unlock()
	return own, nil
}

// isOwnList reports whether key is one of the Learner's own vocabulary lists. A key seen
// recently is trusted; any other is looked up, so a list made a moment ago is found.
func (s *Service) isOwnList(ctx context.Context, client marumorisync.StudyListUpstream, userID uuid.UUID, key string) (bool, error) {
	s.mu.Lock()
	seen, ok := s.lists[userID]
	s.mu.Unlock()
	if ok && s.now().Sub(seen.at) <= listsTTL && seen.keys[key] {
		return true, nil
	}
	own, err := s.ownLists(ctx, client, userID)
	if err != nil {
		return false, err
	}
	for _, l := range own {
		if l.Key == key {
			return true, nil
		}
	}
	return false, nil
}

// Add finds each Target Word on MaruMori and adds the ones it found to the Study List with
// key listKey, in one call. It returns one Result per target, in order.
//
// The Study List must be one of the Learner's own vocabulary lists (ErrUnknownList
// otherwise). A Learner who is not connected is marumorisync.ErrNoKey or ErrKeyUnreadable,
// and a rejected MaruMori key is a *marumori.Error of kind ErrAuth, found while checking
// the list. Everything else that goes wrong with MaruMori is a per-word Failed.
//
// The whole call is bounded by the Service's deadline. When searches run out of their
// share of it, the words found are still added and the others are Failed. When the add
// itself times out or is not confirmed, its words are Failed with MaybeAdded set, because
// MaruMori may have written them.
func (s *Service) Add(ctx context.Context, userID uuid.UUID, listKey string, targets []Target) ([]Result, error) {
	listKey = strings.TrimSpace(listKey)
	if n := utf8.RuneCountInString(listKey); n == 0 || n > MaxListKeyRunes {
		return nil, ErrInvalidListKey
	}
	targets, err := cleanTargets(targets)
	if err != nil {
		return nil, err
	}
	client, err := s.connect.StudyListClient(ctx, userID)
	if err != nil {
		return nil, err
	}

	ctx, cancel := context.WithTimeout(ctx, s.deadline)
	defer cancel()

	own, err := s.isOwnList(ctx, client, userID, listKey)
	switch {
	case errors.Is(err, marumori.ErrAuth):
		return nil, err
	case err != nil:
		// The list could not be checked, so nothing is sent.
		return s.allFailed(targets), nil
	case !own:
		return nil, ErrUnknownList
	}

	searchCtx, cancelSearches := context.WithTimeout(ctx, s.deadline-min(maxAddBudget, s.deadline/3))
	resolved := s.resolve(searchCtx, client, userID, targets)
	cancelSearches()

	results := make([]Result, len(targets))
	var formIDs []string
	seen := map[string]bool{}
	var pending []int // results waiting for the add
	for i, r := range resolved {
		results[i] = Result{Target: targets[i], Status: r.status, URL: r.url}
		if r.status != Added {
			continue
		}
		pending = append(pending, i)
		if !seen[r.formID] {
			seen[r.formID] = true
			formIDs = append(formIDs, r.formID)
		}
	}
	if len(formIDs) == 0 {
		return results, nil
	}

	if err := client.AddToStudyList(ctx, listKey, formIDs); err != nil {
		s.logFailure("add to study list", userID, err, "list", listKey, "forms", len(formIDs))
		unknown := outcomeUnknown(err)
		for _, i := range pending {
			results[i].Status = Failed
			results[i].MaybeAdded = unknown
		}
		return results, nil
	}
	s.log.Info("added target words to a marumori study list", "user_id", userID.String(), "list", listKey,
		"words", len(targets), "added", len(pending), "forms", len(formIDs))
	return results, nil
}

// allFailed is every word Failed, with a link to search for it.
func (s *Service) allFailed(targets []Target) []Result {
	out := make([]Result, len(targets))
	for i, t := range targets {
		out[i] = Result{Target: t, Status: Failed, URL: marumori.SearchPageURL(t.Spelling)}
	}
	return out
}

// outcomeUnknown reports whether a failed add may still have been applied: the request
// went out and MaruMori's answer did not say no.
func outcomeUnknown(err error) bool {
	switch {
	case errors.Is(err, context.DeadlineExceeded), errors.Is(err, context.Canceled),
		errors.Is(err, marumori.ErrTimeout), errors.Is(err, marumori.ErrServer), errors.Is(err, marumori.ErrBadResponse):
		return true
	}
	return false
}

// cleanTargets trims the spellings and checks the words. It does not change the caller's slice.
func cleanTargets(in []Target) ([]Target, error) {
	if len(in) == 0 || len(in) > MaxTargets {
		return nil, ErrInvalidTargets
	}
	out := make([]Target, len(in))
	for i, t := range in {
		spelling := strings.TrimSpace(t.Spelling)
		if t.EntSeq <= 0 || spelling == "" || utf8.RuneCountInString(spelling) > MaxSpellingRunes {
			return nil, ErrInvalidTargets
		}
		out[i] = Target{EntSeq: t.EntSeq, Spelling: spelling}
	}
	return out, nil
}

// resolution is how one Target Word was found: its status so far, the form to add (when
// Added), and the link to open on MaruMori.
type resolution struct {
	status Status
	formID string
	url    string
}

// searches shares one dictionary search between every word that needs the same spelling.
type searches struct {
	client  marumorisync.StudyListUpstream
	mu      sync.Mutex
	entries map[string]*searchEntry
}

type searchEntry struct {
	once sync.Once
	hits []marumori.VocabularyHit
	err  error
}

func (sr *searches) get(ctx context.Context, spelling string) ([]marumori.VocabularyHit, error) {
	sr.mu.Lock()
	e := sr.entries[spelling]
	if e == nil {
		e = &searchEntry{}
		sr.entries[spelling] = e
	}
	sr.mu.Unlock()
	e.once.Do(func() { e.hits, e.err = sr.client.SearchVocabulary(ctx, spelling) })
	return e.hits, e.err
}

// resolve finds every target, a few at a time.
func (s *Service) resolve(ctx context.Context, client marumorisync.StudyListUpstream, userID uuid.UUID, targets []Target) []resolution {
	sr := &searches{client: client, entries: map[string]*searchEntry{}}
	out := make([]resolution, len(targets))
	sem := make(chan struct{}, searchConcurrency)
	var wg sync.WaitGroup
	for i, t := range targets {
		wg.Add(1)
		sem <- struct{}{}
		go func() {
			defer wg.Done()
			defer func() { <-sem }()
			out[i] = s.resolveOne(ctx, sr, userID, t)
		}()
	}
	wg.Wait()
	return out
}

// resolveOne finds one Target Word. It searches the spelling as mined, which MaruMori reads
// through its inflection (食べた finds 食べる); when no result is the word's entry, it
// searches once more with the word's dictionary form. The result is the one with the
// Target Word's ent_seq, never a guess from the text.
func (s *Service) resolveOne(ctx context.Context, sr *searches, userID uuid.UUID, t Target) resolution {
	fallback := marumori.SearchPageURL(t.Spelling)
	hits, err := sr.get(ctx, t.Spelling)
	if err != nil {
		s.logFailure("search", userID, err, "ent_seq", t.EntSeq)
		return resolution{status: Failed, url: fallback}
	}

	var base string
	var baseRead bool
	baseForm := func() string {
		if !baseRead {
			base, baseRead = s.dictionaryForm(ctx, t), true
		}
		return base
	}

	hit, found := findHit(hits, t.EntSeq)
	if !found {
		if b := baseForm(); b != "" && b != t.Spelling {
			if hits, err = sr.get(ctx, b); err != nil {
				s.logFailure("search", userID, err, "ent_seq", t.EntSeq)
				return resolution{status: Failed, url: fallback}
			}
			hit, found = findHit(hits, t.EntSeq)
		}
	}
	if !found {
		s.log.Info("marumori search had no result for a target word", "user_id", userID.String(), "ent_seq", t.EntSeq, "results", len(hits))
		return resolution{status: NotFound, url: fallback}
	}
	form := pickForm(hit, t.Spelling, baseForm)
	return resolution{status: Added, formID: form.ID, url: marumori.WordPageURL(hit.VocabKey, form.Spelling)}
}

func findHit(hits []marumori.VocabularyHit, entSeq int64) (marumori.VocabularyHit, bool) {
	for _, h := range hits {
		if h.EntSeq == entSeq {
			return h, true
		}
	}
	return marumori.VocabularyHit{}, false
}

// pickForm is the form spelled as the Learner mined it, else the one spelled as the word's
// dictionary form (the mined 喰べた is the form 喰べる), else the main form, else (when
// MaruMori marks none as main) the first. A MaruMori result always has a form.
func pickForm(hit marumori.VocabularyHit, surface string, dictionaryForm func() string) marumori.Form {
	for _, f := range hit.Forms {
		if f.Spelling == surface {
			return f
		}
	}
	if base := dictionaryForm(); base != "" {
		for _, f := range hit.Forms {
			if f.Spelling == base {
				return f
			}
		}
	}
	for _, f := range hit.Forms {
		if f.Main {
			return f
		}
	}
	return hit.Forms[0]
}

// dictionaryForm is the JMdict headword the mined spelling is an inflection of: the one
// that shares the longest beginning with it (the stem), so 喰べた gives 喰べる and not the
// 食べる of the same entry, 高かった gives 高い and 勉強した gives 勉強. It is "" when
// there is no dictionary, no entry, or no headword shares a character with the spelling.
func (s *Service) dictionaryForm(ctx context.Context, t Target) string {
	if s.dict == nil {
		return ""
	}
	entries, err := s.dict.VocabularyByEntSeq(ctx, t.EntSeq)
	if err != nil || len(entries) == 0 {
		return ""
	}
	var best string
	bestRunes := 0
	consider := func(headword string) {
		if n := commonPrefixRunes(t.Spelling, headword); n > bestRunes {
			best, bestRunes = headword, n
		}
	}
	for _, k := range entries[0].Kanji {
		consider(k.Text)
	}
	for _, r := range entries[0].Readings {
		consider(r.Text)
	}
	return best
}

func commonPrefixRunes(a, b string) int {
	n := 0
	ar, br := []rune(a), []rune(b)
	for n < len(ar) && n < len(br) && ar[n] == br[n] {
		n++
	}
	return n
}

// logFailure logs a MaruMori failure by its kind and status only: the upstream text is
// bounded and key-free, but there is no reason to repeat it.
func (s *Service) logFailure(what string, userID uuid.UUID, err error, attrs ...any) {
	args := append([]any{"user_id", userID.String(), "kind", failureKind(err)}, attrs...)
	var me *marumori.Error
	if errors.As(err, &me) && me.Status != 0 {
		args = append(args, "status", strconv.Itoa(me.Status))
	}
	s.log.Warn("marumori "+what+" failed", args...)
}

func failureKind(err error) string {
	switch {
	case errors.Is(err, context.DeadlineExceeded):
		return "deadline"
	case errors.Is(err, context.Canceled):
		return "canceled"
	}
	for _, k := range []struct {
		err  error
		name string
	}{
		{marumori.ErrAuth, "auth"},
		{marumori.ErrEndpointNotFound, "endpoint_not_found"},
		{marumori.ErrRateLimited, "rate_limited"},
		{marumori.ErrTimeout, "timeout"},
		{marumori.ErrUnreachable, "unreachable"},
		{marumori.ErrBadRequest, "bad_request"},
		{marumori.ErrBadResponse, "bad_response"},
		{marumori.ErrServer, "server"},
	} {
		if errors.Is(err, k.err) {
			return k.name
		}
	}
	return "other"
}

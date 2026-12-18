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
	"net/url"
	"strconv"
	"strings"
	"sync"
	"unicode/utf8"

	"github.com/google/uuid"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/marumori"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/marumorisync"
)

// Connector hands out the MaruMori client of one Learner. *marumorisync.Service
// implements it. It answers marumorisync.ErrNoKey when the Learner has no MaruMori key
// and marumorisync.ErrKeyUnreadable when the stored one cannot be decrypted.
type Connector interface {
	StudyListClient(ctx context.Context, userID uuid.UUID) (marumorisync.StudyListUpstream, error)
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

// Target is one Target Word: a JMdict entry and the spelling the Learner mined.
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
	// ErrInvalidTargets: no Target Word, more than MaxTargets, or one without an entry or
	// with a spelling that is empty or over MaxSpellingRunes.
	ErrInvalidTargets = errors.New("a request needs 1 to 50 Target Words, each with an entry and a spelling")
)

// Website is MaruMori's website, where the "Open on MaruMori" links go.
const Website = "https://marumori.io"

// searchConcurrency bounds the searches in flight for one request. They go to MaruMori's
// website, not its API, so they are kept few.
const searchConcurrency = 4

// Service resolves Target Words and adds them to Study Lists.
type Service struct {
	connect Connector
	log     *slog.Logger
}

// Option configures a Service.
type Option func(*Service)

// WithLogger overrides the logger.
func WithLogger(l *slog.Logger) Option { return func(s *Service) { s.log = l } }

// NewService returns a Service that reaches MaruMori through connect.
func NewService(connect Connector, opts ...Option) *Service {
	s := &Service{connect: connect, log: slog.Default()}
	for _, o := range opts {
		o(s)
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
	all, err := client.StudyLists(ctx)
	if err != nil {
		s.logFailure("study lists", userID, err)
		return nil, err
	}
	own := make([]marumori.StudyList, 0, len(all))
	for _, l := range all {
		if !l.BuiltIn() && !l.Grammar {
			own = append(own, l)
		}
	}
	return own, nil
}

// Add finds each Target Word on MaruMori and adds the ones it found to the Study List with
// key listKey, in one call. It returns one Result per target, in order. Only a Learner who
// is not connected is an error (marumorisync.ErrNoKey, ErrKeyUnreadable); everything that
// goes wrong with MaruMori is a per-word Failed.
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

	resolved := s.resolve(ctx, client, userID, targets)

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
		for _, i := range pending {
			results[i].Status = Failed
		}
		return results, nil
	}
	s.log.Info("added target words to a marumori study list", "user_id", userID.String(), "list", listKey,
		"words", len(targets), "added", len(pending), "forms", len(formIDs))
	return results, nil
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

// resolve finds every target. Targets with the same spelling share one search.
func (s *Service) resolve(ctx context.Context, client marumorisync.StudyListUpstream, userID uuid.UUID, targets []Target) []resolution {
	type search struct {
		once sync.Once
		hits []marumori.VocabularyHit
		err  error
	}
	searches := map[string]*search{}
	for _, t := range targets {
		if searches[t.Spelling] == nil {
			searches[t.Spelling] = &search{}
		}
	}

	out := make([]resolution, len(targets))
	sem := make(chan struct{}, searchConcurrency)
	var wg sync.WaitGroup
	for i, t := range targets {
		wg.Add(1)
		sem <- struct{}{}
		go func() {
			defer wg.Done()
			defer func() { <-sem }()
			sr := searches[t.Spelling]
			sr.once.Do(func() { sr.hits, sr.err = client.SearchVocabulary(ctx, t.Spelling) })
			out[i] = s.match(userID, t, sr.hits, sr.err)
		}()
	}
	wg.Wait()
	return out
}

// match picks the result with the Target Word's ent_seq and, in it, the form to add.
func (s *Service) match(userID uuid.UUID, t Target, hits []marumori.VocabularyHit, searchErr error) resolution {
	fallback := SearchURL(t.Spelling)
	if searchErr != nil {
		s.logFailure("search", userID, searchErr, "ent_seq", t.EntSeq)
		return resolution{status: Failed, url: fallback}
	}
	for _, hit := range hits {
		if hit.EntSeq != t.EntSeq {
			continue
		}
		form, ok := pickForm(hit, t.Spelling)
		if !ok {
			break
		}
		return resolution{status: Added, formID: form.ID, url: WordURL(hit.VocabKey, form.Spelling)}
	}
	s.log.Info("marumori search had no result for a target word", "user_id", userID.String(), "ent_seq", t.EntSeq, "results", len(hits))
	return resolution{status: NotFound, url: fallback}
}

// pickForm is the form with the mined spelling, else the main form, else (when MaruMori
// marks none as main) the first.
func pickForm(hit marumori.VocabularyHit, spelling string) (marumori.Form, bool) {
	for _, f := range hit.Forms {
		if f.Spelling == spelling {
			return f, true
		}
	}
	for _, f := range hit.Forms {
		if f.Main {
			return f, true
		}
	}
	if len(hit.Forms) > 0 {
		return hit.Forms[0], true
	}
	return marumori.Form{}, false
}

// SearchURL is MaruMori's dictionary search page for a spelling.
func SearchURL(spelling string) string {
	return Website + "/dictionary/search?q=" + url.QueryEscape(spelling)
}

// WordURL is MaruMori's page for a vocabulary word, opened on one of its forms.
func WordURL(vocabKey, spelling string) string {
	return Website + "/dictionary/vocabulary/" + url.PathEscape(vocabKey) + "?form=" + url.QueryEscape(spelling)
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

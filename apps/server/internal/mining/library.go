package mining

import (
	"context"
	"errors"
	"log/slog"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/aiprovider"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/itemlist"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/llm"
)

// Page sizes of List.
const (
	DefaultPageSize = 50
	MaxPageSize     = 200
)

// translateTimeout bounds one translation: the provider call with its own retries.
const translateTimeout = 2 * time.Minute

var (
	// ErrInvalidSource is a Source over MaxSourceRunes.
	ErrInvalidSource = errors.New("mining: the Source must be at most 100 characters")
	// ErrInvalidTargets is no Target Word, more than MaxTargets, or a Target Word with no
	// entry or no spelling (or one over MaxSpellingRunes).
	ErrInvalidTargets = errors.New("mining: a Mined Sentence needs 1 to 50 Target Words, each an entry and its spelling")
	// ErrUnknownEntry is a Target Word whose entry the dictionary does not have.
	ErrUnknownEntry = errors.New("mining: a Target Word is not a dictionary entry")
)

// DuplicateError is a save or an edit that would make a copy of a Mined Sentence the user
// already has (same normalised text, same Source). Nothing was changed; Existing is the
// sentence it would have copied, so the client can offer to merge into it.
type DuplicateError struct{ Existing Sentence }

func (e *DuplicateError) Error() string { return ErrDuplicate.Error() }

// Is makes errors.Is(err, ErrDuplicate) true.
func (e *DuplicateError) Is(target error) bool { return target == ErrDuplicate }

// SaveRequest is a Mined Sentence to keep. Snapshot and VoiceClip are the bytes as the
// Scanner sent them, nil when it sent none (an empty one is refused as not WebP or Opus).
type SaveRequest struct {
	Text      string
	Source    string
	Targets   []Target
	Snapshot  []byte
	VoiceClip []byte
	// Merge asks to add to the existing sentence when this one is a duplicate, instead of
	// being refused with a DuplicateError. The sentence keeps its Snapshot and Voice Clip
	// unless a Replace flag says to take the one sent. A slot the sentence has none in is
	// filled either way: keeping nothing would only throw the new one away.
	Merge            bool
	ReplaceSnapshot  bool
	ReplaceVoiceClip bool
}

// SaveResult is the Mined Sentence as kept; Merged says it was an existing one the request
// was merged into.
type SaveResult struct {
	Sentence Sentence
	Merged   bool
}

// Page is a page of Mined Sentences, newest first.
type Page struct {
	Sentences []Sentence
	Total     int
	Limit     int
	Offset    int
}

// ListQuery selects a page: see ListFilter for the filters; Limit and Offset are bounded
// by List.
type ListQuery = ListFilter

// EditRequest changes a Mined Sentence; a nil field is left alone. Targets replaces the
// Target Words, and an empty list deletes the sentence.
type EditRequest struct {
	Text    *string
	Source  *string
	Targets *[]Target
}

// EditResult is the Mined Sentence after an edit, or Deleted when the edit removed its
// last Target Word and so the sentence itself.
type EditResult struct {
	Sentence Sentence
	Deleted  bool
}

// cleanText trims the sentence and checks it is 1 to MaxTextRunes characters.
func cleanText(text string) (string, error) {
	text = strings.TrimSpace(text)
	if n := utf8.RuneCountInString(text); n == 0 || n > MaxTextRunes {
		return "", ErrInvalidText
	}
	return text, nil
}

// cleanSource trims the Source; "" is none.
func cleanSource(source string) (string, error) {
	source = strings.TrimSpace(source)
	if utf8.RuneCountInString(source) > MaxSourceRunes {
		return "", ErrInvalidSource
	}
	return source, nil
}

// cleanTargets checks 1 to MaxTargets Target Words and trims their spellings. A word given
// twice is kept once, as first given.
func cleanTargets(in []Target) ([]Target, error) {
	if len(in) == 0 || len(in) > MaxTargets {
		return nil, ErrInvalidTargets
	}
	seen := map[int64]bool{}
	out := make([]Target, 0, len(in))
	for _, t := range in {
		spelling := strings.TrimSpace(t.Spelling)
		if t.EntSeq <= 0 || spelling == "" || utf8.RuneCountInString(spelling) > MaxSpellingRunes {
			return nil, ErrInvalidTargets
		}
		if !seen[t.EntSeq] {
			seen[t.EntSeq] = true
			out = append(out, Target{EntSeq: t.EntSeq, Spelling: spelling})
		}
	}
	return out, nil
}

// checkEntries refuses Target Words whose entry the dictionary does not have.
func (s *Service) checkEntries(ctx context.Context, targets []Target) error {
	seqs := make([]int64, len(targets))
	for i, t := range targets {
		seqs[i] = t.EntSeq
	}
	known, err := s.entries.KnownEntSeqs(ctx, seqs)
	if err != nil {
		return err
	}
	for _, seq := range seqs {
		if !known[seq] {
			return ErrUnknownEntry
		}
	}
	return nil
}

// addToMinedList puts each Target Word on the Learner's Mined List as a vocabulary item,
// through the Item List service. The list is made the first time. By the time it runs the
// sentence is kept, so a failure is logged and not returned: failing the request would make
// the Scanner retry into a duplicate. The words are added the next time the sentence is
// merged into or edited.
func (s *Service) addToMinedList(ctx context.Context, userID uuid.UUID, targets []Target) {
	if err := s.putOnMinedList(ctx, userID, targets); err != nil {
		slog.Warn("target words not added to the Mined List", "err", err)
	}
}

func (s *Service) putOnMinedList(ctx context.Context, userID uuid.UUID, targets []Target) error {
	if len(targets) == 0 {
		return nil
	}
	listID, err := s.minedList.EnsureMinedList(ctx, userID)
	if err != nil {
		return err
	}
	for _, t := range targets {
		item := itemlist.ItemKey{Kind: itemlist.KindVocabulary, Ref: strconv.FormatInt(t.EntSeq, 10)}
		if err := s.minedList.AddItem(ctx, userID, listID, item); err != nil {
			return err
		}
	}
	return nil
}

// Save keeps a Mined Sentence, or merges it into the duplicate the user already has when
// the request says to. It checks everything before keeping anything: the text, the Source,
// the Target Words (and that the dictionary has each entry), and the Snapshot and Voice
// Clip, with the errors of media.go. A duplicate without Merge is a *DuplicateError and
// nothing is changed. A save or a merge adds its Target Words to the Mined List, and a
// sentence without a translation gets one asked for in the background.
func (s *Service) Save(ctx context.Context, userID uuid.UUID, req SaveRequest) (SaveResult, error) {
	text, err := cleanText(req.Text)
	if err != nil {
		return SaveResult{}, err
	}
	source, err := cleanSource(req.Source)
	if err != nil {
		return SaveResult{}, err
	}
	targets, err := cleanTargets(req.Targets)
	if err != nil {
		return SaveResult{}, err
	}
	if req.Snapshot != nil {
		if err := CheckSnapshot(req.Snapshot); err != nil {
			return SaveResult{}, err
		}
	}
	if req.VoiceClip != nil {
		if err := CheckVoiceClip(req.VoiceClip); err != nil {
			return SaveResult{}, err
		}
	}
	if err := s.checkEntries(ctx, targets); err != nil {
		return SaveResult{}, err
	}

	normalised := Normalise(text)
	// Another round finds the sentence another request kept between the check and the
	// insert, so the answer is the same as if that request had come first. A sentence
	// deleted between the check and the merge is saved fresh, as if it had never been there.
	for range 3 {
		existing, found, err := s.store.FindDuplicate(ctx, userID, normalised, source)
		if err != nil {
			return SaveResult{}, err
		}
		if found {
			if !req.Merge {
				return SaveResult{}, &DuplicateError{Existing: existing}
			}
			result, err := s.merge(ctx, userID, existing, targets, req)
			if errors.Is(err, ErrNotFound) {
				continue
			}
			return result, err
		}
		created, err := s.store.Create(ctx, userID, NewSentence{
			Text: text, NormalisedText: normalised, Source: source, Targets: targets,
			Snapshot: req.Snapshot, VoiceClip: req.VoiceClip,
		})
		if errors.Is(err, ErrDuplicate) {
			continue
		}
		if err != nil {
			return SaveResult{}, err
		}
		s.addToMinedList(ctx, userID, targets)
		s.translateInBackground(ctx, userID, created)
		return SaveResult{Sentence: created}, nil
	}
	// Every round lost the race for the text, which is only possible while the winner is
	// being deleted and remade under us. Answer as the plain duplicate it is.
	existing, found, err := s.store.FindDuplicate(ctx, userID, normalised, source)
	if err != nil {
		return SaveResult{}, err
	}
	if !found {
		return SaveResult{}, ErrDuplicate
	}
	return SaveResult{}, &DuplicateError{Existing: existing}
}

// merge adds the request's Target Words, and the media it says to take, to the existing
// sentence.
func (s *Service) merge(ctx context.Context, userID uuid.UUID, existing Sentence, targets []Target, req SaveRequest) (SaveResult, error) {
	m := Merge{Targets: targets}
	if req.Snapshot != nil && (req.ReplaceSnapshot || !existing.HasSnapshot) {
		m.Snapshot = req.Snapshot
	}
	if req.VoiceClip != nil && (req.ReplaceVoiceClip || !existing.HasVoiceClip) {
		m.VoiceClip = req.VoiceClip
	}
	merged, err := s.store.Merge(ctx, userID, existing.ID, m)
	if err != nil {
		return SaveResult{}, err
	}
	s.addToMinedList(ctx, userID, targets)
	if merged.Translation == "" {
		s.translateInBackground(ctx, userID, merged)
	}
	return SaveResult{Sentence: merged, Merged: true}, nil
}

// Get returns one of the user's Mined Sentences; ErrNotFound.
func (s *Service) Get(ctx context.Context, userID, id uuid.UUID) (Sentence, error) {
	got, found, err := s.store.Get(ctx, userID, id)
	if err != nil {
		return Sentence{}, err
	}
	if !found {
		return Sentence{}, ErrNotFound
	}
	return got, nil
}

// List returns a page of the user's Mined Sentences, newest first, with their Target
// Words and without media. Limit defaults to DefaultPageSize and is at most MaxPageSize.
func (s *Service) List(ctx context.Context, userID uuid.UUID, q ListQuery) (Page, error) {
	switch {
	case q.Limit <= 0:
		q.Limit = DefaultPageSize
	case q.Limit > MaxPageSize:
		q.Limit = MaxPageSize
	}
	q.Offset = max(q.Offset, 0)
	sentences, total, err := s.store.List(ctx, userID, q)
	if err != nil {
		return Page{}, err
	}
	if sentences == nil {
		sentences = []Sentence{}
	}
	return Page{Sentences: sentences, Total: total, Limit: q.Limit, Offset: q.Offset}, nil
}

// Sources returns the user's distinct Sources with how many Mined Sentences have each, most
// used first. The sentences with no Source are counted under "".
func (s *Service) Sources(ctx context.Context, userID uuid.UUID) ([]SourceCount, error) {
	out, err := s.store.Sources(ctx, userID)
	if out == nil {
		out = []SourceCount{}
	}
	return out, err
}

// Snapshot returns a sentence's Snapshot; ErrNotFound when the sentence is not the user's
// or has none.
func (s *Service) Snapshot(ctx context.Context, userID, id uuid.UUID) ([]byte, error) {
	data, ok, err := s.store.Snapshot(ctx, userID, id)
	if err == nil && !ok {
		err = ErrNotFound
	}
	return data, err
}

// VoiceClip returns a sentence's Voice Clip; ErrNotFound as for Snapshot.
func (s *Service) VoiceClip(ctx context.Context, userID, id uuid.UUID) ([]byte, error) {
	data, ok, err := s.store.VoiceClip(ctx, userID, id)
	if err == nil && !ok {
		err = ErrNotFound
	}
	return data, err
}

// Delete removes a Mined Sentence with its Target Words and media; ErrNotFound.
func (s *Service) Delete(ctx context.Context, userID, id uuid.UUID) error {
	ok, err := s.store.Delete(ctx, userID, id)
	if err == nil && !ok {
		err = ErrNotFound
	}
	return err
}

// Edit changes a Mined Sentence's text, Source and/or Target Words, checked as Save checks
// them. New text is checked for a duplicate (a *DuplicateError, nothing changed) and gets a
// new translation asked for in the background. Target Words the sentence did not have are
// added to the Mined List. Setting the Target Words to none deletes the sentence.
// ErrNotFound for a sentence that is not the user's.
func (s *Service) Edit(ctx context.Context, userID, id uuid.UUID, req EditRequest) (EditResult, error) {
	old, err := s.Get(ctx, userID, id)
	if err != nil {
		return EditResult{}, err
	}
	var e Edit
	normalised, source := Normalise(old.Text), old.Source
	if req.Text != nil {
		text, err := cleanText(*req.Text)
		if err != nil {
			return EditResult{}, err
		}
		e.Text, e.NormalisedText = &text, Normalise(text)
		normalised = e.NormalisedText
	}
	if req.Source != nil {
		src, err := cleanSource(*req.Source)
		if err != nil {
			return EditResult{}, err
		}
		e.Source, source = &src, src
	}
	var added []Target
	if req.Targets != nil {
		targets := []Target{}
		if len(*req.Targets) > 0 {
			if targets, err = cleanTargets(*req.Targets); err != nil {
				return EditResult{}, err
			}
			if err := s.checkEntries(ctx, targets); err != nil {
				return EditResult{}, err
			}
		}
		e.Targets = &targets
		for _, t := range targets {
			if !hasTarget(old.Targets, t.EntSeq) {
				added = append(added, t)
			}
		}
	}

	got, deleted, err := s.store.Edit(ctx, userID, id, e)
	if errors.Is(err, ErrDuplicate) {
		existing, found, findErr := s.store.FindDuplicate(ctx, userID, normalised, source)
		if findErr != nil || !found {
			return EditResult{}, err
		}
		return EditResult{}, &DuplicateError{Existing: existing}
	}
	if err != nil {
		return EditResult{}, err
	}
	if deleted {
		return EditResult{Deleted: true}, nil
	}
	s.addToMinedList(ctx, userID, added)
	if got.Text != old.Text {
		s.translateInBackground(ctx, userID, got)
	}
	return EditResult{Sentence: got}, nil
}

func hasTarget(targets []Target, entSeq int64) bool {
	for _, t := range targets {
		if t.EntSeq == entSeq {
			return true
		}
	}
	return false
}

// translationPrompt asks for the translation alone: the reply is stored as it comes.
const translationPrompt = `You translate one line of Japanese dialogue or captions from a game, show or other media into natural English.
Reply with only the English translation, on one line: no romaji, no notes, no explanation, and no quotation marks around it. Keep the speaker's tone.`

// translationMaxTokens is how long a reply may be: a sentence of at most 200 characters,
// plus the room a reasoning model spends thinking.
const translationMaxTokens = 512 + llm.ReasoningHeadroom

// translateInBackground asks the Learner's story AI Provider for the sentence's English
// translation without making the caller wait. It runs on after the request that caused it
// is gone (the Scanner does not hang around), under its own timeout, like the clips Read
// Aloud makes. A failure leaves the sentence without a translation and is logged; the
// Learner can ask again with Translate. A sentence already queued or being translated for
// this text is not started again.
func (s *Service) translateInBackground(ctx context.Context, userID uuid.UUID, sen Sentence) {
	key := inflightKey{id: sen.ID, text: sen.Text}
	if !s.translating.begin(key) {
		return // this text is already queued or being translated
	}
	detached := context.WithoutCancel(ctx)
	s.background(func() {
		defer s.translating.end(key)
		ctx, cancel := context.WithTimeout(detached, translateTimeout)
		defer cancel()
		// At most MaxBackgroundTranslations at a time for a Learner; the rest wait here,
		// within the timeout.
		release, err := s.limit.acquire(ctx, userID)
		if err != nil {
			slog.Warn("mined sentence translation gave up waiting for its turn", "sentence", sen.ID, "err", err)
			return
		}
		defer release()
		_, err = s.translateText(ctx, userID, sen.ID, sen.Text)
		switch {
		case err == nil:
		case errors.Is(err, aiprovider.ErrNotAssigned):
			slog.Debug("mined sentence not translated: no AI provider is assigned to the story task", "sentence", sen.ID)
		default:
			slog.Warn("mined sentence translation failed", "sentence", sen.ID, "err", err)
		}
	})
}

// Translate asks the story AI Provider for the sentence's translation now, keeps it and
// returns the sentence. ErrNotFound; aiprovider.ErrNotAssigned while no provider is
// assigned to the story task; otherwise the provider's own error
// (match with errors.Is against llm's kinds).
func (s *Service) Translate(ctx context.Context, userID, id uuid.UUID) (Sentence, error) {
	sen, err := s.Get(ctx, userID, id)
	if err != nil {
		return Sentence{}, err
	}
	ctx, cancel := context.WithTimeout(ctx, translateTimeout)
	defer cancel()
	if _, err := s.translateText(ctx, userID, id, sen.Text); err != nil {
		return Sentence{}, err
	}
	return s.Get(ctx, userID, id)
}

// translateText translates text and keeps it for the sentence, as long as the sentence
// still has that text: one edited while this ran is left for its own translation.
func (s *Service) translateText(ctx context.Context, userID, id uuid.UUID, text string) (string, error) {
	res, err := s.providers.ResolveProvider(ctx, userID, aiprovider.TaskStory)
	if err != nil {
		return "", err
	}
	out, err := res.Client.Chat(ctx, []llm.Message{
		{Role: llm.RoleSystem, Content: translationPrompt},
		{Role: llm.RoleUser, Content: text},
	}, llm.Options{MaxTokens: translationMaxTokens})
	if err != nil {
		return "", err
	}
	// English has spaces between words, so lines are joined with one, unlike OCR's text.
	// (The llm client has already refused a reply with no text in it.)
	translation := strings.Join(strings.Fields(out.Content), " ")
	return translation, s.store.SetTranslation(ctx, userID, id, text, translation)
}

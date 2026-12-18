package mining

import (
	"context"
	"errors"
	"strings"
	"time"
	"unicode"

	"github.com/google/uuid"
	"golang.org/x/text/unicode/norm"
)

// Limits of a Mined Sentence's other fields.
const (
	// MaxSourceRunes is the longest Source (GLOSSARY.md), after trimming.
	MaxSourceRunes = 100
	// MaxSpellingRunes is the longest spelling of a Target Word.
	MaxSpellingRunes = 100
	// MaxTargets is how many Target Words one Mined Sentence can have: a 200-character
	// sentence has no more words than that, and the cap keeps a request from sending
	// thousands.
	MaxTargets = 50
)

// Target is a Target Word: a JMdict entry and the spelling the Learner mined.
type Target struct {
	EntSeq   int64
	Spelling string
}

// Sentence is a Mined Sentence without its media: HasSnapshot and HasVoiceClip say whether
// there is one, and the bytes come from Store.Snapshot and Store.VoiceClip.
type Sentence struct {
	ID           uuid.UUID
	Text         string
	Source       string // "" when the Learner named none
	Targets      []Target
	Translation  string // "" until the story AI Provider has made one
	HasSnapshot  bool
	HasVoiceClip bool
	CreatedAt    time.Time
	UpdatedAt    time.Time
}

// SourceCount is a Source and how many of the Learner's Mined Sentences have it.
type SourceCount struct {
	Source string // "" counts the sentences with none
	Count  int
}

// ListFilter selects a page of the Learner's Mined Sentences, newest first. A nil EntSeq
// or Source does not filter; a Source of "" selects the sentences with none.
type ListFilter struct {
	EntSeq *int64
	Source *string
	Limit  int
	Offset int
}

// NewSentence is a Mined Sentence to keep. Text and Source are already trimmed and checked;
// NormalisedText is Normalise(Text).
type NewSentence struct {
	Text           string
	NormalisedText string
	Source         string
	Targets        []Target
	Snapshot       []byte // nil for none
	VoiceClip      []byte // nil for none
}

// Merge adds to a Mined Sentence. Target Words it already has are kept as they are; a nil
// Snapshot or VoiceClip leaves the kept one alone.
type Merge struct {
	Targets   []Target
	Snapshot  []byte
	VoiceClip []byte
}

// Edit changes a Mined Sentence. A nil field is left alone. Changing the text drops the
// translation, which was of the old text. A Targets list replaces the Target Words, in
// that order; an empty one deletes the sentence.
type Edit struct {
	Text           *string
	NormalisedText string // Normalise(*Text), when Text is set
	Source         *string
	Targets        *[]Target
}

// Errors of the Store; match with errors.Is.
var (
	// ErrNotFound is a Mined Sentence that does not exist, or is another user's.
	ErrNotFound = errors.New("mining: no such Mined Sentence")
	// ErrDuplicate means the user already has a Mined Sentence with this normalised text
	// and Source.
	ErrDuplicate = errors.New("mining: the Mined Sentence already exists")
	// ErrNoTargets is a Mined Sentence created without a Target Word.
	ErrNoTargets = errors.New("mining: a Mined Sentence needs at least one Target Word")
	// ErrTooManyTargets is a merge that would leave a Mined Sentence with more than
	// MaxTargets Target Words. Nothing is changed.
	ErrTooManyTargets = errors.New("mining: a Mined Sentence has at most 50 Target Words")
)

// Store keeps Mined Sentences with their Target Words and media (ADR 0019). Every method
// is scoped to userID: another user's sentence is not found. A Mined Sentence never
// exists without a Target Word, and its media go with it when it is deleted.
type Store interface {
	// Create keeps a new Mined Sentence. ErrNoTargets without a Target Word; ErrDuplicate
	// when the user has one with the same normalised text and Source.
	Create(ctx context.Context, userID uuid.UUID, in NewSentence) (Sentence, error)
	// FindDuplicate returns the user's Mined Sentence with this normalised text and Source.
	FindDuplicate(ctx context.Context, userID uuid.UUID, normalisedText, source string) (Sentence, bool, error)
	// Get returns one Mined Sentence.
	Get(ctx context.Context, userID, id uuid.UUID) (Sentence, bool, error)
	// List returns a page of Mined Sentences, newest first, and how many match in all.
	List(ctx context.Context, userID uuid.UUID, f ListFilter) ([]Sentence, int, error)
	// Sources returns the user's distinct Sources with their counts, most used first.
	Sources(ctx context.Context, userID uuid.UUID) ([]SourceCount, error)
	// Snapshot and VoiceClip return the kept media; false when the sentence has none.
	Snapshot(ctx context.Context, userID, id uuid.UUID) ([]byte, bool, error)
	VoiceClip(ctx context.Context, userID, id uuid.UUID) ([]byte, bool, error)
	// Merge adds Target Words and media to a Mined Sentence. ErrNotFound; ErrTooManyTargets
	// when it would end with more than MaxTargets Target Words, with nothing changed.
	Merge(ctx context.Context, userID, id uuid.UUID, m Merge) (Sentence, error)
	// Edit changes a Mined Sentence. deleted is true when its Target Words were set to
	// none, which deletes it. ErrNotFound; ErrDuplicate when the new text and Source match
	// another of the user's.
	Edit(ctx context.Context, userID, id uuid.UUID, e Edit) (s Sentence, deleted bool, err error)
	// SetTranslation keeps the translation of forText, only while the sentence still has
	// that text: an edit made while it was being translated wins. It is not an error for
	// the sentence to be gone or changed.
	SetTranslation(ctx context.Context, userID, id uuid.UUID, forText, translation string) error
	// Delete removes a Mined Sentence with its Target Words and media; false when it did
	// not exist.
	Delete(ctx context.Context, userID, id uuid.UUID) (bool, error)
}

// Normalise is the form two sentences are compared in to find a duplicate: Unicode NFKC
// (so full-width and half-width forms match) with all whitespace removed (so spacing from
// OCR does not matter).
func Normalise(text string) string {
	return strings.Map(func(r rune) rune {
		if unicode.IsSpace(r) {
			return -1
		}
		return r
	}, norm.NFKC.String(text))
}

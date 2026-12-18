// Package mining holds the server side of Mining (GLOSSARY.md, ADR 0019 to 0021): reading a
// Japanese sentence off the picture of the box the Learner drew (OCR), and splitting a
// sentence into the same linked words a Story sentence has, so the picker can offer them as
// Target Words, and keeping, merging, reading, editing and deleting the Mined Sentences the
// Learner saves (library.go, store.go; ADR 0019).
//
// OCR goes through the Learner's `ocr` AI Provider, a chat model that accepts images
// (ADR 0020). It is never assigned by default: with none assigned ReadText says so with
// ErrNotAssigned, and the Scanner opens its picker with an empty text box.
package mining

import (
	"bytes"
	"context"
	"errors"
	"strings"
	"unicode/utf8"

	"github.com/google/uuid"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/aiprovider"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/itemlist"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/llm"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/story"
)

const (
	// MaxImageBytes caps the picture sent to OCR. A box cut from a game window is far
	// smaller; the cap only keeps one request from sending a provider something huge.
	MaxImageBytes = 4 << 20
	// MaxTextRunes is the longest sentence a Mined Sentence can hold, and so the longest
	// text Tokenize accepts.
	MaxTextRunes = 200
)

// Errors; match with errors.Is. A provider failure is the llm error itself (llm.ErrAuth and
// the other kinds), not one of these.
var (
	// ErrNotAssigned means no AI Provider is assigned to the `ocr` task. It is
	// aiprovider.ErrNotAssigned, so errors.Is matches both.
	ErrNotAssigned = aiprovider.ErrNotAssigned
	// ErrInvalidImage is an upload that is empty or not a PNG, JPEG or WebP picture.
	ErrInvalidImage = errors.New("mining: the image is not a PNG, JPEG or WebP picture")
	// ErrImageTooLarge is a picture over MaxImageBytes.
	ErrImageTooLarge = errors.New("mining: the image is too large")
	// ErrInvalidText is text that is empty once trimmed or over MaxTextRunes.
	ErrInvalidText = errors.New("mining: the text must be 1 to 200 characters")
)

// Resolver finds the AI Provider a user assigned to a task. *aiprovider.Service satisfies
// it; tests fake it.
type Resolver interface {
	ResolveProvider(ctx context.Context, userID uuid.UUID, task aiprovider.Task) (aiprovider.Resolved, error)
}

// Analyser splits a sentence into linked, tagged tokens and Phrases the way a Story
// sentence is. *story.Analyser satisfies it.
type Analyser interface {
	Analyse(ctx context.Context, userID uuid.UUID, text string) (story.Sentence, error)
}

// Settings reads the Learner's settings, for the Furigana Threshold the tokens need.
// *story.Service satisfies it.
type Settings interface {
	GetSettings(ctx context.Context, userID uuid.UUID) (story.UserSettings, error)
}

// MinedList is the Learner's Mined List (GLOSSARY.md): the built-in Boosting List every
// Target Word is added to, through the Item List code so its Boosting List and stretch-item
// rules apply. *itemlist.Service satisfies it.
type MinedList interface {
	// EnsureMinedList returns the Mined List's id, making the list the first time.
	EnsureMinedList(ctx context.Context, userID uuid.UUID) (uuid.UUID, error)
	AddItem(ctx context.Context, userID, listID uuid.UUID, item itemlist.ItemKey) error
}

// Entries says which dictionary entries exist, so a Target Word can only be one that does.
// *PostgresStore satisfies it.
type Entries interface {
	KnownEntSeqs(ctx context.Context, entSeqs []int64) (map[int64]bool, error)
}

// Service is Mining's server-side logic.
type Service struct {
	providers   Resolver
	analyser    Analyser
	settings    Settings
	store       Store
	minedList   MinedList
	entries     Entries
	background  func(job func())
	limit       *limiter
	translating inflight
}

// Option changes how a Service works; tests use them.
type Option func(*Service)

// WithBackground sets how the work that finishes after a request, the translation of a
// saved sentence, is started. The default runs each job in its own goroutine; tests pass a
// runner that holds the jobs until they are run.
func WithBackground(run func(job func())) Option {
	return func(s *Service) { s.background = run }
}

// NewService wires a Service.
func NewService(providers Resolver, analyser Analyser, settings Settings, store Store, minedList MinedList, entries Entries, opts ...Option) *Service {
	s := &Service{providers: providers, analyser: analyser, settings: settings, store: store, minedList: minedList, entries: entries,
		background: func(job func()) { go job() }, limit: newLimiter()}
	for _, o := range opts {
		o(s)
	}
	return s
}

// DetectImage reports the media type of a PNG, JPEG or WebP picture by its leading bytes.
// The declared Content-Type of an upload is never trusted: it decides what the provider is
// told the picture is.
func DetectImage(data []byte) (mime string, ok bool) {
	switch {
	case bytes.HasPrefix(data, []byte("\x89PNG\r\n\x1a\n")):
		return "image/png", true
	case bytes.HasPrefix(data, []byte("\xff\xd8\xff")):
		return "image/jpeg", true
	case len(data) >= 12 && bytes.Equal(data[:4], []byte("RIFF")) && bytes.Equal(data[8:12], []byte("WEBP")):
		return "image/webp", true
	}
	return "", false
}

// ocrSystemPrompt tells the model what a Scanner capture is and what to send back. The
// reply is used as the sentence's text, so anything else it says would end up in it.
const ocrSystemPrompt = `You read Japanese text off pictures cut from a game, show or other screen.
The picture is a box around one line of dialogue or one caption. Reply with only that Japanese text, exactly as written in the picture: the same characters, kana and punctuation, with nothing added, corrected or translated.
Leave out speaker names, interface labels and buttons, and any text that is not part of the dialogue or caption. If the text runs over several lines, join them into one line with no line breaks. Do not translate. Do not explain or comment. If there is no Japanese text, reply with nothing.`

// ocrMaxTokens is how long a reply is allowed to be: a sentence is at most a few hundred
// tokens, and a reasoning model also spends its allowance on thinking.
const ocrMaxTokens = 512 + llm.ReasoningHeadroom

// ReadText sends the picture to the user's `ocr` AI Provider and returns the Japanese text
// it reads, trimmed and on one line. ErrInvalidImage and ErrImageTooLarge are checked
// before the provider is called; an empty reply (a picture with no text) is "", nil;
// ErrNotAssigned while no provider is assigned to `ocr`;
// otherwise the provider's own error (match with errors.Is against llm's kinds).
func (s *Service) ReadText(ctx context.Context, userID uuid.UUID, image []byte) (string, error) {
	if len(image) > MaxImageBytes {
		return "", ErrImageTooLarge
	}
	mime, ok := DetectImage(image)
	if !ok {
		return "", ErrInvalidImage
	}
	res, err := s.providers.ResolveProvider(ctx, userID, aiprovider.TaskOCR)
	if err != nil {
		return "", err
	}
	out, err := res.Client.Chat(ctx, []llm.Message{
		{Role: llm.RoleSystem, Content: ocrSystemPrompt},
		{Role: llm.RoleUser, Content: "Read the Japanese text in this picture.", Images: []llm.Image{{MIME: mime, Data: image}}},
	}, llm.Options{MaxTokens: ocrMaxTokens})
	if llm.IsEmptyReply(err) {
		return "", nil // a picture with no Japanese text in it: nothing was read, nothing is wrong
	}
	if err != nil {
		return "", err
	}
	return oneLine(out.Content), nil
}

// oneLine joins the lines of a reply and trims it. Japanese is written without spaces
// between words, so the lines are joined with nothing in between, as the prompt asks.
func oneLine(s string) string {
	lines := strings.Split(s, "\n")
	for i, l := range lines {
		lines[i] = strings.TrimSpace(l)
	}
	return strings.TrimSpace(strings.Join(lines, ""))
}

// Tokenized is a sentence split into words, with the Learner's Furigana Threshold that
// decides which tokens show their reading.
type Tokenized struct {
	Sentence          story.Sentence
	FuriganaThreshold int
}

// Tokenize splits text, the sentence as the Learner has it now (read by OCR or typed or
// edited), into the linked tokens and Phrases a Story sentence gets, tagged against their
// Known Items. The text is trimmed first; ErrInvalidText when it is then empty or over
// MaxTextRunes characters.
func (s *Service) Tokenize(ctx context.Context, userID uuid.UUID, text string) (Tokenized, error) {
	text = strings.TrimSpace(text)
	if n := utf8.RuneCountInString(text); n == 0 || n > MaxTextRunes {
		return Tokenized{}, ErrInvalidText
	}
	us, err := s.settings.GetSettings(ctx, userID)
	if err != nil {
		return Tokenized{}, err
	}
	sen, err := s.analyser.Analyse(ctx, userID, text)
	if err != nil {
		return Tokenized{}, err
	}
	return Tokenized{Sentence: sen, FuriganaThreshold: us.FuriganaThresholdSRSLevel}, nil
}

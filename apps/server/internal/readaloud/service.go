package readaloud

import (
	"context"
	"errors"
	"strings"
	"sync"

	"github.com/google/uuid"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/aiprovider"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/llm"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/story"
)

// MaxClipsPerUser is how many clips the server makes at once for one Learner. A Story has
// dozens of sentences and the reader fetches ahead, so without a cap one Learner could
// open that many requests against their provider (and its rate limit) at the same time;
// the rest wait their turn.
const MaxClipsPerUser = 2

// Stories is the part of the story service Read Aloud needs: the Learner's Story, and their
// reading settings for the voice. *story.Service satisfies it; tests fake it.
type Stories interface {
	Get(ctx context.Context, storyID, userID uuid.UUID) (*story.Story, error)
	GetReadingSettings(ctx context.Context, userID uuid.UUID) (story.ReadingSettings, error)
}

// Resolver finds the AI Provider a user assigned to a task. *aiprovider.Service satisfies
// it; tests fake it.
type Resolver interface {
	ResolveProvider(ctx context.Context, userID uuid.UUID, task aiprovider.Task) (aiprovider.Resolved, error)
}

// Service makes Read Aloud clips: one for a sentence of a Story, one for its title. A clip
// is served from the store when the exact input was spoken before, and made by the speech
// AI Provider otherwise (ADR 0017). Nothing is made when a Story is saved.
type Service struct {
	stories   Stories
	providers Resolver
	lookup    story.VocabLookup
	clips     Store
	limit     limiter
}

// NewService wires a Service. lookup is the dictionary the spoken text consults to find
// ambiguous kanji spellings (story.SpeechText).
func NewService(stories Stories, providers Resolver, lookup story.VocabLookup, clips Store) *Service {
	return &Service{stories: stories, providers: providers, lookup: lookup, clips: clips, limit: limiter{users: map[uuid.UUID]*slot{}}}
}

// SentenceClip returns the MP3 for sentence index (0-based) of the user's Story.
// ErrNotFound for an unknown Story (or another user's) and an index outside it;
// ErrNotAssigned while no AI Provider is assigned to the speech task; otherwise the
// provider's own error (match with errors.Is against llm's kinds).
func (s *Service) SentenceClip(ctx context.Context, userID, storyID uuid.UUID, index int) ([]byte, error) {
	return s.clip(ctx, userID, storyID, func(st *story.Story) (string, error) {
		if index < 0 || index >= len(st.Sentences) {
			return "", ErrNotFound
		}
		sen := st.Sentences[index]
		return story.SpeechText(ctx, s.lookup, sen.JA, sen.Tokens)
	})
}

// TitleClip returns the MP3 for the Story Title, read as written. ErrNotFound as for
// SentenceClip, and for a Story with no title.
func (s *Service) TitleClip(ctx context.Context, userID, storyID uuid.UUID) ([]byte, error) {
	return s.clip(ctx, userID, storyID, func(st *story.Story) (string, error) {
		title := strings.TrimSpace(st.Title)
		if title == "" {
			return "", ErrNotFound
		}
		return title, nil
	})
}

// SpeechAssigned reports whether the Learner has an AI Provider for speech. An assigned
// one whose key cannot be read counts: the clip request says what is wrong with it.
func (s *Service) SpeechAssigned(ctx context.Context, userID uuid.UUID) (bool, error) {
	_, err := s.providers.ResolveProvider(ctx, userID, aiprovider.TaskSpeech)
	switch {
	case errors.Is(err, ErrNotAssigned):
		return false, nil
	case err == nil, errors.Is(err, aiprovider.ErrKeyUnreadable):
		return true, nil
	}
	return false, err
}

// clip is the shared path: find what to say, key it by exactly what will be sent, and
// serve the kept clip or make and keep one.
func (s *Service) clip(ctx context.Context, userID, storyID uuid.UUID, textOf func(*story.Story) (string, error)) ([]byte, error) {
	st, err := s.stories.Get(ctx, storyID, userID)
	if errors.Is(err, story.ErrNotFound) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	text, err := textOf(st)
	if err != nil {
		return nil, err
	}
	res, err := s.providers.ResolveProvider(ctx, userID, aiprovider.TaskSpeech)
	if err != nil {
		return nil, err // errors.Is(err, ErrNotAssigned) when the Learner has not chosen one
	}
	settings, err := s.stories.GetReadingSettings(ctx, userID)
	if err != nil {
		return nil, err
	}
	voice := settings.SpeechVoice
	hash := InputHash(res.Provider.ID, res.Config.Model, voice, text)

	if audio, ok, err := s.clips.Get(ctx, userID, storyID, hash); err != nil || ok {
		return audio, err
	}
	release, err := s.limit.acquire(ctx, userID)
	if err != nil {
		return nil, err
	}
	defer release()
	// From here the clip is being made for the Learner, not just for this request: if the
	// reader aborts it (it no longer needs that sentence), finish and keep the clip anyway
	// rather than throw away work the provider has started. llm's Speech bounds the call
	// itself with its per-attempt timeout and a capped number of retries.
	ctx = context.WithoutCancel(ctx)
	// A request ahead of us in the queue may have made this very clip.
	if audio, ok, err := s.clips.Get(ctx, userID, storyID, hash); err != nil || ok {
		return audio, err
	}
	audio, err := res.Client.Speech(ctx, llm.SpeechRequest{Input: text, Voice: voice})
	if err != nil {
		return nil, err
	}
	if err := s.clips.Put(ctx, userID, storyID, hash, audio); err != nil {
		return nil, err
	}
	return audio, nil
}

// limiter allows MaxClipsPerUser holders per user at once; the others wait, respecting
// their context. A user's slot is dropped when nobody holds or awaits it.
type limiter struct {
	mu    sync.Mutex
	users map[uuid.UUID]*slot
}

type slot struct {
	tokens chan struct{}
	refs   int
}

func (l *limiter) acquire(ctx context.Context, userID uuid.UUID) (release func(), err error) {
	l.mu.Lock()
	sl := l.users[userID]
	if sl == nil {
		sl = &slot{tokens: make(chan struct{}, MaxClipsPerUser)}
		l.users[userID] = sl
	}
	sl.refs++
	l.mu.Unlock()

	done := func() {
		l.mu.Lock()
		defer l.mu.Unlock()
		if sl.refs--; sl.refs == 0 {
			delete(l.users, userID)
		}
	}
	select {
	case sl.tokens <- struct{}{}:
		return func() {
			<-sl.tokens
			done()
		}, nil
	case <-ctx.Done():
		done()
		return nil, ctx.Err()
	}
}

package marumorisync

import (
	"context"
	"errors"

	"github.com/google/uuid"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/marumori"
)

// StudyListUpstream is the slice of MaruMori that adding Target Words to a Study List
// uses (ADR 0018): the public dictionary search, the Learner's Study Lists, and the one
// write MaruMori is ever sent. *marumori.Client implements it.
type StudyListUpstream interface {
	SearchVocabulary(ctx context.Context, spelling string) ([]marumori.VocabularyHit, error)
	StudyLists(ctx context.Context) ([]marumori.StudyList, error)
	AddToStudyList(ctx context.Context, listKey string, formIDs []string) error
}

// WithStudyLists makes the Service able to hand out Study List clients: newClient builds
// one for (baseURL, apiKey), like the factory Sync uses.
func WithStudyLists(newClient func(baseURL, apiKey string) (StudyListUpstream, error)) Option {
	return func(s *Service) { s.newStudyLists = newClient }
}

var errStudyListsNotConfigured = errors.New("MaruMori Study Lists are not configured")

// StudyListClient returns a MaruMori client for one Learner, built from their stored API
// key. The key is decrypted here and handed to the client only; it is never returned,
// logged or kept. ErrNoKey means the Learner is not connected; ErrKeyUnreadable means
// the stored key cannot be decrypted.
func (s *Service) StudyListClient(ctx context.Context, userID uuid.UUID) (StudyListUpstream, error) {
	if s.newStudyLists == nil {
		return nil, errStudyListsNotConfigured
	}
	settings, err := s.store.GetSettings(ctx, userID)
	if err != nil {
		return nil, err // ErrNoKey
	}
	apiKey, err := s.box.Decrypt(settings.APIKeyEncrypted)
	if err != nil {
		return nil, ErrKeyUnreadable
	}
	return s.newStudyLists(s.baseURL, apiKey)
}

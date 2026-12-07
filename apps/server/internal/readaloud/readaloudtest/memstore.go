// Package readaloudtest provides an in-memory readaloud.Store for tests.
package readaloudtest

import (
	"context"
	"sync"

	"github.com/google/uuid"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/readaloud"
)

// MemStore mirrors the Postgres store's behaviour (the store contract test runs against
// both, which keeps this fake honest). It does not know about Stories, so it cannot
// refuse a clip for one that is missing or not the user's, and does not cascade.
type MemStore struct {
	mu    sync.Mutex
	clips map[key][]byte
}

type key struct {
	user, story uuid.UUID
	hash        readaloud.Hash
}

func NewMemStore() *MemStore { return &MemStore{clips: map[key][]byte{}} }

// Len is how many clips are kept, for assertions.
func (m *MemStore) Len() int {
	m.mu.Lock()
	defer m.mu.Unlock()
	return len(m.clips)
}

func (m *MemStore) Get(_ context.Context, userID, storyID uuid.UUID, hash readaloud.Hash) ([]byte, bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	a, ok := m.clips[key{userID, storyID, hash}]
	return append([]byte(nil), a...), ok, nil
}

func (m *MemStore) Put(_ context.Context, userID, storyID uuid.UUID, hash readaloud.Hash, audio []byte) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	k := key{userID, storyID, hash}
	if _, ok := m.clips[k]; !ok {
		m.clips[k] = append([]byte(nil), audio...)
	}
	return nil
}

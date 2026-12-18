// Package authtest provides in-memory test doubles for the auth package.
package authtest

import (
	"context"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/auth"
)

// FastPasswordParams are cheap argon2id costs for test services (Options.PasswordParams).
// Production hashes cost ~64 MiB and ~100 ms each; tests that are not about hashing
// strength use these so suites are not dominated by password hashing.
var FastPasswordParams = auth.PasswordParams{MemoryKiB: 8, Time: 1, Threads: 1}

// MemStore is an in-memory auth.Store for tests. auth's storeContract test runs against it
// and against the Postgres store, which keeps the fake honest.
type MemStore struct {
	mu           sync.Mutex
	users        map[uuid.UUID]memUser
	sessions     map[string]memSession // keyed by string(tokenHash)
	deviceTokens []memDeviceToken      // creation order
}

type memUser struct {
	auth.User
	hash string
}

type memSession struct {
	userID    uuid.UUID
	expiresAt time.Time
}

func NewMemStore() *MemStore {
	return &MemStore{users: map[uuid.UUID]memUser{}, sessions: map[string]memSession{}}
}

func (m *MemStore) usernameTaken(name string) bool {
	for _, u := range m.users {
		if strings.EqualFold(u.Username, name) {
			return true
		}
	}
	return false
}

func (m *MemStore) CreateUser(_ context.Context, username, hash string) (auth.User, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.usernameTaken(username) {
		return auth.User{}, auth.ErrUsernameTaken
	}
	u := auth.User{ID: uuid.New(), Username: username}
	m.users[u.ID] = memUser{User: u, hash: hash}
	return u, nil
}

func (m *MemStore) CreateFirstUser(_ context.Context, username, hash string) (auth.User, bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if len(m.users) > 0 {
		return auth.User{}, false, nil
	}
	u := auth.User{ID: uuid.New(), Username: username}
	m.users[u.ID] = memUser{User: u, hash: hash}
	return u, true, nil
}

func (m *MemStore) UserByUsername(_ context.Context, username string) (auth.User, string, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, u := range m.users {
		if strings.EqualFold(u.Username, username) {
			return u.User, u.hash, nil
		}
	}
	return auth.User{}, "", auth.ErrNotFound
}

func (m *MemStore) CreateSession(_ context.Context, tokenHash []byte, userID uuid.UUID, _ time.Time, expiresAt time.Time) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.sessions[string(tokenHash)] = memSession{userID: userID, expiresAt: expiresAt}
	return nil
}

func (m *MemStore) SessionUser(_ context.Context, tokenHash []byte, now time.Time) (auth.User, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	s, ok := m.sessions[string(tokenHash)]
	if !ok || !now.Before(s.expiresAt) {
		return auth.User{}, auth.ErrNotFound
	}
	return m.users[s.userID].User, nil
}

func (m *MemStore) DeleteSession(_ context.Context, tokenHash []byte) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	delete(m.sessions, string(tokenHash))
	return nil
}

// SessionKeys exposes what the store holds, so tests can assert raw tokens are never stored.
func (m *MemStore) SessionKeys() [][]byte {
	m.mu.Lock()
	defer m.mu.Unlock()
	var keys [][]byte
	for k := range m.sessions {
		keys = append(keys, []byte(k))
	}
	return keys
}

// FakeClock is a controllable time source for expiry and lockout tests.
type FakeClock struct {
	mu sync.Mutex
	t  time.Time
}

func NewFakeClock() *FakeClock {
	return &FakeClock{t: time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)}
}

func (c *FakeClock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.t
}

func (c *FakeClock) Advance(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.t = c.t.Add(d)
}

type memDeviceToken struct {
	auth.DeviceToken
	userID uuid.UUID
	hash   string
}

func (m *MemStore) CreateDeviceToken(_ context.Context, tokenHash []byte, userID uuid.UUID, name string, scopes []auth.Scope, createdAt time.Time) (auth.DeviceToken, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	dt := auth.DeviceToken{ID: uuid.New(), Name: name, Scopes: slices.Clone(scopes), CreatedAt: createdAt}
	m.deviceTokens = append(m.deviceTokens, memDeviceToken{DeviceToken: dt, userID: userID, hash: string(tokenHash)})
	return cloneDeviceToken(dt), nil
}

func (m *MemStore) DeviceTokenUser(_ context.Context, tokenHash []byte) (auth.User, auth.DeviceToken, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, d := range m.deviceTokens {
		if d.hash == string(tokenHash) {
			return m.users[d.userID].User, cloneDeviceToken(d.DeviceToken), nil
		}
	}
	return auth.User{}, auth.DeviceToken{}, auth.ErrNotFound
}

func (m *MemStore) TouchDeviceToken(_ context.Context, id uuid.UUID, now time.Time) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	for i := range m.deviceTokens {
		if m.deviceTokens[i].ID == id {
			m.deviceTokens[i].LastUsedAt = &now
		}
	}
	return nil
}

func (m *MemStore) ListDeviceTokens(_ context.Context, userID uuid.UUID) ([]auth.DeviceToken, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := []auth.DeviceToken{}
	for _, d := range m.deviceTokens { // appended in creation order
		if d.userID == userID {
			out = append(out, cloneDeviceToken(d.DeviceToken))
		}
	}
	return out, nil
}

func (m *MemStore) DeleteDeviceToken(_ context.Context, userID, id uuid.UUID) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	for i, d := range m.deviceTokens {
		if d.ID == id && d.userID == userID {
			m.deviceTokens = slices.Delete(m.deviceTokens, i, i+1)
			return nil
		}
	}
	return auth.ErrNotFound
}

// DeviceTokenKeys exposes what the store holds, so tests can assert raw tokens are never stored.
func (m *MemStore) DeviceTokenKeys() [][]byte {
	m.mu.Lock()
	defer m.mu.Unlock()
	var keys [][]byte
	for _, d := range m.deviceTokens {
		keys = append(keys, []byte(d.hash))
	}
	return keys
}

// cloneDeviceToken copies the slice and pointer so callers cannot alter the stored row.
func cloneDeviceToken(d auth.DeviceToken) auth.DeviceToken {
	d.Scopes = slices.Clone(d.Scopes)
	if d.LastUsedAt != nil {
		t := *d.LastUsedAt
		d.LastUsedAt = &t
	}
	return d
}

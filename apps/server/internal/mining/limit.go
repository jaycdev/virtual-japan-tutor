package mining

import (
	"context"
	"sync"

	"github.com/google/uuid"
)

// MaxBackgroundTranslations is how many saved sentences are translated at once for one
// Learner. A Scanner session can save sentences faster than a provider answers; the rest
// wait their turn within the translation's timeout, as Read Aloud's clips do.
const MaxBackgroundTranslations = 2

// limiter allows MaxBackgroundTranslations holders per user at once; the others wait,
// respecting their context. A user's slot is dropped when nobody holds or awaits it.
type limiter struct {
	mu    sync.Mutex
	users map[uuid.UUID]*slot
}

type slot struct {
	tokens chan struct{}
	refs   int
}

func newLimiter() *limiter { return &limiter{users: map[uuid.UUID]*slot{}} }

func (l *limiter) acquire(ctx context.Context, userID uuid.UUID) (release func(), err error) {
	l.mu.Lock()
	sl := l.users[userID]
	if sl == nil {
		sl = &slot{tokens: make(chan struct{}, MaxBackgroundTranslations)}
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

// inflightKey names one translation under way: a sentence and the text being translated,
// so an edit that changes the text still gets its own.
type inflightKey struct {
	id   uuid.UUID
	text string
}

// inflight is the set of translations that are queued or running.
type inflight struct {
	mu   sync.Mutex
	keys map[inflightKey]struct{}
}

// begin reserves k; false when it is already reserved.
func (f *inflight) begin(k inflightKey) bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	if _, ok := f.keys[k]; ok {
		return false
	}
	if f.keys == nil {
		f.keys = map[inflightKey]struct{}{}
	}
	f.keys[k] = struct{}{}
	return true
}

func (f *inflight) end(k inflightKey) {
	f.mu.Lock()
	defer f.mu.Unlock()
	delete(f.keys, k)
}

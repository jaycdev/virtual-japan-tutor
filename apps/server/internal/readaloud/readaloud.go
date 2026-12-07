// Package readaloud makes and keeps the speech behind Read Aloud (GLOSSARY.md,
// ADR 0017). The server asks the Learner's `speech` AI Provider for one clip per sentence
// (and one for the Story Title) the first time it is played, and keeps it in Postgres under
// a hash of exactly what was sent, so the same input is never paid for twice.
package readaloud

import (
	"context"
	"crypto/sha256"
	"errors"

	"github.com/google/uuid"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/aiprovider"
)

// ErrNotFound is returned for an unknown Story or sentence, another user's Story, and a
// Story with no title to read.
var ErrNotFound = errors.New("readaloud: not found")

// ErrNotAssigned means no AI Provider is assigned to the `speech` task (Read Aloud is off
// until the Learner picks one). It is aiprovider.ErrNotAssigned, so errors.Is matches both.
var ErrNotAssigned = aiprovider.ErrNotAssigned

// Hash identifies a clip within its Story: the SHA-256 of the provider, model, voice and
// the exact text sent to the engine.
type Hash [sha256.Size]byte

// InputHash hashes everything that decides what a clip sounds like. Changing any of them,
// including a relink that changes the text, yields another hash and so a fresh clip; an
// old clip is never served for new input. The parts are length-prefixed so none can bleed
// into the next.
func InputHash(providerID uuid.UUID, model, voice, text string) Hash {
	h := sha256.New()
	h.Write(providerID[:])
	for _, part := range []string{model, voice, text} {
		n := len(part)
		h.Write([]byte{byte(n >> 24), byte(n >> 16), byte(n >> 8), byte(n)})
		h.Write([]byte(part))
	}
	var out Hash
	h.Sum(out[:0])
	return out
}

// Store keeps clips. Every method is scoped to userID: another user's Story is a miss on
// Get and ErrNotFound on Put. Clips are deleted with their Story.
type Store interface {
	// Get returns the clip kept for the Story under hash; false when there is none.
	Get(ctx context.Context, userID, storyID uuid.UUID, hash Hash) (audio []byte, found bool, err error)
	// Put keeps a clip. A clip already kept under the same hash stays as it is (two requests
	// can make the same clip at once); ErrNotFound if the Story is not the user's.
	Put(ctx context.Context, userID, storyID uuid.UUID, hash Hash, audio []byte) error
}

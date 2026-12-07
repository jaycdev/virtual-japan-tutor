package story

import (
	"context"
	"errors"
	"testing"

	"github.com/google/uuid"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/dbtest"
)

// The Read Aloud voice lives on the user row (migration 00017) and the clips table
// cascades from stories (00016): both need the real schema.
func TestPostgresSpeechVoiceDefaultsAndRoundTrips(t *testing.T) {
	pool := dbtest.New(t)
	ctx := context.Background()
	st := NewPostgresStore(pool)
	user := uuid.New()
	if _, err := pool.Exec(ctx, `INSERT INTO users (id, username, password_hash) VALUES ($1, 'alice', 'x')`, user); err != nil {
		t.Fatal(err)
	}

	if v, err := st.SpeechVoice(ctx, user); err != nil || v != DefaultSpeechVoice {
		t.Fatalf("default voice = %q, %v; want %q", v, err, DefaultSpeechVoice)
	}
	if err := st.SetSpeechVoice(ctx, user, "jf_alpha"); err != nil {
		t.Fatal(err)
	}
	if v, _ := st.SpeechVoice(ctx, user); v != "jf_alpha" {
		t.Fatalf("voice = %q after set", v)
	}
	if _, err := st.SpeechVoice(ctx, uuid.New()); !errors.Is(err, ErrNotFound) {
		t.Fatalf("unknown user: %v", err)
	}
	if err := st.SetSpeechVoice(ctx, uuid.New(), "x"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("set for unknown user: %v", err)
	}
}

// Deleting a Story from the library removes its Read Aloud clips with it.
func TestDeletingAStoryDeletesItsReadAloudClips(t *testing.T) {
	pool := dbtest.New(t)
	ctx := context.Background()
	st := NewPostgresStore(pool)
	user := uuid.New()
	if _, err := pool.Exec(ctx, `INSERT INTO users (id, username, password_hash) VALUES ($1, 'alice', 'x')`, user); err != nil {
		t.Fatal(err)
	}
	s := &Story{UserID: user, Genre: "diary", Prompt: "p", Text: "t", Validated: true, Attempts: 1,
		Sentences: []Sentence{{Pos: 0, JA: "ひま。", EN: "Free."}}}
	if err := st.Save(ctx, s); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO read_aloud_clips (story_id, user_id, input_hash, audio) VALUES ($1, $2, decode(repeat('ab', 32), 'hex'), '\x01')`, s.ID, user); err != nil {
		t.Fatal(err)
	}

	if err := st.Delete(ctx, s.ID, user); err != nil {
		t.Fatal(err)
	}
	var n int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM read_aloud_clips`).Scan(&n); err != nil || n != 0 {
		t.Fatalf("clips left after deleting the Story: %d, %v", n, err)
	}
}

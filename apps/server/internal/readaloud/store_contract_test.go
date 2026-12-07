package readaloud_test

import (
	"bytes"
	"context"
	"errors"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/dbtest"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/readaloud"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/readaloud/readaloudtest"
)

// fixtures lets one contract run against a store whose Stories must exist (Postgres) and
// one that needs no Story at all (the in-memory fake).
type fixtures struct {
	user  func(name string) uuid.UUID
	story func(user uuid.UUID) uuid.UUID
}

// The same behavioural contract runs against the in-memory fake and the Postgres store.
func TestMemStoreContract(t *testing.T) {
	storeContract(t, func(*testing.T) (readaloud.Store, fixtures) {
		return readaloudtest.NewMemStore(), fixtures{
			user:  func(string) uuid.UUID { return uuid.New() },
			story: func(uuid.UUID) uuid.UUID { return uuid.New() },
		}
	})
}

func TestPostgresStoreContract(t *testing.T) {
	storeContract(t, func(t *testing.T) (readaloud.Store, fixtures) {
		pool := dbtest.New(t)
		return readaloud.NewPostgresStore(pool), fixtures{
			user:  func(name string) uuid.UUID { return insertUser(t, pool, name) },
			story: func(user uuid.UUID) uuid.UUID { return insertStory(t, pool, user) },
		}
	})
}

func insertUser(t *testing.T, pool *pgxpool.Pool, name string) uuid.UUID {
	t.Helper()
	var id uuid.UUID
	if err := pool.QueryRow(context.Background(),
		`INSERT INTO users (username, password_hash) VALUES ($1, 'x') RETURNING id`, name).Scan(&id); err != nil {
		t.Fatal(err)
	}
	return id
}

func insertStory(t *testing.T, pool *pgxpool.Pool, user uuid.UUID) uuid.UUID {
	t.Helper()
	id := uuid.New()
	if _, err := pool.Exec(context.Background(), `
		INSERT INTO stories (id, user_id, genre, prompt, text, content_words, known_words, focus_hit, validated)
		VALUES ($1, $2, 'travel', 'p', 't', 0, 0, 0, true)`, id, user); err != nil {
		t.Fatal(err)
	}
	return id
}

func hashOf(s string) readaloud.Hash { return readaloud.InputHash(uuid.Nil, "m", "alloy", s) }

func storeContract(t *testing.T, newStore func(*testing.T) (readaloud.Store, fixtures)) {
	ctx := context.Background()

	t.Run("a clip comes back under the hash it was kept with, and only that one", func(t *testing.T) {
		s, f := newStore(t)
		u := f.user("alice")
		st := f.story(u)
		if _, ok, err := s.Get(ctx, u, st, hashOf("a")); err != nil || ok {
			t.Fatalf("Get before Put = %v, %v; want a miss", ok, err)
		}
		if err := s.Put(ctx, u, st, hashOf("a"), []byte("clip-a")); err != nil {
			t.Fatal(err)
		}
		got, ok, err := s.Get(ctx, u, st, hashOf("a"))
		if err != nil || !ok || !bytes.Equal(got, []byte("clip-a")) {
			t.Fatalf("Get = %q, %v, %v", got, ok, err)
		}
		if _, ok, _ := s.Get(ctx, u, st, hashOf("b")); ok {
			t.Fatal("a different input hash must miss")
		}
		if err := s.Put(ctx, u, st, hashOf("b"), []byte("clip-b")); err != nil {
			t.Fatal(err)
		}
		if got, _, _ := s.Get(ctx, u, st, hashOf("a")); !bytes.Equal(got, []byte("clip-a")) {
			t.Fatalf("clip a = %q after keeping b", got)
		}
	})

	t.Run("the same hash on another Story is a separate clip", func(t *testing.T) {
		s, f := newStore(t)
		u := f.user("alice")
		one, two := f.story(u), f.story(u)
		_ = s.Put(ctx, u, one, hashOf("a"), []byte("one"))
		if _, ok, _ := s.Get(ctx, u, two, hashOf("a")); ok {
			t.Fatal("a clip leaked to another Story")
		}
	})

	t.Run("keeping the same hash twice keeps the first clip", func(t *testing.T) {
		s, f := newStore(t)
		u := f.user("alice")
		st := f.story(u)
		_ = s.Put(ctx, u, st, hashOf("a"), []byte("first"))
		if err := s.Put(ctx, u, st, hashOf("a"), []byte("second")); err != nil {
			t.Fatalf("second Put = %v, want no error (two requests can race)", err)
		}
		if got, _, _ := s.Get(ctx, u, st, hashOf("a")); !bytes.Equal(got, []byte("first")) {
			t.Fatalf("clip = %q, want the first", got)
		}
	})

	t.Run("another user cannot read a clip", func(t *testing.T) {
		s, f := newStore(t)
		alice, bob := f.user("alice"), f.user("bob")
		st := f.story(alice)
		_ = s.Put(ctx, alice, st, hashOf("a"), []byte("clip-a"))
		if _, ok, err := s.Get(ctx, bob, st, hashOf("a")); err != nil || ok {
			t.Fatalf("bob Get = %v, %v; want a miss", ok, err)
		}
	})
}

// Only Postgres knows about Stories: the foreign key and the cascade.
func TestPostgresStoreKeepsClipsForTheOwnersStoriesOnly(t *testing.T) {
	ctx := context.Background()
	pool := dbtest.New(t)
	s := readaloud.NewPostgresStore(pool)
	alice, bob := insertUser(t, pool, "alice"), insertUser(t, pool, "bob")
	st := insertStory(t, pool, alice)

	if err := s.Put(ctx, bob, st, hashOf("a"), []byte("x")); !errors.Is(err, readaloud.ErrNotFound) {
		t.Fatalf("Put on another user's Story = %v, want ErrNotFound", err)
	}
	if err := s.Put(ctx, alice, uuid.New(), hashOf("a"), []byte("x")); !errors.Is(err, readaloud.ErrNotFound) {
		t.Fatalf("Put on a missing Story = %v, want ErrNotFound", err)
	}
	var n int
	_ = pool.QueryRow(ctx, `SELECT count(*) FROM read_aloud_clips`).Scan(&n)
	if n != 0 {
		t.Fatalf("%d clips kept for Stories that are not the caller's", n)
	}
}

func TestPostgresClipsAreDeletedWithTheirStory(t *testing.T) {
	ctx := context.Background()
	pool := dbtest.New(t)
	s := readaloud.NewPostgresStore(pool)
	alice := insertUser(t, pool, "alice")
	gone, kept := insertStory(t, pool, alice), insertStory(t, pool, alice)
	_ = s.Put(ctx, alice, gone, hashOf("a"), []byte("x"))
	_ = s.Put(ctx, alice, kept, hashOf("a"), []byte("y"))

	if _, err := pool.Exec(ctx, `DELETE FROM stories WHERE id = $1`, gone); err != nil {
		t.Fatal(err)
	}
	if _, ok, _ := s.Get(ctx, alice, gone, hashOf("a")); ok {
		t.Fatal("the clip outlived its Story")
	}
	if _, ok, _ := s.Get(ctx, alice, kept, hashOf("a")); !ok {
		t.Fatal("deleting one Story removed another Story's clip")
	}
}

package mining_test

import (
	"bytes"
	"context"
	"errors"
	"slices"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/dbtest"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/mining"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/mining/miningtest"
)

// The same behavioural contract runs against the in-memory fake and the Postgres store.
func TestMemStoreContract(t *testing.T) {
	storeContract(t, func(*testing.T) (mining.Store, func(string) uuid.UUID) {
		return miningtest.NewMemStore(), func(string) uuid.UUID { return uuid.New() }
	})
}

func TestPostgresStoreContract(t *testing.T) {
	storeContract(t, func(t *testing.T) (mining.Store, func(string) uuid.UUID) {
		pool := dbtest.New(t)
		return mining.NewPostgresStore(pool), func(name string) uuid.UUID { return insertUser(t, pool, name) }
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

func newSentence(text, source string, targets ...mining.Target) mining.NewSentence {
	return mining.NewSentence{Text: text, NormalisedText: mining.Normalise(text), Source: source, Targets: targets}
}

func word(entSeq int64, spelling string) mining.Target {
	return mining.Target{EntSeq: entSeq, Spelling: spelling}
}

func entSeqs(s mining.Sentence) []int64 {
	var out []int64
	for _, t := range s.Targets {
		out = append(out, t.EntSeq)
	}
	return out
}

// must returns v, or fails the test (by panicking, which the test runner reports) on err.
func must[T any](v T, err error) T {
	if err != nil {
		panic(err)
	}
	return v
}

func noErr(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

// pause keeps two sentences from sharing a creation time, so "newest first" is testable.
func pause() { time.Sleep(3 * time.Millisecond) }

func storeContract(t *testing.T, newStore func(*testing.T) (mining.Store, func(string) uuid.UUID)) {
	ctx := context.Background()

	t.Run("a created sentence comes back with its Target Words in the order they were picked", func(t *testing.T) {
		s, user := newStore(t)
		alice := user("alice")
		got := must(s.Create(ctx, alice, newSentence("この頃は暑い。", "Persona 5", word(3, "頃"), word(1, "暑い"), word(2, "この"))))
		if got.ID == uuid.Nil || got.Text != "この頃は暑い。" || got.Source != "Persona 5" {
			t.Fatalf("created = %+v", got)
		}
		if !slices.Equal(entSeqs(got), []int64{3, 1, 2}) || got.Targets[0].Spelling != "頃" {
			t.Errorf("targets = %+v, want the order they were given in", got.Targets)
		}
		if got.Translation != "" || got.HasSnapshot || got.HasVoiceClip || got.CreatedAt.IsZero() || got.UpdatedAt.IsZero() {
			t.Errorf("created = %+v, want no translation or media, and its times set", got)
		}
		again, found, err := s.Get(ctx, alice, got.ID)
		if err != nil || !found || again.Text != got.Text || !slices.Equal(entSeqs(again), []int64{3, 1, 2}) {
			t.Fatalf("Get = %+v, %v, %v", again, found, err)
		}
		if _, found, _ := s.Get(ctx, alice, uuid.New()); found {
			t.Error("Get found a sentence that does not exist")
		}
	})

	t.Run("a sentence needs at least one Target Word", func(t *testing.T) {
		s, user := newStore(t)
		alice := user("alice")
		if _, err := s.Create(ctx, alice, newSentence("あ", "")); !errors.Is(err, mining.ErrNoTargets) {
			t.Fatalf("Create without a Target Word = %v, want ErrNoTargets", err)
		}
		if _, total, _ := s.List(ctx, alice, mining.ListFilter{Limit: 10}); total != 0 {
			t.Fatalf("%d sentences kept after the refusal", total)
		}
	})

	t.Run("setting the Target Words to none deletes the sentence and its media", func(t *testing.T) {
		s, user := newStore(t)
		alice := user("alice")
		in := newSentence("あ", "", word(1, "あ"))
		in.Snapshot, in.VoiceClip = []byte("webp"), []byte("opus")
		made := must(s.Create(ctx, alice, in))
		none := []mining.Target{}
		if _, deleted, err := s.Edit(ctx, alice, made.ID, mining.Edit{Targets: &none}); err != nil || !deleted {
			t.Fatalf("Edit with no Target Words = deleted %v, %v", deleted, err)
		}
		if _, found, _ := s.Get(ctx, alice, made.ID); found {
			t.Error("the sentence survived losing its last Target Word")
		}
		if _, ok, _ := s.Snapshot(ctx, alice, made.ID); ok {
			t.Error("the Snapshot survived its sentence")
		}
		if _, ok, _ := s.VoiceClip(ctx, alice, made.ID); ok {
			t.Error("the Voice Clip survived its sentence")
		}
	})

	t.Run("a duplicate is the same normalised text with the same Source", func(t *testing.T) {
		s, user := newStore(t)
		alice, bob := user("alice"), user("bob")
		first := must(s.Create(ctx, alice, newSentence("この頃は暑い。", "Persona 5", word(1, "暑い"))))

		spaced := newSentence("この頃は 暑い。\n", "Persona 5", word(2, "頃"))
		if _, err := s.Create(ctx, alice, spaced); !errors.Is(err, mining.ErrDuplicate) {
			t.Fatalf("Create of the same text with other spacing = %v, want ErrDuplicate", err)
		}
		found, ok, err := s.FindDuplicate(ctx, alice, spaced.NormalisedText, "Persona 5")
		if err != nil || !ok || found.ID != first.ID {
			t.Fatalf("FindDuplicate = %+v, %v, %v, want the first sentence", found, ok, err)
		}
		if _, ok, _ := s.FindDuplicate(ctx, alice, spaced.NormalisedText, "Another game"); ok {
			t.Error("the same text from another Source is not a duplicate")
		}
		if _, err := s.Create(ctx, alice, newSentence("この頃は暑い。", "Another game", word(1, "暑い"))); err != nil {
			t.Errorf("the same text from another Source = %v, want it kept", err)
		}
		if _, err := s.Create(ctx, alice, newSentence("この頃は暑い。", "", word(1, "暑い"))); err != nil {
			t.Errorf("the same text with no Source = %v, want it kept", err)
		}
		if _, ok, _ := s.FindDuplicate(ctx, bob, spaced.NormalisedText, "Persona 5"); ok {
			t.Error("another user's sentence is not a duplicate")
		}
		if _, err := s.Create(ctx, bob, newSentence("この頃は暑い。", "Persona 5", word(1, "暑い"))); err != nil {
			t.Errorf("another user mining the same text = %v, want it kept", err)
		}
	})

	t.Run("normalising folds width and drops spacing", func(t *testing.T) {
		if got, want := mining.Normalise("ＡＢＣ　１２３ ｶﾀｶﾅ\n"), "ABC123カタカナ"; got != want {
			t.Errorf("Normalise = %q, want %q", got, want)
		}
	})

	t.Run("media are kept as bytes and served by their own calls", func(t *testing.T) {
		s, user := newStore(t)
		alice := user("alice")
		bare := must(s.Create(ctx, alice, newSentence("one", "", word(1, "a"))))
		if _, ok, err := s.Snapshot(ctx, alice, bare.ID); err != nil || ok {
			t.Fatalf("Snapshot of a sentence without one = %v, %v", ok, err)
		}
		in := newSentence("two", "", word(1, "a"))
		in.Snapshot, in.VoiceClip = []byte{0, 1, 2, 255}, []byte("opus")
		with := must(s.Create(ctx, alice, in))
		if !with.HasSnapshot || !with.HasVoiceClip {
			t.Fatalf("created = %+v, want both media", with)
		}
		if got, ok, _ := s.Snapshot(ctx, alice, with.ID); !ok || !bytes.Equal(got, []byte{0, 1, 2, 255}) {
			t.Errorf("Snapshot = %v, %v", got, ok)
		}
		if got, ok, _ := s.VoiceClip(ctx, alice, with.ID); !ok || !bytes.Equal(got, []byte("opus")) {
			t.Errorf("VoiceClip = %q, %v", got, ok)
		}
	})

	t.Run("merging adds Target Words and replaces only the media it is given", func(t *testing.T) {
		s, user := newStore(t)
		alice := user("alice")
		in := newSentence("この頃は暑い。", "", word(1, "暑い"), word(2, "頃"))
		in.Snapshot, in.VoiceClip = []byte("old-image"), []byte("old-audio")
		made := must(s.Create(ctx, alice, in))

		got := must(s.Merge(ctx, alice, made.ID, mining.Merge{Targets: []mining.Target{word(2, "ごろ"), word(3, "この")}, Snapshot: []byte("new-image")}))
		if !slices.Equal(entSeqs(got), []int64{1, 2, 3}) {
			t.Errorf("targets = %v, want the new word added", entSeqs(got))
		}
		if got.Targets[1].Spelling != "頃" {
			t.Errorf("a Target Word already there is %q, want it kept as it was", got.Targets[1].Spelling)
		}
		if image, _, _ := s.Snapshot(ctx, alice, made.ID); string(image) != "new-image" {
			t.Errorf("Snapshot = %q, want the new one", image)
		}
		if audio, _, _ := s.VoiceClip(ctx, alice, made.ID); string(audio) != "old-audio" {
			t.Errorf("Voice Clip = %q, want the old one kept", audio)
		}
		if got.UpdatedAt.Before(made.UpdatedAt) {
			t.Errorf("updated at went backwards")
		}
		if _, err := s.Merge(ctx, alice, uuid.New(), mining.Merge{}); !errors.Is(err, mining.ErrNotFound) {
			t.Errorf("Merge into a missing sentence = %v, want ErrNotFound", err)
		}
	})

	t.Run("a merge that would pass fifty Target Words changes nothing", func(t *testing.T) {
		s, user := newStore(t)
		alice := user("alice")
		var full []mining.Target
		for i := int64(1); i <= mining.MaxTargets; i++ {
			full = append(full, word(i, "w"))
		}
		made := must(s.Create(ctx, alice, newSentence("あ", "", full...)))
		_, err := s.Merge(ctx, alice, made.ID, mining.Merge{Targets: []mining.Target{word(1, "w"), word(51, "w")}, Snapshot: []byte("image")})
		if !errors.Is(err, mining.ErrTooManyTargets) {
			t.Fatalf("Merge = %v, want ErrTooManyTargets", err)
		}
		got, _, _ := s.Get(ctx, alice, made.ID)
		if len(got.Targets) != mining.MaxTargets || got.HasSnapshot {
			t.Errorf("sentence = %d Target Words, Snapshot %v, want it unchanged", len(got.Targets), got.HasSnapshot)
		}
		if _, err := s.Merge(ctx, alice, made.ID, mining.Merge{Targets: full}); err != nil {
			t.Errorf("merging the words it already has = %v, want it accepted", err)
		}
	})

	t.Run("lists newest first in pages, with the total", func(t *testing.T) {
		s, user := newStore(t)
		alice := user("alice")
		var ids []uuid.UUID
		for _, text := range []string{"one", "two", "three"} {
			ids = append(ids, must(s.Create(ctx, alice, newSentence(text, "", word(1, "a")))).ID)
			pause()
		}
		page, total, err := s.List(ctx, alice, mining.ListFilter{Limit: 2})
		if err != nil || total != 3 || len(page) != 2 || page[0].ID != ids[2] || page[1].ID != ids[1] {
			t.Fatalf("first page = %d of %d, %v", len(page), total, err)
		}
		page, total, _ = s.List(ctx, alice, mining.ListFilter{Limit: 2, Offset: 2})
		if total != 3 || len(page) != 1 || page[0].ID != ids[0] {
			t.Fatalf("second page = %d of %d", len(page), total)
		}
		page, total, _ = s.List(ctx, alice, mining.ListFilter{Limit: 2, Offset: 9})
		if total != 3 || len(page) != 0 {
			t.Fatalf("a page past the end = %d of %d", len(page), total)
		}
	})

	t.Run("lists the sentences of a word and of a Source", func(t *testing.T) {
		s, user := newStore(t)
		alice := user("alice")
		a := must(s.Create(ctx, alice, newSentence("a", "Game", word(1, "x"), word(2, "y"))))
		pause()
		b := must(s.Create(ctx, alice, newSentence("b", "Show", word(2, "y"))))
		pause()
		c := must(s.Create(ctx, alice, newSentence("c", "", word(3, "z"))))

		two := int64(2)
		got, total, _ := s.List(ctx, alice, mining.ListFilter{EntSeq: &two, Limit: 10})
		if total != 2 || len(got) != 2 || got[0].ID != b.ID || got[1].ID != a.ID {
			t.Errorf("sentences with word 2 = %d of %d, want b then a", len(got), total)
		}
		if len(got[1].Targets) != 2 {
			t.Errorf("filtering by a word still returns all its Target Words, got %+v", got[1].Targets)
		}
		game, none := "Game", ""
		got, total, _ = s.List(ctx, alice, mining.ListFilter{Source: &game, Limit: 10})
		if total != 1 || got[0].ID != a.ID {
			t.Errorf("sentences from Game = %d of %d", len(got), total)
		}
		got, total, _ = s.List(ctx, alice, mining.ListFilter{Source: &none, Limit: 10})
		if total != 1 || got[0].ID != c.ID {
			t.Errorf("sentences with no Source = %d of %d", len(got), total)
		}
		got, total, _ = s.List(ctx, alice, mining.ListFilter{EntSeq: &two, Source: &game, Limit: 10})
		if total != 1 || got[0].ID != a.ID {
			t.Errorf("both filters = %d of %d", len(got), total)
		}
	})

	t.Run("counts the distinct Sources, most used first", func(t *testing.T) {
		s, user := newStore(t)
		alice, bob := user("alice"), user("bob")
		for i, src := range []string{"Show", "Game", "Game", "", "Game", "Show"} {
			must(s.Create(ctx, alice, newSentence(string(rune('a'+i)), src, word(1, "x"))))
		}
		must(s.Create(ctx, bob, newSentence("q", "Bob's", word(1, "x"))))
		got, err := s.Sources(ctx, alice)
		want := []mining.SourceCount{{Source: "Game", Count: 3}, {Source: "Show", Count: 2}, {Source: "", Count: 1}}
		if err != nil || !slices.Equal(got, want) {
			t.Fatalf("Sources = %v, %v, want %v", got, err, want)
		}
	})

	t.Run("editing the text clears the translation and moves the duplicate check with it", func(t *testing.T) {
		s, user := newStore(t)
		alice := user("alice")
		made := must(s.Create(ctx, alice, newSentence("おはよう", "S", word(1, "x"))))
		other := must(s.Create(ctx, alice, newSentence("こんにちは", "S", word(1, "x"))))
		noErr(t, s.SetTranslation(ctx, alice, made.ID, "おはよう", "Good morning"))
		if got, _, _ := s.Get(ctx, alice, made.ID); got.Translation != "Good morning" {
			t.Fatalf("translation = %q", got.Translation)
		}

		text := "おはようございます"
		got, deleted, err := s.Edit(ctx, alice, made.ID, mining.Edit{Text: &text, NormalisedText: mining.Normalise(text)})
		if err != nil || deleted || got.Text != text || got.Translation != "" {
			t.Fatalf("Edit text = %+v, %v, %v, want the new text and no translation", got, deleted, err)
		}
		clash := "こんにちは"
		if _, _, err := s.Edit(ctx, alice, made.ID, mining.Edit{Text: &clash, NormalisedText: mining.Normalise(clash)}); !errors.Is(err, mining.ErrDuplicate) {
			t.Errorf("Edit into another sentence's text = %v, want ErrDuplicate", err)
		}
		src := "Other"
		if _, _, err := s.Edit(ctx, alice, made.ID, mining.Edit{Source: &src}); err != nil {
			t.Errorf("Edit Source = %v", err)
		}
		if _, _, err := s.Edit(ctx, alice, other.ID, mining.Edit{Text: &text, NormalisedText: mining.Normalise(text)}); err != nil {
			t.Errorf("the same text in another Source is not a duplicate: %v", err)
		}
		again, _, _ := s.Edit(ctx, alice, made.ID, mining.Edit{Text: &text, NormalisedText: mining.Normalise(text)})
		if again.Text != text {
			t.Errorf("an edit that changes nothing = %+v", again)
		}
		if _, _, err := s.Edit(ctx, alice, uuid.New(), mining.Edit{Source: &src}); !errors.Is(err, mining.ErrNotFound) {
			t.Errorf("Edit of a missing sentence = %v, want ErrNotFound", err)
		}
	})

	t.Run("editing the Target Words replaces them in the order given", func(t *testing.T) {
		s, user := newStore(t)
		alice := user("alice")
		made := must(s.Create(ctx, alice, newSentence("あ", "", word(1, "a"), word(2, "b"))))
		targets := []mining.Target{word(3, "c"), word(1, "A")}
		got, deleted, err := s.Edit(ctx, alice, made.ID, mining.Edit{Targets: &targets})
		if err != nil || deleted || !slices.Equal(entSeqs(got), []int64{3, 1}) || got.Targets[1].Spelling != "A" {
			t.Fatalf("Edit targets = %+v, %v, %v", got, deleted, err)
		}
	})

	t.Run("a translation is kept only for the text it translated", func(t *testing.T) {
		s, user := newStore(t)
		alice := user("alice")
		made := must(s.Create(ctx, alice, newSentence("before", "", word(1, "a"))))
		text := "after"
		_, _, err := s.Edit(ctx, alice, made.ID, mining.Edit{Text: &text, NormalisedText: "after"})
		noErr(t, err)
		if err := s.SetTranslation(ctx, alice, made.ID, "before", "stale"); err != nil {
			t.Fatalf("SetTranslation of an old text = %v, want no error", err)
		}
		if got, _, _ := s.Get(ctx, alice, made.ID); got.Translation != "" {
			t.Errorf("translation = %q, want the stale one dropped", got.Translation)
		}
		if err := s.SetTranslation(ctx, alice, uuid.New(), "x", "y"); err != nil {
			t.Errorf("SetTranslation of a missing sentence = %v, want no error", err)
		}
	})

	t.Run("deleting removes the sentence and everything with it", func(t *testing.T) {
		s, user := newStore(t)
		alice := user("alice")
		in := newSentence("あ", "", word(1, "a"))
		in.Snapshot, in.VoiceClip = []byte("i"), []byte("a")
		made := must(s.Create(ctx, alice, in))
		if ok, err := s.Delete(ctx, alice, made.ID); err != nil || !ok {
			t.Fatalf("Delete = %v, %v", ok, err)
		}
		if _, found, _ := s.Get(ctx, alice, made.ID); found {
			t.Error("the sentence survived")
		}
		one := int64(1)
		if _, total, _ := s.List(ctx, alice, mining.ListFilter{EntSeq: &one, Limit: 10}); total != 0 {
			t.Error("its Target Word still lists it")
		}
		if _, ok, _ := s.Snapshot(ctx, alice, made.ID); ok {
			t.Error("the Snapshot survived")
		}
		if ok, _ := s.Delete(ctx, alice, made.ID); ok {
			t.Error("Delete of a deleted sentence reported it deleted")
		}
	})

	t.Run("a user sees only their own sentences", func(t *testing.T) {
		s, user := newStore(t)
		alice, bob := user("alice"), user("bob")
		in := newSentence("あ", "S", word(1, "a"))
		in.Snapshot, in.VoiceClip = []byte("i"), []byte("a")
		made := must(s.Create(ctx, alice, in))

		if _, found, _ := s.Get(ctx, bob, made.ID); found {
			t.Error("bob can Get alice's sentence")
		}
		if _, ok, _ := s.Snapshot(ctx, bob, made.ID); ok {
			t.Error("bob can read alice's Snapshot")
		}
		if _, ok, _ := s.VoiceClip(ctx, bob, made.ID); ok {
			t.Error("bob can read alice's Voice Clip")
		}
		one := int64(1)
		if got, total, _ := s.List(ctx, bob, mining.ListFilter{EntSeq: &one, Limit: 10}); total != 0 || len(got) != 0 {
			t.Error("bob can list alice's sentences")
		}
		if src, _ := s.Sources(ctx, bob); len(src) != 0 {
			t.Errorf("bob sees Sources %v", src)
		}
		if _, err := s.Merge(ctx, bob, made.ID, mining.Merge{Targets: []mining.Target{word(9, "z")}}); !errors.Is(err, mining.ErrNotFound) {
			t.Errorf("bob Merge = %v, want ErrNotFound", err)
		}
		name := "x"
		if _, _, err := s.Edit(ctx, bob, made.ID, mining.Edit{Source: &name}); !errors.Is(err, mining.ErrNotFound) {
			t.Errorf("bob Edit = %v, want ErrNotFound", err)
		}
		none := []mining.Target{}
		if _, _, err := s.Edit(ctx, bob, made.ID, mining.Edit{Targets: &none}); !errors.Is(err, mining.ErrNotFound) {
			t.Errorf("bob deleting through Edit = %v, want ErrNotFound", err)
		}
		_ = s.SetTranslation(ctx, bob, made.ID, "あ", "hijack")
		if ok, _ := s.Delete(ctx, bob, made.ID); ok {
			t.Error("bob can delete alice's sentence")
		}
		got, found, _ := s.Get(ctx, alice, made.ID)
		if !found || got.Translation != "" || len(got.Targets) != 1 || got.Source != "S" {
			t.Errorf("alice's sentence after bob's attempts = %+v, %v", got, found)
		}
	})
}

// Only Postgres has tables: the cascade and the Target Word rule are the database's own.
func TestPostgresDeletingAUserDeletesTheirMinedSentencesAndMedia(t *testing.T) {
	ctx := context.Background()
	pool := dbtest.New(t)
	s := mining.NewPostgresStore(pool)
	alice, bob := insertUser(t, pool, "alice"), insertUser(t, pool, "bob")
	in := newSentence("あ", "", word(1, "a"))
	in.Snapshot, in.VoiceClip = []byte("i"), []byte("a")
	if _, err := s.Create(ctx, alice, in); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Create(ctx, bob, in); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `DELETE FROM users WHERE id = $1`, alice); err != nil {
		t.Fatal(err)
	}
	for _, table := range []string{"mined_sentences", "mined_sentence_targets", "mined_sentence_snapshots", "mined_sentence_voice_clips"} {
		var n int
		if err := pool.QueryRow(ctx, `SELECT count(*) FROM `+table).Scan(&n); err != nil {
			t.Fatal(err)
		}
		if n != 1 {
			t.Errorf("%s has %d rows after deleting alice, want only bob's 1", table, n)
		}
	}
}

func TestPostgresRefusesATargetWordRuleViolationEvenFromRawSQL(t *testing.T) {
	ctx := context.Background()
	pool := dbtest.New(t)
	s := mining.NewPostgresStore(pool)
	alice := insertUser(t, pool, "alice")
	made, err := s.Create(ctx, alice, newSentence("あ", "", word(1, "a")))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `DELETE FROM mined_sentence_targets WHERE sentence_id = $1`, made.ID); err == nil {
		t.Error("the last Target Word was deleted, leaving a Mined Sentence without one")
	}
	if _, err := pool.Exec(ctx,
		`INSERT INTO mined_sentences (user_id, text, normalised_text) VALUES ($1, 'い', 'い')`, alice); err == nil {
		t.Error("a Mined Sentence was inserted without a Target Word")
	}
	if _, found, _ := s.Get(ctx, alice, made.ID); !found {
		t.Error("the sentence is gone after the refused delete")
	}
}

func TestPostgresRefusesMovingTheLastTargetWordToAnotherSentence(t *testing.T) {
	ctx := context.Background()
	pool := dbtest.New(t)
	s := mining.NewPostgresStore(pool)
	alice := insertUser(t, pool, "alice")
	one := must(s.Create(ctx, alice, newSentence("あ", "", word(1, "a"))))
	two := must(s.Create(ctx, alice, newSentence("い", "", word(2, "b"))))
	if _, err := pool.Exec(ctx, `UPDATE mined_sentence_targets SET sentence_id = $2 WHERE sentence_id = $1`, one.ID, two.ID); err == nil {
		t.Error("the only Target Word of a sentence was moved to another, leaving it without one")
	}
	if got, _, _ := s.Get(ctx, alice, one.ID); len(got.Targets) != 1 {
		t.Errorf("the sentence has %d Target Words after the refused move, want 1", len(got.Targets))
	}
}

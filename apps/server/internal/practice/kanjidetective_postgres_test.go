package practice_test

import (
	"context"
	"errors"
	"reflect"
	"slices"
	"testing"

	"github.com/google/uuid"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/dbtest"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/mastery"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/practice"
)

// Kanji Detective selection over the real reference-data and Known Item tables.
func TestKanjiDetectiveAgainstPostgres(t *testing.T) {
	pool := dbtest.New(t)
	ctx := context.Background()
	user := uuid.New()
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql, args...); err != nil {
			t.Fatalf("seed: %v", err)
		}
	}
	exec(`INSERT INTO users (id, username, password_hash) VALUES ($1, 'detective', 'x')`, user)

	// word seeds one dictionary entry with a kanji form ("" for none).
	word := func(entSeq int, level, written, reading string, glosses ...string) {
		t.Helper()
		exec(`INSERT INTO jmdict_entries (ent_seq, is_common) VALUES ($1, true)`, entSeq)
		if written != "" {
			exec(`INSERT INTO jmdict_kanji_forms (ent_seq, ord, text) VALUES ($1, 1, $2)`, entSeq, written)
		}
		exec(`INSERT INTO jmdict_readings (ent_seq, ord, text) VALUES ($1, 1, $2)`, entSeq, reading)
		exec(`INSERT INTO jmdict_senses (ent_seq, ord, glosses) VALUES ($1, 1, $2)`, entSeq, glosses)
		exec(`INSERT INTO jlpt_vocab_entries (jlpt_level, written, reading) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, level, written, reading)
		exec(`INSERT INTO jlpt_vocab_links (jlpt_level, written, reading, ent_seq) VALUES ($1, $2, $3, $4)`, level, written, reading, entSeq)
	}
	word(1, "N3", "学校", "がっこう", "school", "schoolhouse")
	word(2, "N3", "校長", "こうちょう", "principal") // Known below
	word(3, "N3", "学長", "がくちょう", "university president")
	word(4, "N2", "長校", "ちょうこう", "not N3")
	word(5, "N3", "山校", "やまこう", "mountain school") // needs an N5 kanji
	word(6, "N3", "学究", "がっきゅう", "scholar")        // 究 is unknown
	word(7, "N3", "", "ねこ", "cat")
	word(8, "N3", "", "いぬ", "dog")
	word(9, "N3", "", "とり", "bird")
	// Readings that must not be accepted for 学校.
	exec(`INSERT INTO jmdict_readings (ent_seq, ord, text, info) VALUES (1, 2, 'がくこう', '{ok}')`)
	exec(`INSERT INTO jmdict_readings (ent_seq, ord, text, restrict_to) VALUES (1, 3, 'まなびや', '{学舎}')`)
	exec(`INSERT INTO jmdict_readings (ent_seq, ord, text, no_kanji) VALUES (1, 4, 'スクール', true)`)
	exec(`INSERT INTO kanji (literal) VALUES ('学'), ('校'), ('長')`)
	exec(`INSERT INTO jlpt_kanji (literal, jlpt_level) VALUES ('山', 'N5'), ('究', 'N3')`)

	known := func(kind, id, literal string, entSeq any) {
		exec(`INSERT INTO marumori_known_items (user_id, kind, marumori_id, srs_level, first_synced_at, last_seen_at, kanji_literal, jmdict_ent_seq)
			VALUES ($1, $2, $3, 3, '2026-01-01', '2026-02-01', NULLIF($4, ''), $5)`, user, kind, id, literal, entSeq)
	}

	focus := mastery.NewService(mastery.NewPostgresStore(pool), mastery.DefaultOptions())
	svc := practice.NewService(focus, practice.NewPostgresContent(pool), practice.NewMemStore(0),
		practice.NewPostgresResults(pool), practice.Options{})
	start := func(seed int64) (*practice.Session, error) {
		id, err := svc.Start(ctx, user, practice.ModeKanjiDetective, seed)
		if err != nil {
			return nil, err
		}
		return svc.GetSession(ctx, user, id)
	}

	if _, err := start(1); !errors.Is(err, practice.ErrNoKanjiWords) {
		t.Fatalf("with no Known kanji: err = %v, want ErrNoKanjiWords", err)
	}

	for i, literal := range []string{"学", "校", "長"} {
		known("kanji", "Kanji/"+string(rune('1'+i)), literal, nil)
	}
	known("vocabulary", "Vocab/1", "", 2)

	sess, err := start(7)
	if err != nil {
		t.Fatal(err)
	}
	if got, want := prompts(sess), []string{"学校", "学長", "山校"}; !slices.Equal(got, sorted(want)) {
		t.Fatalf("run = %v, want %v", got, sorted(want))
	}
	for _, ex := range sess.Exercises {
		if ex.Prompt != "学校" {
			continue
		}
		if !reflect.DeepEqual(ex.Detective.Accept, []string{"がっこう"}) || ex.Detective.Meaning != "school" || len(ex.Options) != 4 {
			t.Errorf("学校 = %+v %+v", ex.Detective, ex.Options)
		}
		for _, o := range ex.Options {
			if o.Text == "schoolhouse" {
				t.Errorf("a gloss of the word itself is a distractor: %+v", ex.Options)
			}
		}
	}
	again, err := start(7)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(sess.Exercises, again.Exercises) {
		t.Error("the same seed built a different run")
	}
}

func sorted(s []string) []string {
	slices.Sort(s)
	return s
}

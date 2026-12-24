package practice_test

import (
	"context"
	"slices"
	"testing"

	"github.com/google/uuid"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/dbtest"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/mastery"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/mining"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/practice"
)

// Mined Sentence Recall over the real Mined Sentence and dictionary tables.
func TestMinedRecallAgainstPostgres(t *testing.T) {
	pool := dbtest.New(t)
	ctx := context.Background()
	user, other := uuid.New(), uuid.New()
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql, args...); err != nil {
			t.Fatalf("seed: %v", err)
		}
	}
	for _, u := range []uuid.UUID{user, other} {
		exec(`INSERT INTO users (id, username, password_hash) VALUES ($1, $2, 'x')`, u, u.String())
	}
	for _, w := range []struct {
		entSeq                 int64
		written, reading, mean string
	}{{1, "行く", "いく", "to go"}, {2, "学校", "がっこう", "school"}, {3, "公園", "こうえん", "park"}, {4, "病院", "びょういん", "hospital"}} {
		exec(`INSERT INTO jmdict_entries (ent_seq, is_common) VALUES ($1, true)`, w.entSeq)
		exec(`INSERT INTO jmdict_kanji_forms (ent_seq, ord, text) VALUES ($1, 1, $2)`, w.entSeq, w.written)
		exec(`INSERT INTO jmdict_readings (ent_seq, ord, text) VALUES ($1, 1, $2)`, w.entSeq, w.reading)
		exec(`INSERT INTO jmdict_senses (ent_seq, ord, glosses) VALUES ($1, 1, ARRAY[$2, 'second'])`, w.entSeq, w.mean)
	}

	store := mining.NewPostgresStore(pool)
	mine := func(owner uuid.UUID, text string, targets ...mining.Target) mining.Sentence {
		t.Helper()
		s, err := store.Create(ctx, owner, mining.NewSentence{Text: text, NormalisedText: mining.Normalise(text), Targets: targets})
		if err != nil {
			t.Fatal(err)
		}
		return s
	}
	inflected := mine(user, "駅まで行ってください。", mining.Target{EntSeq: 1, Spelling: "行っ"})
	school := mine(user, "私は学校が好きだ。", mining.Target{EntSeq: 2, Spelling: "学校"})
	mine(user, "公園から公園まで歩く。", mining.Target{EntSeq: 3, Spelling: "公園"}) // repeated
	mine(user, "今日は晴れだ。", mining.Target{EntSeq: 4, Spelling: "病院"})     // not in the text
	mine(other, "病院へ行った。", mining.Target{EntSeq: 4, Spelling: "病院"})    // someone else's
	mine(other, "私は学校が好きだ。", mining.Target{EntSeq: 2, Spelling: "学校"})

	focus := mastery.NewService(mastery.NewPostgresStore(pool), mastery.DefaultOptions())
	svc := practice.NewService(focus, practice.NewPostgresContent(pool), practice.NewMemStore(0),
		practice.NewPostgresResults(pool), practice.Options{})
	id, err := svc.Start(ctx, user, practice.ModeMinedRecall, 1)
	if err != nil {
		t.Fatal(err)
	}
	sess, err := svc.GetSession(ctx, user, id)
	if err != nil {
		t.Fatal(err)
	}
	var got []string
	for _, ex := range sess.Exercises {
		got = append(got, ex.Prompt+" "+ex.Mined.Answer+" "+ex.Mined.Cue)
	}
	slices.Sort(got)
	want := []string{"私は＿＿＿が好きだ。 学校 school", "駅まで＿＿＿ください。 行って to go"}
	if !slices.Equal(got, want) {
		t.Fatalf("exercises = %q, want %q", got, want)
	}

	// The run is a copy.
	if _, err := store.Delete(ctx, user, inflected.ID); err != nil {
		t.Fatal(err)
	}
	text := "学校は休みだ。"
	if _, _, err := store.Edit(ctx, user, school.ID, mining.Edit{Text: &text, NormalisedText: mining.Normalise(text)}); err != nil {
		t.Fatal(err)
	}
	for _, ex := range sess.Exercises {
		answer := ex.Mined.Accept[1]
		res, err := svc.Submit(ctx, user, id, ex.ID, practice.Input{Text: &answer})
		if err != nil || !res.Correct {
			t.Fatalf("%q after editing: %+v, %v", answer, res, err)
		}
	}
	after, err := svc.GetSession(ctx, user, id)
	if err != nil || after.Exercises[0].Prompt != sess.Exercises[0].Prompt {
		t.Fatalf("run changed: %v", err)
	}
	var records int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM practice_records
		WHERE user_id = $1 AND item_kind = 'vocabulary' AND item_ref IN ('1', '2')`, user).Scan(&records); err != nil || records != 2 {
		t.Fatalf("records = %d, %v", records, err)
	}
}

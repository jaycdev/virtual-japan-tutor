package practice_test

import (
	"context"
	"slices"
	"strings"
	"testing"

	"github.com/google/uuid"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/dbtest"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/mastery"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/practice"
)

// Listening Dictation selection over the real Story and Known Item tables.
func TestListeningDictationAgainstPostgres(t *testing.T) {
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
	exec(`INSERT INTO jmdict_entries (ent_seq, is_common) VALUES (1, true)`)

	// story adds one Story of one sentence whose word 学校 is entry 1, Known to
	// both users; every case uses its own word so one Item cannot hide another.
	next := 1
	story := func(owner uuid.UUID, validated, read, practiced bool, ja string) uuid.UUID {
		t.Helper()
		next++
		exec(`INSERT INTO jmdict_entries (ent_seq, is_common) VALUES ($1, true)`, next)
		exec(`INSERT INTO marumori_known_items (user_id, kind, marumori_id, srs_level, first_synced_at, last_seen_at, jmdict_ent_seq)
			VALUES ($1, 'vocabulary', $2, 3, '2026-01-01', '2026-02-01', $3)`, owner, "Vocab/"+itoa(int64(next)), next)
		id, sentenceID := uuid.New(), uuid.New()
		exec(`INSERT INTO stories (id, user_id, genre, prompt, text, content_words, known_words, focus_hit, validated, read_at, practiced_at)
			VALUES ($1, $2, 'mystery', 'p', $3, 1, 1, 0, $4, CASE WHEN $5 THEN now() END, CASE WHEN $6 THEN now() END)`,
			id, owner, ja, validated, read, practiced)
		exec(`INSERT INTO story_sentences (id, story_id, position, ja, en) VALUES ($1, $2, 0, $3, 'Translation')`, sentenceID, id, ja)
		start := len([]rune(ja[:strings.Index(ja, "学校")]))
		exec(`INSERT INTO story_tokens (id, story_id, sentence_id, position, surface, dictionary, start, "end", reading, ent_seq, tag)
			VALUES ($1, $2, $3, 0, '学校', '学校', $4, $5, 'がっこう', $6, 'known')`, uuid.New(), id, sentenceID, start, start+2, next)
		// A particle, which has no link.
		exec(`INSERT INTO story_tokens (id, story_id, sentence_id, position, surface, start, "end", tag)
			VALUES ($1, $2, $3, 1, 'へ', $4, $5, 'unknown')`, uuid.New(), id, sentenceID, start+2, start+3)
		return id
	}

	const ja = "今日は学校へ行きました。"
	read := story(user, true, true, false, ja)
	answered := story(user, true, false, true, ja)
	story(user, true, false, false, ja)                           // waiting to be read
	story(user, false, true, true, ja)                            // failed the gate
	story(other, true, true, false, ja)                           // someone else's
	story(user, true, true, false, "学校へ行った。")                     // 7 characters
	story(user, true, true, false, "学校へ"+strings.Repeat("あ", 58)) // 61 characters
	story(user, true, true, false, "学校の隣に学校があります。")               // repeated

	// One Story of words that are inflected or not; headword is what the story
	// store keeps as the dictionary form.
	words := uuid.New()
	exec(`INSERT INTO stories (id, user_id, genre, prompt, text, content_words, known_words, focus_hit, validated, read_at)
		VALUES ($1, $2, 'mystery', 'p', 'x', 1, 1, 0, true, now())`, words, user)
	for i, w := range []struct{ surface, headword, reading string }{
		{"行っ", "行く", "いく"},
		{"食べる", "食べる", "たべる"},
		{"天気", "天気", "てんき"},
		{"たくさん", "沢山", "たくさん"},
		{"いる", "いる", "いる"},
	} {
		entSeq := 100 + i
		exec(`INSERT INTO jmdict_entries (ent_seq, is_common) VALUES ($1, true)`, entSeq)
		if w.headword != w.reading {
			exec(`INSERT INTO jmdict_kanji_forms (ent_seq, ord, text) VALUES ($1, 1, $2)`, entSeq, w.headword)
		}
		exec(`INSERT INTO jmdict_readings (ent_seq, ord, text) VALUES ($1, 1, $2)`, entSeq, w.reading)
		exec(`INSERT INTO marumori_known_items (user_id, kind, marumori_id, srs_level, first_synced_at, last_seen_at, jmdict_ent_seq)
			VALUES ($1, 'vocabulary', $2, 3, '2026-01-01', '2026-02-01', $3)`, user, "Vocab/"+itoa(int64(entSeq)), entSeq)
		sentenceID, ja := uuid.New(), "それは"+w.surface+"という文です。"
		exec(`INSERT INTO story_sentences (id, story_id, position, ja, en) VALUES ($1, $2, $3, $4, 'Translation')`, sentenceID, words, i, ja)
		exec(`INSERT INTO story_tokens (id, story_id, sentence_id, position, surface, dictionary, start, "end", ent_seq, tag)
			VALUES ($1, $2, $3, 0, $4, $5, 3, $6, $7, 'known')`,
			uuid.New(), words, sentenceID, w.surface, w.headword, 3+len([]rune(w.surface)), entSeq)
	}

	focus := mastery.NewService(mastery.NewPostgresStore(pool), mastery.DefaultOptions())
	svc := practice.NewService(focus, practice.NewPostgresContent(pool), practice.NewMemStore(0),
		practice.NewPostgresResults(pool), practice.Options{
			SpeechAssigned: func(context.Context, uuid.UUID) (bool, error) { return true, nil },
		})
	id, err := svc.Start(ctx, user, practice.ModeListeningDictation, 1)
	if err != nil {
		t.Fatal(err)
	}
	sess, err := svc.GetSession(ctx, user, id)
	if err != nil {
		t.Fatal(err)
	}
	var got, answers []string
	for _, ex := range sess.Exercises {
		if ex.Dictation.StoryID == words.String() {
			answers = append(answers, ex.Dictation.Answer)
			continue
		}
		got = append(got, ex.Dictation.StoryID)
		if ex.Prompt != "今日は＿＿＿へ行きました。" || ex.Dictation.Reading != "がっこう" || ex.Dictation.Translation != "Translation" {
			t.Errorf("exercise = %+v %+v", ex, ex.Dictation)
		}
	}
	want := []string{read.String(), answered.String()}
	slices.Sort(want)
	slices.Sort(got)
	if !slices.Equal(got, want) {
		t.Fatalf("stories = %v, want %v", got, want)
	}
	uninflected := []string{"たくさん", "天気", "食べる"}
	slices.Sort(answers)
	slices.Sort(uninflected)
	if !slices.Equal(answers, uninflected) {
		t.Fatalf("words = %v, want %v", answers, uninflected)
	}
}

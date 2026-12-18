package story

import (
	"context"
	"testing"

	"github.com/google/uuid"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/dbtest"
)

// The enrichment Analyser asks the store for, against the real schema (skipped without
// TEST_DATABASE_URL): the same catalogue rules a loaded Story's particles follow, and the
// same Phrase detection.

func TestPostgresGrammarHintsFollowTheStoryRules(t *testing.T) {
	pool := dbtest.New(t)
	ctx := context.Background()
	st := NewPostgresStore(pool)
	user := uuid.New()
	if _, err := pool.Exec(ctx, `INSERT INTO users (id, username, password_hash) VALUES ($1, $2, 'x')`, user, user.String()); err != nil {
		t.Fatalf("seed user: %v", err)
	}
	insertPoint := func(level string, number int, pattern, meaning string) int64 {
		t.Helper()
		var id int64
		err := pool.QueryRow(ctx, `
			INSERT INTO grammar_points (jlpt_level, catalogue_number, pattern, romaji, meaning, variants, normalised_pattern, normalised_variants)
			VALUES ($1, $2, $3, 'x', $4, ARRAY[$3], $3, ARRAY[$3])
			RETURNING id`, level, number, pattern, meaning).Scan(&id)
		if err != nil {
			t.Fatalf("seed grammar point %q: %v", pattern, err)
		}
		return id
	}
	insertPoint("N4", 990202, "は", "wa at N4")
	waN5 := insertPoint("N5", 990201, "は", "topic marker")
	shared := insertPoint("N5", 990200, "に/へ", "to (direction)")

	got, err := st.GrammarHints(ctx, user, []string{"は", "へ", "を"})
	if err != nil {
		t.Fatal(err)
	}
	if h, ok := got["は"]; !ok || h.GrammarPointID != waN5 || h.JLPTLevel != "N5" || h.Meaning != "topic marker" || h.SRSLevel != nil {
		t.Errorf("は = %+v, want the N5 row with no SRS Level", h)
	}
	if h, ok := got["へ"]; !ok || h.GrammarPointID != shared {
		t.Errorf("へ = %+v, want the に/へ row", h)
	}
	if _, ok := got["を"]; ok {
		t.Error("を has no catalogue row and must get no hint")
	}
	if none, err := st.GrammarHints(ctx, user, nil); err != nil || len(none) != 0 {
		t.Errorf("no surfaces = %v, %v", none, err)
	}
}

func TestPostgresDetectPhrasesNamesTheEntry(t *testing.T) {
	pool := dbtest.New(t)
	ctx := context.Background()
	st := NewPostgresStore(pool)
	const entPhrase, entKono, entKoro = 9930001, 9930002, 9930003
	if _, err := pool.Exec(ctx, `INSERT INTO jmdict_entries (ent_seq, is_common) VALUES ($1, true), ($2, true), ($3, true)`, entPhrase, entKono, entKoro); err != nil {
		t.Fatalf("seed jmdict entries: %v", err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO jmdict_kanji_forms (ent_seq, ord, text) VALUES ($1, 1, 'この頃')`, entPhrase); err != nil {
		t.Fatalf("seed jmdict forms: %v", err)
	}
	sentences := []Sentence{{
		JA: "この頃は",
		Tokens: []Token{
			{Pos: 0, Surface: "この", Start: 0, End: 2, EntSeq: ptr(int64(entKono))},
			{Pos: 1, Surface: "頃", Start: 2, End: 3, EntSeq: ptr(int64(entKoro))},
			{Pos: 2, Surface: "は", Start: 3, End: 4},
		},
	}}
	if err := st.DetectPhrases(ctx, sentences); err != nil {
		t.Fatal(err)
	}
	if p := sentences[0].Phrases; len(p) != 1 || p[0].Start != 0 || p[0].End != 3 || p[0].EntSeq != entPhrase {
		t.Fatalf("phrases = %+v, want この頃 at [0,3) naming entry %d", p, entPhrase)
	}
}

// The production wiring end to end (RefdataLookup, MasteryFocus, PostgresStore): the text
// comes back linked to its dictionary entries, with the particle's catalogue hint.
func TestPostgresAnalyseLinksWordsAndHintsParticles(t *testing.T) {
	pool := dbtest.New(t)
	ctx := context.Background()
	user := uuid.New()
	for _, q := range []string{
		`INSERT INTO jmdict_entries (ent_seq, is_common) VALUES (9940001, true), (9940002, true)`,
		`INSERT INTO jmdict_kanji_forms (ent_seq, ord, text) VALUES (9940001, 1, '猫'), (9940002, 1, '暑い')`,
		`INSERT INTO jmdict_readings (ent_seq, ord, text) VALUES (9940001, 1, 'ねこ'), (9940002, 1, 'あつい')`,
		`INSERT INTO jmdict_senses (ent_seq, ord, glosses) VALUES (9940001, 1, ARRAY['cat']), (9940002, 1, ARRAY['hot'])`,
		`INSERT INTO grammar_points (jlpt_level, catalogue_number, pattern, romaji, meaning, variants, normalised_pattern, normalised_variants)
		 VALUES ('N5', 990301, 'は', 'wa', 'topic marker', ARRAY['は'], 'は', ARRAY['は'])`,
	} {
		if _, err := pool.Exec(ctx, q); err != nil {
			t.Fatalf("seed: %v\n%s", err, q)
		}
	}
	an := NewAnalyser(NewRefdataLookup(pool), NewMasteryFocus(pool, nil), NewPostgresStore(pool))

	got, err := an.Analyse(ctx, user, "猫は暑い。")
	if err != nil {
		t.Fatal(err)
	}
	byName := map[string]Token{}
	for _, tok := range got.Tokens {
		byName[tok.Surface] = tok
	}
	if cat := byName["猫"]; cat.EntSeq == nil || *cat.EntSeq != 9940001 || cat.Reading != "ねこ" || cat.Tag != TagUnknown {
		t.Errorf("猫 = %+v, want entry 9940001 read ねこ", cat)
	}
	if hot := byName["暑い"]; hot.EntSeq == nil || *hot.EntSeq != 9940002 {
		t.Errorf("暑い = %+v, want entry 9940002", hot)
	}
	if wa := byName["は"]; wa.EntSeq != nil || wa.Hint == nil || wa.Hint.Meaning != "topic marker" {
		t.Errorf("は = %+v, want an unlinked particle with the catalogue hint", wa)
	}
}

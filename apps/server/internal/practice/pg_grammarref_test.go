package practice_test

import (
	"context"
	"testing"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/dbtest"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/practice"
)

func TestGrammarPointIDAgainstPostgres(t *testing.T) {
	pool := dbtest.New(t)
	ctx := context.Background()
	var want int64
	if err := pool.QueryRow(ctx, `
		INSERT INTO grammar_points (jlpt_level, catalogue_number, ordinal, pattern, romaji, meaning, variants, normalised_pattern, normalised_variants)
		VALUES ('N3', 1, 2, '～せいで', 'sei de', 'because of', '{せいで}', 'せいで', '{せいで}') RETURNING id`).Scan(&want); err != nil {
		t.Fatalf("seed: %v", err)
	}
	content := practice.NewPostgresContent(pool)
	id, ok, err := content.GrammarPointID(ctx, practice.GrammarRef{Level: "N3", Pattern: "せいで", Ordinal: 2})
	if err != nil || !ok || id != want {
		t.Fatalf("id=%d ok=%v err=%v, want %d", id, ok, err, want)
	}
	for _, miss := range []practice.GrammarRef{
		{Level: "N4", Pattern: "せいで", Ordinal: 2},
		{Level: "N3", Pattern: "せいで", Ordinal: 1},
		{Level: "N3", Pattern: "おかげで", Ordinal: 2},
	} {
		if _, ok, err := content.GrammarPointID(ctx, miss); ok || err != nil {
			t.Errorf("%+v: ok=%v err=%v", miss, ok, err)
		}
	}
}

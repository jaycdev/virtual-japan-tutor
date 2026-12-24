package practice_test

import (
	"compress/gzip"
	"os"
	"path/filepath"
	"slices"
	"testing"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/practice"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/refdata"
)

func shippedSets(t *testing.T) []practice.ConfusableSet {
	t.Helper()
	sets, err := practice.ConfusableSets()
	if err != nil {
		t.Fatal(err)
	}
	return sets
}

func TestShippedConfusables(t *testing.T) {
	sets := shippedSets(t)
	sentences := 0
	for _, s := range sets {
		sentences += len(s.Sentences)
	}
	if len(sets) != 8 || sentences != 48 {
		t.Errorf("sets=%d sentences=%d, want 8 and 48", len(sets), sentences)
	}
}

// Every Grammar Point in the data is in the catalogue the app imports.
func TestConfusableGrammarPointsAreInTheCatalogue(t *testing.T) {
	f, err := os.Open("../../../../data/grammar/jlpt-grammar.csv")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	points, err := refdata.ParseGrammarCSV(f)
	if err != nil {
		t.Fatal(err)
	}
	catalogue := map[practice.GrammarRef]bool{}
	for _, p := range points {
		catalogue[practice.GrammarRef{Level: string(p.Level), Pattern: p.NormalisedPattern, Ordinal: p.Ordinal}] = true
	}
	for _, set := range shippedSets(t) {
		for _, w := range set.Words {
			if w.Grammar != nil && !catalogue[*w.Grammar] {
				t.Errorf("set %s: %+v is not in the Grammar Catalogue", set.ID, *w.Grammar)
			}
		}
	}
}

// Skipped unless REFDATA_SOURCE_DIR holds downloaded sources.
func TestConfusableWordsMatchRealJMdict(t *testing.T) {
	dir := os.Getenv("REFDATA_SOURCE_DIR")
	if dir == "" {
		t.Skip("REFDATA_SOURCE_DIR not set")
	}
	f, err := os.Open(filepath.Join(dir, "JMdict_e.gz"))
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	zr, err := gzip.NewReader(f)
	if err != nil {
		t.Fatal(err)
	}
	claims := map[int64]string{}
	for _, set := range shippedSets(t) {
		for _, w := range set.Words {
			if w.EntSeq != 0 {
				claims[w.EntSeq] = w.Text
			}
		}
	}
	seen := 0
	if _, err := refdata.ParseJMdict(zr, func(e refdata.JMdictEntry) error {
		text, ok := claims[e.EntSeq]
		if !ok {
			return nil
		}
		seen++
		if !slices.ContainsFunc(e.Readings, func(r refdata.JMdictReading) bool { return r.Text == text }) {
			t.Errorf("%d: no reading %s", e.EntSeq, text)
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	if seen != len(claims) {
		t.Errorf("found %d of %d entries", seen, len(claims))
	}
}

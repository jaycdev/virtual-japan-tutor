package practice_test

import (
	"compress/gzip"
	"os"
	"path/filepath"
	"slices"
	"testing"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/refdata"
)

// Skipped unless REFDATA_SOURCE_DIR holds downloaded sources, like the
// refdata real-data tests. Only a verb's FIRST sense is checked: later ones
// can carry both vi and vt (開く).
func TestVerbPairsMatchRealJMdict(t *testing.T) {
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

	type claim struct{ word, reading, pos string }
	claims := map[int64]claim{}
	for _, p := range shippedPairs(t) {
		claims[p.Intransitive.EntSeq] = claim{p.Intransitive.Word, p.Intransitive.Reading, "vi"}
		claims[p.Transitive.EntSeq] = claim{p.Transitive.Word, p.Transitive.Reading, "vt"}
	}
	seen := 0
	if _, err := refdata.ParseJMdict(zr, func(e refdata.JMdictEntry) error {
		c, ok := claims[e.EntSeq]
		if !ok {
			return nil
		}
		seen++
		if !slices.ContainsFunc(e.Kanji, func(k refdata.JMdictKanji) bool { return k.Text == c.word }) {
			t.Errorf("%d: no kanji form %s", e.EntSeq, c.word)
		}
		if !slices.ContainsFunc(e.Readings, func(r refdata.JMdictReading) bool { return r.Text == c.reading }) {
			t.Errorf("%d %s: no reading %s", e.EntSeq, c.word, c.reading)
		}
		if len(e.Senses) == 0 || !slices.Contains(e.Senses[0].POS, c.pos) {
			t.Errorf("%d %s: first sense is not tagged %s (senses %+v)", e.EntSeq, c.word, c.pos, e.Senses)
		}
		t.Logf("%d %s (%s): first sense %v", e.EntSeq, c.word, c.pos, e.Senses[0].POS)
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	if seen != len(claims) {
		t.Errorf("found %d of %d entries", seen, len(claims))
	}
}

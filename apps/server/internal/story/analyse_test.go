package story

import (
	"context"
	"testing"

	"github.com/google/uuid"
)

// Tokenizing text for Mining (ADR 0020) must give the same words, links and tags a Story
// sentence gets, so the picker shows what the reader would. The ent_seq values are
// fixtures; the lookup and known sources are fakes.

// fakeEnrichment answers the read-time enrichment from maps: particle hints by surface and
// Phrase forms by written form.
type fakeEnrichment struct {
	hints map[string]GrammarHint
	forms map[string]int64
}

func (f fakeEnrichment) GrammarHints(_ context.Context, _ uuid.UUID, surfaces []string) (map[string]GrammarHint, error) {
	out := map[string]GrammarHint{}
	for _, s := range surfaces {
		if h, ok := f.hints[s]; ok {
			out[s] = h
		}
	}
	return out, nil
}

func (f fakeEnrichment) DetectPhrases(_ context.Context, sentences []Sentence) error {
	for i := range sentences {
		sen := &sentences[i]
		sen.Phrases = findPhrases(sen.Tokens, sen.JA, sen.Spans, func(form string) (int64, bool) {
			ent, ok := f.forms[form]
			return ent, ok
		})
	}
	return nil
}

func TestAnalyseGivesTheTokensAStorySentenceGets(t *testing.T) {
	const ja = "この頃は暑い。"
	lookup := wordLookup()
	story := materialiseJA(t, uuid.New(), lookup, ja)

	got, err := NewAnalyser(lookup, fakeKnown{}, fakeEnrichment{}).Analyse(context.Background(), uuid.New(), ja)
	if err != nil {
		t.Fatal(err)
	}
	want := story.Sentences[0].Tokens
	if got.JA != ja || len(got.Tokens) != len(want) {
		t.Fatalf("sentence = %q with %d tokens, want %q with %d", got.JA, len(got.Tokens), ja, len(want))
	}
	for i, tok := range got.Tokens {
		w := want[i]
		if tok.Surface != w.Surface || tok.Start != w.Start || tok.End != w.End || tok.Reading != w.Reading ||
			tok.Dictionary != w.Dictionary || (tok.EntSeq == nil) != (w.EntSeq == nil) ||
			(tok.EntSeq != nil && *tok.EntSeq != *w.EntSeq) {
			t.Errorf("token %d = %+v, want the Story's %+v", i, tok, w)
		}
	}
}

func TestAnalyseTagsKnownItemsWithTheirSRSLevel(t *testing.T) {
	lookup := wordLookup()
	atsui := lookup["暑い"]
	known := fakeKnown{atsui.EntSeq: {IsKnown: true, SRSLevel: 6}}

	got, err := NewAnalyser(lookup, known, fakeEnrichment{}).Analyse(context.Background(), uuid.New(), "この頃は暑い。")
	if err != nil {
		t.Fatal(err)
	}
	for _, tok := range got.Tokens {
		switch tok.Surface {
		case "暑い":
			if tok.Tag != TagKnown || tok.SRSLevel == nil || *tok.SRSLevel != 6 {
				t.Errorf("暑い = %+v, want known at SRS Level 6", tok)
			}
		default:
			if tok.Tag != TagUnknown || tok.SRSLevel != nil {
				t.Errorf("%s = %+v, want unknown with no SRS Level", tok.Surface, tok)
			}
		}
	}
}

func TestAnalyseAddsGrammarHintsToParticles(t *testing.T) {
	enrich := fakeEnrichment{hints: map[string]GrammarHint{"は": {GrammarPointID: 7, Pattern: "は", Meaning: "topic", JLPTLevel: "N5"}}}
	got, err := NewAnalyser(wordLookup(), fakeKnown{}, enrich).Analyse(context.Background(), uuid.New(), "この頃は暑い。")
	if err != nil {
		t.Fatal(err)
	}
	for _, tok := range got.Tokens {
		if tok.Surface == "は" && (tok.Hint == nil || tok.Hint.GrammarPointID != 7) {
			t.Errorf("は = %+v, want the catalogue's hint", tok)
		}
		if tok.Surface != "は" && tok.Hint != nil {
			t.Errorf("%s has a hint %+v, want none", tok.Surface, tok.Hint)
		}
	}
}

func TestAnalyseFindsPhrases(t *testing.T) {
	enrich := fakeEnrichment{forms: map[string]int64{"この頃": 1000001}}
	got, err := NewAnalyser(wordLookup(), fakeKnown{}, enrich).Analyse(context.Background(), uuid.New(), "この頃は暑い。")
	if err != nil {
		t.Fatal(err)
	}
	if len(got.Phrases) != 1 || got.Phrases[0].Start != 0 || got.Phrases[0].End != 3 || got.Phrases[0].EntSeq != 1000001 {
		t.Fatalf("phrases = %+v, want この頃 at [0,3)", got.Phrases)
	}
}

func TestAnalyseWithNoWordsGivesNoTokens(t *testing.T) {
	got, err := NewAnalyser(wordLookup(), fakeKnown{}, fakeEnrichment{}).Analyse(context.Background(), uuid.New(), "")
	if err != nil || len(got.Tokens) != 0 || len(got.Phrases) != 0 {
		t.Fatalf("got %+v, %v", got, err)
	}
}

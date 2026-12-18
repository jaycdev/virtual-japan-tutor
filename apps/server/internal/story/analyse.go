package story

import (
	"context"

	"github.com/google/uuid"
)

// Enrichment is the read-time enrichment a sentence gets besides its linked tokens: the
// Grammar Catalogue hint on a particle (issue #98) and the Phrases (issue #97). A Story
// gets both when it loads; the Postgres store implements them for that and for Analyser.
type Enrichment interface {
	// GrammarHints returns the catalogue point for each of the particle surfaces that has
	// one, with the user's current SRS Level for it. Surfaces without a point are absent.
	GrammarHints(ctx context.Context, userID uuid.UUID, surfaces []string) (map[string]GrammarHint, error)
	// DetectPhrases fills the Phrases of each sentence from its tokens and Grammar Spans.
	DetectPhrases(ctx context.Context, sentences []Sentence) error
}

// Analyser splits one sentence of the Learner's own text into linked words the way a Story
// sentence is: kagome's tokens, each linked to a jmdict entry, tagged against the Learner's
// Known Items with their SRS Level, with particle hints and Phrases. Mining uses it to turn
// the text read off a Snapshot, and every edit of it, into words the Learner can pick as
// Target Words. It shares tokenizeSentence and settleTokens with Story generation.
type Analyser struct {
	lookup VocabLookup
	known  KnownSource
	enrich Enrichment
}

// NewAnalyser wires an Analyser. lookup and known are the sources Story generation uses
// (RefdataLookup and MasteryFocus in production).
func NewAnalyser(lookup VocabLookup, known KnownSource, enrich Enrichment) *Analyser {
	return &Analyser{lookup: lookup, known: known, enrich: enrich}
}

// Analyse tokenises text and returns it as a Sentence with Tokens and Phrases (no English
// translation and no Grammar Spans: those belong to a Story). Text is analysed as given;
// the caller has already trimmed it and bounded its length.
func (a *Analyser) Analyse(ctx context.Context, userID uuid.UUID, text string) (Sentence, error) {
	sen := Sentence{JA: text}
	toks, err := tokenizeSentence(ctx, newTokenLinker(a.lookup), text, nil)
	if err != nil {
		return Sentence{}, err
	}
	sen.Tokens = toks

	known, err := a.known.KnownVocab(ctx, userID, entSeqsOf([]Sentence{sen}))
	if err != nil {
		return Sentence{}, err
	}
	// There is no Focus Set to prefer here: a spelling with several entries links to the
	// first one the Learner knows, else its own first entry.
	settleTokens(sen.Tokens, known, nil)

	var particles []string
	for _, t := range sen.Tokens {
		if t.EntSeq == nil && hintable(t.Surface) {
			particles = append(particles, t.Surface)
		}
	}
	if len(particles) > 0 {
		hints, err := a.enrich.GrammarHints(ctx, userID, particles)
		if err != nil {
			return Sentence{}, err
		}
		for i := range sen.Tokens {
			t := &sen.Tokens[i]
			if h, ok := hints[t.Surface]; ok && t.EntSeq == nil && hintable(t.Surface) {
				t.Hint = &h
			}
		}
	}

	sentences := []Sentence{sen}
	if err := a.enrich.DetectPhrases(ctx, sentences); err != nil {
		return Sentence{}, err
	}
	return sentences[0], nil
}

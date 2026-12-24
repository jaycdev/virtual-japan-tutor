package practice

import (
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"sync"
)

// The curated Confusable Sets and their sentences for Synonym Showdown
// (ADR 0023).
//
//go:embed confusables.json
var confusablesJSON []byte

const (
	expressionsPerSet      = 3
	sentencesPerExpression = 2
)

// Expression is one member of a Confusable Set. Its Item is a Grammar Point or
// a word (EntSeq).
type Expression struct {
	ID      string      `json:"id"`
	Text    string      `json:"text"`
	Grammar *GrammarRef `json:"grammar,omitempty"`
	EntSeq  int64       `json:"entSeq,omitempty"`
}

// ConfusableSentence is a sentence with one blank that only the Answer expression
// of its set fits.
type ConfusableSentence struct {
	ID     string `json:"id"`
	Answer string `json:"answer"` // Expression.ID
	Text   string `json:"text"`
	Cue    string `json:"cue"`
	Reason string `json:"reason"`
}

// ConfusableSet is three expressions that Learners mix up.
type ConfusableSet struct {
	ID        string               `json:"id"`
	Words     []Expression         `json:"words"`
	Sentences []ConfusableSentence `json:"sentences"`
}

var loadConfusables = sync.OnceValues(func() ([]ConfusableSet, error) { return parseConfusables(confusablesJSON) })

// ConfusableSets returns the embedded data, parsed and validated once. Callers
// must not modify it.
func ConfusableSets() ([]ConfusableSet, error) { return loadConfusables() }

func parseConfusables(data []byte) ([]ConfusableSet, error) {
	var sets []ConfusableSet
	if err := json.Unmarshal(data, &sets); err != nil {
		return nil, fmt.Errorf("confusable sets: %w", err)
	}
	if err := validateConfusables(sets); err != nil {
		return nil, fmt.Errorf("confusable sets: %w", err)
	}
	return sets, nil
}

func validateConfusables(sets []ConfusableSet) error {
	setIDs, sentenceIDs := map[string]bool{}, map[string]bool{}
	for _, set := range sets {
		if setIDs[set.ID] {
			return fmt.Errorf("duplicate set id %q", set.ID)
		}
		setIDs[set.ID] = true
		if len(set.Words) != expressionsPerSet {
			return fmt.Errorf("set %q: %d expressions, want %d", set.ID, len(set.Words), expressionsPerSet)
		}
		counts, texts := map[string]int{}, map[string]bool{}
		for _, w := range set.Words {
			if _, ok := counts[w.ID]; ok {
				return fmt.Errorf("set %q: duplicate expression id %q", set.ID, w.ID)
			}
			counts[w.ID] = 0
			if w.Text == "" || texts[w.Text] {
				return fmt.Errorf("set %q: expression %q: empty or repeated text", set.ID, w.ID)
			}
			texts[w.Text] = true
			if (w.Grammar == nil) == (w.EntSeq == 0) {
				return fmt.Errorf("set %q: expression %q needs a grammar point or an entSeq", set.ID, w.ID)
			}
			if g := w.Grammar; g != nil && (g.Level == "" || g.Pattern == "" || g.Ordinal < 1) {
				return fmt.Errorf("set %q: expression %q: incomplete grammar point", set.ID, w.ID)
			}
		}
		for _, c := range set.Sentences {
			if sentenceIDs[c.ID] {
				return fmt.Errorf("duplicate sentence id %q", c.ID)
			}
			sentenceIDs[c.ID] = true
			if err := validateConfusableSentence(c); err != nil {
				return fmt.Errorf("sentence %q: %w", c.ID, err)
			}
			if _, ok := counts[c.Answer]; !ok {
				return fmt.Errorf("sentence %q: unknown answer %q", c.ID, c.Answer)
			}
			counts[c.Answer]++
		}
		for id, n := range counts {
			if n < sentencesPerExpression {
				return fmt.Errorf("set %q: expression %q has %d sentences, want %d", set.ID, id, n, sentencesPerExpression)
			}
		}
	}
	return nil
}

func validateConfusableSentence(c ConfusableSentence) error {
	if !hasOneBlank(c.Text) {
		return errors.New("text must have exactly one ＿＿＿ blank")
	}
	if strings.TrimSpace(c.Cue) == "" || strings.TrimSpace(c.Reason) == "" {
		return errors.New("empty cue or reason")
	}
	return nil
}

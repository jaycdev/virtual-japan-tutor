package practice

import (
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"sync"
	"unicode"

	"golang.org/x/text/unicode/norm"
)

// The curated Verb Pairs and their Scenes for a Speed-Run (ADR 0022).
//
//go:embed verbpairs.json
var verbPairsJSON []byte

// The two sides of a Verb Pair, as Scene.Answer names them.
const (
	SideIntransitive = "intransitive"
	SideTransitive   = "transitive"
)

// VerbForm is the verb form a Scene wants, matching the OpenAPI enum.
type VerbForm string

const (
	FormPlainPast    VerbForm = "plain_past"
	FormPlainPresent VerbForm = "plain_present"
)

// Verb is one verb of a Verb Pair; it is its own vocabulary Item.
type Verb struct {
	EntSeq  int64  `json:"entSeq"`
	Word    string `json:"word"`
	Reading string `json:"reading"`
}

// Scene is a text with one blank that only the Answer side of its pair fits.
// Accept holds every right answer, Partner every form of the other verb; the
// first of each is the one shown back to the Learner.
type Scene struct {
	ID               string   `json:"id"`
	Answer           string   `json:"answer"`
	Text             string   `json:"text"`
	Cue              string   `json:"cue"`
	Form             VerbForm `json:"form"`
	BlankHasParticle bool     `json:"blankHasParticle"`
	Accept           []string `json:"accept"`
	Partner          []string `json:"partner"`
	Reason           string   `json:"reason"`
}

// VerbPair is an intransitive and a transitive verb that share a root.
type VerbPair struct {
	ID           string  `json:"id"`
	Intransitive Verb    `json:"intransitive"`
	Transitive   Verb    `json:"transitive"`
	Scenes       []Scene `json:"scenes"`
}

var loadVerbPairs = sync.OnceValues(func() ([]VerbPair, error) { return parseVerbPairs(verbPairsJSON) })

// VerbPairs returns the embedded data, parsed and validated once. Callers
// must not modify it.
func VerbPairs() ([]VerbPair, error) { return loadVerbPairs() }

func parseVerbPairs(data []byte) ([]VerbPair, error) {
	var pairs []VerbPair
	if err := json.Unmarshal(data, &pairs); err != nil {
		return nil, fmt.Errorf("verb pairs: %w", err)
	}
	if err := validateVerbPairs(pairs); err != nil {
		return nil, fmt.Errorf("verb pairs: %w", err)
	}
	return pairs, nil
}

func validateVerbPairs(pairs []VerbPair) error {
	pairIDs := map[string]bool{}
	sceneIDs := map[string]bool{}
	entSeqs := map[int64]bool{}
	for _, p := range pairs {
		if pairIDs[p.ID] {
			return fmt.Errorf("duplicate pair id %q", p.ID)
		}
		pairIDs[p.ID] = true
		for _, v := range []Verb{p.Intransitive, p.Transitive} {
			if entSeqs[v.EntSeq] {
				return fmt.Errorf("pair %q: entSeq %d is used twice", p.ID, v.EntSeq)
			}
			entSeqs[v.EntSeq] = true
		}
		hasScene := map[string]bool{}
		hasParticle := map[string]bool{}
		for _, sc := range p.Scenes {
			if sceneIDs[sc.ID] {
				return fmt.Errorf("duplicate scene id %q", sc.ID)
			}
			sceneIDs[sc.ID] = true
			if err := validateScene(sc); err != nil {
				return fmt.Errorf("scene %q: %w", sc.ID, err)
			}
			hasScene[sc.Answer] = true
			hasParticle[sc.Answer] = hasParticle[sc.Answer] || sc.BlankHasParticle
		}
		for _, side := range []string{SideIntransitive, SideTransitive} {
			if !hasScene[side] {
				return fmt.Errorf("pair %q: the %s verb has no scenes", p.ID, side)
			}
			if !hasParticle[side] {
				return fmt.Errorf("pair %q: the %s verb has no scene with the particle in the blank", p.ID, side)
			}
		}
	}
	return nil
}

func validateScene(sc Scene) error {
	if sc.Answer != SideIntransitive && sc.Answer != SideTransitive {
		return fmt.Errorf("unknown answer side %q", sc.Answer)
	}
	if !hasOneBlank(sc.Text) {
		return errors.New("text must have exactly one ＿＿＿ blank")
	}
	for name, v := range map[string]string{"cue": sc.Cue, "form": string(sc.Form), "reason": sc.Reason} {
		if strings.TrimSpace(v) == "" {
			return fmt.Errorf("empty %s", name)
		}
	}
	if sc.Form != FormPlainPast && sc.Form != FormPlainPresent {
		return fmt.Errorf("unknown form %q", sc.Form)
	}
	accepted := map[string]bool{}
	if len(sc.Accept) == 0 {
		return errors.New("empty accept list")
	}
	for _, a := range sc.Accept {
		n := normaliseAnswer(a)
		if n == "" {
			return errors.New("empty accept string")
		}
		accepted[n] = true
	}
	if len(sc.Partner) == 0 {
		return errors.New("empty partner list")
	}
	for _, p := range sc.Partner {
		n := normaliseAnswer(p)
		if n == "" {
			return errors.New("empty partner string")
		}
		if accepted[n] {
			return fmt.Errorf("%q is in both accept and partner", p)
		}
	}
	return nil
}

// hasOneBlank reports whether text has exactly one ＿＿＿ blank.
func hasOneBlank(text string) bool {
	return strings.Count(text, clozeBlank) == 1 && strings.Count(text, "＿") == strings.Count(clozeBlank, "＿")
}

// normaliseAnswer is applied to both sides before comparing: NFKC, no
// whitespace, no final 。, katakana as hiragana.
func normaliseAnswer(s string) string {
	s = strings.Map(func(r rune) rune {
		switch {
		case unicode.IsSpace(r):
			return -1
		case r >= 'ァ' && r <= 'ヶ':
			return r - ('ァ' - 'ぁ')
		}
		return r
	}, norm.NFKC.String(s))
	return strings.TrimRight(s, "。")
}

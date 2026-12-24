package practice

import (
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"sync"
)

// The curated sentences for Particle Sprint (ADR 0023).
//
//go:embed particles.json
var particlesJSON []byte

// particles are the only answers that count as a particle.
var particles = []string{"が", "を", "に", "で", "と", "へ", "から", "まで", "より", "の", "は", "も"}

// ParticleSentence is a sentence with one particle blanked. Accept lists every
// particle that is right, the first being the one shown; AlsoFits lists those
// that are possible but not wanted.
type ParticleSentence struct {
	ID       string     `json:"id"`
	Text     string     `json:"text"`
	Cue      string     `json:"cue"`
	Accept   []string   `json:"accept"`
	AlsoFits []string   `json:"alsoFits"`
	Reason   string     `json:"reason"`
	Grammar  GrammarRef `json:"grammar"`
}

var loadParticles = sync.OnceValues(func() ([]ParticleSentence, error) { return parseParticles(particlesJSON) })

// ParticleSentences returns the embedded data, parsed and validated once.
// Callers must not modify it.
func ParticleSentences() ([]ParticleSentence, error) { return loadParticles() }

func parseParticles(data []byte) ([]ParticleSentence, error) {
	var sentences []ParticleSentence
	if err := json.Unmarshal(data, &sentences); err != nil {
		return nil, fmt.Errorf("particle sentences: %w", err)
	}
	if err := validateParticles(sentences); err != nil {
		return nil, fmt.Errorf("particle sentences: %w", err)
	}
	return sentences, nil
}

func validateParticles(sentences []ParticleSentence) error {
	ids := map[string]bool{}
	for _, s := range sentences {
		if ids[s.ID] {
			return fmt.Errorf("duplicate sentence id %q", s.ID)
		}
		ids[s.ID] = true
		if err := validateParticle(s); err != nil {
			return fmt.Errorf("sentence %q: %w", s.ID, err)
		}
	}
	return nil
}

func validateParticle(s ParticleSentence) error {
	if !hasOneBlank(s.Text) {
		return errors.New("text must have exactly one ＿＿＿ blank")
	}
	if strings.TrimSpace(s.Cue) == "" || strings.TrimSpace(s.Reason) == "" {
		return errors.New("empty cue or reason")
	}
	if len(s.Accept) == 0 {
		return errors.New("no accepted particle")
	}
	all := slices.Concat(s.Accept, s.AlsoFits)
	for i, p := range all {
		if !slices.Contains(particles, p) {
			return fmt.Errorf("unknown particle %q", p)
		}
		if slices.Contains(all[:i], p) {
			return fmt.Errorf("particle %q listed twice", p)
		}
	}
	if g := s.Grammar; g.Level == "" || g.Pattern == "" || g.Ordinal < 1 {
		return errors.New("incomplete grammar point")
	}
	return nil
}

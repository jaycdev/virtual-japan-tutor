package practice

import "testing"

func validParticle(id string) ParticleSentence {
	return ParticleSentence{
		ID: id, Text: "前＿＿＿後。", Cue: "cue", Accept: []string{"に"}, AlsoFits: []string{"で"}, Reason: "why",
		Grammar: GrammarRef{Level: "N5", Pattern: "に", Ordinal: 1},
	}
}

func TestValidateParticles(t *testing.T) {
	if err := validateParticles([]ParticleSentence{validParticle("a"), validParticle("b")}); err != nil {
		t.Fatalf("valid data: %v", err)
	}
	for name, breakIt := range map[string]func(s *ParticleSentence){
		"no blank":           func(s *ParticleSentence) { s.Text = "前後。" },
		"two blanks":         func(s *ParticleSentence) { s.Text = "＿＿＿と＿＿＿" },
		"no accepted":        func(s *ParticleSentence) { s.Accept = nil },
		"unknown accepted":   func(s *ParticleSentence) { s.Accept = []string{"や"} },
		"unknown alsoFits":   func(s *ParticleSentence) { s.AlsoFits = []string{"や"} },
		"in both lists":      func(s *ParticleSentence) { s.AlsoFits = []string{"に"} },
		"repeated in a list": func(s *ParticleSentence) { s.Accept = []string{"に", "に"} },
		"empty reason":       func(s *ParticleSentence) { s.Reason = " " },
		"empty cue":          func(s *ParticleSentence) { s.Cue = "" },
		"incomplete grammar": func(s *ParticleSentence) { s.Grammar.Ordinal = 0 },
	} {
		s := validParticle("a")
		breakIt(&s)
		if validateParticles([]ParticleSentence{s}) == nil {
			t.Errorf("%s: accepted", name)
		}
	}
	if validateParticles([]ParticleSentence{validParticle("a"), validParticle("a")}) == nil {
		t.Error("repeated id: accepted")
	}
}

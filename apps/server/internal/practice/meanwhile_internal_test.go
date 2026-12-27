package practice

import "testing"

func validMeanwhile(id string) MeanwhileSentence {
	return MeanwhileSentence{
		ID: id, Text: "前＿＿＿後。", Options: []string{"間", "間に", "うちに"}, Cue: "cue", Reason: "why",
		Grammar: GrammarRef{Level: "N4", Pattern: "間", Ordinal: 1},
	}
}

func TestValidateMeanwhile(t *testing.T) {
	if err := validateMeanwhile([]MeanwhileSentence{validMeanwhile("a"), validMeanwhile("b")}); err != nil {
		t.Fatalf("valid data: %v", err)
	}
	for name, breakIt := range map[string]func(s *MeanwhileSentence){
		"no blank":           func(s *MeanwhileSentence) { s.Text = "前後。" },
		"two blanks":         func(s *MeanwhileSentence) { s.Text = "＿＿＿と＿＿＿" },
		"two options":        func(s *MeanwhileSentence) { s.Options = []string{"間", "間に"} },
		"four options":       func(s *MeanwhileSentence) { s.Options = []string{"間", "間に", "うちに", "中"} },
		"empty option":       func(s *MeanwhileSentence) { s.Options = []string{"間", " ", "うちに"} },
		"repeated option":    func(s *MeanwhileSentence) { s.Options = []string{"間", "間に", "間"} },
		"empty reason":       func(s *MeanwhileSentence) { s.Reason = " " },
		"empty cue":          func(s *MeanwhileSentence) { s.Cue = "" },
		"incomplete grammar": func(s *MeanwhileSentence) { s.Grammar.Ordinal = 0 },
	} {
		s := validMeanwhile("a")
		breakIt(&s)
		if validateMeanwhile([]MeanwhileSentence{s}) == nil {
			t.Errorf("%s: accepted", name)
		}
	}
	if validateMeanwhile([]MeanwhileSentence{validMeanwhile("a"), validMeanwhile("a")}) == nil {
		t.Error("repeated id: accepted")
	}
}

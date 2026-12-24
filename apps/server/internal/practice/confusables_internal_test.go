package practice

import "testing"

func validSet() ConfusableSet {
	set := ConfusableSet{ID: "s", Words: []Expression{
		{ID: "a", Text: "せいで", Grammar: &GrammarRef{Level: "N3", Pattern: "せいで", Ordinal: 1}},
		{ID: "b", Text: "おかげで", Grammar: &GrammarRef{Level: "N3", Pattern: "おかげで", Ordinal: 1}},
		{ID: "c", Text: "すっかり", EntSeq: 1006110},
	}}
	for _, id := range []string{"a1", "a2", "b1", "b2", "c1", "c2"} {
		set.Sentences = append(set.Sentences, ConfusableSentence{ID: id, Answer: id[:1], Text: "前＿＿＿後。", Cue: "cue", Reason: "why"})
	}
	return set
}

func TestValidateConfusables(t *testing.T) {
	if err := validateConfusables([]ConfusableSet{validSet()}); err != nil {
		t.Fatalf("valid data: %v", err)
	}
	for name, breakIt := range map[string]func(s *ConfusableSet){
		"no blank":                  func(s *ConfusableSet) { s.Sentences[0].Text = "前後。" },
		"two blanks":                func(s *ConfusableSet) { s.Sentences[0].Text = "＿＿＿と＿＿＿" },
		"long blank":                func(s *ConfusableSet) { s.Sentences[0].Text = "＿＿＿＿" },
		"unknown answer":            func(s *ConfusableSet) { s.Sentences[0].Answer = "z" },
		"repeated sentence id":      func(s *ConfusableSet) { s.Sentences[1].ID = s.Sentences[0].ID },
		"repeated expression id":    func(s *ConfusableSet) { s.Words[1].ID = s.Words[0].ID },
		"repeated text":             func(s *ConfusableSet) { s.Words[1].Text = s.Words[0].Text },
		"two expressions":           func(s *ConfusableSet) { s.Words, s.Sentences = s.Words[:2], s.Sentences[:4] },
		"one sentence for c":        func(s *ConfusableSet) { s.Sentences = s.Sentences[:5] },
		"empty reason":              func(s *ConfusableSet) { s.Sentences[0].Reason = " " },
		"empty cue":                 func(s *ConfusableSet) { s.Sentences[0].Cue = "" },
		"empty text of expression":  func(s *ConfusableSet) { s.Words[0].Text = "" },
		"no item":                   func(s *ConfusableSet) { s.Words[0].Grammar = nil },
		"two items":                 func(s *ConfusableSet) { s.Words[0].EntSeq = 1 },
		"incomplete grammar lookup": func(s *ConfusableSet) { s.Words[0].Grammar.Ordinal = 0 },
	} {
		set := validSet()
		breakIt(&set)
		if validateConfusables([]ConfusableSet{set}) == nil {
			t.Errorf("%s: accepted", name)
		}
	}
	if validateConfusables([]ConfusableSet{validSet(), validSet()}) == nil {
		t.Error("repeated set id: accepted")
	}
}

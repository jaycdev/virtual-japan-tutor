package practice

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestShippedVerbPairsPassValidation(t *testing.T) {
	pairs, err := VerbPairs()
	if err != nil {
		t.Fatal(err)
	}
	scenes := 0
	for _, p := range pairs {
		scenes += len(p.Scenes)
	}
	if len(pairs) != 10 || scenes != 60 {
		t.Errorf("pairs=%d scenes=%d, want 10 and 60", len(pairs), scenes)
	}
}

func TestNormaliseAnswer(t *testing.T) {
	for in, want := range map[string]string{
		"が開いた":        "が開いた",
		" が 開　いた\t\n": "が開いた",
		"ガアイタ":        "があいた",
		"ｶﾞｱｲﾀ":       "があいた", // half-width, via NFKC
		"があいた。":       "があいた",
		"があいた｡ ":      "があいた",
		"。":           "",
		"   ":         "",
		"ヴ":           "ゔ",
		"コーヒー":        "こーひー",
		"Ａｂｃ１":        "Abc1",
		"があいた。でも":     "があいた。でも",
		"が開いた。。":      "が開いた",
	} {
		if got := normaliseAnswer(in); got != want {
			t.Errorf("normaliseAnswer(%q) = %q, want %q", in, got, want)
		}
	}
}

// fixturePairs is a minimal valid data set; each failure test breaks one thing.
func fixturePairs() []VerbPair {
	scene := func(id, answer string) Scene {
		return Scene{
			ID: id, Answer: answer, Text: "ドア＿＿＿。", Cue: "cue", Form: FormPlainPast,
			BlankHasParticle: true, Accept: []string{"が開いた"}, Partner: []string{"を開けた"}, Reason: "reason",
		}
	}
	return []VerbPair{{
		ID:           "p1",
		Intransitive: Verb{EntSeq: 1, Word: "開く", Reading: "あく"},
		Transitive:   Verb{EntSeq: 2, Word: "開ける", Reading: "あける"},
		Scenes:       []Scene{scene("s1", SideIntransitive), scene("s2", SideTransitive)},
	}}
}

func TestParseVerbPairsRejects(t *testing.T) {
	cases := map[string]struct {
		break_ func([]VerbPair) []VerbPair
		want   string
	}{
		"duplicate pair id": {func(p []VerbPair) []VerbPair {
			q := fixturePairs()[0]
			q.Intransitive.EntSeq, q.Transitive.EntSeq = 3, 4
			q.Scenes[0].ID, q.Scenes[1].ID = "s3", "s4"
			return append(p, q)
		}, "duplicate pair id"},
		"duplicate scene id":          {func(p []VerbPair) []VerbPair { p[0].Scenes[1].ID = "s1"; return p }, "duplicate scene id"},
		"verb without scenes":         {func(p []VerbPair) []VerbPair { p[0].Scenes = p[0].Scenes[:1]; return p }, "no scenes"},
		"verb without particle scene": {func(p []VerbPair) []VerbPair { p[0].Scenes[1].BlankHasParticle = false; return p }, "particle"},
		"accept and partner overlap":  {func(p []VerbPair) []VerbPair { p[0].Scenes[0].Partner = []string{"ガ開イタ。"}; return p }, "both accept and partner"},
		"no blank":                    {func(p []VerbPair) []VerbPair { p[0].Scenes[0].Text = "ドア。"; return p }, "blank"},
		"two blanks":                  {func(p []VerbPair) []VerbPair { p[0].Scenes[0].Text = "＿＿＿ドア＿＿＿。"; return p }, "blank"},
		"long blank":                  {func(p []VerbPair) []VerbPair { p[0].Scenes[0].Text = "ドア＿＿＿＿。"; return p }, "blank"},
		"empty accept list":           {func(p []VerbPair) []VerbPair { p[0].Scenes[0].Accept = nil; return p }, "accept"},
		"empty accept string":         {func(p []VerbPair) []VerbPair { p[0].Scenes[0].Accept = []string{"が開いた", "。"}; return p }, "accept"},
		"empty partner":               {func(p []VerbPair) []VerbPair { p[0].Scenes[0].Partner = nil; return p }, "partner"},
		"empty cue":                   {func(p []VerbPair) []VerbPair { p[0].Scenes[0].Cue = " "; return p }, "cue"},
		"empty form":                  {func(p []VerbPair) []VerbPair { p[0].Scenes[0].Form = ""; return p }, "form"},
		"unknown form":                {func(p []VerbPair) []VerbPair { p[0].Scenes[0].Form = "plain past"; return p }, "unknown form"},
		"empty reason":                {func(p []VerbPair) []VerbPair { p[0].Scenes[0].Reason = ""; return p }, "reason"},
		"unknown side":                {func(p []VerbPair) []VerbPair { p[0].Scenes[0].Answer = "both"; return p }, "answer side"},
		"entSeq used twice":           {func(p []VerbPair) []VerbPair { p[0].Transitive.EntSeq = 1; return p }, "entSeq"},
	}
	ok, err := json.Marshal(fixturePairs())
	if err != nil {
		t.Fatal(err)
	}
	if _, err := parseVerbPairs(ok); err != nil {
		t.Fatalf("the unbroken fixture must pass: %v", err)
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			data, err := json.Marshal(c.break_(fixturePairs()))
			if err != nil {
				t.Fatal(err)
			}
			if _, err := parseVerbPairs(data); err == nil || !strings.Contains(err.Error(), c.want) {
				t.Errorf("err = %v, want one mentioning %q", err, c.want)
			}
		})
	}
}

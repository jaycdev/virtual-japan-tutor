package httpapi_test

import (
	"encoding/json"
	"net/http"
	"slices"
	"testing"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/api"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/mastery"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/practice"
)

// detectiveEnv lets alice play 学校 twice over (学校 and 校長).
func detectiveEnv(t *testing.T) *practiceEnv {
	t.Helper()
	o := newPracticeEnv(t)
	word := func(entSeq int64, written, reading, gloss string) practice.DetectiveWord {
		return practice.DetectiveWord{
			EntSeq: entSeq, Written: written,
			Readings: []practice.DetectiveReading{{Text: reading}}, Glosses: []string{gloss},
		}
	}
	o.content.N3 = []practice.DetectiveWord{
		word(1, "学校", "がっこう", "school"),
		word(2, "校長", "こうちょう", "principal"),
		word(3, "", "ねこ", "cat"),
		word(4, "", "いぬ", "dog"),
		word(5, "", "とり", "bird"),
	}
	for _, literal := range []string{"学", "校", "長"} {
		o.store.AddKnownItem(o.uid, mastery.KnownItem{
			Key: mastery.ItemKey{Kind: mastery.KindKanji, Ref: literal}, MaruMoriID: "Kanji/" + literal,
			SRSLevel: ptrInt(3), Source: mastery.SourceMaruMori,
		})
	}
	return o
}

// assertOnly checks an exercise carries exactly the given keys.
func assertOnly(t *testing.T, raw []byte, idx int, keys ...string) {
	t.Helper()
	var view struct {
		Exercises []map[string]any `json:"exercises"`
	}
	if err := json.Unmarshal(raw, &view); err != nil {
		t.Fatal(err)
	}
	var got []string
	for key := range view.Exercises[idx] {
		got = append(got, key)
	}
	slices.Sort(got)
	slices.Sort(keys)
	if !slices.Equal(got, keys) {
		t.Errorf("exercise %d carries %v, want %v", idx, got, keys)
	}
}

var (
	kanjiBase    = []string{"id", "kind", "itemKind", "itemRef", "prompt", "instruction", "answered", "attempts", "step"}
	kanjiMeaning = append(slices.Clone(kanjiBase), "options", "answerText", "readingCorrect")
)

func TestKanjiDetectiveOverHTTP(t *testing.T) {
	o := detectiveEnv(t)
	sess := o.start(t, "alice", map[string]any{"mode": "kanji_detective", "seed": 1})
	if len(sess.Exercises) != 2 {
		t.Fatalf("session = %+v", sess)
	}
	_, raw := o.get(t, sess.Id)
	assertOnly(t, raw, 0, kanjiBase...)
	first := sess.Exercises[0]
	if first.Kind != api.KanjiWord || *first.Step != api.Reading || *first.Instruction != "Type the reading." {
		t.Fatalf("exercise = %+v", first)
	}
	reading, meaning := "がっこう", "school"
	if first.Prompt == "校長" {
		reading, meaning = "こうちょう", "principal"
	}

	res := o.answerOK(t, sess.Id, map[string]any{"exerciseId": first.Id, "text": "ねこ"})
	if res.Correct || res.Retry == nil || !*res.Retry || res.Step == nil || *res.Step != api.Reading {
		t.Fatalf("first miss = %+v", res)
	}
	_, raw = o.get(t, sess.Id)
	assertOnly(t, raw, 0, kanjiBase...)

	res = o.answerOK(t, sess.Id, map[string]any{"exerciseId": first.Id, "text": reading})
	if !res.Correct || res.Retry == nil || *res.Retry || res.Step == nil || *res.Step != api.Meaning || res.CorrectOptionId != nil {
		t.Fatalf("reading = %+v", res)
	}
	mid, raw := o.get(t, sess.Id)
	assertOnly(t, raw, 0, kanjiMeaning...)
	ex := mid.Exercises[0]
	if ex.Answered || *ex.Step != api.Meaning || *ex.AnswerText != reading || !*ex.ReadingCorrect ||
		len(*ex.Options) != 4 || *ex.Instruction != "Pick the meaning." {
		t.Fatalf("meaning step = %+v", ex)
	}

	var right string
	for _, option := range *ex.Options {
		if option.Text == meaning {
			right = option.Id
		}
	}
	res = o.answerOK(t, sess.Id, map[string]any{"exerciseId": first.Id, "optionId": right})
	if !res.Correct || res.Step != nil || res.CorrectOptionId == nil || *res.CorrectOptionId != right {
		t.Fatalf("meaning = %+v", res)
	}
	done, raw := o.get(t, sess.Id)
	assertOnly(t, raw, 0, append(slices.Clone(kanjiMeaning), "correct", "meaning", "chosenOptionId", "correctOptionId")...)
	if ex := done.Exercises[0]; !ex.Answered || !*ex.Correct || *ex.Meaning != meaning {
		t.Fatalf("finished = %+v", ex)
	}

	// Show answer on the reading step: no options were ever sent.
	second := sess.Exercises[1]
	res = o.answerOK(t, sess.Id, map[string]any{"exerciseId": second.Id, "giveUp": true})
	if res.Correct || res.Step != nil || res.State != api.Complete {
		t.Fatalf("giveUp = %+v", res)
	}
	done, raw = o.get(t, sess.Id)
	assertOnly(t, raw, 1, append(slices.Clone(kanjiBase), "correct", "answerText", "readingCorrect", "meaning")...)
	if done.Results == nil || done.Results.Total != 2 || done.Results.Correct != 1 {
		t.Fatalf("results = %+v", done.Results)
	}
	if n := len(o.store.Practice[o.uid]); n != 2 {
		t.Errorf("records = %d, want 2", n)
	}
}

func TestKanjiDetectiveWithoutWordsIs409(t *testing.T) {
	o := newPracticeEnv(t)
	wantError(t, o.e.do(t, "POST", "/practice/sessions", "Bearer "+o.e.login(t, "alice"),
		map[string]any{"mode": "kanji_detective"}), http.StatusConflict, "kanji_detective_no_items")
}

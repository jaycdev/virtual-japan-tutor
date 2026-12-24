package httpapi_test

import (
	"net/http"
	"slices"
	"testing"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/api"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/practice"
)

func TestMinedRecallOverHTTP(t *testing.T) {
	o := newPracticeEnv(t)
	o.content.AddMined(o.uid, practice.MinedSentence{
		Text: "駅まで行ってください。", Source: "Game",
		Targets: []practice.MinedTarget{{EntSeq: 1, Spelling: "行っ", Forms: []string{"行く", "いく"}, Meaning: "to go"}},
	})
	sess := o.start(t, "alice", map[string]any{"mode": "mined_recall", "seed": 1})
	base := []string{"id", "kind", "itemKind", "itemRef", "prompt", "instruction", "answered", "cue", "source", "attempts"}
	_, raw := o.get(t, sess.Id)
	assertOnly(t, raw, 0, base...)
	ex := sess.Exercises[0]
	if ex.Kind != api.MinedWord || ex.ItemRef != "" || ex.Prompt != "駅まで＿＿＿ください。" || *ex.Cue != "to go" ||
		*ex.Source != "Game" || *ex.Instruction != "Type the missing word." {
		t.Fatalf("exercise = %+v", ex)
	}

	if res := o.answerOK(t, sess.Id, map[string]any{"exerciseId": "e1", "text": "行って"}); !res.Correct {
		t.Fatalf("answer = %+v", res)
	}
	done, raw := o.get(t, sess.Id)
	assertOnly(t, raw, 0, append(slices.Clone(base), "correct", "answerText", "meaning", "verdict", "givenText")...)
	if ex := done.Exercises[0]; ex.ItemRef != "1" || *ex.AnswerText != "行って" || *ex.Meaning != "to go" {
		t.Fatalf("finished = %+v", ex)
	}
}

func TestMinedRecallCannotStart(t *testing.T) {
	o := newPracticeEnv(t)
	wantError(t, o.e.do(t, "POST", "/practice/sessions", "Bearer "+o.e.login(t, "alice"),
		map[string]any{"mode": "mined_recall"}), http.StatusConflict, "mined_recall_no_items")
}

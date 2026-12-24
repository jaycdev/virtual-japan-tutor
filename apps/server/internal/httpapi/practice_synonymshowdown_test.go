package httpapi_test

import (
	"net/http"
	"slices"
	"testing"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/api"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/practice"
)

var (
	confusableBase = []string{"id", "kind", "itemKind", "itemRef", "prompt", "instruction", "answered", "options", "cue"}
	confusableDone = append(slices.Clone(confusableBase), "correct", "chosenOptionId", "correctOptionId", "answerText", "reason")
)

func TestSynonymShowdownOverHTTP(t *testing.T) {
	o := newPracticeEnv(t)
	sets, err := practice.ConfusableSets()
	if err != nil {
		t.Fatal(err)
	}
	for i, w := range sets[0].Words {
		o.content.AddGrammarPoint(*w.Grammar, int64(101+i))
	}
	sess := o.start(t, "alice", map[string]any{"mode": "synonym_showdown", "seed": 1})
	if len(sess.Exercises) != 2 {
		t.Fatalf("session = %+v", sess)
	}
	_, raw := o.get(t, sess.Id)
	assertOnly(t, raw, 0, confusableBase...)
	first := sess.Exercises[0]
	// The Item ref would name the right expression.
	if first.ItemRef != "" {
		t.Fatalf("item ref before the answer = %q", first.ItemRef)
	}
	if first.Kind != api.Confusable || *first.Instruction != "Pick the expression that fits." || len(*first.Options) != 3 {
		t.Fatalf("exercise = %+v", first)
	}

	res := o.answerOK(t, sess.Id, map[string]any{"exerciseId": first.Id, "optionId": "a"})
	if res.CorrectOptionId == nil || res.Correct != (*res.CorrectOptionId == "a") || res.Retry != nil {
		t.Fatalf("answer = %+v", res)
	}
	done, raw := o.get(t, sess.Id)
	assertOnly(t, raw, 0, confusableDone...)
	assertOnly(t, raw, 1, confusableBase...)
	ex := done.Exercises[0]
	var right string
	for _, option := range *ex.Options {
		if option.Id == *res.CorrectOptionId {
			right = option.Text
		}
	}
	if ex.ItemRef == "" || *ex.AnswerText != right || *ex.Reason == "" || *ex.Cue == "" {
		t.Fatalf("finished = %+v", ex)
	}
}

func TestSynonymShowdownWithoutTheCatalogueIs409(t *testing.T) {
	o := newPracticeEnv(t)
	wantError(t, o.e.do(t, "POST", "/practice/sessions", "Bearer "+o.e.login(t, "alice"),
		map[string]any{"mode": "synonym_showdown"}), http.StatusConflict, "synonym_showdown_no_items")
}

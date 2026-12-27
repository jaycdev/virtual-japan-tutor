package httpapi_test

import (
	"net/http"
	"testing"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/api"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/practice"
)

func TestMeanwhileOverHTTP(t *testing.T) {
	o := newPracticeEnv(t)
	sentences, err := practice.MeanwhileSentences()
	if err != nil {
		t.Fatal(err)
	}
	o.content.AddGrammarPoint(sentences[0].Grammar, 101)
	sess := o.start(t, "alice", map[string]any{"mode": "meanwhile", "seed": 1})
	if len(sess.Exercises) != 3 {
		t.Fatalf("session = %+v", sess)
	}
	_, raw := o.get(t, sess.Id)
	assertOnly(t, raw, 0, confusableBase...)
	first := sess.Exercises[0]
	// The Item ref would name the right expression.
	if first.ItemRef != "" || first.Kind != api.Confusable || len(*first.Options) != 3 {
		t.Fatalf("exercise = %+v", first)
	}

	o.answerOK(t, sess.Id, map[string]any{"exerciseId": first.Id, "optionId": "a"})
	done, raw := o.get(t, sess.Id)
	assertOnly(t, raw, 0, confusableDone...)
	assertOnly(t, raw, 1, confusableBase...)
	if ex := done.Exercises[0]; ex.ItemRef != "101" || *ex.AnswerText == "" || *ex.Reason == "" {
		t.Fatalf("finished = %+v", ex)
	}
}

func TestMeanwhileWithoutTheCatalogueIs409(t *testing.T) {
	o := newPracticeEnv(t)
	wantError(t, o.e.do(t, "POST", "/practice/sessions", "Bearer "+o.e.login(t, "alice"),
		map[string]any{"mode": "meanwhile"}), http.StatusConflict, "meanwhile_no_items")
}

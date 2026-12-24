package httpapi_test

import (
	"net/http"
	"slices"
	"testing"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/api"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/practice"
)

func TestParticleSprintOverHTTP(t *testing.T) {
	o := newPracticeEnv(t)
	sentences, err := practice.ParticleSentences()
	if err != nil {
		t.Fatal(err)
	}
	// Only に 会う (p03 accepts に and と) and its neighbours are in the catalogue.
	o.content.AddGrammarPoint(sentences[0].Grammar, 101)
	sess := o.start(t, "alice", map[string]any{"mode": "particle_sprint", "seed": 1})
	if len(sess.Exercises) == 0 {
		t.Fatalf("session = %+v", sess)
	}
	base := []string{"id", "kind", "itemKind", "itemRef", "prompt", "instruction", "answered", "cue", "attempts"}
	_, raw := o.get(t, sess.Id)
	assertOnly(t, raw, 0, base...)
	ex := sess.Exercises[0]
	if ex.Kind != api.Particle || ex.ItemRef != "" || *ex.Cue == "" || *ex.Instruction != "Type the missing particle." {
		t.Fatalf("exercise = %+v", ex)
	}

	res := o.answerOK(t, sess.Id, map[string]any{"exerciseId": ex.Id, "text": "は"})
	if res.Correct || *res.Verdict != api.AlsoFits || !*res.Retry {
		t.Fatalf("also fits = %+v", res)
	}
	_, raw = o.get(t, sess.Id)
	assertOnly(t, raw, 0, base...)

	res = o.answerOK(t, sess.Id, map[string]any{"exerciseId": ex.Id, "text": "より"})
	if res.Correct || *res.Verdict != api.OtherParticle || *res.Retry {
		t.Fatalf("other = %+v", res)
	}
	done, raw := o.get(t, sess.Id)
	got := done.Exercises[0]
	want := append(slices.Clone(base), "correct", "answerText", "reason", "verdict", "givenText")
	if got.OtherAnswers != nil {
		want = append(want, "otherAnswers")
	}
	assertOnly(t, raw, 0, want...)
	n := slices.IndexFunc(sentences, func(s practice.ParticleSentence) bool { return s.Text == got.Prompt })
	s := sentences[n]
	if got.ItemRef != "101" || *got.AnswerText != s.Accept[0] || *got.Reason != s.Reason || *got.GivenText != "より" {
		t.Fatalf("finished = %+v", got)
	}
	if (len(s.Accept) > 1) != (got.OtherAnswers != nil) ||
		(got.OtherAnswers != nil && !slices.Equal(*got.OtherAnswers, s.Accept[1:])) {
		t.Fatalf("otherAnswers = %v for %v", got.OtherAnswers, s.Accept)
	}
}

// The other accepted particles are listed only when there are several.
func TestParticleSprintOtherAnswers(t *testing.T) {
	o := newPracticeEnv(t)
	sentences, err := practice.ParticleSentences()
	if err != nil {
		t.Fatal(err)
	}
	for _, s := range sentences {
		if s.ID == "p32" || s.ID == "p16" { // one and two accepted
			o.content.AddGrammarPoint(s.Grammar, int64(len(s.Accept)))
		}
	}
	sess := o.start(t, "alice", map[string]any{"mode": "particle_sprint", "seed": 1})
	for _, ex := range sess.Exercises {
		o.answerOK(t, sess.Id, map[string]any{"exerciseId": ex.Id, "giveUp": true})
	}
	done, _ := o.get(t, sess.Id)
	several := 0
	for _, ex := range done.Exercises {
		s := sentences[slices.IndexFunc(sentences, func(s practice.ParticleSentence) bool { return s.Text == ex.Prompt })]
		if len(s.Accept) == 1 {
			if ex.OtherAnswers != nil {
				t.Errorf("%s: otherAnswers = %v", s.ID, *ex.OtherAnswers)
			}
			continue
		}
		several++
		if ex.OtherAnswers == nil || !slices.Equal(*ex.OtherAnswers, s.Accept[1:]) {
			t.Errorf("%s: otherAnswers = %v", s.ID, ex.OtherAnswers)
		}
	}
	if several == 0 {
		t.Fatal("no sentence with several accepted particles was asked")
	}
}

func TestParticleSprintWithoutTheCatalogueIs409(t *testing.T) {
	o := newPracticeEnv(t)
	wantError(t, o.e.do(t, "POST", "/practice/sessions", "Bearer "+o.e.login(t, "alice"),
		map[string]any{"mode": "particle_sprint"}), http.StatusConflict, "particle_sprint_no_items")
}

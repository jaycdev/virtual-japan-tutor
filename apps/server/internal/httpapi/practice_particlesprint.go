package httpapi

import (
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/api"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/practice"
)

// particleView adds the particle fields. Until the exercise is finished only
// the cue is sent, and the Item ref, which names the particle's Grammar Point,
// is left empty.
func particleView(ex *api.PracticeExercise, e practice.Exercise, attempts int, done bool, answer practice.Answer) {
	p := e.Particle
	ex.Cue, ex.Attempts = &p.Cue, &attempts
	if !done {
		ex.ItemRef = ""
		return
	}
	verdict := api.PracticeVerdict(answer.Verdict)
	ex.Verdict, ex.AnswerText, ex.Reason = &verdict, &p.Accept[0], &p.Reason
	if len(p.Accept) > 1 {
		others := p.Accept[1:]
		ex.OtherAnswers = &others
	}
	if answer.GivenText != "" {
		ex.GivenText = &answer.GivenText
	}
}

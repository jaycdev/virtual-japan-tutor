package httpapi

import (
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/api"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/practice"
)

// confusableView adds the confusable fields; the expression and the reason
// only once done.
func confusableView(ex *api.PracticeExercise, e practice.Exercise, done bool, answer practice.Answer) {
	optionsView(ex, e, done, answer)
	ex.Cue = &e.Confusable.Cue
	if done {
		ex.AnswerText, ex.Reason = &e.Confusable.Answer, &e.Confusable.Reason
	}
}

package httpapi

import (
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/api"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/practice"
)

// minedView adds the mined_word fields. Until the exercise is finished only the
// cue and Source are sent, and the Item ref, which names the word, is left
// empty.
func minedView(ex *api.PracticeExercise, e practice.Exercise, attempts int, done bool, answer practice.Answer) {
	m := e.Mined
	ex.Cue, ex.Attempts = &m.Cue, &attempts
	if m.Source != "" {
		ex.Source = &m.Source
	}
	if !done {
		ex.ItemRef = ""
		return
	}
	verdict := api.PracticeVerdict(answer.Verdict)
	ex.Verdict, ex.AnswerText, ex.Meaning = &verdict, &m.Answer, &m.Meaning
	if answer.GivenText != "" {
		ex.GivenText = &answer.GivenText
	}
}

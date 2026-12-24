package httpapi

import (
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/api"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/practice"
)

// dictationView adds the dictation fields. Until the exercise is finished only
// the Story and sentence are sent, and the Item ref, which names the word, is
// left empty.
func dictationView(ex *api.PracticeExercise, e practice.Exercise, attempts int, done bool, answer practice.Answer) {
	d := e.Dictation
	ex.StoryId, ex.SentenceIndex, ex.Attempts = &d.StoryID, &d.SentenceIndex, &attempts
	if !done {
		ex.ItemRef = ""
		return
	}
	ex.AnswerText, ex.Translation = &d.Answer, &d.Translation
	if answer.Skipped {
		ex.Skipped = &answer.Skipped
		return
	}
	verdict := api.PracticeVerdict(answer.Verdict)
	ex.Verdict = &verdict
	if answer.GivenText != "" {
		ex.GivenText = &answer.GivenText
	}
}

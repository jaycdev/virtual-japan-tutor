package httpapi

import (
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/api"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/practice"
)

// kanjiWordView adds the kanji_word fields: the reading and the options only
// from the meaning step on, and the meaning only once done.
func kanjiWordView(ex *api.PracticeExercise, e practice.Exercise, reading practice.ReadingStep, attempts int, done bool, answer practice.Answer) {
	step, instruction := api.Reading, e.Instruction
	if reading.Done {
		step, instruction = api.Meaning, practice.InstructionMeaning
		// "Show answer" ends at the reading step, so options are only sent here.
		optionsView(ex, e, done, answer)
	}
	ex.Step, ex.Instruction, ex.Attempts = &step, &instruction, &attempts
	if !reading.Done && !done {
		return
	}
	ex.AnswerText, ex.ReadingCorrect = &e.Detective.Accept[0], &reading.Correct
	if done {
		ex.Meaning = &e.Detective.Meaning
	}
}

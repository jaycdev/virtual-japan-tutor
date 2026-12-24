package practice

import (
	"context"
	"slices"
	"unicode/utf8"
)

// Verdicts on a verb_pair answer, matching the OpenAPI enum.
const (
	VerdictCorrect      = "correct"
	VerdictPartner      = "partner" // the other verb of the pair
	VerdictUnrecognised = "unrecognised"
)

const (
	// maxAnswerRunes bounds a typed answer; real ones are a few runes.
	maxAnswerRunes = 100
	// sceneTries is how many unrecognised texts finish a Scene: the first is
	// free, so a typo does not lower Mastery.
	sceneTries = 2
)

// submitScene marks a text or a give-up on a verb_pair exercise. The caller
// holds s.mu and has checked the exercise is open.
func (s *Service) submitScene(ctx context.Context, sess *Session, idx int, in Input) (AnswerResult, error) {
	switch {
	case in.OptionID != nil:
		return AnswerResult{}, BadRequestError("exercise %q is answered with text or giveUp", sess.Exercises[idx].ID)
	case in.GiveUp:
		return s.finish(ctx, sess, idx, Answer{Verdict: VerdictUnrecognised})
	}

	if utf8.RuneCountInString(*in.Text) > maxAnswerRunes {
		return AnswerResult{}, BadRequestError("text must be at most %d characters", maxAnswerRunes)
	}
	answer := normaliseAnswer(*in.Text)
	if answer == "" {
		return AnswerResult{}, BadRequestError("text must not be empty")
	}
	verdict := mark(sess.Exercises[idx].Scene, answer)
	if verdict == VerdictUnrecognised {
		sess.Attempts[idx]++
		if sess.Attempts[idx] < sceneTries {
			if err := s.sessions.Put(ctx, sess); err != nil {
				return AnswerResult{}, err
			}
			return AnswerResult{Verdict: verdict, Retry: true, State: sess.State}, nil
		}
	}
	return s.finish(ctx, sess, idx, Answer{GivenText: *in.Text, Verdict: verdict, Correct: verdict == VerdictCorrect})
}

// mark compares a normalised answer with the Scene's lists; it neither
// conjugates nor guesses.
func mark(scene *Scene, answer string) string {
	matches := func(s string) bool { return normaliseAnswer(s) == answer }
	switch {
	case slices.ContainsFunc(scene.Accept, matches):
		return VerdictCorrect
	case slices.ContainsFunc(scene.Partner, matches):
		return VerdictPartner
	}
	return VerdictUnrecognised
}

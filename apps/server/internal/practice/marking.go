package practice

import (
	"context"
	"slices"
	"unicode/utf8"
)

// Verdicts on a typed answer, matching the OpenAPI enum.
const (
	VerdictCorrect      = "correct"
	VerdictPartner      = "partner" // verb_pair only: the other verb of the pair
	VerdictUnrecognised = "unrecognised"
	// particle only: one that could also fit, and any other particle.
	VerdictAlsoFits      = "also_fits"
	VerdictOtherParticle = "other_particle"
)

const (
	// maxAnswerRunes bounds a typed answer; real ones are a few runes.
	maxAnswerRunes = 100
	// typedTries is how many unrecognised texts settle a typed answer: the
	// first is free, so a typo does not lower Mastery.
	typedTries = 2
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

	verdict, retry, err := s.markTyped(ctx, sess, idx, *in.Text, func(answer string) string {
		return mark(sess.Exercises[idx].Scene, answer)
	})
	if err != nil {
		return AnswerResult{}, err
	}
	if retry {
		return AnswerResult{Verdict: verdict, Retry: true, State: sess.State}, nil
	}
	return s.finish(ctx, sess, idx, Answer{GivenText: *in.Text, Verdict: verdict, Correct: verdict == VerdictCorrect})
}

// markTyped judges a typed answer for any typed Exercise kind: classify names
// the verdict on the normalised text. An unrecognised one uses up a try; retry
// means nothing is settled and the Exercise stays open. The caller holds s.mu.
func (s *Service) markTyped(ctx context.Context, sess *Session, idx int, text string, classify func(string) string) (verdict string, retry bool, err error) {
	if utf8.RuneCountInString(text) > maxAnswerRunes {
		return "", false, BadRequestError("text must be at most %d characters", maxAnswerRunes)
	}
	answer := normaliseAnswer(text)
	if answer == "" {
		return "", false, BadRequestError("text must not be empty")
	}
	verdict = classify(answer)
	if verdict != VerdictUnrecognised {
		return verdict, false, nil
	}
	sess.Attempts[idx]++
	if sess.Attempts[idx] >= typedTries {
		return verdict, false, nil
	}
	return verdict, true, s.sessions.Put(ctx, sess)
}

// matchesAny reports whether a normalised answer is on the accept list.
func matchesAny(accept []string, answer string) bool {
	return slices.ContainsFunc(accept, func(s string) bool { return normaliseAnswer(s) == answer })
}

// mark compares a normalised answer with the Scene's lists; it neither
// conjugates nor guesses.
func mark(scene *Scene, answer string) string {
	switch {
	case matchesAny(scene.Accept, answer):
		return VerdictCorrect
	case matchesAny(scene.Partner, answer):
		return VerdictPartner
	}
	return VerdictUnrecognised
}

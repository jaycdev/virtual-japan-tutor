package practice

import (
	"context"
	"math/rand"
	"slices"
	"sort"
	"strconv"

	"github.com/google/uuid"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/mastery"
)

// Particle Sprint: the Learner types the particle missing from a sentence
// (issue #165).
const (
	// ParticleSprintSize is how many sentences a run holds.
	ParticleSprintSize = 15
	// particleSprintPerParticle limits how often one particle is the main answer.
	particleSprintPerParticle = 4

	instructionParticle = "Type the missing particle."
)

// alwaysAlsoFits can replace が and を or follow other particles almost
// anywhere, so they are never a miss unless a sentence accepts them.
var alwaysAlsoFits = []string{"は", "も"}

// ErrNoParticles answers a start when no sentence's Grammar Point is known to
// the catalogue.
var ErrNoParticles = &Error{Status: 409, Code: "particle_sprint_no_items", Message: "Particle Sprint needs the Grammar Catalogue, which isn't imported yet."}

type particlePick struct {
	sentence *ParticleSentence
	item     mastery.ItemKey
}

// StartParticleSprint starts a run. The same seed and data build the same run.
func (s *Service) StartParticleSprint(ctx context.Context, userID uuid.UUID, seed int64) (string, error) {
	sentences, err := ParticleSentences()
	if err != nil {
		return "", err
	}
	items := map[GrammarRef]mastery.ItemKey{}
	var candidates []particlePick
	for i := range sentences {
		ref := sentences[i].Grammar
		item, ok := items[ref]
		if !ok {
			id, found, err := s.content.GrammarPointID(ctx, ref)
			if err != nil {
				return "", err
			}
			if found {
				item = mastery.ItemKey{Kind: mastery.KindGrammar, Ref: strconv.FormatInt(id, 10)}
			}
			items[ref] = item
		}
		if item.Ref != "" {
			candidates = append(candidates, particlePick{sentence: &sentences[i], item: item})
		}
	}
	if len(candidates) == 0 {
		return "", ErrNoParticles
	}
	scored, err := s.focus.Score(ctx, userID)
	if err != nil {
		return "", err
	}
	if seed == 0 {
		seed = s.opts.Now().UnixNano()
	}
	run := selectParticles(candidates, scored, rand.New(rand.NewSource(seed)))

	exercises := make([]Exercise, len(run))
	for i, p := range run {
		exercises[i] = Exercise{
			ID:          "e" + strconv.Itoa(i+1),
			Kind:        ExerciseParticle,
			Item:        p.item,
			Prompt:      p.sentence.Text,
			Instruction: instructionParticle,
			Particle:    p.sentence,
		}
	}
	return s.putSession(ctx, &Session{
		UserID:     userID,
		Seed:       seed,
		TargetSize: len(exercises),
		Exercises:  exercises,
	})
}

// selectParticles picks the sentences of the weakest particles, a limited
// number of each, ordered so that a particle never follows itself. Grammar
// Points that aren't Known Items come after the Known ones, and graduated ones
// last, as in Synonym Showdown.
func selectParticles(candidates []particlePick, scored []mastery.ScoredItem, rng *rand.Rand) []particlePick {
	known := map[mastery.ItemKey]mastery.ScoredItem{}
	for _, it := range scored {
		known[it.Item.Key] = it
	}
	rank := func(key mastery.ItemKey) (int, float64) {
		it, ok := known[key]
		switch {
		case !ok:
			return 1, 0
		case it.Graduated:
			return 2, it.Mastery
		}
		return 0, it.Mastery
	}
	// Shuffle before the stable sort, so ties are broken by the seed.
	rng.Shuffle(len(candidates), func(i, j int) { candidates[i], candidates[j] = candidates[j], candidates[i] })
	sort.SliceStable(candidates, func(i, j int) bool {
		at, am := rank(candidates[i].item)
		bt, bm := rank(candidates[j].item)
		if at != bt {
			return at < bt
		}
		return am < bm
	})

	count := map[string]int{}
	var run []particlePick
	for _, c := range candidates {
		main := c.sentence.Accept[0]
		if len(run) < ParticleSprintSize && count[main] < particleSprintPerParticle {
			count[main]++
			run = append(run, c)
		}
	}
	spread(run, func(p particlePick) string { return p.sentence.Accept[0] }, rng)
	return run
}

// markParticle names the verdict on a normalised answer.
func markParticle(sentence *ParticleSentence, answer string) string {
	switch {
	case matchesAny(sentence.Accept, answer):
		return VerdictCorrect
	case matchesAny(sentence.AlsoFits, answer), slices.Contains(alwaysAlsoFits, answer):
		return VerdictAlsoFits
	case slices.Contains(particles, answer):
		return VerdictOtherParticle
	}
	return VerdictUnrecognised
}

// submitParticle marks a text or a give-up. The caller holds s.mu and has
// checked the exercise is open.
func (s *Service) submitParticle(ctx context.Context, sess *Session, idx int, in Input) (AnswerResult, error) {
	ex := sess.Exercises[idx]
	switch {
	case in.OptionID != nil:
		return AnswerResult{}, BadRequestError("exercise %q is answered with text or giveUp", ex.ID)
	case in.GiveUp:
		return s.finish(ctx, sess, idx, Answer{Verdict: VerdictUnrecognised})
	}
	verdict, retry, err := s.markTyped(ctx, sess, idx, *in.Text, func(answer string) string {
		return markParticle(ex.Particle, answer)
	})
	if err != nil {
		return AnswerResult{}, err
	}
	// A particle that also fits asks again without using a try.
	if retry || verdict == VerdictAlsoFits {
		return AnswerResult{Verdict: verdict, Retry: true, State: sess.State}, nil
	}
	return s.finish(ctx, sess, idx, Answer{GivenText: *in.Text, Verdict: verdict, Correct: verdict == VerdictCorrect})
}

// grammarPointResult is the one record a run writes for a Grammar Point: none
// until all its sentences are finished, correct only if all of them were.
func grammarPointResult(sess *Session, item mastery.ItemKey) (record, correct bool) {
	correct = true
	for i, e := range sess.Exercises {
		if e.Item != item {
			continue
		}
		if !sess.Done[i] {
			return false, false
		}
		correct = correct && sess.Answers[i].Correct
	}
	return true, correct
}

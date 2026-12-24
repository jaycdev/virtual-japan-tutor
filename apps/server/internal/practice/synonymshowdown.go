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

// Synonym Showdown: the Learner picks which expression of a Confusable Set
// fits a sentence (issue #162).
const (
	// showdownPerSet is how many sentences of each set a run holds, each with
	// a different answer.
	showdownPerSet = 2

	instructionConfusable = "Pick the expression that fits."
)

// ErrNoConfusables answers a start when no expression has an Item.
var ErrNoConfusables = &Error{Status: 409, Code: "synonym_showdown_no_items", Message: "Synonym Showdown needs the Grammar Catalogue, which isn't imported yet."}

// Expression preference within a set, best first.
const (
	showdownKnown = iota
	showdownUnknown
	showdownGraduated
)

// ConfusableAnswer is what a confusable Exercise shows besides its options.
type ConfusableAnswer struct {
	Cue    string
	Answer string // the expression that fills the blank
	Reason string
}

type showdownPick struct {
	set   *ConfusableSet
	word  Expression
	item  mastery.ItemKey
	scene ConfusableScene
}

// StartSynonymShowdown starts a run. The same seed and data build the same run.
func (s *Service) StartSynonymShowdown(ctx context.Context, userID uuid.UUID, seed int64) (string, error) {
	sets, err := ConfusableSets()
	if err != nil {
		return "", err
	}
	items, err := s.expressionItems(ctx, sets)
	if err != nil {
		return "", err
	}
	scored, err := s.focus.Score(ctx, userID)
	if err != nil {
		return "", err
	}
	if seed == 0 {
		seed = s.opts.Now().UnixNano()
	}
	rng := rand.New(rand.NewSource(seed))
	run := selectConfusables(sets, items, scored, rng)
	if len(run) == 0 {
		return "", ErrNoConfusables
	}

	g := &generator{rng: rng}
	exercises := make([]Exercise, len(run))
	for i, p := range run {
		var others []string
		for _, w := range p.set.Words {
			if w.ID != p.word.ID {
				others = append(others, w.Text)
			}
		}
		options, correctID := g.options(p.word.Text, others)
		exercises[i] = Exercise{
			ID:              "e" + strconv.Itoa(i+1),
			Kind:            ExerciseConfusable,
			Item:            p.item,
			Prompt:          p.scene.Text,
			Instruction:     instructionConfusable,
			Options:         options,
			CorrectOptionID: correctID,
			Confusable:      &ConfusableAnswer{Cue: p.scene.Cue, Answer: p.word.Text, Reason: p.scene.Reason},
		}
	}
	return s.putSession(ctx, &Session{
		UserID:     userID,
		Seed:       seed,
		TargetSize: len(exercises),
		Exercises:  exercises,
	})
}

// expressionItems finds the Item of every expression that has one, by text.
func (s *Service) expressionItems(ctx context.Context, sets []ConfusableSet) (map[string]mastery.ItemKey, error) {
	items := map[string]mastery.ItemKey{}
	for _, set := range sets {
		for _, w := range set.Words {
			if w.Grammar != nil {
				id, ok, err := s.content.GrammarPointID(ctx, *w.Grammar)
				if err != nil {
					return nil, err
				}
				if ok {
					items[w.Text] = mastery.ItemKey{Kind: mastery.KindGrammar, Ref: strconv.FormatInt(id, 10)}
				}
				continue
			}
			_, ok, err := s.content.VocabWord(ctx, w.EntSeq)
			if err != nil {
				return nil, err
			}
			if ok {
				items[w.Text] = mastery.ItemKey{Kind: mastery.KindVocabulary, Ref: strconv.FormatInt(w.EntSeq, 10)}
			}
		}
	}
	return items, nil
}

// selectConfusables picks up to two expressions of each set, no Item twice,
// one sentence for each, ordered so that a set never follows itself.
func selectConfusables(sets []ConfusableSet, items map[string]mastery.ItemKey, scored []mastery.ScoredItem, rng *rand.Rand) []showdownPick {
	known := map[mastery.ItemKey]mastery.ScoredItem{}
	for _, it := range scored {
		known[it.Item.Key] = it
	}
	rank := func(key mastery.ItemKey) (int, float64) {
		it, ok := known[key]
		switch {
		case !ok:
			return showdownUnknown, 0
		case it.Graduated:
			return showdownGraduated, it.Mastery
		}
		return showdownKnown, it.Mastery
	}

	used := map[mastery.ItemKey]bool{}
	var run []showdownPick
	// Shuffled, so the seed decides which set gets a shared expression.
	for _, n := range rng.Perm(len(sets)) {
		set := &sets[n]
		var free []Expression
		for _, w := range set.Words {
			if key, ok := items[w.Text]; ok && !used[key] {
				free = append(free, w)
			}
		}
		// Shuffle before the stable sort, so ties are broken by the seed.
		rng.Shuffle(len(free), func(i, j int) { free[i], free[j] = free[j], free[i] })
		sort.SliceStable(free, func(i, j int) bool {
			at, am := rank(items[free[i].Text])
			bt, bm := rank(items[free[j].Text])
			if at != bt {
				return at < bt
			}
			return am < bm
		})
		for _, w := range free[:min(showdownPerSet, len(free))] {
			scenes := slices.DeleteFunc(slices.Clone(set.Scenes), func(sc ConfusableScene) bool { return sc.Answer != w.ID })
			used[items[w.Text]] = true
			run = append(run, showdownPick{set: set, word: w, item: items[w.Text], scene: scenes[rng.Intn(len(scenes))]})
		}
	}
	spread(run, func(p showdownPick) string { return p.set.ID }, rng)
	return run
}

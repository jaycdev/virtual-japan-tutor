package practice

import (
	"context"
	"math/rand"
	"sort"
	"strconv"

	"github.com/google/uuid"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/mastery"
)

// A Speed-Run is a Practice Session made only of Scenes: the Learner types the
// missing verb of a Verb Pair (docs/adr/0022, issue #159).
const (
	// SpeedRunSize is how many Scenes a Speed-Run holds.
	SpeedRunSize = 15
	// speedRunIntransitive is the share of them with an intransitive answer
	// (about 60%, because those are harder).
	speedRunIntransitive = 9

	instructionVerbPair = "Type the missing verb."
)

// Verb preference for a Speed-Run, best first.
const (
	tierKnown     = iota // Known and not graduated, weakest first
	tierPartner          // not Known, but the other verb of its pair is
	tierGraduated        // Known and graduated, weakest first
	tierUnknown          // neither verb of the pair is Known
)

// pick is one verb chosen for a run, with the Scene it is the answer to.
type pick struct {
	pair  *VerbPair
	verb  Verb
	scene *Scene
}

type candidate struct {
	pair    *VerbPair
	verb    Verb
	scenes  []*Scene
	tier    int
	mastery float64
}

// StartVerbPairSession starts a Speed-Run. It needs no Known Items: unknown
// pairs fill what the Learner's own cannot. The same seed and Known Items
// build the same run.
func (s *Service) StartVerbPairSession(ctx context.Context, userID uuid.UUID, seed int64) (string, error) {
	pairs, err := VerbPairs()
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
	run := selectScenes(pairs, scored, SpeedRunSize, rand.New(rand.NewSource(seed)))

	exercises := make([]Exercise, len(run))
	for i, p := range run {
		exercises[i] = Exercise{
			ID:          "e" + strconv.Itoa(i+1),
			Kind:        ExerciseVerbPair,
			Item:        mastery.ItemKey{Kind: mastery.KindVocabulary, Ref: strconv.FormatInt(p.verb.EntSeq, 10)},
			Prompt:      p.scene.Text,
			Instruction: instructionVerbPair,
			Scene:       p.scene,
			Pair:        p.pair,
		}
	}
	return s.putSession(ctx, &Session{
		UserID:     userID,
		Seed:       seed,
		TargetSize: len(exercises),
		Exercises:  exercises,
	})
}

// selectScenes chooses up to size verbs, each at most once, one Scene for
// each, ordered so that the two verbs of a pair are never next to each other.
func selectScenes(pairs []VerbPair, scored []mastery.ScoredItem, size int, rng *rand.Rand) []pick {
	known := map[string]mastery.ScoredItem{}
	for _, it := range scored {
		if it.Item.Key.Kind == mastery.KindVocabulary {
			known[it.Item.Key.Ref] = it
		}
	}

	candidates := map[string][]candidate{} // by side
	for n := range pairs {
		p := &pairs[n]
		for _, side := range []string{SideIntransitive, SideTransitive} {
			verb, partner := p.Intransitive, p.Transitive
			if side == SideTransitive {
				verb, partner = partner, verb
			}
			c := candidate{pair: p, verb: verb, tier: tierUnknown}
			for i := range p.Scenes {
				if p.Scenes[i].Answer == side {
					c.scenes = append(c.scenes, &p.Scenes[i])
				}
			}
			if len(c.scenes) == 0 {
				continue
			}
			if it, ok := known[strconv.FormatInt(verb.EntSeq, 10)]; ok {
				c.tier, c.mastery = tierKnown, it.Mastery
				if it.Graduated {
					c.tier = tierGraduated
				}
			} else if _, ok := known[strconv.FormatInt(partner.EntSeq, 10)]; ok {
				c.tier = tierPartner
			}
			candidates[side] = append(candidates[side], c)
		}
	}
	// Shuffle before the stable sort, so ties are broken by the seed.
	for _, side := range []string{SideIntransitive, SideTransitive} {
		list := candidates[side]
		rng.Shuffle(len(list), func(i, j int) { list[i], list[j] = list[j], list[i] })
		sort.SliceStable(list, func(i, j int) bool {
			if list[i].tier != list[j].tier {
				return list[i].tier < list[j].tier
			}
			return list[i].mastery < list[j].mastery
		})
	}

	intransitive, transitive := candidates[SideIntransitive], candidates[SideTransitive]
	// Each side takes its share, then makes up what the other is short of.
	wantIntransitive := size * speedRunIntransitive / SpeedRunSize
	nt := min(size-wantIntransitive, len(transitive))
	ni := min(size-nt, len(intransitive))
	nt = min(size-ni, len(transitive))

	var run []pick
	for _, c := range append(intransitive[:ni:ni], transitive[:nt]...) {
		run = append(run, pick{pair: c.pair, verb: c.verb, scene: c.scenes[rng.Intn(len(c.scenes))]})
	}
	spread(run, func(p pick) string { return p.pair.ID }, rng)
	return run
}

// spread shuffles the run until no group (a Verb Pair, a Confusable Set, a
// particle, a Grammar Point) appears back to back. Groups are small (at most four), so enough
// tries find an order; the bound only matters for data too small to have any.
func spread[T any](run []T, group func(T) string, rng *rand.Rand) {
	for range 1000 {
		rng.Shuffle(len(run), func(i, j int) { run[i], run[j] = run[j], run[i] })
		apart := true
		for i := 1; i < len(run) && apart; i++ {
			apart = group(run[i]) != group(run[i-1])
		}
		if apart {
			return
		}
	}
}

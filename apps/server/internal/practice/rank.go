package practice

import "github.com/jaycdev/virtual-japan-tutor/apps/server/internal/mastery"

// Item preference of a Practice Mode, best first.
const (
	rankKnown = iota
	rankUnknown
	rankGraduated
)

// ranker orders Items: Known ones, then those that aren't Known, then graduated
// ones, each with its Mastery (0 when not Known) for weakest first.
func ranker(scored []mastery.ScoredItem) func(mastery.ItemKey) (int, float64) {
	known := map[mastery.ItemKey]mastery.ScoredItem{}
	for _, it := range scored {
		known[it.Item.Key] = it
	}
	return func(key mastery.ItemKey) (int, float64) {
		it, ok := known[key]
		switch {
		case !ok:
			return rankUnknown, 0
		case it.Graduated:
			return rankGraduated, it.Mastery
		}
		return rankKnown, it.Mastery
	}
}

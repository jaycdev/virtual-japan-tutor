package practice

import (
	"math/rand"
	"strconv"
	"testing"
)

// manyPairs builds n minimal pairs: pair i has intransitive entSeq 2i+1 and
// transitive entSeq 2i+2, one scene each.
func manyPairs(n int) []VerbPair {
	pairs := make([]VerbPair, n)
	for i := range pairs {
		id := strconv.Itoa(i)
		pairs[i] = VerbPair{
			ID:           id,
			Intransitive: Verb{EntSeq: int64(2*i + 1)},
			Transitive:   Verb{EntSeq: int64(2*i + 2)},
			Scenes: []Scene{
				{ID: id + "i", Answer: SideIntransitive},
				{ID: id + "t", Answer: SideTransitive},
			},
		}
	}
	return pairs
}

func sideCounts(run []pick) (intransitive, transitive int) {
	for _, p := range run {
		if p.scene.Answer == SideIntransitive {
			intransitive++
		} else {
			transitive++
		}
	}
	return
}

// A side with too few verbs is made up from the other one; with too few verbs
// altogether the run is shorter.
func TestSelectScenesWhenASideRunsShort(t *testing.T) {
	// Only 2 pairs have a transitive verb, then only 2 an intransitive one.
	for _, short := range []string{SideTransitive, SideIntransitive} {
		pairs := manyPairs(20)
		for i := 2; i < 20; i++ {
			kept := pairs[i].Scenes[:0]
			for _, sc := range pairs[i].Scenes {
				if sc.Answer != short {
					kept = append(kept, sc)
				}
			}
			pairs[i].Scenes = kept
		}
		run := selectScenes(pairs, nil, 15, rand.New(rand.NewSource(1)))
		intransitive, transitive := sideCounts(run)
		scarce, plentiful := transitive, intransitive
		if short == SideIntransitive {
			scarce, plentiful = intransitive, transitive
		}
		if scarce != 2 || plentiful != 13 {
			t.Errorf("short %s: scarce=%d plentiful=%d, want 2 and 13", short, scarce, plentiful)
		}
	}
}

func TestSelectScenesShorterRun(t *testing.T) {
	run := selectScenes(manyPairs(4), nil, 15, rand.New(rand.NewSource(1)))
	if len(run) != 8 {
		t.Fatalf("len = %d, want all 8 verbs", len(run))
	}
}

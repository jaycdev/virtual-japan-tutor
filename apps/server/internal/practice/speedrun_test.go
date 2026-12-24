package practice_test

import (
	"context"
	"reflect"
	"strconv"
	"testing"

	"github.com/google/uuid"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/mastery"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/practice"
)

func shippedPairs(t *testing.T) []practice.VerbPair {
	t.Helper()
	pairs, err := practice.VerbPairs()
	if err != nil {
		t.Fatal(err)
	}
	return pairs
}

func mustSpeedRun(t *testing.T, e *env, userID uuid.UUID, seed int64) *practice.Session {
	t.Helper()
	id, err := e.svc.StartVerbPairSession(context.Background(), userID, seed)
	if err != nil {
		t.Fatalf("StartVerbPairSession: %v", err)
	}
	sess, err := e.svc.GetSession(context.Background(), userID, id)
	if err != nil {
		t.Fatalf("GetSession: %v", err)
	}
	return sess
}

func (e *env) knowVerb(userID uuid.UUID, v practice.Verb, srs int) {
	ref := strconv.FormatInt(v.EntSeq, 10)
	e.mem.AddKnownItem(userID, mastery.KnownItem{
		Key: mastery.ItemKey{Kind: mastery.KindVocabulary, Ref: ref}, MaruMoriID: "Vocab/" + ref,
		SRSLevel: ptrInt(srs), Source: mastery.SourceMaruMori,
	})
}

// graduate gives a verb a long run of correct results over distinct days.
func (e *env) graduate(userID uuid.UUID, v practice.Verb) {
	for day := 10; day > 0; day-- {
		e.mem.AddPractice(userID, mastery.PracticeRecord{
			Key:        mastery.ItemKey{Kind: mastery.KindVocabulary, Ref: strconv.FormatInt(v.EntSeq, 10)},
			Correct:    true,
			AnsweredAt: e.clock.Now().AddDate(0, 0, -day),
		})
	}
}

func refs(sess *practice.Session) map[string]bool {
	out := map[string]bool{}
	for _, ex := range sess.Exercises {
		out[ex.Item.Ref] = true
	}
	return out
}

func ref(v practice.Verb) string { return strconv.FormatInt(v.EntSeq, 10) }

// bobUID knows nothing, and still gets a full run of the documented shape.
func TestSpeedRunForANewLearner(t *testing.T) {
	e := newEnv(t)
	pairs := shippedPairs(t)
	sess := mustSpeedRun(t, e, bobUID, 5)

	if len(sess.Exercises) != 15 || sess.TargetSize != 15 || sess.Skipped != 0 {
		t.Fatalf("len=%d target=%d skipped=%d, want 15/15/0", len(sess.Exercises), sess.TargetSize, sess.Skipped)
	}
	if len(refs(sess)) != 15 {
		t.Errorf("a verb is the answer more than once: %v", refs(sess))
	}
	intransitive := 0
	for i, ex := range sess.Exercises {
		var pair practice.VerbPair
		for _, p := range pairs {
			for _, sc := range p.Scenes {
				if sc.ID == ex.Scene.ID {
					pair = p
				}
			}
		}
		verb := pair.Transitive
		if ex.Scene.Answer == practice.SideIntransitive {
			verb = pair.Intransitive
			intransitive++
		}
		if ex.ID != "e"+strconv.Itoa(i+1) || ex.Kind != practice.ExerciseVerbPair ||
			ex.Item != (mastery.ItemKey{Kind: mastery.KindVocabulary, Ref: ref(verb)}) ||
			ex.Prompt != ex.Scene.Text || ex.Instruction != "Type the missing verb." ||
			len(ex.Options) != 0 || ex.CorrectOptionID != "" {
			t.Errorf("exercise %d = %+v (verb %+v)", i, ex, verb)
		}
	}
	if intransitive != 9 {
		t.Errorf("intransitive = %d, want 9", intransitive)
	}
}

func TestSpeedRunIsDeterministicForASeed(t *testing.T) {
	e := newEnv(t)
	for _, p := range shippedPairs(t)[:4] {
		e.knowVerb(alice, p.Intransitive, 3)
	}
	a, b := mustSpeedRun(t, e, alice, 9), mustSpeedRun(t, e, alice, 9)
	if a.ID == b.ID || !reflect.DeepEqual(a.Exercises, b.Exercises) {
		t.Errorf("same seed built different runs:\n%+v\n%+v", a.Exercises, b.Exercises)
	}
	if reflect.DeepEqual(a.Exercises, mustSpeedRun(t, e, alice, 10).Exercises) {
		t.Error("a different seed built the same run")
	}
}

func TestSpeedRunNeverPutsAPairBackToBack(t *testing.T) {
	e := newEnv(t)
	pairOf := map[string]string{}
	for _, p := range shippedPairs(t) {
		pairOf[ref(p.Intransitive)], pairOf[ref(p.Transitive)] = p.ID, p.ID
	}
	for seed := int64(1); seed <= 500; seed++ {
		sess := mustSpeedRun(t, e, bobUID, seed)
		for i := 1; i < len(sess.Exercises); i++ {
			if pairOf[sess.Exercises[i].Item.Ref] == pairOf[sess.Exercises[i-1].Item.Ref] {
				t.Fatalf("seed %d: pair %s back to back at %d", seed, pairOf[sess.Exercises[i].Item.Ref], i)
			}
		}
	}
}

// Each side takes exactly its weakest verbs: 9 of the 10 intransitive and 6 of
// the 10 transitive. SRS Levels are scrambled against the data order.
func TestSpeedRunTakesTheLowestMasteryFirst(t *testing.T) {
	e := newEnv(t)
	pairs := shippedPairs(t)
	intransitiveSRS := []int{5, 9, 2, 8, 1, 7, 3, 8, 6, 4}
	transitiveSRS := []int{8, 3, 7, 1, 9, 5, 9, 2, 6, 4}
	want := map[string]bool{}
	for i, p := range pairs {
		e.knowVerb(alice, p.Intransitive, intransitiveSRS[i])
		e.knowVerb(alice, p.Transitive, transitiveSRS[i])
		if intransitiveSRS[i] <= 8 {
			want[ref(p.Intransitive)] = true
		}
		if transitiveSRS[i] <= 6 {
			want[ref(p.Transitive)] = true
		}
	}
	if len(pairs) != 10 || len(want) != 15 {
		t.Fatalf("pairs=%d want=%d; the SRS Levels assume 10 pairs", len(pairs), len(want))
	}
	for seed := int64(1); seed <= 40; seed++ {
		if got := refs(mustSpeedRun(t, e, alice, seed)); !reflect.DeepEqual(got, want) {
			t.Fatalf("seed %d picked %v, want the weakest %v", seed, got, want)
		}
	}
}

// Known and not graduated, then a Known verb's partner, then graduated, then
// verbs of pairs with neither Known.
func TestSpeedRunVerbPreference(t *testing.T) {
	pairs := shippedPairs(t)

	t.Run("partners and graduated verbs beat unknown pairs", func(t *testing.T) {
		e := newEnv(t)
		// Transitive side (6 slots): one Known, three partners of Known
		// verbs, one graduated; only one slot is left for unknown pairs.
		e.knowVerb(alice, pairs[4].Transitive, 8)
		for _, p := range pairs[:3] {
			e.knowVerb(alice, p.Intransitive, 2)
		}
		e.knowVerb(alice, pairs[3].Transitive, 8)
		e.graduate(alice, pairs[3].Transitive)
		for seed := int64(1); seed <= 40; seed++ {
			got := refs(mustSpeedRun(t, e, alice, seed))
			for _, i := range []int{0, 1, 2, 3, 4} {
				if !got[ref(pairs[i].Transitive)] {
					t.Fatalf("seed %d left out the transitive verb of %s", seed, pairs[i].ID)
				}
			}
		}
	})

	t.Run("graduated verbs come after partners", func(t *testing.T) {
		e := newEnv(t)
		for _, p := range pairs[:6] {
			e.knowVerb(alice, p.Intransitive, 2)
		}
		e.knowVerb(alice, pairs[7].Transitive, 8)
		e.graduate(alice, pairs[7].Transitive)
		for seed := int64(1); seed <= 40; seed++ {
			if refs(mustSpeedRun(t, e, alice, seed))[ref(pairs[7].Transitive)] {
				t.Fatalf("seed %d used a graduated verb while six partners were available", seed)
			}
		}
	})
}

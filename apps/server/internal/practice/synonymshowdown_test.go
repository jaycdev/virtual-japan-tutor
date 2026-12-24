package practice_test

import (
	"context"
	"errors"
	"reflect"
	"slices"
	"strconv"
	"testing"

	"github.com/google/uuid"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/mastery"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/practice"
)

// showdownEnv gives every shipped expression an Item.
func showdownEnv(t *testing.T) (*env, map[string]mastery.ItemKey) {
	t.Helper()
	e := newEnv(t)
	items := map[string]mastery.ItemKey{} // by expression text
	next := int64(100)
	for _, set := range shippedSets(t) {
		for _, w := range set.Words {
			if _, ok := items[w.Text]; ok {
				continue
			}
			if w.Grammar != nil {
				next++
				e.content.AddGrammarPoint(*w.Grammar, next)
				items[w.Text] = mastery.ItemKey{Kind: mastery.KindGrammar, Ref: itoa(next)}
			} else {
				e.content.AddVocab(w.EntSeq, practice.Word{Display: w.Text, Meanings: []string{"m"}})
				items[w.Text] = mastery.ItemKey{Kind: mastery.KindVocabulary, Ref: itoa(w.EntSeq)}
			}
		}
	}
	return e, items
}

func mustShowdown(t *testing.T, e *env, userID uuid.UUID, seed int64) *practice.Session {
	t.Helper()
	id, err := e.svc.Start(context.Background(), userID, practice.ModeSynonymShowdown, seed)
	if err != nil {
		t.Fatalf("Start: %v", err)
	}
	sess, err := e.svc.GetSession(context.Background(), userID, id)
	if err != nil {
		t.Fatalf("GetSession: %v", err)
	}
	return sess
}

func setOf(t *testing.T, ex practice.Exercise) practice.ConfusableSet {
	t.Helper()
	for _, set := range shippedSets(t) {
		for _, sc := range set.Sentences {
			if sc.Text == ex.Prompt {
				return set
			}
		}
	}
	t.Fatalf("no set holds %q", ex.Prompt)
	return practice.ConfusableSet{}
}

// answers maps each set id to the expressions that are answers in the run.
func answers(t *testing.T, sess *practice.Session) map[string][]string {
	t.Helper()
	out := map[string][]string{}
	for _, ex := range sess.Exercises {
		id := setOf(t, ex).ID
		out[id] = append(out[id], ex.Confusable.Answer)
	}
	return out
}

func TestShowdownRunShape(t *testing.T) {
	e, items := showdownEnv(t)
	for seed := int64(1); seed <= 40; seed++ {
		sess := mustShowdown(t, e, bobUID, seed)
		if len(sess.Exercises) != 16 || sess.TargetSize != 16 || sess.Skipped != 0 {
			t.Fatalf("seed %d: len=%d target=%d skipped=%d", seed, len(sess.Exercises), sess.TargetSize, sess.Skipped)
		}
		used := map[mastery.ItemKey]bool{}
		previous := ""
		for i, ex := range sess.Exercises {
			set := setOf(t, ex)
			if set.ID == previous {
				t.Errorf("seed %d: two sentences of set %s follow each other", seed, set.ID)
			}
			previous = set.ID
			if used[ex.Item] {
				t.Errorf("seed %d: %s is the answer twice", seed, ex.Confusable.Answer)
			}
			used[ex.Item] = true
			var texts, want []string
			for _, o := range ex.Options {
				texts = append(texts, o.Text)
				if o.ID == ex.CorrectOptionID && (o.Text != ex.Confusable.Answer || ex.Item != items[o.Text]) {
					t.Errorf("seed %d: correct option %q, item %+v", seed, o.Text, ex.Item)
				}
			}
			for _, w := range set.Words {
				want = append(want, w.Text)
			}
			slices.Sort(texts)
			slices.Sort(want)
			if !slices.Equal(texts, want) {
				t.Errorf("seed %d: options %v, want %v", seed, texts, want)
			}
			if ex.ID != "e"+strconv.Itoa(i+1) || ex.Kind != practice.ExerciseConfusable ||
				ex.Instruction != "Pick the expression that fits." || ex.Confusable.Cue == "" || ex.Confusable.Reason == "" {
				t.Errorf("seed %d: exercise = %+v", seed, ex)
			}
		}
		for id, list := range answers(t, sess) {
			if len(list) != 2 || list[0] == list[1] {
				t.Errorf("seed %d: set %s answers = %v, want 2 different", seed, id, list)
			}
		}
	}
}

func TestShowdownIsDeterministicForASeed(t *testing.T) {
	e, _ := showdownEnv(t)
	a, b := mustShowdown(t, e, bobUID, 9), mustShowdown(t, e, bobUID, 9)
	if a.ID == b.ID || !reflect.DeepEqual(a.Exercises, b.Exercises) {
		t.Error("the same seed built different runs")
	}
	if reflect.DeepEqual(a.Exercises, mustShowdown(t, e, bobUID, 10).Exercises) {
		t.Error("a different seed built the same run")
	}
}

func (e *env) knowItem(userID uuid.UUID, key mastery.ItemKey, srs int) {
	e.mem.AddKnownItem(userID, mastery.KnownItem{
		Key: key, MaruMoriID: string(key.Kind) + "/" + key.Ref, SRSLevel: ptrInt(srs), Source: mastery.SourceMaruMori,
	})
}

func (e *env) graduateItem(userID uuid.UUID, key mastery.ItemKey) {
	for day := 10; day > 0; day-- {
		e.mem.AddPractice(userID, mastery.PracticeRecord{Key: key, Correct: true, AnsweredAt: e.clock.Now().AddDate(0, 0, -day)})
	}
}

// Weakest Known Items first, then ones that aren't Known, graduated ones last.
func TestShowdownPrefersWeakExpressions(t *testing.T) {
	e, items := showdownEnv(t)
	// cause: the Known one and one unknown; never the graduated one.
	e.knowItem(bobUID, items["くせに"], 8)
	e.knowItem(bobUID, items["せいで"], 9)
	e.graduateItem(bobUID, items["せいで"])
	// timing: the two weakest of three Known.
	e.knowItem(bobUID, items["まま"], 1)
	e.knowItem(bobUID, items["ばかり"], 8)
	e.knowItem(bobUID, items["ところ"], 2)

	for seed := int64(1); seed <= 20; seed++ {
		got := answers(t, mustShowdown(t, e, bobUID, seed))
		for id, want := range map[string][]string{"cause": {"くせに", "おかげで"}, "timing": {"まま", "ところ"}} {
			slices.Sort(got[id])
			slices.Sort(want)
			if !slices.Equal(got[id], want) {
				t.Errorf("seed %d: %s = %v, want %v", seed, id, got[id], want)
			}
		}
	}
}

func TestShowdownSkipsSentencesWithoutAnItem(t *testing.T) {
	e := newEnv(t)
	var first practice.ConfusableSet = shippedSets(t)[0]
	e.content.AddGrammarPoint(*first.Words[0].Grammar, 101)
	e.content.AddGrammarPoint(*first.Words[1].Grammar, 102)

	sess := mustShowdown(t, e, bobUID, 3)
	if got := answers(t, sess)[first.ID]; len(sess.Exercises) != 2 || len(got) != 2 {
		t.Fatalf("answers = %v of %d exercises", got, len(sess.Exercises))
	}
	for _, ex := range sess.Exercises {
		if ex.Confusable.Answer == first.Words[2].Text || len(ex.Options) != 3 {
			t.Errorf("exercise = %+v", ex)
		}
	}
}

func TestShowdownWithNoUsableSentences(t *testing.T) {
	e := newEnv(t)
	_, err := e.svc.Start(context.Background(), bobUID, practice.ModeSynonymShowdown, 1)
	if !errors.Is(err, practice.ErrNoConfusables) {
		t.Fatalf("err = %v, want ErrNoConfusables", err)
	}
}

// An option is marked by id, once, and recorded against the right answer.
func TestShowdownMarking(t *testing.T) {
	e, _ := showdownEnv(t)
	ctx := context.Background()
	sess := mustShowdown(t, e, bobUID, 2)
	ex := sess.Exercises[0]
	text := ex.Confusable.Answer
	if _, err := e.svc.Submit(ctx, bobUID, sess.ID, ex.ID, practice.Input{Text: &text}); err == nil {
		t.Error("typed text was accepted")
	}
	wrong := "a"
	if ex.CorrectOptionID == wrong {
		wrong = "b"
	}
	res, err := e.svc.Submit(ctx, bobUID, sess.ID, ex.ID, practice.Input{OptionID: &wrong})
	if err != nil || res.Correct || res.Retry || res.CorrectOptionID != ex.CorrectOptionID {
		t.Fatalf("res = %+v, %v", res, err)
	}
	records, err := e.mem.PracticeResults(ctx, bobUID)
	if err != nil {
		t.Fatal(err)
	}
	if len(records) != 1 || records[0].Key != ex.Item || records[0].Correct {
		t.Errorf("records = %+v", records)
	}
}

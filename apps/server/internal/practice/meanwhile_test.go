package practice_test

import (
	"context"
	"errors"
	"os"
	"reflect"
	"slices"
	"testing"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/mastery"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/practice"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/refdata"
)

func shippedMeanwhile(t *testing.T) []practice.MeanwhileSentence {
	t.Helper()
	sentences, err := practice.MeanwhileSentences()
	if err != nil {
		t.Fatal(err)
	}
	return sentences
}

func TestShippedMeanwhile(t *testing.T) {
	sentences := shippedMeanwhile(t)
	if len(sentences) != 30 {
		t.Errorf("sentences = %d, want 30", len(sentences))
	}
	count := map[string]int{}
	for _, s := range sentences {
		count[s.Grammar.Pattern]++
	}
	want := map[string]int{"間": 5, "間に": 5, "ながら": 5, "うちに": 5, "中": 5, "最中に": 5}
	if !reflect.DeepEqual(count, want) {
		t.Errorf("per point = %v, want %v", count, want)
	}
}

// Every Grammar Point in the data is in the catalogue the app imports.
func TestMeanwhileGrammarPointsAreInTheCatalogue(t *testing.T) {
	f, err := os.Open("../../../../data/grammar/jlpt-grammar.csv")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	points, err := refdata.ParseGrammarCSV(f)
	if err != nil {
		t.Fatal(err)
	}
	catalogue := map[practice.GrammarRef]bool{}
	for _, p := range points {
		catalogue[practice.GrammarRef{Level: string(p.Level), Pattern: p.NormalisedPattern, Ordinal: p.Ordinal}] = true
	}
	for _, s := range shippedMeanwhile(t) {
		if !catalogue[s.Grammar] {
			t.Errorf("sentence %s: %+v is not in the Grammar Catalogue", s.ID, s.Grammar)
		}
	}
}

// meanwhileEnv puts every shipped Grammar Point but the skipped ones in the
// catalogue, returning the Item of each pattern.
func meanwhileEnv(t *testing.T, skip ...string) (*env, map[string]mastery.ItemKey) {
	t.Helper()
	e := newEnv(t)
	items := map[string]mastery.ItemKey{}
	next := int64(100)
	for _, s := range shippedMeanwhile(t) {
		if _, ok := items[s.Grammar.Pattern]; ok || slices.Contains(skip, s.Grammar.Pattern) {
			continue
		}
		next++
		e.content.AddGrammarPoint(s.Grammar, next)
		items[s.Grammar.Pattern] = mastery.ItemKey{Kind: mastery.KindGrammar, Ref: itoa(next)}
	}
	return e, items
}

func mustMeanwhile(t *testing.T, e *env, seed int64) *practice.Session {
	t.Helper()
	id, err := e.svc.Start(context.Background(), bobUID, practice.ModeMeanwhile, seed)
	if err != nil {
		t.Fatalf("Start: %v", err)
	}
	return e.mustGet(t, bobUID, id)
}

func checkMeanwhile(t *testing.T, seed int64, sess *practice.Session, items map[string]mastery.ItemKey) {
	t.Helper()
	size := 3 * len(items)
	if len(sess.Exercises) != size || sess.TargetSize != size {
		t.Fatalf("seed %d: len=%d target=%d, want %d", seed, len(sess.Exercises), sess.TargetSize, size)
	}
	sentences := shippedMeanwhile(t)
	count, prompts, previous := map[mastery.ItemKey]int{}, map[string]bool{}, mastery.ItemKey{}
	for i, ex := range sess.Exercises {
		n := slices.IndexFunc(sentences, func(s practice.MeanwhileSentence) bool { return s.Text == ex.Prompt })
		if n < 0 {
			t.Fatalf("seed %d: unknown prompt %q", seed, ex.Prompt)
		}
		s := sentences[n]
		count[ex.Item]++
		if ex.Item == previous {
			t.Errorf("seed %d: %s twice in a row", seed, s.Grammar.Pattern)
		}
		previous = ex.Item
		if prompts[ex.Prompt] {
			t.Errorf("seed %d: %q asked twice", seed, ex.Prompt)
		}
		prompts[ex.Prompt] = true
		var texts []string
		correct := ""
		for _, o := range ex.Options {
			texts = append(texts, o.Text)
			if o.ID == ex.CorrectOptionID {
				correct = o.Text
			}
		}
		slices.Sort(texts)
		want := slices.Clone(s.Options)
		slices.Sort(want)
		if !slices.Equal(texts, want) || correct != s.Options[0] || ex.Confusable.Answer != correct {
			t.Errorf("seed %d: %s options %v correct %q answer %q", seed, s.ID, texts, correct, ex.Confusable.Answer)
		}
		if ex.ID != "e"+itoa(int64(i+1)) || ex.Kind != practice.ExerciseConfusable ||
			ex.Instruction != "Pick the expression that fits." || ex.Item != items[s.Grammar.Pattern] ||
			ex.Confusable.Cue != s.Cue || ex.Confusable.Reason != s.Reason {
			t.Errorf("seed %d: exercise = %+v", seed, ex)
		}
	}
	for pattern, item := range items {
		if count[item] != 3 {
			t.Errorf("seed %d: %s asked %d times, want 3", seed, pattern, count[item])
		}
	}
}

func TestMeanwhileRunShape(t *testing.T) {
	e, items := meanwhileEnv(t)
	for seed := int64(1); seed <= 100; seed++ {
		checkMeanwhile(t, seed, mustMeanwhile(t, e, seed), items)
	}
	a, b := mustMeanwhile(t, e, 9), mustMeanwhile(t, e, 9)
	if a.ID == b.ID || !reflect.DeepEqual(a.Exercises, b.Exercises) {
		t.Error("the same seed built different runs")
	}
	if reflect.DeepEqual(a.Exercises, mustMeanwhile(t, e, 10).Exercises) {
		t.Error("a different seed built the same run")
	}
}

func TestMeanwhileSkipsPointsOutsideTheCatalogue(t *testing.T) {
	e, items := meanwhileEnv(t, "間", "中")
	for seed := int64(1); seed <= 20; seed++ {
		checkMeanwhile(t, seed, mustMeanwhile(t, e, seed), items)
	}
	_, err := newEnv(t).svc.Start(context.Background(), bobUID, practice.ModeMeanwhile, 1)
	if !errors.Is(err, practice.ErrNoMeanwhile) || practice.ErrNoMeanwhile.Code != "meanwhile_no_items" ||
		practice.ErrNoMeanwhile.Status != 409 {
		t.Errorf("err = %v", err)
	}
}

func (e *env) pick(t *testing.T, sess *practice.Session, ex practice.Exercise, right bool) {
	t.Helper()
	n := slices.IndexFunc(ex.Options, func(o practice.Option) bool { return (o.ID == ex.CorrectOptionID) == right })
	if _, err := e.svc.Submit(context.Background(), bobUID, sess.ID, ex.ID, practice.Input{OptionID: &ex.Options[n].ID}); err != nil {
		t.Fatalf("Submit %s: %v", ex.ID, err)
	}
}

// A run writes one record per Grammar Point, when its last sentence is
// finished: correct only if all of them were.
func TestMeanwhileRecordsEachGrammarPointOnce(t *testing.T) {
	e, items := meanwhileEnv(t)
	sess := mustMeanwhile(t, e, 1)
	missed := sess.Exercises[0].Item // missed once, on its first sentence
	asked, first := map[mastery.ItemKey]int{}, true
	for _, ex := range sess.Exercises {
		e.pick(t, sess, ex, !(first && ex.Item == missed))
		if ex.Item == missed {
			first = false
		}
		asked[ex.Item]++
		var want []bool
		if asked[ex.Item] == 3 {
			want = []bool{ex.Item != missed}
		}
		if got := e.outcomes(t, ex.Item); !slices.Equal(got, want) {
			t.Fatalf("%s: records %v after %d answers, want %v", ex.ID, got, asked[ex.Item], want)
		}
	}
	for pattern, item := range items {
		if got := e.outcomes(t, item); len(got) != 1 {
			t.Errorf("%s: records %v", pattern, got)
		}
	}
}

// Synonym Showdown's confusables are still recorded per Exercise, even if an
// Item were to repeat.
func TestShowdownRecordsEveryExercise(t *testing.T) {
	e, _ := showdownEnv(t)
	sess := mustShowdown(t, e, bobUID, 1)
	sess.Exercises[1].Item = sess.Exercises[0].Item
	if err := e.store.Put(context.Background(), sess); err != nil {
		t.Fatal(err)
	}
	e.pick(t, sess, sess.Exercises[0], false)
	e.pick(t, sess, sess.Exercises[1], true)
	if got := e.outcomes(t, sess.Exercises[0].Item); !slices.Equal(got, []bool{false, true}) {
		t.Errorf("records = %v", got)
	}
}

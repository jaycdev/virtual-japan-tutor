package practice_test

import (
	"context"
	"errors"
	"os"
	"reflect"
	"slices"
	"testing"

	"github.com/google/uuid"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/mastery"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/practice"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/refdata"
)

func shippedParticles(t *testing.T) []practice.ParticleSentence {
	t.Helper()
	sentences, err := practice.ParticleSentences()
	if err != nil {
		t.Fatal(err)
	}
	return sentences
}

func TestShippedParticles(t *testing.T) {
	if n := len(shippedParticles(t)); n != 36 {
		t.Errorf("sentences = %d, want 36", n)
	}
}

// Every Grammar Point in the data is in the catalogue the app imports.
func TestParticleGrammarPointsAreInTheCatalogue(t *testing.T) {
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
	for _, s := range shippedParticles(t) {
		if !catalogue[s.Grammar] {
			t.Errorf("sentence %s: %+v is not in the Grammar Catalogue", s.ID, s.Grammar)
		}
	}
}

// particleEnv puts every shipped Grammar Point in the catalogue, returning the
// Item of each pattern.
func particleEnv(t *testing.T, skip ...string) (*env, map[string]mastery.ItemKey) {
	t.Helper()
	e := newEnv(t)
	items := map[string]mastery.ItemKey{}
	next := int64(100)
	for _, s := range shippedParticles(t) {
		if _, ok := items[s.Grammar.Pattern]; ok || slices.Contains(skip, s.Grammar.Pattern) {
			continue
		}
		next++
		e.content.AddGrammarPoint(s.Grammar, next)
		items[s.Grammar.Pattern] = mastery.ItemKey{Kind: mastery.KindGrammar, Ref: itoa(next)}
	}
	return e, items
}

func mustSprint(t *testing.T, e *env, userID uuid.UUID, seed int64) *practice.Session {
	t.Helper()
	id, err := e.svc.Start(context.Background(), userID, practice.ModeParticleSprint, seed)
	if err != nil {
		t.Fatalf("Start: %v", err)
	}
	return e.mustGet(t, userID, id)
}

func (e *env) mustGet(t *testing.T, userID uuid.UUID, id string) *practice.Session {
	t.Helper()
	sess, err := e.svc.GetSession(context.Background(), userID, id)
	if err != nil {
		t.Fatalf("GetSession: %v", err)
	}
	return sess
}

func checkSprint(t *testing.T, seed int64, sess *practice.Session, size int) {
	t.Helper()
	if len(sess.Exercises) != size || sess.TargetSize != size {
		t.Fatalf("seed %d: len=%d target=%d, want %d", seed, len(sess.Exercises), sess.TargetSize, size)
	}
	count, prompts, previous := map[string]int{}, map[string]bool{}, ""
	for _, ex := range sess.Exercises {
		main := ex.Particle.Accept[0]
		count[main]++
		if count[main] > 4 {
			t.Errorf("seed %d: %s is the main answer more than 4 times", seed, main)
		}
		if main == previous {
			t.Errorf("seed %d: %s twice in a row", seed, main)
		}
		previous = main
		if prompts[ex.Prompt] {
			t.Errorf("seed %d: %q asked twice", seed, ex.Prompt)
		}
		prompts[ex.Prompt] = true
		if ex.Kind != practice.ExerciseParticle || ex.Instruction != "Type the missing particle." ||
			ex.Item.Kind != mastery.KindGrammar || ex.Particle.Cue == "" || ex.Particle.Reason == "" {
			t.Errorf("seed %d: exercise = %+v", seed, ex)
		}
	}
}

func TestParticleSprintRunShape(t *testing.T) {
	e, _ := particleEnv(t)
	for seed := int64(1); seed <= 60; seed++ {
		checkSprint(t, seed, mustSprint(t, e, bobUID, seed), 15)
	}
	a, b := mustSprint(t, e, bobUID, 9), mustSprint(t, e, bobUID, 9)
	if a.ID == b.ID || !reflect.DeepEqual(a.Exercises, b.Exercises) {
		t.Error("the same seed built different runs")
	}
}

func TestParticleSprintAsksTheWeakestParticlesFirst(t *testing.T) {
	e, items := particleEnv(t)
	for _, pattern := range []string{"に", "で", "を", "が", "と", "から", "まで", "より"} {
		key, level := items[pattern], 8
		if pattern == "と" || pattern == "まで" || pattern == "より" || pattern == "が" {
			level = 1
		}
		e.knowItem(bobUID, key, level)
	}
	for seed := int64(1); seed <= 20; seed++ {
		sess := mustSprint(t, e, bobUID, seed)
		checkSprint(t, seed, sess, 15)
		count := map[string]int{}
		for _, ex := range sess.Exercises {
			count[ex.Particle.Accept[0]]++
		}
		// Every sentence of the weak particles, up to the limit.
		for pattern, want := range map[string]int{"と": 3, "まで": 3, "より": 1, "が": 4} {
			if count[pattern] != want {
				t.Errorf("seed %d: %s asked %d times, want %d", seed, pattern, count[pattern], want)
			}
		}
	}
}

func TestParticleSprintSkipsSentencesOutsideTheCatalogue(t *testing.T) {
	e, _ := particleEnv(t, "に", "で")
	for _, ex := range mustSprint(t, e, bobUID, 1).Exercises {
		if main := ex.Particle.Accept[0]; main == "に" || main == "で" {
			t.Errorf("asked %s", main)
		}
	}
	_, err := newEnv(t).svc.Start(context.Background(), bobUID, practice.ModeParticleSprint, 1)
	if !errors.Is(err, practice.ErrNoParticles) || practice.ErrNoParticles.Code != "particle_sprint_no_items" ||
		practice.ErrNoParticles.Status != 409 {
		t.Errorf("err = %v", err)
	}
}

// oneSprint is a session holding the shipped sentences with these ids, so
// marking can be tested on known content.
func (e *env) oneSprint(t *testing.T, items map[string]mastery.ItemKey, ids ...string) *practice.Session {
	t.Helper()
	sess := mustSprint(t, e, bobUID, 1)
	sess.Exercises = nil
	for i, id := range ids {
		n := slices.IndexFunc(shippedParticles(t), func(s practice.ParticleSentence) bool { return s.ID == id })
		s := shippedParticles(t)[n]
		sess.Exercises = append(sess.Exercises, practice.Exercise{
			ID: "e" + itoa(int64(i+1)), Kind: practice.ExerciseParticle, Item: items[s.Grammar.Pattern],
			Prompt: s.Text, Particle: &s,
		})
	}
	sess.Answers = make([]practice.Answer, len(ids))
	sess.Done = make([]bool, len(ids))
	sess.Attempts = make([]int, len(ids))
	sess.ReadingSteps = make([]practice.ReadingStep, len(ids))
	if err := e.store.Put(context.Background(), sess); err != nil {
		t.Fatal(err)
	}
	return sess
}

func (e *env) send(t *testing.T, sess *practice.Session, ex, text string) practice.AnswerResult {
	t.Helper()
	in := practice.Input{Text: &text}
	if text == "" {
		in = practice.Input{GiveUp: true}
	}
	res, err := e.svc.Submit(context.Background(), bobUID, sess.ID, ex, in)
	if err != nil {
		t.Fatalf("Submit %s %q: %v", ex, text, err)
	}
	return res
}

func (e *env) outcomes(t *testing.T, key mastery.ItemKey) []bool {
	t.Helper()
	all, err := e.mem.PracticeResults(context.Background(), bobUID)
	if err != nil {
		t.Fatal(err)
	}
	var out []bool
	for _, r := range all {
		if r.Key == key {
			out = append(out, r.Correct)
		}
	}
	return out
}

func TestParticleVerdicts(t *testing.T) {
	// p32 accepts から and names で; p03 accepts に and と.
	for _, tc := range []struct {
		sentence, text, verdict string
		correct, open           bool
	}{
		{"p32", "から", practice.VerdictCorrect, true, false},
		{"p32", " カラ。", practice.VerdictCorrect, true, false},
		{"p32", "ｶﾗ", practice.VerdictCorrect, true, false},
		{"p03", "と", practice.VerdictCorrect, true, false},
		{"p32", "で", practice.VerdictAlsoFits, false, true},
		{"p32", "ﾃﾞ", practice.VerdictAlsoFits, false, true},
		{"p32", "は", practice.VerdictAlsoFits, false, true},
		{"p32", "モ", practice.VerdictAlsoFits, false, true},
		{"p32", "に", practice.VerdictOtherParticle, false, false},
		{"p32", "ヘ", practice.VerdictOtherParticle, false, false},
		{"p32", "や", practice.VerdictUnrecognised, false, true},
		{"p32", "", practice.VerdictUnrecognised, false, false},
	} {
		e, items := particleEnv(t)
		sess := e.oneSprint(t, items, tc.sentence)
		res := e.send(t, sess, "e1", tc.text)
		if res.Verdict != tc.verdict || res.Correct != tc.correct || res.Retry != tc.open {
			t.Errorf("%s %q: %+v", tc.sentence, tc.text, res)
		}
		var want []bool
		if !tc.open {
			want = []bool{tc.correct}
		}
		if got := e.outcomes(t, sess.Exercises[0].Item); !slices.Equal(got, want) {
			t.Errorf("%s %q: records %v, want %v", tc.sentence, tc.text, got, want)
		}
	}
}

// は and も never use up the free retry, however often they are sent.
func TestParticleAlsoFitsKeepsTheFreeRetry(t *testing.T) {
	e, items := particleEnv(t)
	sess := e.oneSprint(t, items, "p32")
	for _, text := range []string{"は", "は", "も", "で"} {
		if res := e.send(t, sess, "e1", text); !res.Retry {
			t.Fatalf("%s: %+v", text, res)
		}
	}
	if res := e.send(t, sess, "e1", "や"); !res.Retry {
		t.Fatalf("first unrecognised: %+v", res)
	}
	if res := e.send(t, sess, "e1", "は"); !res.Retry || res.Verdict != practice.VerdictAlsoFits {
		t.Fatalf("after a try: %+v", res)
	}
	if res := e.send(t, sess, "e1", "や"); res.Retry || res.Correct || res.Verdict != practice.VerdictUnrecognised ||
		res.State != practice.StateComplete {
		t.Fatalf("second unrecognised: %+v", res)
	}
	if got := e.outcomes(t, sess.Exercises[0].Item); !slices.Equal(got, []bool{false}) {
		t.Errorf("records = %v", got)
	}
}

// A Grammar Point is recorded once, when its last sentence is finished:
// correct only if all of them were.
func TestParticleSprintRecordsEachGrammarPointOnce(t *testing.T) {
	for name, answers := range map[string]struct {
		first string
		want  bool
	}{"all right": {"に", true}, "one miss": {"を", false}} {
		e, items := particleEnv(t)
		sess := e.oneSprint(t, items, "p01", "p09", "p02", "p06")
		ni, de := items["に"], items["で"]
		e.send(t, sess, "e1", answers.first)
		e.send(t, sess, "e3", "に")
		if got := e.outcomes(t, ni); got != nil {
			t.Fatalf("%s: recorded before the last sentence: %v", name, got)
		}
		// Sent again, as after a lost reply.
		if _, err := e.svc.Submit(context.Background(), bobUID, sess.ID, "e3", practice.Input{GiveUp: true}); !errors.Is(err, practice.ErrAlreadyAnswered) {
			t.Fatalf("%s: resend: %v", name, err)
		}
		e.send(t, sess, "e2", "で")
		if got := e.outcomes(t, de); !slices.Equal(got, []bool{true}) {
			t.Fatalf("%s: で records %v", name, got)
		}
		res := e.send(t, sess, "e4", "に")
		if !res.Correct || res.State != practice.StateComplete {
			t.Fatalf("%s: last = %+v", name, res)
		}
		if got := e.outcomes(t, ni); !slices.Equal(got, []bool{answers.want}) {
			t.Errorf("%s: に records %v, want [%v]", name, got, answers.want)
		}
		if got := e.outcomes(t, de); len(got) != 1 {
			t.Errorf("%s: で records %v", name, got)
		}
	}
}

func TestParticleIsNotAnsweredWithAnOption(t *testing.T) {
	e, items := particleEnv(t)
	sess := e.oneSprint(t, items, "p01")
	option := "a"
	var perr *practice.Error
	if _, err := e.svc.Submit(context.Background(), bobUID, sess.ID, "e1", practice.Input{OptionID: &option}); !errors.As(err, &perr) || perr.Status != 400 {
		t.Errorf("err = %v", err)
	}
	if _, err := e.svc.Submit(context.Background(), bobUID, sess.ID, "e1", practice.Input{Skip: true}); !errors.As(err, &perr) || perr.Status != 400 {
		t.Errorf("skip: %v", err)
	}
}

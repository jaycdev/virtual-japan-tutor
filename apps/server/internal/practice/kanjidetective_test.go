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

// detectiveWord is an N3 word with one plain reading and one gloss.
func detectiveWord(entSeq int64, written, reading, gloss string) practice.DetectiveWord {
	return practice.DetectiveWord{
		EntSeq: entSeq, Written: written, Common: true,
		Readings: []practice.DetectiveReading{{Text: reading}},
		Glosses:  []string{gloss},
	}
}

func (e *env) knowKanji(userID uuid.UUID, literals ...string) {
	for _, literal := range literals {
		e.mem.AddKnownItem(userID, mastery.KnownItem{
			Key: mastery.ItemKey{Kind: mastery.KindKanji, Ref: literal}, MaruMoriID: "Kanji/" + literal,
			SRSLevel: ptrInt(3), Source: mastery.SourceMaruMori,
		})
	}
}

// fillers are N3 words no run can use (kana only), so they only serve as
// distractors.
func fillers() []practice.DetectiveWord {
	var out []practice.DetectiveWord
	for i, gloss := range []string{"cat", "dog", "bird", "fish"} {
		out = append(out, detectiveWord(int64(900+i), "", "か", gloss))
	}
	return out
}

func mustDetective(t *testing.T, e *env, userID uuid.UUID, seed int64) *practice.Session {
	t.Helper()
	id, err := e.svc.Start(context.Background(), userID, practice.ModeKanjiDetective, seed)
	if err != nil {
		t.Fatalf("Start: %v", err)
	}
	sess, err := e.svc.GetSession(context.Background(), userID, id)
	if err != nil {
		t.Fatalf("GetSession: %v", err)
	}
	return sess
}

func prompts(sess *practice.Session) []string {
	var out []string
	for _, ex := range sess.Exercises {
		out = append(out, ex.Prompt)
	}
	slices.Sort(out)
	return out
}

func TestKanjiDetectiveTakesOnlyUnknownWordsOfKnownKanji(t *testing.T) {
	e := newEnv(t)
	e.content.N3 = append(fillers(),
		detectiveWord(1, "学校", "がっこう", "school"),
		detectiveWord(2, "学生", "がくせい", "student"), // 生 is not known
		detectiveWord(3, "校長", "こうちょう", "principal"),
		detectiveWord(4, "学", "がく", "learning"),           // one character
		detectiveWord(5, "学校長", "がっこうちょう", "head"),        // known already, as vocabulary
		detectiveWord(6, "学ぶ", "まなぶ", "to learn"),         // not all kanji
		detectiveWord(7, "学校長学校", "x", "too long"),        // five characters
		detectiveWord(8, "長々", "ながなが", "at great length"), // 々 repeats 長
	)
	e.knowKanji(alice, "学", "校", "長")
	e.mem.AddKnownItem(alice, mastery.KnownItem{
		Key: mastery.ItemKey{Kind: mastery.KindVocabulary, Ref: "5"}, MaruMoriID: "Vocab/5",
		SRSLevel: ptrInt(2), Source: mastery.SourceMaruMori,
	})

	sess := mustDetective(t, e, alice, 3)
	want := []string{"学校", "校長", "長々"}
	slices.Sort(want)
	if got := prompts(sess); !reflect.DeepEqual(got, want) {
		t.Fatalf("run = %v, want %v", got, want)
	}
	for i, ex := range sess.Exercises {
		if ex.ID != "e"+strconv.Itoa(i+1) || ex.Kind != practice.ExerciseKanjiWord ||
			ex.Item.Kind != mastery.KindVocabulary || ex.Instruction != "Type the reading." {
			t.Errorf("exercise %d = %+v", i, ex)
		}
	}
	if sess.TargetSize != 3 || sess.Skipped != 0 {
		t.Errorf("target=%d skipped=%d", sess.TargetSize, sess.Skipped)
	}
}

// Words of Known kanji come first; N5/N4 kanji only fill what they leave.
func TestKanjiDetectiveFillsWithBeginnerKanji(t *testing.T) {
	e := newEnv(t)
	e.content.Beginner = []string{"山", "川"}
	var known []string
	for i := range 8 {
		literal := string(rune('一' + i))
		known = append(known, literal)
		e.content.N3 = append(e.content.N3, detectiveWord(int64(i+1), literal+literal, "よ", "known "+literal))
	}
	e.content.N3 = append(e.content.N3,
		detectiveWord(21, "山川", "やまかわ", "a"),
		detectiveWord(22, "川山", "かわやま", "b"),
		detectiveWord(23, "山山", "やまやま", "c"),
	)
	e.content.N3 = append(e.content.N3, fillers()...)
	e.knowKanji(alice, known...)

	for seed := int64(1); seed <= 20; seed++ {
		got := prompts(mustDetective(t, e, alice, seed))
		fill := 0
		for _, p := range got {
			if p == "山川" || p == "川山" || p == "山山" {
				fill++
			}
		}
		if len(got) != 10 || fill != 2 {
			t.Fatalf("seed %d: %v (%d filled), want 10 with 2 filled", seed, got, fill)
		}
	}
}

func TestKanjiDetectivePrefersCommonWordsAndIsSeeded(t *testing.T) {
	e := newEnv(t)
	for i := range 30 {
		literal := string(rune('一' + i))
		w := detectiveWord(int64(i+1), literal+literal, "よ", "gloss "+literal)
		w.Common = i < 12
		e.content.N3 = append(e.content.N3, w)
		e.knowKanji(alice, literal)
	}
	a, b := mustDetective(t, e, alice, 9), mustDetective(t, e, alice, 9)
	if len(a.Exercises) != 10 || a.ID == b.ID || !reflect.DeepEqual(a.Exercises, b.Exercises) {
		t.Fatalf("same seed built different runs:\n%+v\n%+v", a.Exercises, b.Exercises)
	}
	for _, ex := range a.Exercises {
		if n, _ := strconv.Atoi(ex.Item.Ref); n > 12 {
			t.Errorf("uncommon word %s picked while common ones were left", ex.Prompt)
		}
	}
	if reflect.DeepEqual(a.Exercises, mustDetective(t, e, alice, 10).Exercises) {
		t.Error("a different seed built the same run")
	}
}

func TestKanjiDetectiveReadingsAndOptions(t *testing.T) {
	e := newEnv(t)
	w := detectiveWord(1, "今日", "きょう", "today")
	w.Glosses = []string{"today", "this day", "cat"}
	w.Readings = []practice.DetectiveReading{
		{Text: "きょう"},
		{Text: "こんにち"},
		{Text: "こんじつ", Info: []string{"ok"}},
		{Text: "けふ", Info: []string{"ik"}},
		{Text: "きょー", Info: []string{"sk"}},
		{Text: "トゥデー", NoKanji: true},
		{Text: "こんちは", RestrictTo: []string{"今日は"}},
		{Text: "いまひ", RestrictTo: []string{"今日"}},
	}
	outdatedForm := detectiveWord(2, "今日", "きょう", "nowadays")
	outdatedForm.WrittenInfo = []string{"oK"}
	noReading := detectiveWord(3, "日日", "ひび", "daily")
	noReading.Readings[0].Info = []string{"ok"}
	e.content.N3 = append(fillers(), w, outdatedForm, noReading)
	e.knowKanji(alice, "今", "日")

	sess := mustDetective(t, e, alice, 1)
	if len(sess.Exercises) != 1 {
		t.Fatalf("run = %v, want only 今日", prompts(sess))
	}
	ex := sess.Exercises[0]
	if want := []string{"きょう", "こんにち", "いまひ"}; !reflect.DeepEqual(ex.Detective.Accept, want) {
		t.Errorf("accept = %v, want %v", ex.Detective.Accept, want)
	}
	if ex.Detective.Meaning != "today" || len(ex.Options) != 4 {
		t.Fatalf("meaning=%q options=%v", ex.Detective.Meaning, ex.Options)
	}
	for _, o := range ex.Options {
		isRight := o.ID == ex.CorrectOptionID
		if isRight != (o.Text == "today") {
			t.Errorf("option %+v, correct id %q", o, ex.CorrectOptionID)
		}
		// Never another gloss of the word itself.
		if o.Text == "this day" || o.Text == "cat" {
			t.Errorf("option %q is one of the word's own glosses", o.Text)
		}
	}
}

func TestKanjiDetectiveWithoutWordsIsNoItems(t *testing.T) {
	e := newEnv(t)
	e.content.N3 = append(fillers(), detectiveWord(1, "学校", "がっこう", "school"))
	_, err := e.svc.Start(context.Background(), alice, practice.ModeKanjiDetective, 1)
	if !errors.Is(err, practice.ErrNoKanjiWords) {
		t.Fatalf("err = %v, want ErrNoKanjiWords", err)
	}
}

// oneWord starts a run holding only 学校.
func oneWord(t *testing.T) (*env, *practice.Session) {
	t.Helper()
	e := newEnv(t)
	e.content.N3 = append(fillers(), detectiveWord(1, "学校", "がっこう", "school"))
	e.knowKanji(alice, "学", "校")
	return e, mustDetective(t, e, alice, 1)
}

func (e *env) answer(t *testing.T, sess *practice.Session, in practice.Input) practice.AnswerResult {
	t.Helper()
	out, err := e.svc.Submit(context.Background(), alice, sess.ID, "e1", in)
	if err != nil {
		t.Fatalf("Submit: %v", err)
	}
	return out
}

func typed(s string) practice.Input  { return practice.Input{Text: &s} }
func picked(s string) practice.Input { return practice.Input{OptionID: &s} }

func wrongOption(ex practice.Exercise) string {
	for _, o := range ex.Options {
		if o.ID != ex.CorrectOptionID {
			return o.ID
		}
	}
	return ""
}

func (e *env) records() []mastery.PracticeRecord {
	got, err := e.mem.PracticeResults(context.Background(), alice)
	if err != nil {
		panic(err)
	}
	return got
}

// An Exercise is correct only if both steps are; every outcome is one record.
func TestKanjiDetectiveBothStepsMustBeRight(t *testing.T) {
	for _, tc := range []struct {
		name            string
		readings        []string
		rightMeaning    bool
		reading, result bool
	}{
		{"both right", []string{"ガッコウ。"}, true, true, true},
		{"reading wrong", []string{"がくこう", "がくこう"}, true, false, false},
		{"meaning wrong", []string{"がっこう"}, false, true, false},
		{"both wrong", []string{"あ", "い"}, false, false, false},
		{"right on the free retry", []string{"あ", "がっこう"}, true, true, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			e, sess := oneWord(t)
			ex := sess.Exercises[0]
			var out practice.AnswerResult
			for i, reading := range tc.readings {
				out = e.answer(t, sess, typed(reading))
				if last := i == len(tc.readings)-1; !last && (!out.Retry || out.Step != practice.StepReading) {
					t.Fatalf("try %d = %+v, want a retry", i, out)
				}
				if len(e.records()) != 0 {
					t.Fatalf("a record was written at the reading step")
				}
			}
			if out.Retry || out.Step != practice.StepMeaning || out.Correct != tc.reading || out.State != practice.StateInProgress {
				t.Fatalf("reading = %+v, want the meaning step with correct=%v", out, tc.reading)
			}
			id := ex.CorrectOptionID
			if !tc.rightMeaning {
				id = wrongOption(ex)
			}
			out = e.answer(t, sess, picked(id))
			if out.Step != "" || out.Correct != tc.result || out.CorrectOptionID != ex.CorrectOptionID || out.State != practice.StateComplete {
				t.Fatalf("meaning = %+v, want correct=%v", out, tc.result)
			}
			got := e.records()
			want := mastery.ItemKey{Kind: mastery.KindVocabulary, Ref: "1"}
			if len(got) != 1 || got[0].Key != want || got[0].Correct != tc.result {
				t.Fatalf("records = %+v", got)
			}
		})
	}
}

func TestKanjiDetectiveShowAnswerEndsTheExercise(t *testing.T) {
	e, sess := oneWord(t)
	out := e.answer(t, sess, practice.Input{GiveUp: true})
	if out.Correct || out.Retry || out.Step != "" || out.State != practice.StateComplete {
		t.Fatalf("giveUp = %+v", out)
	}
	if got := e.records(); len(got) != 1 || got[0].Correct {
		t.Fatalf("records = %+v", got)
	}
}

func TestKanjiDetectiveRejectsTheOtherStepsInput(t *testing.T) {
	e, sess := oneWord(t)
	bad := func(in practice.Input) {
		t.Helper()
		_, err := e.svc.Submit(context.Background(), alice, sess.ID, "e1", in)
		var pErr *practice.Error
		if !errors.As(err, &pErr) || pErr.Status != 400 {
			t.Fatalf("err = %v, want a 400", err)
		}
	}
	bad(picked("a"))
	bad(typed(" 。"))
	e.answer(t, sess, typed("がっこう"))
	bad(typed("がっこう"))
	bad(practice.Input{GiveUp: true})
	bad(picked("z"))
	if len(e.records()) != 0 {
		t.Error("a rejected answer was recorded")
	}
}

func TestStartRejectsAnUnknownMode(t *testing.T) {
	e := newEnv(t)
	_, err := e.svc.Start(context.Background(), alice, "nonsense", 1)
	var pErr *practice.Error
	if !errors.As(err, &pErr) || pErr.Status != 400 {
		t.Fatalf("err = %v, want a 400", err)
	}
}

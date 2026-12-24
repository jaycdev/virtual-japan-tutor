package practice_test

import (
	"context"
	"errors"
	"slices"
	"strconv"
	"testing"
	"time"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/mastery"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/practice"
)

// target is a Target Word whose entry is written as forms and read as readings.
func target(entSeq int64, spelling, meaning string, forms, readings []string) practice.MinedTarget {
	t := practice.MinedTarget{EntSeq: entSeq, Spelling: spelling, Meaning: meaning, Forms: append(slices.Clone(forms), readings...)}
	for _, r := range readings {
		t.Readings = append(t.Readings, practice.DetectiveReading{Text: r})
	}
	return t
}

func mined(text, translation string, targets ...practice.MinedTarget) practice.MinedSentence {
	return practice.MinedSentence{Text: text, Translation: translation, Source: "Game", Targets: targets}
}

var (
	iku   = target(1, "行っ", "to go", []string{"行く"}, []string{"いく"})
	gakko = target(2, "学校", "school", []string{"学校"}, []string{"がっこう"})
)

func mustMined(t *testing.T, e *env, seed int64) *practice.Session {
	t.Helper()
	id, err := e.svc.Start(context.Background(), bobUID, practice.ModeMinedRecall, seed)
	if err != nil {
		t.Fatalf("Start: %v", err)
	}
	sess, err := e.svc.GetSession(context.Background(), bobUID, id)
	if err != nil {
		t.Fatalf("GetSession: %v", err)
	}
	return sess
}

func TestMinedRecallBlanksTheWholeWord(t *testing.T) {
	e := newEnv(t)
	e.content.AddMined(bobUID, mined("駅まで行ってください。", "Please go to the station.", iku))
	sess := mustMined(t, e, 1)
	ex := sess.Exercises[0]
	if len(sess.Exercises) != 1 || ex.Kind != practice.ExerciseMinedWord || ex.Prompt != "駅まで＿＿＿ください。" ||
		ex.Item != (mastery.ItemKey{Kind: mastery.KindVocabulary, Ref: "1"}) {
		t.Fatalf("exercise = %+v", ex)
	}
	want := practice.MinedAnswer{
		Answer: "行って", Accept: []string{"行って", "いって"},
		Cue: "Please go to the station.", Source: "Game", Meaning: "to go",
	}
	if m := *ex.Mined; m.Answer != want.Answer || !slices.Equal(m.Accept, want.Accept) || m.Cue != want.Cue ||
		m.Source != want.Source || m.Meaning != want.Meaning {
		t.Fatalf("answer = %+v, want %+v", m, want)
	}
}

// accepted reports whether the text is marked correct for the run's only word.
func accepted(t *testing.T, sentence practice.MinedSentence, text string) bool {
	t.Helper()
	e := newEnv(t)
	e.content.AddMined(bobUID, sentence)
	sess := mustMined(t, e, 1)
	res, err := e.svc.Submit(context.Background(), bobUID, sess.ID, "e1", practice.Input{Text: &text})
	if err != nil {
		t.Fatal(err)
	}
	return res.Correct
}

func TestMinedRecallAcceptedAnswers(t *testing.T) {
	inflected := mined("駅まで行ってください。", "", iku)
	// The dictionary form and its reading are not what is written there.
	for text, want := range map[string]bool{"行って": true, "いって": true, "イッテ。": true, "行く": false, "いく": false, "行っ": false} {
		if got := accepted(t, inflected, text); got != want {
			t.Errorf("行って: %q = %v, want %v", text, got, want)
		}
	}
	// A dictionary form takes the entry's reading, whatever the analyser says.
	market := mined("朝の市場は楽しい。", "", target(3, "市場", "market", []string{"市場"}, []string{"いちば"}))
	for text, want := range map[string]bool{"市場": true, "いちば": true, "しじょう": false} {
		if got := accepted(t, market, text); got != want {
			t.Errorf("市場: %q = %v, want %v", text, got, want)
		}
	}
	// The analyser takes 行っ for 行く, which is not this entry: no reading.
	okonau := mined("式を行って帰った。", "", target(4, "行っ", "to carry out", []string{"行う"}, []string{"おこなう"}))
	for text, want := range map[string]bool{"行って": true, "いって": false} {
		if got := accepted(t, okonau, text); got != want {
			t.Errorf("行う: %q = %v, want %v", text, got, want)
		}
	}
}

func TestMinedRecallCueNeverHoldsTheAnswer(t *testing.T) {
	e := newEnv(t)
	cases := []practice.MinedSentence{
		mined("私は学校が好きだ。", "", gakko),
		mined("あの学校は古い。", "That 学校 is old.", gakko),
	}
	cases[1].Source = "学校の怪談"
	for i, c := range cases {
		e := newEnv(t)
		e.content.AddMined(bobUID, c)
		m := mustMined(t, e, 1).Exercises[0].Mined
		if m.Cue != "school" {
			t.Errorf("case %d: cue = %q", i, m.Cue)
		}
		if i == 1 && m.Source != "" {
			t.Errorf("source = %q", m.Source)
		}
	}
	// Nothing left to cue with.
	e.content.AddMined(bobUID, mined("私は学校が好きだ。", "", target(2, "学校", "", []string{"学校"}, nil)))
	if _, err := e.svc.Start(context.Background(), bobUID, practice.ModeMinedRecall, 1); !errors.Is(err, practice.ErrNoMined) {
		t.Fatalf("err = %v", err)
	}
}

func TestMinedRecallWithNothingToAskIs409(t *testing.T) {
	for name, sentences := range map[string][]practice.MinedSentence{
		"no sentences": nil,
		"only unlocatable words": {
			mined("行って、また行った。", "", iku),
			mined("こんにちは。", "", gakko),
			mined("昨日は食べすぎた。", "", target(5, "食べ", "to eat", []string{"食べる"}, []string{"たべる"})),
		},
	} {
		e := newEnv(t)
		e.content.AddMined(bobUID, sentences...)
		_, err := e.svc.Start(context.Background(), bobUID, practice.ModeMinedRecall, 1)
		if !errors.Is(err, practice.ErrNoMined) {
			t.Errorf("%s: err = %v", name, err)
		}
	}
}

// word adds a sentence whose one Target Word is entry n.
func word(e *env, n int64) {
	s := strconv.FormatInt(n, 10)
	w := []string{"学校", "公園", "病院", "銀行", "図書館", "駅", "空港", "海", "山", "川", "森", "町"}[n%12]
	e.content.AddMined(bobUID, mined("これは"+w+"だ。"+s, "", target(n, w, "a place", []string{w}, nil)))
}

func TestMinedRecallOrdersByMastery(t *testing.T) {
	e := newEnv(t)
	for n := range int64(4) {
		word(e, n+1)
	}
	known := func(n int64, srs int) {
		e.mem.AddKnownItem(bobUID, mastery.KnownItem{
			Key: mastery.ItemKey{Kind: mastery.KindVocabulary, Ref: itoa(n)}, SRSLevel: ptrInt(srs), Source: mastery.SourceMaruMori,
		})
	}
	known(1, 8) // stronger than 2
	known(2, 1)
	known(3, 1) // graduated, and 4 isn't known
	for day := range 6 {
		e.mem.AddPractice(bobUID, mastery.PracticeRecord{
			Key: mastery.ItemKey{Kind: mastery.KindVocabulary, Ref: "3"}, Correct: true,
			AnsweredAt: e.clock.Now().Add(-time.Duration(day+1) * 24 * time.Hour),
		})
	}
	if got := runItems(mustMined(t, e, 1)); !slices.Equal(got, []string{"2", "1", "4", "3"}) {
		t.Fatalf("items = %v", got)
	}
}

func TestMinedRecallRunsOfTenAreSeeded(t *testing.T) {
	e := newEnv(t)
	for n := range int64(12) {
		word(e, n+1)
	}
	first := runItems(mustMined(t, e, 7))
	if len(first) != practice.MinedRecallSize || !slices.Equal(first, runItems(mustMined(t, e, 7))) {
		t.Fatalf("items = %v", first)
	}
	if slices.Equal(first, runItems(mustMined(t, e, 8))) {
		t.Fatalf("ties do not follow the seed: %v", first)
	}
}

// A second word from a sentence would be shown by the first one's prompt.
func TestMinedRecallNeverRepeatsASentence(t *testing.T) {
	both := mined("学校まで行ってください。", "", iku, gakko)
	e := newEnv(t)
	e.content.AddMined(bobUID, both)
	e.mem.AddKnownItem(bobUID, mastery.KnownItem{
		Key: mastery.ItemKey{Kind: mastery.KindVocabulary, Ref: "2"}, SRSLevel: ptrInt(1), Source: mastery.SourceMaruMori,
	})
	// One Exercise for the sentence: the Known Item goes before the other word.
	if got := runItems(mustMined(t, e, 1)); !slices.Equal(got, []string{"2"}) {
		t.Fatalf("items = %v", got)
	}
	// The same text mined from another Source would still show the other word.
	again := both
	again.Source = "Another game"
	e.content.AddMined(bobUID, again)
	if got := runItems(mustMined(t, e, 1)); !slices.Equal(got, []string{"2"}) {
		t.Fatalf("items = %v", got)
	}
}

// One prompt must not show the answer of another Exercise.
func TestMinedRecallNeverShowsAnotherAnswer(t *testing.T) {
	koen := target(3, "公園", "park", []string{"公園"}, []string{"こうえん"})
	e := newEnv(t)
	e.content.AddMined(bobUID,
		mined("私は学校が好きだ。", "", gakko),
		mined("学校の前に公園がある。", "", koen),
	)
	if got := runItems(mustMined(t, e, 1)); len(got) != 1 {
		t.Fatalf("items = %v, want one", got)
	}
}

func TestMinedRecallShowAnswerAndRetry(t *testing.T) {
	e := newEnv(t)
	ctx := context.Background()
	e.content.AddMined(bobUID, mined("私は学校が好きだ。", "", gakko), mined("駅まで行ってください。", "", iku))
	sess := mustMined(t, e, 1)
	wrong := "ねこ"
	res, err := e.svc.Submit(ctx, bobUID, sess.ID, "e1", practice.Input{Text: &wrong})
	if err != nil || !res.Retry {
		t.Fatalf("first miss = %+v, %v", res, err)
	}
	if _, err := e.svc.Submit(ctx, bobUID, sess.ID, "e2", practice.Input{GiveUp: true}); err != nil {
		t.Fatal(err)
	}
	var bad *practice.Error
	if _, err := e.svc.Submit(ctx, bobUID, sess.ID, "e1", practice.Input{Skip: true}); !errors.As(err, &bad) || bad.Status != 400 {
		t.Fatalf("skip: %v", err)
	}
	opt := "a"
	if _, err := e.svc.Submit(ctx, bobUID, sess.ID, "e1", practice.Input{OptionID: &opt}); !errors.As(err, &bad) || bad.Status != 400 {
		t.Fatalf("option: %v", err)
	}
	if res, err = e.svc.Submit(ctx, bobUID, sess.ID, "e1", practice.Input{Text: &wrong}); err != nil || res.Retry || res.Correct {
		t.Fatalf("second miss = %+v, %v", res, err)
	}
}

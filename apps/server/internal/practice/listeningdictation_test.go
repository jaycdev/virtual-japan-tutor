package practice_test

import (
	"context"
	"errors"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"testing"
	"unicode/utf8"

	"github.com/google/uuid"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/mastery"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/practice"
)

// dictationEnv is bob (who has no other Items) with speech assigned.
func dictationEnv(t *testing.T) *env {
	t.Helper()
	e := newEnv(t)
	e.svc = practice.NewService(e.focusSvc, e.content, e.store, recordWriter{e.mem}, practice.Options{
		Now:            e.clock.Now,
		SpeechAssigned: func(context.Context, uuid.UUID) (bool, error) { return true, nil },
	})
	return e
}

func knowWord(e *env, entSeq int64, srs int) {
	e.mem.AddKnownItem(bobUID, mastery.KnownItem{
		Key: mastery.ItemKey{Kind: mastery.KindVocabulary, Ref: itoa(entSeq)}, SRSLevel: ptrInt(srs), Source: mastery.SourceMaruMori,
	})
}

// sentence builds a sentence whose one linked word is word, located by runes.
func sentence(story uuid.UUID, index int, ja, word, reading string, entSeq int64) practice.DictationSentence {
	start := utf8.RuneCountInString(ja[:strings.Index(ja, word)])
	return practice.DictationSentence{
		StoryID: story, Index: index, JA: ja, EN: "Translation " + strconv.Itoa(index),
		Words: []practice.DictationWord{{
			Surface: word, Dictionary: word, Reading: reading, Start: start, End: start + utf8.RuneCountInString(word), EntSeq: entSeq,
		}},
	}
}

// numbered is a usable sentence with its own known word.
func numbered(e *env, story uuid.UUID, index int, entSeq int64, srs int) practice.DictationSentence {
	word := "語" + strconv.FormatInt(entSeq, 10)
	knowWord(e, entSeq, srs)
	return sentence(story, index, "これは長い文の"+word+"です。", word, "ご", entSeq)
}

func mustDictation(t *testing.T, e *env, seed int64) *practice.Session {
	t.Helper()
	id, err := e.svc.Start(context.Background(), bobUID, practice.ModeListeningDictation, seed)
	if err != nil {
		t.Fatalf("Start: %v", err)
	}
	sess, err := e.svc.GetSession(context.Background(), bobUID, id)
	if err != nil {
		t.Fatalf("GetSession: %v", err)
	}
	return sess
}

// runItems lists the Items of a run in order.
func runItems(sess *practice.Session) []string {
	var out []string
	for _, ex := range sess.Exercises {
		out = append(out, ex.Item.Ref)
	}
	return out
}

func TestDictationBlanksTheWordByRunes(t *testing.T) {
	e := dictationEnv(t)
	story := uuid.New()
	knowWord(e, 7, 2)
	// 𠮟 is one rune but two UTF-16 units.
	e.content.AddSentences(bobUID, sentence(story, 4, "母は𠮟ってから学校へ行った。", "学校", "がっこう", 7))
	sess := mustDictation(t, e, 1)
	ex := sess.Exercises[0]
	if ex.Kind != practice.ExerciseDictation || ex.Prompt != "母は𠮟ってから＿＿＿へ行った。" || ex.Instruction != "Type the missing word." {
		t.Fatalf("exercise = %+v", ex)
	}
	want := &practice.DictationAnswer{
		StoryID: story.String(), SentenceIndex: 4, Answer: "学校", Reading: "がっこう", Translation: "Translation 4",
	}
	if !reflect.DeepEqual(ex.Dictation, want) || ex.Item != (mastery.ItemKey{Kind: mastery.KindVocabulary, Ref: "7"}) {
		t.Errorf("dictation = %+v item = %+v", ex.Dictation, ex.Item)
	}
}

func TestDictationLeavesOutUnusableSentences(t *testing.T) {
	e := dictationEnv(t)
	story := uuid.New()
	for n := int64(1); n <= 7; n++ {
		knowWord(e, n, 2)
	}
	runes := func(n int) string { return "学校" + strings.Repeat("あ", n-2) }
	moved := sentence(story, 5, "今日は学校へ行きました。", "学校", "がっこう", 6)
	moved.Words[0].Start++
	moved.Words[0].End++
	e.content.AddSentences(bobUID,
		sentence(story, 0, runes(7), "学校", "がっこう", 1),
		sentence(story, 1, runes(8), "学校", "がっこう", 2),
		sentence(story, 2, runes(60), "学校", "がっこう", 3),
		sentence(story, 3, runes(61), "学校", "がっこう", 4),
		sentence(story, 4, "学校は大きい学校です。", "学校", "がっこう", 5), // twice
		moved, // offsets no longer match the text
		sentence(story, 6, "今日は学校へ行きました。", "学校", "がっこう", 99), // not Known
	)
	got := map[string]bool{}
	for _, ref := range runItems(mustDictation(t, e, 1)) {
		got[ref] = true
	}
	if want := (map[string]bool{"2": true, "3": true}); !reflect.DeepEqual(got, want) {
		t.Fatalf("items = %v, want %v", got, want)
	}
}

func TestDictationBlanksOnlyUninflectedWords(t *testing.T) {
	e := dictationEnv(t)
	story := uuid.New()
	add := func(entSeq int64, surface, dictionary string, entryForm bool) {
		knowWord(e, entSeq, 2)
		s := sentence(story, int(entSeq), "それは"+surface+"という文です。", surface, "よみ", entSeq)
		s.Words[0].Dictionary, s.Words[0].EntryForm = dictionary, entryForm
		e.content.AddSentences(bobUID, s)
	}
	add(1, "行っ", "行く", false) // inflected
	add(2, "食べる", "食べる", true)
	add(3, "天気", "天気", true)
	add(4, "たくさん", "沢山", true) // the headword is spelt another way
	add(5, "いる", "いる", true)   // short kana
	add(6, "こと", "事", true)    // short kana
	add(7, "テン", "テン", true)   // short kana
	add(8, "時計", "", true)     // no dictionary form stored
	got := map[string]bool{}
	for _, ref := range runItems(mustDictation(t, e, 1)) {
		got[ref] = true
	}
	if want := (map[string]bool{"2": true, "3": true, "4": true}); !reflect.DeepEqual(got, want) {
		t.Fatalf("items = %v, want %v", got, want)
	}
}

func TestDictationTakesTheWeakestWordsOnceEach(t *testing.T) {
	e := dictationEnv(t)
	// Twelve words over twelve Stories; the two strongest do not fit.
	for n := int64(1); n <= 12; n++ {
		srs := 2
		if n > 10 {
			srs = 8
		}
		e.content.AddSentences(bobUID, numbered(e, uuid.New(), 0, n, srs))
	}
	// The same word again in another sentence.
	e.content.AddSentences(bobUID, sentence(uuid.New(), 1, "別の文にも語1があります。", "語1", "ご", 1))
	sess := mustDictation(t, e, 3)
	if len(sess.Exercises) != 10 || sess.TargetSize != 10 {
		t.Fatalf("len = %d target = %d", len(sess.Exercises), sess.TargetSize)
	}
	seen := map[string]bool{}
	for _, ref := range runItems(sess) {
		if seen[ref] || ref == "11" || ref == "12" {
			t.Fatalf("items = %v", runItems(sess))
		}
		seen[ref] = true
	}
	if again := mustDictation(t, e, 3); !reflect.DeepEqual(sess.Exercises, again.Exercises) {
		t.Error("the same seed built a different run")
	}
	differs := false
	for seed := int64(4); seed < 14 && !differs; seed++ {
		differs = !reflect.DeepEqual(runItems(sess), runItems(mustDictation(t, e, seed)))
	}
	if !differs {
		t.Error("ties are not broken by the seed")
	}
}

func TestDictationCapsASentencePerStoryUnlessShort(t *testing.T) {
	e := dictationEnv(t)
	big := uuid.New()
	for n := int64(1); n <= 8; n++ { // weakest, all in one Story
		e.content.AddSentences(bobUID, numbered(e, big, int(n), n, 1))
	}
	others := map[string]bool{}
	for n := int64(21); n <= 27; n++ {
		e.content.AddSentences(bobUID, numbered(e, uuid.New(), 0, n, 5))
		others[itoa(n)] = true
	}
	fromBig := 0
	for _, ex := range mustDictation(t, e, 1).Exercises {
		if ex.Dictation.StoryID == big.String() {
			fromBig++
		}
	}
	if fromBig != 3 {
		t.Errorf("sentences from one Story = %d, want 3", fromBig)
	}

	short := dictationEnv(t)
	for n := int64(1); n <= 5; n++ {
		short.content.AddSentences(bobUID, numbered(short, big, int(n), n, 1))
	}
	if got := len(mustDictation(t, short, 1).Exercises); got != 5 {
		t.Errorf("a short run holds %d, want 5", got)
	}
}

func TestDictationUsesASentenceOnce(t *testing.T) {
	e := dictationEnv(t)
	s := sentence(uuid.New(), 0, "今日は学校で水を飲んだ。", "学校", "がっこう", 1)
	s.Words = append(s.Words, sentence(s.StoryID, 0, s.JA, "水", "みず", 2).Words...)
	knowWord(e, 1, 2)
	knowWord(e, 2, 2)
	e.content.AddSentences(bobUID, s)
	if got := len(mustDictation(t, e, 1).Exercises); got != 1 {
		t.Errorf("len = %d, want 1", got)
	}
}

func TestDictationStartFailures(t *testing.T) {
	e := dictationEnv(t)
	start := func() error {
		_, err := e.svc.Start(context.Background(), bobUID, practice.ModeListeningDictation, 1)
		return err
	}
	if err := start(); !errors.Is(err, practice.ErrNoDictation) {
		t.Errorf("err = %v, want ErrNoDictation", err)
	}
	// Without speech nothing else is looked at.
	bare := newEnv(t)
	_, err := bare.svc.Start(context.Background(), bobUID, practice.ModeListeningDictation, 1)
	if !errors.Is(err, practice.ErrNoSpeech) || len(bare.content.Calls) != 0 {
		t.Errorf("err = %v calls = %v, want ErrNoSpeech", err, bare.content.Calls)
	}
}

func TestDictationMarking(t *testing.T) {
	for _, tc := range []struct {
		text    string
		correct bool
	}{{"学校", true}, {"がっこう", true}, {" ガッコウ。", true}, {"せんせい", false}} {
		e := dictationEnv(t)
		knowWord(e, 7, 2)
		e.content.AddSentences(bobUID, sentence(uuid.New(), 0, "今日は学校へ行きました。", "学校", "がっこう", 7))
		sess := mustDictation(t, e, 1)
		res, err := e.svc.Submit(context.Background(), bobUID, sess.ID, "e1", practice.Input{Text: &tc.text})
		if err != nil {
			t.Fatal(err)
		}
		if res.Correct != tc.correct || res.Retry == tc.correct {
			t.Errorf("%q = %+v", tc.text, res)
		}
	}
}

func TestDictationSkipRecordsNothing(t *testing.T) {
	e := dictationEnv(t)
	ctx := context.Background()
	e.content.AddSentences(bobUID, numbered(e, uuid.New(), 0, 1, 2), numbered(e, uuid.New(), 0, 2, 2))
	sess := mustDictation(t, e, 1)
	skip := practice.Input{Skip: true}
	res, err := e.svc.Submit(ctx, bobUID, sess.ID, "e1", skip)
	if err != nil || res.Correct || res.State != practice.StateInProgress {
		t.Fatalf("res = %+v err = %v", res, err)
	}
	if _, err := e.svc.Submit(ctx, bobUID, sess.ID, "e1", skip); !errors.Is(err, practice.ErrAlreadyAnswered) {
		t.Errorf("err = %v, want ErrAlreadyAnswered", err)
	}
	if res, err = e.svc.Submit(ctx, bobUID, sess.ID, "e2", skip); err != nil || res.State != practice.StateComplete {
		t.Fatalf("res = %+v err = %v", res, err)
	}
	if written, _ := e.mem.PracticeResults(ctx, bobUID); len(written) != 0 {
		t.Errorf("records = %+v, want none", written)
	}
}

func TestSkipIsForDictationOnly(t *testing.T) {
	e := newEnv(t)
	sess := mustStart(t, e, alice, 1)
	_, err := e.svc.Submit(context.Background(), alice, sess.ID, sess.Exercises[0].ID, practice.Input{Skip: true})
	var pErr *practice.Error
	if !errors.As(err, &pErr) || pErr.Status != 400 {
		t.Fatalf("err = %v, want a 400", err)
	}
}

// One prompt must not show the answer of another Exercise.
func TestDictationNeverShowsAnotherAnswer(t *testing.T) {
	// Each row is two sentences and their words; only one can be asked.
	for name, c := range map[string][2][2]string{
		"the second prompt shows the first answer": {{"今日は学校へ行きました。", "学校"}, {"学校の前に公園があります。", "公園"}},
		"the same text in two Stories":             {{"学校の前に公園があります。", "学校"}, {"学校の前に公園があります。", "公園"}},
	} {
		e := dictationEnv(t)
		for i, s := range c {
			entSeq := int64(i + 1)
			knowWord(e, entSeq, 1+i)
			e.content.AddSentences(bobUID, sentence(uuid.New(), 0, s[0], s[1], "よみ", entSeq))
		}
		if got := runItems(mustDictation(t, e, 1)); !slices.Equal(got, []string{"1"}) {
			t.Errorf("%s: items = %v, want the weakest only", name, got)
		}
	}
}

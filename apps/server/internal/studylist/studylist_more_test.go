package studylist_test

import (
	"context"
	"errors"
	"reflect"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/marumori"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/refdata"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/studylist"
)

// headwords is a Dictionary: the written forms and readings of each JMdict entry.
type headwords map[int64]struct{ kanji, readings []string }

func (d headwords) VocabularyByEntSeq(_ context.Context, entSeq int64) ([]refdata.Vocabulary, error) {
	h, ok := d[entSeq]
	if !ok {
		return nil, nil
	}
	e := refdata.JMdictEntry{EntSeq: entSeq}
	for _, k := range h.kanji {
		e.Kanji = append(e.Kanji, refdata.JMdictKanji{Text: k})
	}
	for _, r := range h.readings {
		e.Readings = append(e.Readings, refdata.JMdictReading{Text: r})
	}
	return []refdata.Vocabulary{{JMdictEntry: e}}, nil
}

type failingDictionary struct{}

func (failingDictionary) VocabularyByEntSeq(context.Context, int64) ([]refdata.Vocabulary, error) {
	return nil, errors.New("database is down")
}

var testDictionary = headwords{
	1358280: {kanji: []string{"食べる", "喰べる"}, readings: []string{"たべる"}},
	1999999: {kanji: []string{"高い", "髙い"}, readings: []string{"たかい"}},
	1599900: {kanji: []string{"勉強"}, readings: []string{"べんきょう"}},
	1599901: {kanji: []string{"勉強する"}, readings: []string{"べんきょうする"}},
}

func takai() marumori.VocabularyHit {
	return marumori.VocabularyHit{VocabKey: "7", EntSeq: 1999999, Forms: []marumori.Form{
		{ID: "VocabularyForms/70", Spelling: "高い", Main: true},
		{ID: "VocabularyForms/71", Spelling: "髙い"},
		{ID: "VocabularyForms/72", Spelling: "たかい"},
	}}
}

func benkyou(entSeq int64, written string) marumori.VocabularyHit {
	return marumori.VocabularyHit{VocabKey: "8", EntSeq: entSeq, Forms: []marumori.Form{
		{ID: "VocabularyForms/80", Spelling: written, Main: true},
		{ID: "VocabularyForms/81", Spelling: "べんきょう"},
	}}
}

// An inflected surface finds its word because MaruMori reads through inflection, and its
// form by the dictionary form the surface is an inflection of.
func TestAnInflectedSpellingChoosesTheFormOfItsDictionaryForm(t *testing.T) {
	for _, tc := range []struct {
		name     string
		entSeq   int64
		spelling string
		hit      marumori.VocabularyHit
		wantForm string
		wantWord string // the spelling of the form in the word's page link
	}{
		{"surface of the main form", 1358280, "食べた", taberu(), "VocabularyForms/31337133", "食べる"},
		{"surface of another written form", 1358280, "喰べた", taberu(), "VocabularyForms/31337134", "喰べる"},
		{"surface of the kana form", 1358280, "たべた", taberu(), "VocabularyForms/43114843", "たべる"},
		{"a long inflection", 1358280, "食べさせられなかった", taberu(), "VocabularyForms/31337133", "食べる"},
		{"an i-adjective", 1999999, "高かった", takai(), "VocabularyForms/70", "高い"},
		{"an i-adjective in a rarer written form", 1999999, "髙くない", takai(), "VocabularyForms/71", "髙い"},
		{"a suru verb whose entry is the noun", 1599900, "勉強した", benkyou(1599900, "勉強"), "VocabularyForms/80", "勉強"},
		{"a suru verb whose entry has する", 1599901, "勉強しました", benkyou(1599901, "勉強する"), "VocabularyForms/80", "勉強する"},
		{"the spelling is already a form", 1358280, "食べる", taberu(), "VocabularyForms/31337133", "食べる"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := &fakeMaruMori{search: map[string][]marumori.VocabularyHit{tc.spelling: {tc.hit}}}
			results, err := newService(f, studylist.WithDictionary(testDictionary)).Add(context.Background(), user, "L",
				[]studylist.Target{{EntSeq: tc.entSeq, Spelling: tc.spelling}})
			if err != nil {
				t.Fatal(err)
			}
			if results[0].Status != studylist.Added {
				t.Fatalf("result = %+v, want added", results[0])
			}
			if want := marumori.WordPageURL(tc.hit.VocabKey, tc.wantWord); results[0].URL != want {
				t.Errorf("url = %s, want %s", results[0].URL, want)
			}
			if len(f.adds) != 1 || !reflect.DeepEqual(f.adds[0].forms, []string{tc.wantForm}) {
				t.Errorf("adds = %+v, want form %s", f.adds, tc.wantForm)
			}
			if len(f.searches) != 1 {
				t.Errorf("searches = %v, want the surface alone: it found the word", f.searches)
			}
		})
	}
}

func TestWithoutADictionaryAnInflectedSpellingGetsTheMainForm(t *testing.T) {
	for name, dict := range map[string]studylist.Dictionary{"none": nil, "failing": failingDictionary{}, "unknown entry": headwords{}} {
		f := &fakeMaruMori{search: map[string][]marumori.VocabularyHit{"喰べた": {taberu()}}}
		var opts []studylist.Option
		if dict != nil {
			opts = append(opts, studylist.WithDictionary(dict))
		}
		results, err := newService(f, opts...).Add(context.Background(), user, "L", []studylist.Target{{EntSeq: 1358280, Spelling: "喰べた"}})
		if err != nil || results[0].Status != studylist.Added || f.adds[0].forms[0] != "VocabularyForms/31337133" {
			t.Errorf("%s: results = %+v adds = %+v err = %v, want the main form", name, results, f.adds, err)
		}
	}
}

// When MaruMori's search of the surface does not reach the word, the dictionary form is tried once.
func TestTheDictionaryFormIsSearchedWhenTheSurfaceFindsNothing(t *testing.T) {
	f := &fakeMaruMori{search: map[string][]marumori.VocabularyHit{
		"食べた": {nomu()}, // something else entirely
		"食べる": {taberu()},
	}}
	results, err := newService(f, studylist.WithDictionary(testDictionary)).Add(context.Background(), user, "L",
		[]studylist.Target{{EntSeq: 1358280, Spelling: "食べた"}})
	if err != nil {
		t.Fatal(err)
	}
	if results[0].Status != studylist.Added || !reflect.DeepEqual(f.searches, []string{"食べた", "食べる"}) {
		t.Fatalf("results = %+v searches = %v, want added after the retry", results, f.searches)
	}
	if results[0].URL != marumori.WordPageURL("37438", "食べる") {
		t.Errorf("url = %s", results[0].URL)
	}
}

func TestTheRetryStopsAtOneAndReportsWhatItFound(t *testing.T) {
	t.Run("still not found", func(t *testing.T) {
		f := &fakeMaruMori{}
		results, err := newService(f, studylist.WithDictionary(testDictionary)).Add(context.Background(), user, "L",
			[]studylist.Target{{EntSeq: 1358280, Spelling: "食べた"}})
		if err != nil || results[0].Status != studylist.NotFound || len(f.searches) != 2 {
			t.Fatalf("results = %+v searches = %v err = %v, want not_found after two searches", results, f.searches, err)
		}
		if results[0].URL != marumori.SearchPageURL("食べた") {
			t.Errorf("url = %s, want the search for the spelling the Learner mined", results[0].URL)
		}
	})
	t.Run("the retry fails", func(t *testing.T) {
		f := &fakeMaruMori{searchErr: map[string]error{"食べる": &marumori.Error{Kind: marumori.ErrServer}}}
		results, err := newService(f, studylist.WithDictionary(testDictionary)).Add(context.Background(), user, "L",
			[]studylist.Target{{EntSeq: 1358280, Spelling: "食べた"}})
		if err != nil || results[0].Status != studylist.Failed {
			t.Fatalf("results = %+v err = %v, want failed", results, err)
		}
	})
	t.Run("the spelling is the dictionary form", func(t *testing.T) {
		f := &fakeMaruMori{}
		_, _ = newService(f, studylist.WithDictionary(testDictionary)).Add(context.Background(), user, "L",
			[]studylist.Target{{EntSeq: 1358280, Spelling: "食べる"}})
		if len(f.searches) != 1 {
			t.Errorf("searches = %v, want no second search for the same spelling", f.searches)
		}
	})
}

// --- Deadlines ---

func TestSearchesThatRunOutOfTimeFailTheirWordsAndTheRestIsStillAdded(t *testing.T) {
	f := &fakeMaruMori{
		search: map[string][]marumori.VocabularyHit{"食べる": {taberu()}},
		slow:   map[string]bool{"飲む": true},
	}
	start := time.Now()
	results, err := newService(f, studylist.WithDeadline(300*time.Millisecond)).Add(context.Background(), user, "L", []studylist.Target{
		{EntSeq: 1169870, Spelling: "飲む"},
		{EntSeq: 1358280, Spelling: "食べる"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if took := time.Since(start); took > 2*time.Second {
		t.Errorf("took %v, want about the deadline", took)
	}
	if !reflect.DeepEqual(statuses(results), []studylist.Status{studylist.Failed, studylist.Added}) {
		t.Fatalf("results = %+v", results)
	}
	if results[0].MaybeAdded || results[1].MaybeAdded {
		t.Errorf("results = %+v: nothing was sent for the word whose search failed", results)
	}
	if len(f.adds) != 1 || !reflect.DeepEqual(f.adds[0].forms, []string{"VocabularyForms/31337133"}) {
		t.Errorf("adds = %+v, want the word that was found, added within the deadline", f.adds)
	}
}

func TestAnAddThatRunsOutOfTimeMayHaveBeenApplied(t *testing.T) {
	f := &fakeMaruMori{search: map[string][]marumori.VocabularyHit{"食べる": {taberu()}}, addBlocks: true}
	start := time.Now()
	results, err := newService(f, studylist.WithDeadline(200*time.Millisecond)).Add(context.Background(), user, "L",
		[]studylist.Target{{EntSeq: 1358280, Spelling: "食べる"}})
	if err != nil {
		t.Fatal(err)
	}
	if took := time.Since(start); took > 2*time.Second {
		t.Errorf("took %v: the answer must come with the deadline, not after it", took)
	}
	if results[0].Status != studylist.Failed || !results[0].MaybeAdded {
		t.Fatalf("results = %+v, want failed and maybe added", results)
	}
	if results[0].URL != marumori.WordPageURL("37438", "食べる") {
		t.Errorf("url = %s, want the word's page to check", results[0].URL)
	}
}

func TestOnlyAnAddMaruMoriDidNotRefuseMayHaveBeenApplied(t *testing.T) {
	for name, tc := range map[string]struct {
		err   error
		maybe bool
	}{
		"timeout":         {&marumori.Error{Kind: marumori.ErrTimeout}, true},
		"server error":    {&marumori.Error{Kind: marumori.ErrServer, Status: 502}, true},
		"no confirmation": {&marumori.Error{Kind: marumori.ErrBadResponse}, true},
		"rejected key":    {&marumori.Error{Kind: marumori.ErrAuth, Status: 401}, false},
		"bad request":     {&marumori.Error{Kind: marumori.ErrBadRequest, Status: 400}, false},
		"rate limited":    {&marumori.Error{Kind: marumori.ErrRateLimited, Status: 429}, false},
		"unreachable":     {&marumori.Error{Kind: marumori.ErrUnreachable}, false},
	} {
		f := &fakeMaruMori{search: map[string][]marumori.VocabularyHit{"食べる": {taberu()}}, addErr: tc.err}
		results, err := newService(f).Add(context.Background(), user, "L", []studylist.Target{{EntSeq: 1358280, Spelling: "食べる"}})
		if err != nil || results[0].Status != studylist.Failed || results[0].MaybeAdded != tc.maybe {
			t.Errorf("%s: results = %+v err = %v, want failed with maybeAdded = %v", name, results, err, tc.maybe)
		}
	}
}

// --- The list must be the Learner's own ---

func TestTheListMustBeOneOfTheLearnersOwnVocabularyLists(t *testing.T) {
	target := []studylist.Target{{EntSeq: 1358280, Spelling: "食べる"}}
	lists := []marumori.StudyList{
		{Key: "PL-1", Title: "Main course", UserKey: "1"},
		{Key: "MM-Grammar", Title: "Grammar", UserKey: "1", Grammar: true},
		{Key: "300", Title: "My grammar", UserKey: "42", Grammar: true},
		{Key: "255724217", Title: "Mine", UserKey: "42"},
	}
	for _, key := range []string{"PL-1", "MM-Grammar", "300", "nope"} {
		f := &fakeMaruMori{lists: lists, search: map[string][]marumori.VocabularyHit{"食べる": {taberu()}}}
		if _, err := newService(f).Add(context.Background(), user, key, target); !errors.Is(err, studylist.ErrUnknownList) {
			t.Errorf("%s: err = %v, want ErrUnknownList", key, err)
		}
		if len(f.searches)+len(f.adds) != 0 {
			t.Errorf("%s: MaruMori was searched or written to for a list the Learner does not own", key)
		}
	}
	f := &fakeMaruMori{lists: lists, search: map[string][]marumori.VocabularyHit{"食べる": {taberu()}}}
	if results, err := newService(f).Add(context.Background(), user, "255724217", target); err != nil || results[0].Status != studylist.Added {
		t.Errorf("own list: results = %+v err = %v", results, err)
	}
}

func TestOwnListsAreRememberedBrieflyPerLearner(t *testing.T) {
	now := time.Date(2026, 12, 18, 12, 0, 0, 0, time.UTC)
	f := &fakeMaruMori{search: map[string][]marumori.VocabularyHit{"食べる": {taberu()}}}
	svc := newService(f, studylist.WithClock(func() time.Time { return now }))
	target := []studylist.Target{{EntSeq: 1358280, Spelling: "食べる"}}
	add := func(who uuid.UUID, key string) error {
		_, err := svc.Add(context.Background(), who, key, target)
		return err
	}

	// The picker's list call is what the save that follows relies on.
	if _, err := svc.Lists(context.Background(), user); err != nil {
		t.Fatal(err)
	}
	if err := add(user, "L"); err != nil || f.listCalls != 1 {
		t.Fatalf("add after Lists: err = %v, list calls = %d, want the remembered lists used", err, f.listCalls)
	}
	if err := add(user, "L"); err != nil || f.listCalls != 1 {
		t.Fatalf("second add: err = %v, list calls = %d", err, f.listCalls)
	}

	// Another Learner's lists are not this one's.
	if err := add(uuid.New(), "L"); err != nil || f.listCalls != 2 {
		t.Fatalf("another Learner: err = %v, list calls = %d, want a fresh read", err, f.listCalls)
	}

	// A list made a moment ago is found, because an unknown key is looked up again.
	f.lists = append(append([]marumori.StudyList(nil), defaultLists...), marumori.StudyList{Key: "fresh", Title: "Fresh", UserKey: "42"})
	if err := add(user, "fresh"); err != nil || f.listCalls != 3 {
		t.Fatalf("a new list: err = %v, list calls = %d", err, f.listCalls)
	}

	// Remembered lists expire.
	now = now.Add(3 * time.Minute)
	if err := add(user, "L"); err != nil || f.listCalls != 4 {
		t.Fatalf("after the lists expired: err = %v, list calls = %d, want a fresh read", err, f.listCalls)
	}

	// A list that has gone is refused once the Learner's lists are read again.
	f.lists = []marumori.StudyList{{Key: "other", UserKey: "42"}}
	now = now.Add(3 * time.Minute)
	if err := add(user, "L"); !errors.Is(err, studylist.ErrUnknownList) {
		t.Fatalf("a deleted list: err = %v, want ErrUnknownList", err)
	}
}

func TestAListThatCannotBeCheckedSendsNothing(t *testing.T) {
	target := []studylist.Target{{EntSeq: 1358280, Spelling: "食べる"}}

	f := &fakeMaruMori{listsErr: &marumori.Error{Kind: marumori.ErrServer, Status: 503}, search: map[string][]marumori.VocabularyHit{"食べる": {taberu()}}}
	results, err := newService(f).Add(context.Background(), user, "L", target)
	if err != nil || results[0].Status != studylist.Failed || results[0].MaybeAdded || results[0].URL != marumori.SearchPageURL("食べる") {
		t.Fatalf("results = %+v err = %v, want failed with a link, and not maybe added", results, err)
	}
	if len(f.searches)+len(f.adds) != 0 {
		t.Errorf("MaruMori was searched or written to without the list being checked")
	}

	f = &fakeMaruMori{listsErr: &marumori.Error{Kind: marumori.ErrAuth, Status: 401}}
	if _, err := newService(f).Add(context.Background(), user, "L", target); !errors.Is(err, marumori.ErrAuth) {
		t.Fatalf("a rejected key: err = %v, want ErrAuth", err)
	}
}

package studylist_test

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"reflect"
	"sync"
	"testing"

	"github.com/google/uuid"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/marumori"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/marumorisync"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/studylist"
)

// fakeMaruMori is a MaruMori with a few words in it, and a record of what was asked.
type fakeMaruMori struct {
	mu sync.Mutex

	// results of the dictionary search, by spelling searched
	search     map[string][]marumori.VocabularyHit
	searchErr  map[string]error
	lists      []marumori.StudyList
	listsErr   error
	addErr     error
	searches   []string
	adds       []add
	connectErr error

	listCalls int
	// slow spellings block their search until its context is done; addBlocks does the
	// same for the add.
	slow      map[string]bool
	addBlocks bool
}

type add struct {
	list  string
	forms []string
}

func (f *fakeMaruMori) StudyListClient(context.Context, uuid.UUID) (marumorisync.StudyListUpstream, error) {
	if f.connectErr != nil {
		return nil, f.connectErr
	}
	return f, nil
}

func (f *fakeMaruMori) SearchVocabulary(ctx context.Context, spelling string) ([]marumori.VocabularyHit, error) {
	f.mu.Lock()
	f.searches = append(f.searches, spelling)
	slow, err, hits := f.slow[spelling], f.searchErr[spelling], f.search[spelling]
	f.mu.Unlock()
	if slow {
		<-ctx.Done()
		return nil, ctx.Err()
	}
	return hits, err
}

// defaultLists are the Learner's own lists the tests add to, unless a test sets its own.
var defaultLists = []marumori.StudyList{
	{Key: "L", Title: "L", UserKey: "42"},
	{Key: "255724217", Title: "Manga words", UserKey: "42"},
	{Key: "gone", Title: "Gone", UserKey: "42"},
}

func (f *fakeMaruMori) StudyLists(context.Context) ([]marumori.StudyList, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.listCalls++
	if f.lists == nil && f.listsErr == nil {
		return defaultLists, nil
	}
	return f.lists, f.listsErr
}

func (f *fakeMaruMori) AddToStudyList(ctx context.Context, listKey string, formIDs []string) error {
	f.mu.Lock()
	f.adds = append(f.adds, add{listKey, formIDs})
	blocks, err := f.addBlocks, f.addErr
	f.mu.Unlock()
	if blocks {
		<-ctx.Done()
		return ctx.Err()
	}
	return err
}

func newService(f *fakeMaruMori, opts ...studylist.Option) *studylist.Service {
	opts = append([]studylist.Option{studylist.WithLogger(slog.New(slog.NewTextHandler(io.Discard, nil)))}, opts...)
	return studylist.NewService(f, opts...)
}

// taberu is 食べる as MaruMori lists it: three forms, the kanji one main.
func taberu() marumori.VocabularyHit {
	return marumori.VocabularyHit{VocabKey: "37438", EntSeq: 1358280, Forms: []marumori.Form{
		{ID: "VocabularyForms/43114843", Spelling: "たべる"},
		{ID: "VocabularyForms/31337134", Spelling: "喰べる"},
		{ID: "VocabularyForms/31337133", Spelling: "食べる", Main: true},
	}}
}

func nomu() marumori.VocabularyHit {
	return marumori.VocabularyHit{VocabKey: "1", EntSeq: 1169870, Forms: []marumori.Form{
		{ID: "VocabularyForms/100", Spelling: "飲む", Main: true},
		{ID: "VocabularyForms/101", Spelling: "呑む"},
	}}
}

var user = uuid.New()

func statuses(results []studylist.Result) []studylist.Status {
	out := make([]studylist.Status, len(results))
	for i, r := range results {
		out[i] = r.Status
	}
	return out
}

func TestAddKeepsTheResultWithTheTargetWordsEntSeq(t *testing.T) {
	// A homograph with another ent_seq comes first in the results
	// and must never be taken.
	other := marumori.VocabularyHit{VocabKey: "999", EntSeq: 2222222, Forms: []marumori.Form{{ID: "VocabularyForms/999", Spelling: "食べる", Main: true}}}
	f := &fakeMaruMori{search: map[string][]marumori.VocabularyHit{"食べる": {other, taberu()}}}

	results, err := newService(f).Add(context.Background(), user, "255724217", []studylist.Target{{EntSeq: 1358280, Spelling: "食べる"}})
	if err != nil {
		t.Fatal(err)
	}
	want := []studylist.Result{{
		Target: studylist.Target{EntSeq: 1358280, Spelling: "食べる"},
		Status: studylist.Added,
		URL:    "https://marumori.io/dictionary/vocabulary/37438?form=%E9%A3%9F%E3%81%B9%E3%82%8B",
	}}
	if !reflect.DeepEqual(results, want) {
		t.Fatalf("results = %+v, want %+v", results, want)
	}
	if !reflect.DeepEqual(f.adds, []add{{"255724217", []string{"VocabularyForms/31337133"}}}) {
		t.Fatalf("adds = %+v, want the main form of the matching entry only", f.adds)
	}
}

func TestAddChoosesTheMinedSpellingThenTheMainForm(t *testing.T) {
	f := &fakeMaruMori{search: map[string][]marumori.VocabularyHit{
		"たべる":    {taberu()},
		"食べた":    {taberu()}, // a conjugated surface: no form has this spelling
		"喰べる":    {taberu()},
		"食べる":    {taberu()},
		"nomuxx": {nomu()},
	}}
	for _, tc := range []struct {
		spelling string
		form     string
		url      string
	}{
		{"たべる", "VocabularyForms/43114843", "https://marumori.io/dictionary/vocabulary/37438?form=%E3%81%9F%E3%81%B9%E3%82%8B"},
		{"喰べる", "VocabularyForms/31337134", "https://marumori.io/dictionary/vocabulary/37438?form=%E5%96%B0%E3%81%B9%E3%82%8B"},
		{"食べる", "VocabularyForms/31337133", "https://marumori.io/dictionary/vocabulary/37438?form=%E9%A3%9F%E3%81%B9%E3%82%8B"},
		{"食べた", "VocabularyForms/31337133", "https://marumori.io/dictionary/vocabulary/37438?form=%E9%A3%9F%E3%81%B9%E3%82%8B"},
	} {
		f.adds = nil
		results, err := newService(f).Add(context.Background(), user, "L", []studylist.Target{{EntSeq: 1358280, Spelling: tc.spelling}})
		if err != nil {
			t.Fatal(err)
		}
		if results[0].Status != studylist.Added || results[0].URL != tc.url {
			t.Errorf("%s: result = %+v, want added with url %s", tc.spelling, results[0], tc.url)
		}
		if len(f.adds) != 1 || !reflect.DeepEqual(f.adds[0].forms, []string{tc.form}) {
			t.Errorf("%s: adds = %+v, want form %s", tc.spelling, f.adds, tc.form)
		}
	}
}

func TestAddFallsBackToTheFirstFormWhenNoneIsMain(t *testing.T) {
	hit := marumori.VocabularyHit{VocabKey: "5", EntSeq: 5, Forms: []marumori.Form{{ID: "VocabularyForms/1", Spelling: "あ"}, {ID: "VocabularyForms/2", Spelling: "ア"}}}
	f := &fakeMaruMori{search: map[string][]marumori.VocabularyHit{"x": {hit}}}
	results, err := newService(f).Add(context.Background(), user, "L", []studylist.Target{{EntSeq: 5, Spelling: "x"}})
	if err != nil || results[0].Status != studylist.Added || f.adds[0].forms[0] != "VocabularyForms/1" {
		t.Fatalf("results = %+v adds = %+v err = %v", results, f.adds, err)
	}
}

func TestAddTellsAHomographApartByEntSeq(t *testing.T) {
	// 日 is both ひ (1464640) and にち (2083100); one search, two Target Words.
	hi := marumori.VocabularyHit{VocabKey: "10", EntSeq: 1464640, Forms: []marumori.Form{{ID: "VocabularyForms/10", Spelling: "日", Main: true}}}
	nichi := marumori.VocabularyHit{VocabKey: "20", EntSeq: 2083100, Forms: []marumori.Form{{ID: "VocabularyForms/20", Spelling: "日", Main: true}}}
	f := &fakeMaruMori{search: map[string][]marumori.VocabularyHit{"日": {hi, nichi}}}

	results, err := newService(f).Add(context.Background(), user, "L", []studylist.Target{
		{EntSeq: 2083100, Spelling: "日"},
		{EntSeq: 1464640, Spelling: "日"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(statuses(results), []studylist.Status{studylist.Added, studylist.Added}) {
		t.Fatalf("results = %+v", results)
	}
	if !reflect.DeepEqual(f.adds, []add{{"L", []string{"VocabularyForms/20", "VocabularyForms/10"}}}) {
		t.Fatalf("adds = %+v, want each word's own form, in order, in one call", f.adds)
	}
	if len(f.searches) != 1 {
		t.Errorf("searches = %v, want one for the shared spelling", f.searches)
	}
}

func TestAddReportsAWordMaruMoriHasNoMatchFor(t *testing.T) {
	f := &fakeMaruMori{search: map[string][]marumori.VocabularyHit{
		"食べる":  {taberu()},
		"ふしぎ":  {nomu()}, // a result, but another entry
		"ほげほげ": nil,      // no result at all
	}}
	results, err := newService(f).Add(context.Background(), user, "L", []studylist.Target{
		{EntSeq: 1358280, Spelling: "食べる"},
		{EntSeq: 1111111, Spelling: "ふしぎ"},
		{EntSeq: 2222222, Spelling: "ほげほげ"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(statuses(results), []studylist.Status{studylist.Added, studylist.NotFound, studylist.NotFound}) {
		t.Fatalf("results = %+v", results)
	}
	if results[1].URL != "https://marumori.io/dictionary/search?q=%E3%81%B5%E3%81%97%E3%81%8E" {
		t.Errorf("not found url = %s, want the dictionary search for the spelling", results[1].URL)
	}
	if !reflect.DeepEqual(f.adds, []add{{"L", []string{"VocabularyForms/31337133"}}}) {
		t.Errorf("adds = %+v, want only the word that was found", f.adds)
	}
}

func TestAddMakesNoCallWhenNothingWasFound(t *testing.T) {
	f := &fakeMaruMori{}
	results, err := newService(f).Add(context.Background(), user, "L", []studylist.Target{{EntSeq: 1, Spelling: "あ"}})
	if err != nil {
		t.Fatal(err)
	}
	if results[0].Status != studylist.NotFound || len(f.adds) != 0 {
		t.Fatalf("results = %+v adds = %+v, want not_found and no add", results, f.adds)
	}
}

func TestAFailedSearchFailsOnlyThatWord(t *testing.T) {
	f := &fakeMaruMori{
		search:    map[string][]marumori.VocabularyHit{"食べる": {taberu()}},
		searchErr: map[string]error{"飲む": &marumori.Error{Kind: marumori.ErrBadResponse, Detail: "changed"}},
	}
	results, err := newService(f).Add(context.Background(), user, "L", []studylist.Target{
		{EntSeq: 1169870, Spelling: "飲む"},
		{EntSeq: 1358280, Spelling: "食べる"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(statuses(results), []studylist.Status{studylist.Failed, studylist.Added}) {
		t.Fatalf("results = %+v", results)
	}
	if results[0].URL != "https://marumori.io/dictionary/search?q=%E9%A3%B2%E3%82%80" {
		t.Errorf("failed url = %s, want the dictionary search", results[0].URL)
	}
	if len(f.adds) != 1 || len(f.adds[0].forms) != 1 {
		t.Errorf("adds = %+v, want the one found word added", f.adds)
	}
}

func TestAFailedAddFailsEveryResolvedWordButKeepsItsPageLink(t *testing.T) {
	f := &fakeMaruMori{
		search: map[string][]marumori.VocabularyHit{"食べる": {taberu()}, "飲む": {nomu()}, "": nil},
		addErr: &marumori.Error{Kind: marumori.ErrBadRequest, Status: 400, Detail: "no such list"},
	}
	results, err := newService(f).Add(context.Background(), user, "gone", []studylist.Target{
		{EntSeq: 1358280, Spelling: "食べる"},
		{EntSeq: 1169870, Spelling: "飲む"},
		{EntSeq: 3, Spelling: "ない"},
	})
	if err != nil {
		t.Fatalf("a failed add is an outcome, not an error: %v", err)
	}
	if !reflect.DeepEqual(statuses(results), []studylist.Status{studylist.Failed, studylist.Failed, studylist.NotFound}) {
		t.Fatalf("results = %+v", results)
	}
	if results[0].URL != "https://marumori.io/dictionary/vocabulary/37438?form=%E9%A3%9F%E3%81%B9%E3%82%8B" {
		t.Errorf("url = %s, want the word's page: it was found, only the add failed", results[0].URL)
	}
}

func TestAddSendsAFormOnceWhenTwoTargetsResolveToIt(t *testing.T) {
	f := &fakeMaruMori{search: map[string][]marumori.VocabularyHit{"食べる": {taberu()}, "たべる": {taberu()}}}
	results, err := newService(f).Add(context.Background(), user, "L", []studylist.Target{
		{EntSeq: 1358280, Spelling: "食べる"},
		{EntSeq: 1358280, Spelling: "食べる"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(statuses(results), []studylist.Status{studylist.Added, studylist.Added}) || len(f.adds[0].forms) != 1 {
		t.Fatalf("results = %+v adds = %+v", results, f.adds)
	}
}

func TestResolvingKeepsTheOrderOfManyTargets(t *testing.T) {
	f := &fakeMaruMori{search: map[string][]marumori.VocabularyHit{}}
	var targets []studylist.Target
	var want []string
	for i := int64(1); i <= 50; i++ {
		spelling := string(rune('あ' + i))
		id := "VocabularyForms/" + spelling
		f.search[spelling] = []marumori.VocabularyHit{{VocabKey: spelling, EntSeq: i, Forms: []marumori.Form{{ID: id, Spelling: spelling, Main: true}}}}
		targets = append(targets, studylist.Target{EntSeq: i, Spelling: spelling})
		want = append(want, id)
	}
	results, err := newService(f).Add(context.Background(), user, "L", targets)
	if err != nil {
		t.Fatal(err)
	}
	for i, r := range results {
		if r.Status != studylist.Added || r.EntSeq != int64(i+1) {
			t.Fatalf("results[%d] = %+v", i, r)
		}
	}
	if !reflect.DeepEqual(f.adds, []add{{"L", want}}) {
		t.Fatalf("adds = %+v, want one call with the 50 forms in order", f.adds)
	}
}

func TestNotConnectedIsAnError(t *testing.T) {
	for _, connectErr := range []error{marumorisync.ErrNoKey, marumorisync.ErrKeyUnreadable} {
		f := &fakeMaruMori{connectErr: connectErr}
		if _, err := newService(f).Add(context.Background(), user, "L", []studylist.Target{{EntSeq: 1, Spelling: "あ"}}); !errors.Is(err, connectErr) {
			t.Errorf("Add err = %v, want %v", err, connectErr)
		}
		if _, err := newService(f).Lists(context.Background(), user); !errors.Is(err, connectErr) {
			t.Errorf("Lists err = %v, want %v", err, connectErr)
		}
	}
}

func TestListsAreTheLearnersOwnVocabularyLists(t *testing.T) {
	f := &fakeMaruMori{lists: []marumori.StudyList{
		{Key: "PL-1", Title: "MaruMori Main Course", UserKey: "1"},
		{Key: "MM-Grammar", Title: "Grammar", UserKey: "1", Grammar: true},
		{Key: "255724217", Title: "Manga words", UserKey: "119430214"},
		{Key: "300", Title: "Grammar of mine", UserKey: "119430214", Grammar: true},
		{Key: "MM-GY", Title: "Graveyard", UserKey: "1"},
		{Key: "280518421", Title: "Mined"},
	}}
	got, err := newService(f).Lists(context.Background(), user)
	if err != nil {
		t.Fatal(err)
	}
	var keys []string
	for _, l := range got {
		keys = append(keys, l.Key)
	}
	if !reflect.DeepEqual(keys, []string{"255724217", "280518421"}) {
		t.Fatalf("lists = %v, want the Learner's own vocabulary lists", keys)
	}
}

func TestListsPassMaruMoriFailuresOn(t *testing.T) {
	want := &marumori.Error{Kind: marumori.ErrAuth, Status: 401}
	f := &fakeMaruMori{listsErr: want}
	if _, err := newService(f).Lists(context.Background(), user); !errors.Is(err, marumori.ErrAuth) {
		t.Fatalf("err = %v, want ErrAuth", err)
	}
}

func TestAddRefusesWhatItCannotServeBeforeAnyCall(t *testing.T) {
	f := &fakeMaruMori{}
	svc := newService(f)
	many := make([]studylist.Target, studylist.MaxTargets+1)
	for i := range many {
		many[i] = studylist.Target{EntSeq: int64(i + 1), Spelling: "あ"}
	}
	long := string(make([]rune, studylist.MaxSpellingRunes+1))
	for name, tc := range map[string]struct {
		key     string
		targets []studylist.Target
		want    error
	}{
		"no targets":       {"L", nil, studylist.ErrInvalidTargets},
		"too many targets": {"L", many, studylist.ErrInvalidTargets},
		"no entry":         {"L", []studylist.Target{{EntSeq: 0, Spelling: "あ"}}, studylist.ErrInvalidTargets},
		"blank spelling":   {"L", []studylist.Target{{EntSeq: 1, Spelling: "  "}}, studylist.ErrInvalidTargets},
		"long spelling":    {"L", []studylist.Target{{EntSeq: 1, Spelling: long}}, studylist.ErrInvalidTargets},
		"blank list key":   {" ", []studylist.Target{{EntSeq: 1, Spelling: "あ"}}, studylist.ErrInvalidListKey},
	} {
		if _, err := svc.Add(context.Background(), user, tc.key, tc.targets); !errors.Is(err, tc.want) {
			t.Errorf("%s: err = %v, want %v", name, err, tc.want)
		}
	}
	if len(f.searches)+len(f.adds) != 0 {
		t.Errorf("MaruMori was called for a request that was refused: %v %v", f.searches, f.adds)
	}
}

func TestAddTrimsSpellings(t *testing.T) {
	f := &fakeMaruMori{search: map[string][]marumori.VocabularyHit{"食べる": {taberu()}}}
	results, err := newService(f).Add(context.Background(), user, " L ", []studylist.Target{{EntSeq: 1358280, Spelling: " 食べる "}})
	if err != nil || results[0].Spelling != "食べる" || results[0].Status != studylist.Added || f.adds[0].list != "L" {
		t.Fatalf("results = %+v adds = %+v err = %v", results, f.adds, err)
	}
}

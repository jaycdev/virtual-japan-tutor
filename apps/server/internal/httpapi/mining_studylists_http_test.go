package httpapi_test

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/auth"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/auth/authtest"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/httpapi"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/marumori"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/marumorisync"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/marumorisync/marumoritest"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/secrets"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/studylist"
)

// Adding Target Words to a MaruMori Study List over HTTP (issue #154, ADR 0018). The real
// MaruMori adapter talks to a fake MaruMori: the public API and the website's dictionary
// search, both on one httptest server.

const studyListKey = "SLKEY-study-list-secret-0123"

// fakeMaruMori is MaruMori for these tests, and a record of what reached it.
type fakeStudyListMaruMori struct {
	srv *httptest.Server

	mu        sync.Mutex
	requests  []string // "METHOD path"
	auths     map[string][]string
	addBodies []string

	listsStatus int // 0 = 200
	addStatus   int // 0 = 200
}

func newFakeStudyListMaruMori(t *testing.T) *fakeStudyListMaruMori {
	t.Helper()
	f := &fakeStudyListMaruMori{auths: map[string][]string{}}
	f.srv = httptest.NewServer(http.HandlerFunc(f.serve))
	t.Cleanup(f.srv.Close)
	return f
}

func (f *fakeStudyListMaruMori) serve(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	f.requests = append(f.requests, r.Method+" "+r.URL.Path)
	f.auths[r.URL.Path] = append(f.auths[r.URL.Path], r.Header.Get("Authorization"))
	listsStatus, addStatus := f.listsStatus, f.addStatus
	f.mu.Unlock()

	switch r.URL.Path {
	case "/studylists":
		if listsStatus != 0 {
			w.WriteHeader(listsStatus)
			return
		}
		_, _ = io.WriteString(w, `{"success":true,"studyLists":[
			{"_key":"PL-1","title":"MaruMori Main Course","userKey":"1"},
			{"_key":"MM-Grammar","title":"Grammar","userKey":"1","isGrammar":true},
			{"_key":"255724217","title":"Manga words","userKey":"119430214","description":"private description"},
			{"_key":"280518421","title":"Mined","userKey":"119430214"}]}`)
	case "/studylists/items/add":
		raw, _ := io.ReadAll(r.Body)
		f.mu.Lock()
		f.addBodies = append(f.addBodies, string(raw))
		f.mu.Unlock()
		if addStatus != 0 {
			w.WriteHeader(addStatus)
			return
		}
		_, _ = io.WriteString(w, `{"success":true}`)
	case "/dictionary/search/__data.json":
		_, _ = io.WriteString(w, studyListSearchBody(r.URL.Query().Get("q")))
	default:
		w.WriteHeader(http.StatusNotFound)
	}
}

// studyListSearchBody is the search page's __data.json for a query: 食べる finds its word,
// 飲む finds a homograph with another ent_seq (so it is not found), anything else finds nothing.
func studyListSearchBody(q string) string {
	form := func(key, spelling string, main bool) map[string]any {
		return map[string]any{"_id": "VocabularyForms/" + key, "form": spelling, "main": main}
	}
	vocab := []any{}
	switch q {
	case "食べる":
		vocab = append(vocab, map[string]any{"_id": "Vocabulary/37438", "id": "1358280",
			"forms": []any{form("43114843", "たべる", false), form("31337133", "食べる", true)}})
	case "飲む":
		vocab = append(vocab, map[string]any{"_id": "Vocabulary/9", "id": "9999999",
			"forms": []any{form("9", "飲む", true)}})
	}
	flat := []any{}
	var add func(v any) int
	add = func(v any) int {
		i := len(flat)
		flat = append(flat, nil)
		switch x := v.(type) {
		case map[string]any:
			m := map[string]int{}
			for k, member := range x {
				m[k] = add(member)
			}
			flat[i] = m
		case []any:
			l := []int{}
			for _, member := range x {
				l = append(l, add(member))
			}
			flat[i] = l
		default:
			flat[i] = x
		}
		return i
	}
	add(map[string]any{"searchResults": map[string]any{"kanji": []any{}, "vocab": vocab}})
	raw, _ := json.Marshal(map[string]any{"type": "data", "nodes": []any{nil, map[string]any{"type": "data", "data": flat}}})
	return string(raw)
}

func (f *fakeStudyListMaruMori) calls() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]string(nil), f.requests...)
}

type studyListEnv struct {
	e      env
	maru   *fakeStudyListMaruMori
	alice  string // Authorization headers
	bob    string
	logged *strings.Builder
	store  *marumoritest.MemStore
	bobID  uuid.UUID
}

// newStudyListEnv has alice connected to MaruMori and bob not.
func newStudyListEnv(t *testing.T) *studyListEnv {
	t.Helper()
	clock := authtest.NewFakeClock()
	authSvc := auth.NewService(authtest.NewMemStore(), auth.Options{TTL: time.Hour, Now: clock.Now, PasswordParams: authtest.FastPasswordParams})
	var bobID uuid.UUID
	for _, name := range []string{"alice", "bob"} {
		u, err := authSvc.CreateUser(context.Background(), name, password)
		if err != nil {
			t.Fatal(err)
		}
		if name == "bob" {
			bobID = u.ID
		}
	}
	box, err := secrets.NewFromKey(make([]byte, 32))
	if err != nil {
		t.Fatal(err)
	}
	maru := newFakeStudyListMaruMori(t)
	store := marumoritest.NewMemStore()
	syncSvc := marumorisync.NewService(store, box, memRef{},
		func(_, _ string) (marumorisync.Upstream, error) { return &marumoritest.FakeUpstream{}, nil },
		marumorisync.WithBaseURL(maru.srv.URL),
		marumorisync.WithStudyLists(func(baseURL, apiKey string) (marumorisync.StudyListUpstream, error) {
			return marumori.New(baseURL, apiKey, marumori.WithSearchBaseURL(maru.srv.URL), marumori.WithMaxAttempts(1))
		}))
	ai := newAI(t)
	logged := &strings.Builder{}
	studySvc := studylist.NewService(syncSvc, studylist.WithLogger(slogTo(logged)))
	e := env{h: httpapi.New(fakeDB{}, authSvc, httpapi.WithAIProviders(ai), httpapi.WithMaruMori(syncSvc), httpapi.WithStudyLists(studySvc)),
		svc: authSvc, clock: clock, ai: ai}
	s := &studyListEnv{e: e, maru: maru, logged: logged, store: store, bobID: bobID}
	s.alice = "Bearer " + e.login(t, "alice")
	s.bob = "Bearer " + e.login(t, "bob")
	if rec := e.do(t, "PUT", "/marumori/key", s.alice, map[string]any{"apiKey": studyListKey}); rec.Code != http.StatusOK {
		t.Fatalf("PUT /marumori/key = %d %s", rec.Code, rec.Body)
	}
	return s
}

func (s *studyListEnv) scanner(t *testing.T, scopes ...string) string {
	t.Helper()
	return "Bearer " + s.e.createDeviceToken(t, strings.TrimPrefix(s.alice, "Bearer "), "Scanner", scopes...).Token
}

func (s *studyListEnv) add(t *testing.T, authHeader string, body any) *httptest.ResponseRecorder {
	t.Helper()
	return s.e.do(t, "POST", "/mining/marumori/study-list-items", authHeader, body)
}

type addItem struct {
	EntSeq      int64  `json:"entSeq"`
	Spelling    string `json:"spelling"`
	Status      string `json:"status"`
	MarumoriURL string `json:"marumoriUrl"`
	MaybeAdded  bool   `json:"maybeAdded"`
}

func decodeAdd(t *testing.T, rec *httptest.ResponseRecorder) []addItem {
	t.Helper()
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200: %s", rec.Code, rec.Body)
	}
	var out struct {
		Results []addItem `json:"results"`
	}
	mustJSON(t, rec, &out)
	return out.Results
}

func TestStudyListsAreTheLearnersOwnVocabularyLists(t *testing.T) {
	s := newStudyListEnv(t)
	rec := s.e.do(t, "GET", "/mining/marumori/study-lists", s.alice, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d: %s", rec.Code, rec.Body)
	}
	var got []struct{ Key, Title string }
	mustJSON(t, rec, &got)
	if len(got) != 2 || got[0].Key != "255724217" || got[0].Title != "Manga words" || got[1].Key != "280518421" {
		t.Fatalf("lists = %+v, want the Learner's two own lists", got)
	}
	for _, leak := range []string{"private description", "PL-1", "userKey", studyListKey} {
		if strings.Contains(rec.Body.String(), leak) {
			t.Errorf("response carries %q: %s", leak, rec.Body)
		}
	}
	if auths := s.maru.auths["/studylists"]; len(auths) != 1 || auths[0] != "Bearer "+studyListKey {
		t.Errorf("MaruMori saw Authorization %v, want the Learner's key", auths)
	}
}

func TestAddingWithoutAMaruMoriKeyIsNotConnected(t *testing.T) {
	s := newStudyListEnv(t)
	wantError(t, s.e.do(t, "GET", "/mining/marumori/study-lists", s.bob, nil), http.StatusConflict, "marumori_not_connected")
	wantError(t, s.add(t, s.bob, map[string]any{"listKey": "1", "targets": []any{map[string]any{"entSeq": 1358280, "spelling": "食べる"}}}),
		http.StatusConflict, "marumori_not_connected")
	if calls := s.maru.calls(); len(calls) != 0 {
		t.Errorf("MaruMori was called for a Learner with no key: %v", calls)
	}

	// Disconnecting is the same.
	if rec := s.e.do(t, "DELETE", "/marumori/key", s.alice, nil); rec.Code != http.StatusNoContent {
		t.Fatal(rec.Code)
	}
	wantError(t, s.e.do(t, "GET", "/mining/marumori/study-lists", s.alice, nil), http.StatusConflict, "marumori_not_connected")
}

func TestAddingTargetWordsReportsEachWord(t *testing.T) {
	s := newStudyListEnv(t)
	rec := s.add(t, s.alice, map[string]any{"listKey": "255724217", "targets": []any{
		map[string]any{"entSeq": 1358280, "spelling": "食べる"},
		map[string]any{"entSeq": 1169870, "spelling": "飲む"}, // MaruMori's 飲む is another entry
		map[string]any{"entSeq": 1, "spelling": "ほげ"},       // not in MaruMori's search at all
	}})
	got := decodeAdd(t, rec)
	if len(got) != 3 {
		t.Fatalf("results = %+v", got)
	}
	want := []addItem{
		{1358280, "食べる", "added", "https://marumori.io/dictionary/vocabulary/37438?form=" + url.QueryEscape("食べる"), false},
		{1169870, "飲む", "not_found", "https://marumori.io/dictionary/search?q=" + url.QueryEscape("飲む"), false},
		{1, "ほげ", "not_found", "https://marumori.io/dictionary/search?q=" + url.QueryEscape("ほげ"), false},
	}
	for i := range want {
		if got[i] != want[i] {
			t.Errorf("results[%d] = %+v, want %+v", i, got[i], want[i])
		}
	}

	if len(s.maru.addBodies) != 1 {
		t.Fatalf("add calls = %d, want one for all the words found", len(s.maru.addBodies))
	}
	var body struct {
		Key   string   `json:"_key"`
		Items []string `json:"items"`
	}
	if err := json.Unmarshal([]byte(s.maru.addBodies[0]), &body); err != nil {
		t.Fatal(err)
	}
	if body.Key != "255724217" || len(body.Items) != 1 || body.Items[0] != "VocabularyForms/31337133" {
		t.Errorf("add body = %+v, want the main form of 食べる on the chosen list", body)
	}
	if auths := s.maru.auths["/studylists/items/add"]; len(auths) != 1 || auths[0] != "Bearer "+studyListKey {
		t.Errorf("add Authorization = %v, want the Learner's key", auths)
	}
	for _, a := range s.maru.auths["/dictionary/search/__data.json"] {
		if a != "" {
			t.Errorf("the public search was sent Authorization %q", a)
		}
	}
	if strings.Contains(s.logged.String(), studyListKey) || strings.Contains(rec.Body.String(), studyListKey) {
		t.Error("the MaruMori key reached a log or a response")
	}
}

func TestAFailedAddIsAnOutcomeNotAnError(t *testing.T) {
	s := newStudyListEnv(t)
	s.maru.addStatus = http.StatusInternalServerError
	got := decodeAdd(t, s.add(t, s.alice, map[string]any{"listKey": "255724217", "targets": []any{
		map[string]any{"entSeq": 1358280, "spelling": "食べる"},
	}}))
	if len(got) != 1 || got[0].Status != "failed" || !strings.HasPrefix(got[0].MarumoriURL, "https://marumori.io/dictionary/vocabulary/37438") {
		t.Fatalf("results = %+v, want failed with the word's page", got)
	}
	if !got[0].MaybeAdded {
		t.Errorf("results = %+v: a server error on the add may still have written the word", got)
	}
	if strings.Contains(s.logged.String(), studyListKey) {
		t.Error("the MaruMori key reached a log")
	}
}

func TestMaruMoriFailingToListIsABadGateway(t *testing.T) {
	s := newStudyListEnv(t)
	s.maru.listsStatus = http.StatusUnauthorized
	rec := s.e.do(t, "GET", "/mining/marumori/study-lists", s.alice, nil)
	wantError(t, rec, http.StatusBadGateway, "marumori_auth")
	if strings.Contains(rec.Body.String(), studyListKey) {
		t.Error("the MaruMori key reached a response")
	}

	s.maru.listsStatus = http.StatusServiceUnavailable
	wantError(t, s.e.do(t, "GET", "/mining/marumori/study-lists", s.alice, nil), http.StatusBadGateway, "marumori_failed")
}

func TestAddingRefusesWhatItCannotServe(t *testing.T) {
	s := newStudyListEnv(t)
	target := map[string]any{"entSeq": 1358280, "spelling": "食べる"}
	many := make([]any, 51)
	for i := range many {
		many[i] = target
	}
	for name, tc := range map[string]struct {
		body any
		code string
	}{
		"no targets":       {map[string]any{"listKey": "1", "targets": []any{}}, "invalid_targets"},
		"too many targets": {map[string]any{"listKey": "1", "targets": many}, "invalid_targets"},
		"no entry":         {map[string]any{"listKey": "1", "targets": []any{map[string]any{"entSeq": 0, "spelling": "あ"}}}, "invalid_targets"},
		"blank spelling":   {map[string]any{"listKey": "1", "targets": []any{map[string]any{"entSeq": 1, "spelling": " "}}}, "invalid_targets"},
		"no list key":      {map[string]any{"listKey": "", "targets": []any{target}}, "invalid_list_key"},
	} {
		t.Run(name, func(t *testing.T) {
			wantError(t, s.add(t, s.alice, tc.body), http.StatusBadRequest, tc.code)
		})
	}
	if calls := s.maru.calls(); len(calls) != 0 {
		t.Errorf("MaruMori was called for refused requests: %v", calls)
	}
}

func TestStudyListRoutesNeedMiningWrite(t *testing.T) {
	s := newStudyListEnv(t)
	target := map[string]any{"listKey": "255724217", "targets": []any{map[string]any{"entSeq": 1358280, "spelling": "食べる"}}}

	reader := s.scanner(t, "mining:read", "mining:delete")
	wantError(t, s.e.do(t, "GET", "/mining/marumori/study-lists", reader, nil), http.StatusForbidden, "insufficient_scope")
	wantError(t, s.add(t, reader, target), http.StatusForbidden, "insufficient_scope")
	if calls := s.maru.calls(); len(calls) != 0 {
		t.Errorf("MaruMori was called for a Device Token without the scope: %v", calls)
	}

	writer := s.scanner(t, "mining:write")
	if rec := s.e.do(t, "GET", "/mining/marumori/study-lists", writer, nil); rec.Code != http.StatusOK {
		t.Errorf("list with mining:write = %d %s", rec.Code, rec.Body)
	}
	if got := decodeAdd(t, s.add(t, writer, target)); len(got) != 1 || got[0].Status != "added" {
		t.Errorf("add with mining:write = %+v", got)
	}
	if rec := s.add(t, s.alice, target); rec.Code != http.StatusOK {
		t.Errorf("add with a session = %d %s", rec.Code, rec.Body)
	}

	wantError(t, s.e.do(t, "GET", "/mining/marumori/study-lists", "", nil), http.StatusUnauthorized, "unauthorized")
	wantError(t, s.add(t, "", target), http.StatusUnauthorized, "unauthorized")
}

func slogTo(w io.Writer) *slog.Logger {
	return slog.New(slog.NewTextHandler(w, &slog.HandlerOptions{Level: slog.LevelDebug}))
}

func TestARefusedAddIsNotMaybeAdded(t *testing.T) {
	s := newStudyListEnv(t)
	s.maru.addStatus = http.StatusBadRequest
	got := decodeAdd(t, s.add(t, s.alice, map[string]any{"listKey": "255724217", "targets": []any{
		map[string]any{"entSeq": 1358280, "spelling": "食べる"},
	}}))
	if len(got) != 1 || got[0].Status != "failed" || got[0].MaybeAdded {
		t.Fatalf("results = %+v, want failed and not maybe added", got)
	}
}

func TestAddingToAListThatIsNotTheLearnersOwnIsRefused(t *testing.T) {
	s := newStudyListEnv(t)
	targets := []any{map[string]any{"entSeq": 1358280, "spelling": "食べる"}}
	for _, key := range []string{"PL-1", "MM-Grammar", "999"} {
		wantError(t, s.add(t, s.alice, map[string]any{"listKey": key, "targets": targets}), http.StatusBadRequest, "invalid_list_key")
	}
	if len(s.maru.addBodies) != 0 {
		t.Errorf("MaruMori was written to: %v", s.maru.addBodies)
	}
	for _, call := range s.maru.calls() {
		if strings.Contains(call, "dictionary") {
			t.Errorf("MaruMori was searched for a refused list: %s", call)
		}
	}
}

func TestAnUnreadableKeyIsToldApartFromNoKey(t *testing.T) {
	s := newStudyListEnv(t)
	if _, err := s.store.SetAPIKey(context.Background(), s.bobID, "not-ciphertext", time.Now()); err != nil {
		t.Fatal(err)
	}
	targets := []any{map[string]any{"entSeq": 1358280, "spelling": "食べる"}}
	wantError(t, s.e.do(t, "GET", "/mining/marumori/study-lists", s.bob, nil), http.StatusConflict, "marumori_key_unreadable")
	wantError(t, s.add(t, s.bob, map[string]any{"listKey": "1", "targets": targets}), http.StatusConflict, "marumori_key_unreadable")
	if calls := s.maru.calls(); len(calls) != 0 {
		t.Errorf("MaruMori was called with a key that could not be read: %v", calls)
	}

	// Alice's key is fine, and with none stored it is the other code.
	if rec := s.e.do(t, "DELETE", "/marumori/key", s.alice, nil); rec.Code != http.StatusNoContent {
		t.Fatal(rec.Code)
	}
	wantError(t, s.e.do(t, "GET", "/mining/marumori/study-lists", s.alice, nil), http.StatusConflict, "marumori_not_connected")
}

func TestARejectedKeyIsItsOwnCodeOnBothRoutes(t *testing.T) {
	s := newStudyListEnv(t)
	s.maru.listsStatus = http.StatusUnauthorized
	wantError(t, s.e.do(t, "GET", "/mining/marumori/study-lists", s.alice, nil), http.StatusBadGateway, "marumori_auth")
	rec := s.add(t, s.alice, map[string]any{"listKey": "255724217", "targets": []any{map[string]any{"entSeq": 1358280, "spelling": "食べる"}}})
	wantError(t, rec, http.StatusBadGateway, "marumori_auth")
	if strings.Contains(rec.Body.String(), studyListKey) {
		t.Error("the MaruMori key reached a response")
	}
	if len(s.maru.addBodies) != 0 {
		t.Error("an add was sent with a key MaruMori rejected")
	}
}

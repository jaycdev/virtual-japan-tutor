package marumori_test

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/marumori"
)

func TestStudyListsDecodeKeyTitleAndOwnerOnly(t *testing.T) {
	srv := newServer(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/studylists" || r.Method != http.MethodGet {
			t.Errorf("request = %s %s, want GET /studylists", r.Method, r.URL.Path)
		}
		if got := r.Header.Get("Authorization"); got != "Bearer "+apiKey {
			t.Errorf("Authorization = %q, want the Learner's bearer key", got)
		}
		_, _ = io.WriteString(w, readFixture(t, "studylists.json"))
	})
	lists, err := newClient(t, srv.URL).StudyLists(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	want := []marumori.StudyList{
		{Key: "PL-1", Title: "MaruMori Main Course", UserKey: "1"},
		{Key: "MM-Grammar", Title: "MaruMori Grammar", UserKey: "1", Grammar: true},
		{Key: "255724217", Title: "Manga words", UserKey: "119430214"},
		{Key: "280518421", Title: "Mined", UserKey: "119430214"},
	}
	if !reflect.DeepEqual(lists, want) {
		t.Fatalf("lists = %+v, want %+v", lists, want)
	}
	builtIn := 0
	for _, l := range lists {
		if l.BuiltIn() {
			builtIn++
		}
	}
	if builtIn != 2 {
		t.Errorf("built-in lists = %d, want the two MaruMori-owned ones", builtIn)
	}
	out := marshal(t, lists)
	for _, forbidden := range []string{"Words from my manga", "coverage", "headerImage", "marumori-main-course", "unlockable"} {
		if strings.Contains(out, forbidden) {
			t.Errorf("decoded lists carry upstream content %q: %s", forbidden, out)
		}
	}
}

func TestStudyListWithoutAKeyIsABadResponse(t *testing.T) {
	srv := newServer(t, func(w http.ResponseWriter, _ *http.Request) {
		_, _ = io.WriteString(w, `{"success":true,"studyLists":[{"title":"no key"}]}`)
	})
	_, err := newClient(t, srv.URL).StudyLists(context.Background())
	if !errors.Is(err, marumori.ErrBadResponse) {
		t.Fatalf("err = %v, want ErrBadResponse", err)
	}
}

func TestStudyListsRejectedKeyIsAuth(t *testing.T) {
	srv := newServer(t, func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusUnauthorized)
		_, _ = io.WriteString(w, `{"success":false,"error":"bad key `+apiKey+`"}`)
	})
	_, err := newClient(t, srv.URL).StudyLists(context.Background())
	if !errors.Is(err, marumori.ErrAuth) {
		t.Fatalf("err = %v, want ErrAuth", err)
	}
	assertNoKey(t, "error text", err.Error())
}

// addRecorder is a fake of the add endpoint that keeps what it was sent.
type addRecorder struct {
	mu     sync.Mutex
	auths  []string
	bodies []string
	types  []string
	reply  func(w http.ResponseWriter, calls int)
}

func (a *addRecorder) server(t *testing.T) *httptest.Server {
	return newServer(t, func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		a.mu.Lock()
		a.auths = append(a.auths, r.Header.Get("Authorization"))
		a.bodies = append(a.bodies, string(raw))
		a.types = append(a.types, r.Method+" "+r.URL.Path+" "+r.Header.Get("Content-Type"))
		calls := len(a.bodies)
		a.mu.Unlock()
		if a.reply != nil {
			a.reply(w, calls)
			return
		}
		_, _ = io.WriteString(w, `{"success": true}`)
	})
}

func TestAddToStudyListSendsTheDocumentedRequest(t *testing.T) {
	rec := &addRecorder{}
	srv := rec.server(t)
	err := newClient(t, srv.URL).AddToStudyList(context.Background(), "255724217",
		[]string{"VocabularyForms/31337133", "VocabularyForms/43114843"})
	if err != nil {
		t.Fatal(err)
	}
	if len(rec.bodies) != 1 {
		t.Fatalf("requests = %d, want 1", len(rec.bodies))
	}
	if rec.types[0] != "POST /studylists/items/add application/json" {
		t.Errorf("request = %q", rec.types[0])
	}
	if rec.auths[0] != "Bearer "+apiKey {
		t.Errorf("Authorization = %q, want the Learner's bearer key", rec.auths[0])
	}
	var body map[string]any
	if err := json.Unmarshal([]byte(rec.bodies[0]), &body); err != nil {
		t.Fatal(err)
	}
	want := map[string]any{"_key": "255724217", "items": []any{"VocabularyForms/31337133", "VocabularyForms/43114843"}}
	if !reflect.DeepEqual(body, want) {
		t.Errorf("body = %v, want %v", body, want)
	}
}

func TestAddToStudyListRefusesBadInputBeforeSending(t *testing.T) {
	rec := &addRecorder{}
	srv := rec.server(t)
	c := newClient(t, srv.URL)
	for name, call := range map[string]func() error{
		"no list key":     func() error { return c.AddToStudyList(context.Background(), " ", []string{"VocabularyForms/1"}) },
		"no forms":        func() error { return c.AddToStudyList(context.Background(), "1", nil) },
		"a vocabulary id": func() error { return c.AddToStudyList(context.Background(), "1", []string{"Vocabulary/1"}) },
		"a bare key":      func() error { return c.AddToStudyList(context.Background(), "1", []string{"31337133"}) },
	} {
		if err := call(); !errors.Is(err, marumori.ErrBadRequest) {
			t.Errorf("%s: err = %v, want ErrBadRequest", name, err)
		}
	}
	if len(rec.bodies) != 0 {
		t.Errorf("requests = %d, want none", len(rec.bodies))
	}
}

func TestAddToStudyListErrorKinds(t *testing.T) {
	for name, tc := range map[string]struct {
		reply func(w http.ResponseWriter, _ int)
		want  error
	}{
		"rejected key": {func(w http.ResponseWriter, _ int) { w.WriteHeader(http.StatusUnauthorized) }, marumori.ErrAuth},
		"not found":    {func(w http.ResponseWriter, _ int) { w.WriteHeader(http.StatusNotFound) }, marumori.ErrEndpointNotFound},
		"bad request": {func(w http.ResponseWriter, _ int) {
			w.WriteHeader(http.StatusBadRequest)
			_, _ = io.WriteString(w, `{"success":false,"error":"no such list"}`)
		}, marumori.ErrBadRequest},
		"success false at 200": {func(w http.ResponseWriter, _ int) { _, _ = io.WriteString(w, `{"success":false,"error":"nope"}`) }, marumori.ErrBadRequest},
		"no confirmation":      {func(w http.ResponseWriter, _ int) { _, _ = io.WriteString(w, `{}`) }, marumori.ErrBadResponse},
		"not JSON":             {func(w http.ResponseWriter, _ int) { _, _ = io.WriteString(w, `<html>`) }, marumori.ErrBadResponse},
	} {
		t.Run(name, func(t *testing.T) {
			rec := &addRecorder{reply: tc.reply}
			srv := rec.server(t)
			err := newClient(t, srv.URL).AddToStudyList(context.Background(), "1", []string{"VocabularyForms/1"})
			if !errors.Is(err, tc.want) {
				t.Fatalf("err = %v, want %v", err, tc.want)
			}
			assertNoKey(t, "error text", err.Error())
		})
	}
}

// A write that failed on MaruMori's side may still have happened, so only a rate limit,
// which MaruMori did not process, is tried again.
func TestAddToStudyListRetriesOnlyARateLimit(t *testing.T) {
	var waits []time.Duration

	t.Run("a server error is not retried", func(t *testing.T) {
		rec := &addRecorder{reply: func(w http.ResponseWriter, _ int) { w.WriteHeader(http.StatusBadGateway) }}
		srv := rec.server(t)
		err := newClient(t, srv.URL, recordSleep(&waits)).AddToStudyList(context.Background(), "1", []string{"VocabularyForms/1"})
		if !errors.Is(err, marumori.ErrServer) {
			t.Fatalf("err = %v, want ErrServer", err)
		}
		if len(rec.bodies) != 1 {
			t.Fatalf("requests = %d, want 1: a write must not be repeated after a server error", len(rec.bodies))
		}
	})

	t.Run("a rate limit is waited out", func(t *testing.T) {
		rec := &addRecorder{reply: func(w http.ResponseWriter, calls int) {
			if calls == 1 {
				w.Header().Set("Retry-After", "2")
				w.WriteHeader(http.StatusTooManyRequests)
				return
			}
			_, _ = io.WriteString(w, `{"success":true}`)
		}}
		srv := rec.server(t)
		waits = nil
		err := newClient(t, srv.URL, recordSleep(&waits)).AddToStudyList(context.Background(), "1", []string{"VocabularyForms/1"})
		if err != nil {
			t.Fatal(err)
		}
		if len(rec.bodies) != 2 || len(waits) != 1 || waits[0] != 2*time.Second {
			t.Fatalf("requests = %d, waits = %v, want one retry after Retry-After", len(rec.bodies), waits)
		}
	})
}

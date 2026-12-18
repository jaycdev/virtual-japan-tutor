package marumori_test

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/marumori"
)

// searchServer serves one body at every path and records each request.
func searchServer(t *testing.T, body string) (*httptest.Server, func() []*http.Request) {
	t.Helper()
	var mu sync.Mutex
	var seen []*http.Request
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		seen = append(seen, r)
		mu.Unlock()
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, body)
	}))
	t.Cleanup(srv.Close)
	return srv, func() []*http.Request {
		mu.Lock()
		defer mu.Unlock()
		return append([]*http.Request(nil), seen...)
	}
}

func searchClient(t *testing.T, searchURL string, opts ...marumori.Option) *marumori.Client {
	t.Helper()
	return newClient(t, "", append([]marumori.Option{marumori.WithSearchBaseURL(searchURL)}, opts...)...)
}

func readFixture(t *testing.T, name string) string {
	t.Helper()
	raw, err := os.ReadFile("testdata/" + name)
	if err != nil {
		t.Fatal(err)
	}
	return string(raw)
}

func TestSearchVocabularyDecodesTheRecordedPayload(t *testing.T) {
	srv, seen := searchServer(t, readFixture(t, "search_vocabulary_taberu.json"))
	hits, err := searchClient(t, srv.URL).SearchVocabulary(context.Background(), "食べる")
	if err != nil {
		t.Fatal(err)
	}
	want := []marumori.VocabularyHit{{
		VocabKey: "37438",
		EntSeq:   1358280,
		Forms: []marumori.Form{
			{ID: "VocabularyForms/43114843", Spelling: "たべる"},
			{ID: "VocabularyForms/31337134", Spelling: "喰べる"},
			{ID: "VocabularyForms/31337133", Spelling: "食べる", Main: true},
		},
	}}
	if !reflect.DeepEqual(hits, want) {
		t.Fatalf("hits = %+v, want %+v", hits, want)
	}

	requests := seen()
	if len(requests) != 1 {
		t.Fatalf("requests = %d, want 1", len(requests))
	}
	r := requests[0]
	if r.URL.Path != "/dictionary/search/__data.json" || r.URL.Query().Get("q") != "食べる" {
		t.Errorf("request = %s, want the search route with q=食べる", r.URL.String())
	}
}

// The public search lives on MaruMori's website, not its API: the Learner's key must
// never travel to it.
func TestSearchVocabularySendsNoAPIKey(t *testing.T) {
	srv, seen := searchServer(t, readFixture(t, "search_vocabulary_taberu.json"))
	if _, err := searchClient(t, srv.URL).SearchVocabulary(context.Background(), "食べる"); err != nil {
		t.Fatal(err)
	}
	r := seen()[0]
	for name, values := range r.Header {
		for _, v := range values {
			assertNoKey(t, "request header "+name, v)
		}
	}
	if r.Header.Get("Authorization") != "" {
		t.Errorf("Authorization = %q, want none on the public search", r.Header.Get("Authorization"))
	}
	assertNoKey(t, "request URL", r.URL.String())
}

// A payload with definitions, readings and examples beside the identity decodes to the
// identity alone (ADR 0002). The types are checked as well as the values, so a field
// added to them later fails here.
func TestSearchVocabularyDecodesNoContentFields(t *testing.T) {
	body := searchBody(map[string]any{
		"query": "食べる",
		"searchResults": map[string]any{
			"kanji": []any{map[string]any{"_id": "Kanji/9", "meanings": []any{"eat", "food"}, "mainMeaning": "eat"}},
			"vocab": []any{map[string]any{
				"_key":             "37438",
				"_id":              "Vocabulary/37438",
				"id":               "1358280",
				"jlpt":             []any{"N5"},
				"sense":            []any{map[string]any{"gloss": []any{map[string]any{"text": "definition-text"}}}},
				"allDefinitions":   []any{"definition-text", "second-definition"},
				"pitchInformation": []any{map[string]any{"kanji": "食べる", "reading": "たべる", "pitch": 2}},
				"forms": []any{
					map[string]any{"_key": "1", "_id": "VocabularyForms/1", "form": "食べる", "main": true, "progress": map[string]any{"level": 5}, "personalNote": "private-note"},
					map[string]any{"_key": "2", "_id": "VocabularyForms/2", "form": "たべる", "main": false},
				},
			}},
		},
	})
	srv, _ := searchServer(t, body)
	hits, err := searchClient(t, srv.URL).SearchVocabulary(context.Background(), "食べる")
	if err != nil {
		t.Fatal(err)
	}
	if len(hits) != 1 || len(hits[0].Forms) != 2 || hits[0].EntSeq != 1358280 {
		t.Fatalf("hits = %+v, want the one word with its two forms", hits)
	}
	out := marshal(t, hits)
	for _, forbidden := range []string{"definition-text", "second-definition", "N5", "pitch", "private-note", "eat", "food", "Kanji/9"} {
		if strings.Contains(out, forbidden) {
			t.Errorf("decoded hits carry upstream content %q: %s", forbidden, out)
		}
	}
	if got := fieldNames(marumori.VocabularyHit{}); !reflect.DeepEqual(got, []string{"VocabKey", "EntSeq", "Forms"}) {
		t.Errorf("VocabularyHit fields = %v: a new field is new decoded content, which ADR 0002 limits to ids and spellings", got)
	}
	if got := fieldNames(marumori.Form{}); !reflect.DeepEqual(got, []string{"ID", "Spelling", "Main"}) {
		t.Errorf("Form fields = %v: a new field is new decoded content, which ADR 0002 limits to ids and spellings", got)
	}
}

func fieldNames(v any) []string {
	typ := reflect.TypeOf(v)
	names := make([]string, 0, typ.NumField())
	for i := range typ.NumField() {
		names = append(names, typ.Field(i).Name)
	}
	return names
}

// packer builds a devalue-packed document the way SvelteKit does: every value in one
// flat array, and every structure referring to its parts by index.
type packer struct{ flat []any }

func (p *packer) add(v any) int {
	i := len(p.flat)
	p.flat = append(p.flat, nil)
	switch x := v.(type) {
	case map[string]any:
		m := make(map[string]int, len(x))
		for k, member := range x {
			m[k] = p.add(member)
		}
		p.flat[i] = m
	case []any:
		l := make([]int, 0, len(x))
		for _, member := range x {
			l = append(l, p.add(member))
		}
		p.flat[i] = l
	default:
		p.flat[i] = x
	}
	return i
}

// searchBody is a __data.json document whose page node carries root.
func searchBody(root map[string]any) string {
	p := &packer{}
	p.add(root)
	raw, err := json.Marshal(map[string]any{
		"type":  "data",
		"nodes": []any{nil, map[string]any{"type": "data", "data": p.flat}},
	})
	if err != nil {
		panic(err)
	}
	return string(raw)
}

func TestSearchVocabularyEdgeShapes(t *testing.T) {
	form := func(key, spelling string) map[string]any {
		return map[string]any{"_id": "VocabularyForms/" + key, "form": spelling, "main": true}
	}
	cases := map[string]struct {
		body     string
		wantHits int
		wantErr  error
	}{
		"no results is an empty list": {
			body: searchBody(map[string]any{"searchResults": map[string]any{"kanji": []any{}, "vocab": []any{}}}),
		},
		"a numeric id is accepted": {
			body: searchBody(map[string]any{"searchResults": map[string]any{"vocab": []any{
				map[string]any{"_id": "Vocabulary/1", "id": 1358280, "forms": []any{form("1", "食べる")}},
			}}}),
			wantHits: 1,
		},
		"a result without an id is skipped": {
			body: searchBody(map[string]any{"searchResults": map[string]any{"vocab": []any{
				map[string]any{"_id": "Vocabulary/1", "forms": []any{form("1", "x")}},
				map[string]any{"_id": "Vocabulary/2", "id": "2", "forms": []any{form("2", "y")}},
			}}}),
			wantHits: 1,
		},
		"a result without forms is skipped": {
			body: searchBody(map[string]any{"searchResults": map[string]any{"vocab": []any{
				map[string]any{"_id": "Vocabulary/1", "id": "1", "forms": []any{}},
				map[string]any{"_id": "Vocabulary/2", "id": "2", "forms": []any{form("2", "y")}},
			}}}),
			wantHits: 1,
		},
		"results none of which can be used are a changed shape": {
			body: searchBody(map[string]any{"searchResults": map[string]any{"vocab": []any{
				map[string]any{"title": "no identity at all"},
			}}}),
			wantErr: marumori.ErrBadResponse,
		},
		"no searchResults is a changed shape": {
			body:    searchBody(map[string]any{"somethingElse": "x"}),
			wantErr: marumori.ErrBadResponse,
		},
		"no vocab list is a changed shape": {
			body:    searchBody(map[string]any{"searchResults": map[string]any{"kanji": []any{}}}),
			wantErr: marumori.ErrBadResponse,
		},
		"an error node is a changed shape": {
			body:    `{"type":"data","nodes":[{"type":"error","error":{"message":"boom"}}]}`,
			wantErr: marumori.ErrBadResponse,
		},
		"not JSON is a changed shape": {
			body:    `<html>maintenance</html>`,
			wantErr: marumori.ErrBadResponse,
		},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			srv, _ := searchServer(t, tc.body)
			hits, err := searchClient(t, srv.URL).SearchVocabulary(context.Background(), "食べる")
			if tc.wantErr != nil {
				if !errors.Is(err, tc.wantErr) {
					t.Fatalf("err = %v, want %v", err, tc.wantErr)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			if len(hits) != tc.wantHits {
				t.Fatalf("hits = %+v, want %d", hits, tc.wantHits)
			}
		})
	}
}

func TestSearchVocabularyErrorKinds(t *testing.T) {
	for name, tc := range map[string]struct {
		code int
		want error
	}{
		"not found":    {http.StatusNotFound, marumori.ErrEndpointNotFound},
		"rate limited": {http.StatusTooManyRequests, marumori.ErrRateLimited},
		"bad gateway":  {http.StatusBadGateway, marumori.ErrServer},
	} {
		t.Run(name, func(t *testing.T) {
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				w.WriteHeader(tc.code)
			}))
			t.Cleanup(srv.Close)
			c := searchClient(t, srv.URL, marumori.WithMaxAttempts(1))
			_, err := c.SearchVocabulary(context.Background(), "食べる")
			if !errors.Is(err, tc.want) {
				t.Fatalf("err = %v, want %v", err, tc.want)
			}
		})
	}
}

func TestSearchVocabularyRejectsAnEmptySpelling(t *testing.T) {
	srv, seen := searchServer(t, "{}")
	_, err := searchClient(t, srv.URL).SearchVocabulary(context.Background(), "  ")
	if !errors.Is(err, marumori.ErrBadRequest) || len(seen()) != 0 {
		t.Fatalf("err = %v with %d requests, want ErrBadRequest and no request", err, len(seen()))
	}
}

// The recording is the whole public payload, with its definitions, tags, pitch and
// frequency data; none of it comes through.
func TestSearchVocabularyDropsTheContentOfTheRecordedPayload(t *testing.T) {
	body := readFixture(t, "search_vocabulary_taberu.json")
	for _, content := range []string{"to eat", "to live on", "netflix", "pitchInformation", "mainMeaning", "ショク"} {
		if !strings.Contains(body, content) {
			t.Fatalf("the recording no longer carries %q: it is not the whole payload", content)
		}
	}
	srv, _ := searchServer(t, body)
	hits, err := searchClient(t, srv.URL).SearchVocabulary(context.Background(), "食べる")
	if err != nil {
		t.Fatal(err)
	}
	out := marshal(t, hits)
	for _, content := range []string{"to eat", "to live on", "netflix", "N5", "iK", "ショク", "Kanji/", "eng"} {
		if strings.Contains(out, content) {
			t.Errorf("decoded hits carry upstream content %q: %s", content, out)
		}
	}
}

// A form that several results refer to by the same index decodes for each of them.
func TestSearchVocabularyReadsAFormSharedByIndex(t *testing.T) {
	p := &packer{}
	// Two results whose forms lists point at the same form objects.
	shared := p.add(map[string]any{"_id": "VocabularyForms/1", "form": "食べる", "main": true})
	vocabs := []any{}
	for _, id := range []string{"1", "2"} {
		vocabs = append(vocabs, map[string]any{"_id": "Vocabulary/" + id, "id": id, "forms": []any{}})
	}
	root := p.add(map[string]any{"searchResults": map[string]any{"vocab": vocabs}})
	_ = root
	// Point every result's (empty) forms list at the shared form by rewriting the flat array.
	for i, v := range p.flat {
		if m, ok := v.(map[string]int); ok {
			if _, isResult := m["forms"]; isResult {
				list := len(p.flat)
				p.flat = append(p.flat, []int{shared})
				m["forms"] = list
				p.flat[i] = m
			}
		}
	}
	raw, _ := json.Marshal(map[string]any{"type": "data", "nodes": []any{map[string]any{"type": "data", "data": reorder(p.flat, root)}}})
	srv, _ := searchServer(t, string(raw))
	hits, err := searchClient(t, srv.URL).SearchVocabulary(context.Background(), "食べる")
	if err != nil {
		t.Fatal(err)
	}
	if len(hits) != 2 || len(hits[0].Forms) != 1 || len(hits[1].Forms) != 1 || hits[0].Forms[0] != hits[1].Forms[0] {
		t.Fatalf("hits = %+v, want two results sharing one form", hits)
	}
}

// reorder swaps the root object to index 0, where SvelteKit puts it, fixing every reference.
func reorder(flat []any, root int) []any {
	if root == 0 {
		return flat
	}
	swap := func(n int) int {
		switch n {
		case root:
			return 0
		case 0:
			return root
		}
		return n
	}
	out := make([]any, len(flat))
	for i, v := range flat {
		switch x := v.(type) {
		case map[string]int:
			m := make(map[string]int, len(x))
			for k, n := range x {
				m[k] = swap(n)
			}
			out[swap(i)] = m
		case []int:
			l := make([]int, len(x))
			for j, n := range x {
				l[j] = swap(n)
			}
			out[swap(i)] = l
		default:
			out[swap(i)] = v
		}
	}
	return out
}

func TestSearchVocabularyStopsDecodingWhenTheCallerGivesUp(t *testing.T) {
	srv, _ := searchServer(t, readFixture(t, "search_vocabulary_taberu.json"))
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := searchClient(t, srv.URL).SearchVocabulary(ctx, "食べる"); !errors.Is(err, context.Canceled) {
		t.Fatalf("err = %v, want context.Canceled", err)
	}
}

// A search is a website call a Learner waits on: a short timeout, two attempts at most.
func TestSearchVocabularyHasItsOwnShortTimeoutAndAttempts(t *testing.T) {
	var mu sync.Mutex
	requests := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		requests++
		mu.Unlock()
		select {
		case <-r.Context().Done():
		case <-time.After(5 * time.Second):
		}
	}))
	t.Cleanup(srv.Close)

	var waits []time.Duration
	c := searchClient(t, srv.URL, marumori.WithSearchTimeout(40*time.Millisecond), recordSleep(&waits))
	start := time.Now()
	_, err := c.SearchVocabulary(context.Background(), "食べる")
	if !errors.Is(err, marumori.ErrTimeout) {
		t.Fatalf("err = %v, want ErrTimeout", err)
	}
	if requests != 2 {
		t.Errorf("requests = %d, want 2 (the search's attempt limit, not the API's 3)", requests)
	}
	if time.Since(start) > 3*time.Second {
		t.Errorf("took %v: the search timeout did not apply", time.Since(start))
	}
	if marumori.DefaultSearchTimeout >= marumori.DefaultTimeout || marumori.DefaultSearchMaxAttempts >= marumori.DefaultMaxAttempts {
		t.Error("the search defaults must be tighter than the API's")
	}
}

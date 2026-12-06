package httpapi_test

import (
	"context"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/api"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/auth"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/auth/authtest"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/httpapi"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/readaloud"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/readaloud/readaloudtest"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/story"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/story/storytest"
)

// Read Aloud over HTTP (issue #143): the title and sentence audio endpoints, the problems
// the reader detects, and the Speech Test. The story and Read Aloud services run over
// in-memory stores; the speech provider is a fake OpenAI-compatible server.

type speechEnv struct {
	e       env
	alice   string // Authorization headers
	bob     string
	storyID uuid.UUID
	speech  *upstream
}

// ambiguousDictionary makes 今日 ambiguous (きょう / こんにち) and everything else not.
type ambiguousDictionary struct{}

func (ambiguousDictionary) Lookup(_ context.Context, surface, _ string) (story.VocabHit, bool, error) {
	if surface == "今日" {
		return story.VocabHit{EntSeq: 1, Alts: []story.VocabHit{{Readings: []string{"きょう"}}, {Readings: []string{"こんにち"}}}}, true, nil
	}
	return story.VocabHit{EntSeq: 2, Readings: []string{"x"}}, true, nil
}

func mp3Upstream(t *testing.T) *upstream {
	return newUpstream(t, func(w http.ResponseWriter, body map[string]any) {
		w.Header().Set("Content-Type", "audio/mpeg")
		_, _ = w.Write([]byte("ID3|" + body["voice"].(string) + "|" + body["input"].(string)))
	})
}

// linked is the EntSeq of a token that links to a dictionary entry.
func linked(entSeq int64) *int64 { return &entSeq }

func newSpeechEnv(t *testing.T) *speechEnv {
	t.Helper()
	clock := authtest.NewFakeClock()
	authSvc := auth.NewService(authtest.NewMemStore(), auth.Options{TTL: time.Hour, Now: clock.Now, PasswordParams: authtest.FastPasswordParams})
	aliceUser, err := authSvc.CreateUser(context.Background(), "alice", password)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := authSvc.CreateUser(context.Background(), "bob", password); err != nil {
		t.Fatal(err)
	}
	ai := newAI(t)
	stories := storytest.New()
	storySvc := story.NewService(stories, nil, nil, nil, nil, story.Settings{}, nil)
	ra := readaloud.NewService(storySvc, ai, ambiguousDictionary{}, readaloudtest.NewMemStore())

	st := &story.Story{
		UserID: aliceUser.ID, Genre: "slice of life", Title: "ひまな日", Text: "今日は晴れです。公園へ行く。",
		Validated: true, Attempts: 1,
		Sentences: []story.Sentence{
			{Pos: 0, JA: "今日は晴れです。", EN: "It is sunny today.", Tokens: []story.Token{
				{Pos: 0, Surface: "今日", Start: 0, End: 2, Reading: "きょう", EntSeq: linked(1), Tag: story.TagKnown},
				{Pos: 1, Surface: "は", Start: 2, End: 3, Reading: "は", Tag: story.TagKnown},
				{Pos: 2, Surface: "晴れ", Start: 3, End: 5, Reading: "はれ", Tag: story.TagKnown},
				{Pos: 3, Surface: "です。", Start: 5, End: 8, Tag: story.TagKnown},
			}},
			{Pos: 1, JA: "公園へ行く。", EN: "I go to the park.", Tokens: []story.Token{
				{Pos: 0, Surface: "公園へ行く。", Start: 0, End: 6, Tag: story.TagKnown},
			}},
		},
	}
	if err := stories.Save(context.Background(), st); err != nil {
		t.Fatal(err)
	}

	o := &speechEnv{
		e: env{h: httpapi.New(fakeDB{}, authSvc, httpapi.WithAIProviders(ai), httpapi.WithStory(storySvc), httpapi.WithReadAloud(ra)),
			svc: authSvc, clock: clock, ai: ai},
		storyID: st.ID,
	}
	o.alice = "Bearer " + o.e.login(t, "alice")
	o.bob = "Bearer " + o.e.login(t, "bob")
	return o
}

// assignSpeech saves up as a provider for alice and assigns it to the speech task.
func (o *speechEnv) assignSpeech(t *testing.T, up *upstream) api.AiProvider {
	t.Helper()
	o.speech = up
	rec := o.e.do(t, "POST", "/ai-providers", o.alice, map[string]any{"name": "Speech", "baseUrl": up.URL, "model": "tts-test", "apiKey": apiKey})
	if rec.Code != http.StatusCreated {
		t.Fatalf("create provider = %d %s", rec.Code, rec.Body)
	}
	var p api.AiProvider
	mustJSON(t, rec, &p)
	rec = o.e.do(t, "PUT", "/ai-tasks/speech", o.alice, map[string]any{"providerId": p.Id})
	if rec.Code != http.StatusOK {
		t.Fatalf("assign speech = %d %s", rec.Code, rec.Body)
	}
	return p
}

func (o *speechEnv) sentencePath(i string) string {
	return "/stories/" + o.storyID.String() + "/sentences/" + i + "/audio"
}

func (o *speechEnv) titlePath() string { return "/stories/" + o.storyID.String() + "/title/audio" }

func (o *speechEnv) hits() int {
	if o.speech == nil {
		return 0
	}
	o.speech.mu.Lock()
	defer o.speech.mu.Unlock()
	return len(o.speech.auths)
}

func TestReadAloudAudioRequiresASession(t *testing.T) {
	o := newSpeechEnv(t)
	wantError(t, o.e.do(t, "GET", o.titlePath(), "", nil), http.StatusUnauthorized, "unauthorized")
	wantError(t, o.e.do(t, "GET", o.sentencePath("0"), "", nil), http.StatusUnauthorized, "unauthorized")
	wantError(t, o.e.do(t, "POST", "/ai-providers/"+uuid.NewString()+"/test-speech", "", nil), http.StatusUnauthorized, "unauthorized")
}

func TestReadAloudWithNoSpeechProviderIsAConflictTheReaderCanDetect(t *testing.T) {
	o := newSpeechEnv(t)
	// A provider that exists but is not assigned to speech does not make Read Aloud available.
	rec := o.e.do(t, "POST", "/ai-providers", o.alice, map[string]any{"name": "Chat", "baseUrl": "http://127.0.0.1:1", "model": "m"})
	if rec.Code != http.StatusCreated {
		t.Fatalf("create provider = %d %s", rec.Code, rec.Body)
	}

	wantError(t, o.e.do(t, "GET", o.sentencePath("0"), o.alice, nil), http.StatusConflict, "speech_not_assigned")
	wantError(t, o.e.do(t, "GET", o.titlePath(), o.alice, nil), http.StatusConflict, "speech_not_assigned")
	if o.hits() != 0 {
		t.Errorf("provider was called without an assignment")
	}
}

func TestReadAloudSentenceAudioIsMadeOnceAndServedAsMP3(t *testing.T) {
	o := newSpeechEnv(t)
	o.assignSpeech(t, mp3Upstream(t))

	rec := o.e.do(t, "GET", o.sentencePath("0"), o.alice, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d (%s)", rec.Code, rec.Body)
	}
	if ct := rec.Header().Get("Content-Type"); ct != "audio/mpeg" {
		t.Errorf("Content-Type = %q, want audio/mpeg", ct)
	}
	// Not immutable: the clip behind a sentence changes with the voice or a relink.
	if cc := rec.Header().Get("Cache-Control"); cc != "private, no-cache" {
		t.Errorf("Cache-Control = %q, want private, no-cache", cc)
	}
	// 今日 is ambiguous, so it is spoken as きょう; the rest is as written.
	if got := rec.Body.String(); got != "ID3|alloy|きょうは晴れです。" {
		t.Errorf("audio = %q", got)
	}
	if rec.Header().Get("Content-Length") == "" {
		t.Errorf("no Content-Length")
	}

	again := o.e.do(t, "GET", o.sentencePath("0"), o.alice, nil)
	if again.Body.String() != rec.Body.String() || o.hits() != 1 {
		t.Errorf("second request: provider hits = %d, want 1 (the saved clip is served)", o.hits())
	}

	title := o.e.do(t, "GET", o.titlePath(), o.alice, nil)
	if title.Code != http.StatusOK || title.Body.String() != "ID3|alloy|ひまな日" || title.Header().Get("Content-Type") != "audio/mpeg" {
		t.Errorf("title = %d %q %q", title.Code, title.Body, title.Header().Get("Content-Type"))
	}
}

func TestReadAloudUsesTheLearnersVoice(t *testing.T) {
	o := newSpeechEnv(t)
	o.assignSpeech(t, mp3Upstream(t))
	if rec := o.e.do(t, "PUT", "/reading-settings", o.alice, `{"blurTranslation": true, "speechVoice": "jf_alpha"}`); rec.Code != http.StatusOK {
		t.Fatalf("PUT voice = %d %s", rec.Code, rec.Body)
	}
	rec := o.e.do(t, "GET", o.sentencePath("1"), o.alice, nil)
	if rec.Body.String() != "ID3|jf_alpha|公園へ行く。" {
		t.Errorf("audio = %q, want the jf_alpha clip", rec.Body)
	}
}

func TestReadAloudUnknownStoriesAndSentencesAreNotFound(t *testing.T) {
	o := newSpeechEnv(t)
	o.assignSpeech(t, mp3Upstream(t))
	for _, path := range []string{
		"/stories/" + uuid.NewString() + "/sentences/0/audio",
		"/stories/" + uuid.NewString() + "/title/audio",
		"/stories/not-a-uuid/sentences/0/audio",
		o.sentencePath("2"),
		o.sentencePath("-1"),
		o.sentencePath("abc"),
		o.sentencePath("99999999999999999999"),
	} {
		wantError(t, o.e.do(t, "GET", path, o.alice, nil), http.StatusNotFound, "not_found")
	}
	// Bob's provider is irrelevant: alice's Story is not his, so it is a 404 before any
	// assignment is looked at.
	wantError(t, o.e.do(t, "GET", o.sentencePath("0"), o.bob, nil), http.StatusNotFound, "not_found")
	wantError(t, o.e.do(t, "GET", o.titlePath(), o.bob, nil), http.StatusNotFound, "not_found")
	if o.hits() != 0 {
		t.Errorf("provider was called for requests that 404 (%d hits)", o.hits())
	}
}

func TestReadAloudProviderFailuresMapToProblemsByKind(t *testing.T) {
	cases := []struct {
		name   string
		reply  func(w http.ResponseWriter, body map[string]any)
		status int
		code   string
	}{
		{"key rejected", func(w http.ResponseWriter, _ map[string]any) {
			w.WriteHeader(401)
			_, _ = w.Write([]byte(`{"error":{"message":"Incorrect API key provided: ` + apiKey + `"}}`))
		}, http.StatusBadGateway, "speech_auth"},
		{"chat-only endpoint", func(w http.ResponseWriter, _ map[string]any) {
			w.WriteHeader(404)
			_, _ = w.Write([]byte("404 page not found"))
		}, http.StatusBadGateway, "speech_unsupported"},
		{"unknown model", func(w http.ResponseWriter, _ map[string]any) {
			w.WriteHeader(404)
			_, _ = w.Write([]byte(`{"error":{"message":"The model does not exist","code":"model_not_found"}}`))
		}, http.StatusBadGateway, "speech_unsupported"},
		{"rate limited", func(w http.ResponseWriter, _ map[string]any) {
			w.WriteHeader(429)
			_, _ = w.Write([]byte(`{"error":{"message":"slow down"}}`))
		}, http.StatusBadGateway, "speech_rate_limited"},
		{"voice refused", func(w http.ResponseWriter, _ map[string]any) {
			w.WriteHeader(400)
			_, _ = w.Write([]byte(`{"error":{"message":"invalid voice"}}`))
		}, http.StatusBadGateway, "speech_rejected"},
		{"provider error", func(w http.ResponseWriter, _ map[string]any) {
			w.WriteHeader(500)
			_, _ = w.Write([]byte(`{"error":{"message":"boom"}}`))
		}, http.StatusBadGateway, "speech_failed"},
		{"json instead of audio", func(w http.ResponseWriter, _ map[string]any) {
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"ok":true}`))
		}, http.StatusBadGateway, "speech_failed"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			o := newSpeechEnv(t)
			var recovered atomic.Bool
			o.assignSpeech(t, newUpstream(t, func(w http.ResponseWriter, body map[string]any) {
				if recovered.Load() {
					w.Header().Set("Content-Type", "audio/mpeg")
					_, _ = w.Write([]byte("ID3"))
					return
				}
				tc.reply(w, body)
			}))
			rec := o.e.do(t, "GET", o.sentencePath("0"), o.alice, nil)
			wantError(t, rec, tc.status, tc.code)
			assertNoKey(t, "problem body", rec.Body.String())
			// A failure keeps nothing: the same request works once the provider does.
			recovered.Store(true)
			if again := o.e.do(t, "GET", o.sentencePath("0"), o.alice, nil); again.Code != http.StatusOK {
				t.Errorf("retry after recovery = %d (%s)", again.Code, again.Body)
			}
		})
	}
}

func TestSpeechTestReportsInTheConnectionTestShape(t *testing.T) {
	o := newSpeechEnv(t)
	up := mp3Upstream(t)
	p := o.assignSpeech(t, up)
	if rec := o.e.do(t, "PUT", "/reading-settings", o.alice, `{"blurTranslation": true, "speechVoice": "jf_alpha"}`); rec.Code != http.StatusOK {
		t.Fatal(rec.Body)
	}

	rec := o.e.do(t, "POST", "/ai-providers/"+p.Id.String()+"/test-speech", o.alice, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d (%s)", rec.Code, rec.Body)
	}
	var res api.AiProviderTestResult
	mustJSON(t, rec, &res)
	if !res.Ok || res.StructuredOutput != nil || !strings.Contains(res.Message, "jf_alpha") {
		t.Errorf("result = %+v", res)
	}
	if strings.Contains(rec.Body.String(), "ID3") {
		t.Errorf("the audio must not be part of the response: %s", rec.Body)
	}
	if o.hits() != 1 {
		t.Errorf("provider hits = %d, want 1", o.hits())
	}
}

func TestSpeechTestOfAChatOnlyEndpointSaysSoAndIsNotAnHTTPError(t *testing.T) {
	o := newSpeechEnv(t)
	p := o.assignSpeech(t, newUpstream(t, func(w http.ResponseWriter, _ map[string]any) {
		w.WriteHeader(404)
		_, _ = w.Write([]byte("404 page not found"))
	}))
	rec := o.e.do(t, "POST", "/ai-providers/"+p.Id.String()+"/test-speech", o.alice, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d (%s)", rec.Code, rec.Body)
	}
	var res api.AiProviderTestResult
	mustJSON(t, rec, &res)
	if res.Ok || !strings.Contains(strings.ToLower(res.Message), "does not support speech") {
		t.Errorf("result = %+v", res)
	}
}

func TestSpeechTestUnknownAndForeignProvidersAreNotFound(t *testing.T) {
	o := newSpeechEnv(t)
	p := o.assignSpeech(t, mp3Upstream(t))
	wantError(t, o.e.do(t, "POST", "/ai-providers/"+uuid.NewString()+"/test-speech", o.alice, nil), http.StatusNotFound, "not_found")
	wantError(t, o.e.do(t, "POST", "/ai-providers/nope/test-speech", o.alice, nil), http.StatusNotFound, "not_found")
	wantError(t, o.e.do(t, "POST", "/ai-providers/"+p.Id.String()+"/test-speech", o.bob, nil), http.StatusNotFound, "not_found")
	if o.hits() != 0 {
		t.Errorf("a refused test reached the provider")
	}
}

func TestSpeechTestNeedsTheStoryServiceForTheLearnersVoice(t *testing.T) {
	// A server wired with AI Providers only (no story service) has no reading settings to
	// take the voice from, like every other story-backed route.
	e := newEnv(t, fakeDB{})
	alice := newAIClient(t, e, "alice")
	up := newUpstream(t, func(w http.ResponseWriter, body map[string]any) {
		w.Header().Set("Content-Type", "audio/mpeg")
		_, _ = w.Write([]byte("ID3"))
	})
	p := alice.create("Speech", up.URL, nil)
	rec := alice.do("POST", "/ai-providers/"+p.Id.String()+"/test-speech", nil)
	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("status = %d, want 500 (%s)", rec.Code, rec.Body)
	}
}

func TestReadAloudNotConfiguredIsAServiceError(t *testing.T) {
	e := newEnv(t, fakeDB{})
	rec := e.do(t, "GET", "/stories/"+uuid.NewString()+"/title/audio", "Bearer "+e.login(t, "alice"), nil)
	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("status = %d, want 500 (%s)", rec.Code, rec.Body)
	}
}

// slowRoutes must be real spec patterns, or the longer write deadline silently never applies.
func TestSlowRoutesAreRoutesTheServerServes(t *testing.T) {
	o := newSpeechEnv(t)
	o.assignSpeech(t, mp3Upstream(t))
	// The recorder has no write-deadline support; the handler must tolerate that.
	if rec := o.e.do(t, "GET", o.titlePath(), o.alice, nil); rec.Code != http.StatusOK {
		t.Fatalf("title audio on a recorder = %d (%s)", rec.Code, rec.Body)
	}
	for pattern := range httpapi.SlowRoutes {
		method, path, _ := strings.Cut(pattern, " ")
		path = strings.NewReplacer("{storyId}", o.storyID.String(), "{index}", "0", "{id}", uuid.NewString()).Replace(path)
		if rec := o.e.do(t, method, path, o.alice, nil); rec.Code == http.StatusNotFound && !strings.Contains(rec.Body.String(), "not_found") {
			t.Errorf("%s is not a served route", pattern)
		}
	}
}

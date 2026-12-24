package readaloud_test

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/aiprovider"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/llm"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/readaloud"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/readaloud/readaloudtest"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/story"
)

// --- fakes ---

// provider is a scripted OpenAI-compatible speech endpoint. It answers every request with
// the MP3 stand-in for the input it was sent, and records what it received.
type provider struct {
	*httptest.Server
	mu      sync.Mutex
	bodies  []map[string]any
	gate    chan struct{} // when set, a request waits for it to close
	active  atomic.Int32
	maxSeen atomic.Int32
	fail    func(w http.ResponseWriter) bool // when set and true, it has answered
	ctxErrs []error                          // each request's context error once it was let through
}

// linked is the EntSeq of a token that links to a dictionary entry.
func linked(entSeq int64) *int64 { return &entSeq }

func newProvider(t *testing.T) *provider {
	t.Helper()
	p := &provider{}
	p.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		var body map[string]any
		_ = json.Unmarshal(raw, &body)
		n := p.active.Add(1)
		defer p.active.Add(-1)
		for {
			m := p.maxSeen.Load()
			if n <= m || p.maxSeen.CompareAndSwap(m, n) {
				break
			}
		}
		p.mu.Lock()
		p.bodies = append(p.bodies, body)
		gate, fail := p.gate, p.fail
		p.mu.Unlock()
		if gate != nil {
			<-gate
		}
		p.mu.Lock()
		p.ctxErrs = append(p.ctxErrs, r.Context().Err())
		p.mu.Unlock()
		if fail != nil && fail(w) {
			return
		}
		w.Header().Set("Content-Type", "audio/mpeg")
		_, _ = w.Write(clipFor(body["voice"], body["input"]))
	}))
	t.Cleanup(p.Close)
	return p
}

func clipFor(voice, input any) []byte {
	return []byte("mp3:" + voice.(string) + ":" + input.(string))
}

func (p *provider) setGate(g chan struct{}) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.gate = g
}

func (p *provider) gateChan() chan struct{} {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.gate
}

func (p *provider) calls() []map[string]any {
	p.mu.Lock()
	defer p.mu.Unlock()
	return append([]map[string]any(nil), p.bodies...)
}

// resolver hands out the provider as the `speech` task's, or none.
type resolver struct {
	id       uuid.UUID
	client   *llm.Client
	assigned bool
	model    string
}

func newResolver(t *testing.T, p *provider) *resolver {
	t.Helper()
	c, err := llm.New(llm.Config{BaseURL: p.URL, Model: "tts-test"},
		llm.WithSleep(func(context.Context, time.Duration) error { return nil }), llm.WithMaxAttempts(1))
	if err != nil {
		t.Fatal(err)
	}
	return &resolver{id: uuid.New(), client: c, assigned: true, model: "tts-test"}
}

func (r *resolver) ResolveProvider(_ context.Context, _ uuid.UUID, task aiprovider.Task) (aiprovider.Resolved, error) {
	if task != aiprovider.TaskSpeech {
		panic("read aloud must resolve the speech task, got " + string(task))
	}
	if !r.assigned {
		return aiprovider.Resolved{}, aiprovider.ErrNotAssigned
	}
	return aiprovider.Resolved{
		Provider: aiprovider.Provider{ID: r.id, Model: r.model},
		Config:   llm.Config{Model: r.model},
		Client:   r.client,
	}, nil
}

// stories serves Stories and the voice from memory.
type stories struct {
	mu     sync.Mutex
	byID   map[uuid.UUID]*story.Story
	voices map[uuid.UUID]string
}

func newStories() *stories {
	return &stories{byID: map[uuid.UUID]*story.Story{}, voices: map[uuid.UUID]string{}}
}

func (s *stories) Get(_ context.Context, id, userID uuid.UUID) (*story.Story, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	st, ok := s.byID[id]
	if !ok || st.UserID != userID {
		return nil, story.ErrNotFound
	}
	return st, nil
}

func (s *stories) GetReadingSettings(_ context.Context, userID uuid.UUID) (story.ReadingSettings, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	v, ok := s.voices[userID]
	if !ok {
		v = story.DefaultSpeechVoice
	}
	return story.ReadingSettings{SpeechVoice: v}, nil
}

func (s *stories) setVoice(user uuid.UUID, v string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.voices[user] = v
}

// lookup links nothing except what it is told: spelling -> VocabHit.
type lookup map[string]story.VocabHit

func (l lookup) Lookup(_ context.Context, surface, _ string) (story.VocabHit, bool, error) {
	h, ok := l[surface]
	return h, ok, nil
}

type env struct {
	svc      *readaloud.Service
	provider *provider
	resolver *resolver
	stories  *stories
	clips    *readaloudtest.MemStore
	user     uuid.UUID
	story    uuid.UUID
}

// newEnv saves Alice's one Story: the title ひまな日, and two sentences, the first with an
// ambiguous kanji spelling (今日) that must be sent as kana.
func newEnv(t *testing.T) *env {
	t.Helper()
	e := &env{provider: newProvider(t), stories: newStories(), clips: readaloudtest.NewMemStore(), user: uuid.New()}
	e.resolver = newResolver(t, e.provider)
	e.story = uuid.New()
	e.stories.byID[e.story] = &story.Story{
		ID: e.story, UserID: e.user, Title: "ひまな日",
		Sentences: []story.Sentence{
			{Pos: 0, JA: "今日は晴れです。", Tokens: []story.Token{
				{Surface: "今日", Start: 0, End: 2, Reading: "きょう", EntSeq: linked(1)},
				{Surface: "は", Start: 2, End: 3, Reading: "は"},
				{Surface: "晴れ", Start: 3, End: 5, Reading: "はれ"},
				{Surface: "です", Start: 5, End: 7, Reading: "です"},
				{Surface: "。", Start: 7, End: 8},
			}},
			{Pos: 1, JA: "公園へ行く。", Tokens: []story.Token{
				{Surface: "公園", Start: 0, End: 2, Reading: "こうえん", EntSeq: linked(2)},
				{Surface: "へ", Start: 2, End: 3, Reading: "へ"},
				{Surface: "行く", Start: 3, End: 5, Reading: "いく", EntSeq: linked(5)},
				{Surface: "。", Start: 5, End: 6},
			}},
		},
	}
	dict := lookup{
		"今日": {EntSeq: 1, Alts: []story.VocabHit{{EntSeq: 1, Readings: []string{"きょう"}}, {EntSeq: 2, Readings: []string{"こんにち"}}}},
		"晴れ": {EntSeq: 3, Readings: []string{"はれ"}},
		"公園": {EntSeq: 4, Readings: []string{"こうえん"}},
		"行く": {EntSeq: 5, Readings: []string{"いく"}},
	}
	e.svc = readaloud.NewService(e.stories, e.resolver, dict, e.clips)
	return e
}

func (e *env) sentence(t *testing.T, i int) []byte {
	t.Helper()
	got, err := e.svc.SentenceClip(context.Background(), e.user, e.story, i)
	if err != nil {
		t.Fatalf("SentenceClip(%d) = %v", i, err)
	}
	return got
}

// --- tests ---

func TestSentenceClipSendsTheTextWithAmbiguousKanjiAsKana(t *testing.T) {
	e := newEnv(t)
	got := e.sentence(t, 0)
	calls := e.provider.calls()
	if len(calls) != 1 {
		t.Fatalf("provider calls = %d, want 1", len(calls))
	}
	// 今日 has two readings in the dictionary, so it is spoken as きょう; 晴れ has one, so
	// it stays as written.
	if calls[0]["input"] != "きょうは晴れです。" || calls[0]["voice"] != "alloy" || calls[0]["model"] != "tts-test" {
		t.Errorf("provider was sent %v", calls[0])
	}
	if !bytes.Equal(got, clipFor("alloy", "きょうは晴れです。")) {
		t.Errorf("clip = %q", got)
	}
}

func TestTitleClipReadsTheTitleAsWritten(t *testing.T) {
	e := newEnv(t)
	got, err := e.svc.TitleClip(context.Background(), e.user, e.story)
	if err != nil || !bytes.Equal(got, clipFor("alloy", "ひまな日")) {
		t.Fatalf("TitleClip = %q, %v", got, err)
	}
}

func TestASecondRequestServesTheSavedClipWithoutCallingTheProvider(t *testing.T) {
	e := newEnv(t)
	first := e.sentence(t, 1)
	second := e.sentence(t, 1)
	if !bytes.Equal(first, second) {
		t.Fatalf("second clip %q != first %q", second, first)
	}
	if n := len(e.provider.calls()); n != 1 {
		t.Fatalf("provider calls = %d, want 1", n)
	}
	if e.clips.Len() != 1 {
		t.Fatalf("kept clips = %d, want 1", e.clips.Len())
	}
	// The title is a clip of its own.
	if _, err := e.svc.TitleClip(context.Background(), e.user, e.story); err != nil {
		t.Fatal(err)
	}
	if _, err := e.svc.TitleClip(context.Background(), e.user, e.story); err != nil {
		t.Fatal(err)
	}
	if n := len(e.provider.calls()); n != 2 {
		t.Fatalf("provider calls = %d, want 2 (one per distinct text)", n)
	}
}

func TestAChangedVoiceModelProviderOrTextMakesANewClip(t *testing.T) {
	e := newEnv(t)
	e.sentence(t, 1)

	e.stories.setVoice(e.user, "jf_alpha")
	if got := e.sentence(t, 1); !bytes.Equal(got, clipFor("jf_alpha", "公園へ行く。")) {
		t.Errorf("clip after a voice change = %q", got)
	}
	if n := len(e.provider.calls()); n != 2 {
		t.Fatalf("calls after new voice = %d, want 2", n)
	}
	e.sentence(t, 1) // back-to-back with the new voice: saved
	if n := len(e.provider.calls()); n != 2 {
		t.Fatalf("calls after repeating the new voice = %d, want still 2", n)
	}

	e.resolver.model = "tts-other"
	e.sentence(t, 1)
	if n := len(e.provider.calls()); n != 3 {
		t.Fatalf("calls after a model change = %d, want 3", n)
	}

	e.resolver.id = uuid.New()
	e.sentence(t, 1)
	if n := len(e.provider.calls()); n != 4 {
		t.Fatalf("calls after a provider change = %d, want 4", n)
	}

	// A relink that changes a token's reading changes the text sent, hence the hash.
	st := e.stories.byID[e.story]
	st.Sentences[1].Tokens[2].Reading = "ゆく"
	dict := lookup{"行く": {EntSeq: 5, Alts: []story.VocabHit{{Readings: []string{"いく"}}, {Readings: []string{"ゆく"}}}}}
	svc := readaloud.NewService(e.stories, e.resolver, dict, e.clips)
	if _, err := svc.SentenceClip(context.Background(), e.user, e.story, 1); err != nil {
		t.Fatal(err)
	}
	last := e.provider.calls()[4]
	if last["input"] != "公園へゆく。" {
		t.Errorf("after relink the input was %q", last["input"])
	}
}

func TestUnassignedSpeechIsADistinctError(t *testing.T) {
	e := newEnv(t)
	e.resolver.assigned = false
	_, err := e.svc.SentenceClip(context.Background(), e.user, e.story, 0)
	if !errors.Is(err, readaloud.ErrNotAssigned) || !errors.Is(err, aiprovider.ErrNotAssigned) {
		t.Fatalf("err = %v, want ErrNotAssigned", err)
	}
	if _, err := e.svc.TitleClip(context.Background(), e.user, e.story); !errors.Is(err, readaloud.ErrNotAssigned) {
		t.Fatalf("title err = %v, want ErrNotAssigned", err)
	}
	if n := len(e.provider.calls()); n != 0 {
		t.Fatalf("provider calls = %d, want 0", n)
	}
}

func TestSpeechAssignedFollowsTheSpeechTask(t *testing.T) {
	e := newEnv(t)
	for _, want := range []bool{true, false} {
		e.resolver.assigned = want
		if got, err := e.svc.SpeechAssigned(context.Background(), e.user); err != nil || got != want {
			t.Errorf("SpeechAssigned = %v, %v; want %v", got, err, want)
		}
	}
	if n := len(e.provider.calls()); n != 0 {
		t.Fatalf("provider calls = %d, want 0", n)
	}
}

func TestAProviderErrorPropagatesAndNothingIsSaved(t *testing.T) {
	e := newEnv(t)
	e.provider.mu.Lock()
	e.provider.fail = func(w http.ResponseWriter) bool {
		w.WriteHeader(http.StatusUnauthorized)
		_, _ = io.WriteString(w, `{"error":{"message":"bad key"}}`)
		return true
	}
	e.provider.mu.Unlock()
	_, err := e.svc.SentenceClip(context.Background(), e.user, e.story, 0)
	if !errors.Is(err, llm.ErrAuth) {
		t.Fatalf("err = %v, want llm.ErrAuth", err)
	}
	if e.clips.Len() != 0 {
		t.Fatalf("a failed clip was saved")
	}
	// Once the provider recovers the same request works: a failure is not remembered.
	e.provider.mu.Lock()
	e.provider.fail = nil
	e.provider.mu.Unlock()
	e.sentence(t, 0)
}

func TestUnknownStoryAndOutOfRangeSentenceAreNotFound(t *testing.T) {
	e := newEnv(t)
	ctx := context.Background()
	if _, err := e.svc.SentenceClip(ctx, e.user, uuid.New(), 0); !errors.Is(err, readaloud.ErrNotFound) {
		t.Errorf("unknown story: %v", err)
	}
	if _, err := e.svc.SentenceClip(ctx, uuid.New(), e.story, 0); !errors.Is(err, readaloud.ErrNotFound) {
		t.Errorf("another user's story: %v", err)
	}
	for _, i := range []int{-1, 2, 99} {
		if _, err := e.svc.SentenceClip(ctx, e.user, e.story, i); !errors.Is(err, readaloud.ErrNotFound) {
			t.Errorf("sentence %d: %v", i, err)
		}
	}
	if _, err := e.svc.TitleClip(ctx, uuid.New(), e.story); !errors.Is(err, readaloud.ErrNotFound) {
		t.Errorf("title of another user's story: %v", err)
	}
	e.stories.byID[e.story].Title = "  "
	if _, err := e.svc.TitleClip(ctx, e.user, e.story); !errors.Is(err, readaloud.ErrNotFound) {
		t.Errorf("blank title: %v", err)
	}
	if n := len(e.provider.calls()); n != 0 {
		t.Errorf("provider calls = %d, want 0 for requests that 404", n)
	}
}

func TestAtMostTwoClipsAreMadeAtOnceForALearner(t *testing.T) {
	e := newEnv(t)
	st := e.stories.byID[e.story]
	for i := 2; i < 6; i++ { // six distinct sentences
		st.Sentences = append(st.Sentences, story.Sentence{Pos: i, JA: "文" + string(rune('A'+i)) + "。"})
	}
	e.provider.setGate(make(chan struct{}))

	var wg sync.WaitGroup
	for i := range 6 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if _, err := e.svc.SentenceClip(context.Background(), e.user, e.story, i); err != nil {
				t.Errorf("sentence %d: %v", i, err)
			}
		}()
	}
	waitFor(t, func() bool { return len(e.provider.calls()) >= 2 })
	time.Sleep(100 * time.Millisecond) // a third request would have arrived by now
	if n := len(e.provider.calls()); n != 2 {
		t.Fatalf("%d requests reached the provider while two were running, want 2", n)
	}
	close(e.provider.gateChan())
	wg.Wait()
	if m := e.provider.maxSeen.Load(); m > readaloud.MaxClipsPerUser {
		t.Fatalf("up to %d clips were made at once, want at most %d", m, readaloud.MaxClipsPerUser)
	}
	if n := len(e.provider.calls()); n != 6 {
		t.Fatalf("provider calls = %d, want 6 (every waiting request still gets its clip)", n)
	}
}

func TestAWaitingRequestGivesUpWhenItsContextEnds(t *testing.T) {
	e := newEnv(t)
	st := e.stories.byID[e.story]
	st.Sentences = append(st.Sentences, story.Sentence{Pos: 2, JA: "三つ目。"})
	e.provider.setGate(make(chan struct{}))
	gate := e.provider.gateChan()
	defer close(gate)

	for i := 0; i < 2; i++ {
		go func() { _, _ = e.svc.SentenceClip(context.Background(), e.user, e.story, i) }()
	}
	waitFor(t, func() bool { return len(e.provider.calls()) == 2 })

	ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
	defer cancel()
	_, err := e.svc.SentenceClip(ctx, e.user, e.story, 2)
	if !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("err = %v, want the context's deadline", err)
	}
	if n := len(e.provider.calls()); n != 2 {
		t.Fatalf("the cancelled request still reached the provider (%d calls)", n)
	}
}

func TestARequestCancelledWhileItsClipIsBeingMadeStillSavesTheClip(t *testing.T) {
	e := newEnv(t)
	e.provider.setGate(make(chan struct{}))
	gate := e.provider.gateChan()

	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() {
		_, err := e.svc.SentenceClip(ctx, e.user, e.story, 1)
		done <- err
	}()
	waitFor(t, func() bool { return len(e.provider.calls()) == 1 })
	cancel() // the reader no longer needs it, but the provider is already working on it
	close(gate)
	<-done

	waitFor(t, func() bool { return e.clips.Len() == 1 })
	e.provider.mu.Lock()
	ctxErrs := append([]error(nil), e.provider.ctxErrs...)
	e.provider.mu.Unlock()
	if len(ctxErrs) != 1 || ctxErrs[0] != nil {
		t.Fatalf("the provider call's context errors = %v, want it not cancelled", ctxErrs)
	}
	if got := e.sentence(t, 1); !bytes.Equal(got, clipFor("alloy", "公園へ行く。")) {
		t.Errorf("later clip = %q", got)
	}
	if n := len(e.provider.calls()); n != 1 {
		t.Fatalf("provider calls = %d, want 1 (the later request is served from the store)", n)
	}
}

func TestARequestCancelledWhileWaitingForASlotNeverCallsTheProvider(t *testing.T) {
	e := newEnv(t)
	st := e.stories.byID[e.story]
	st.Sentences = append(st.Sentences, story.Sentence{Pos: 2, JA: "三つ目。"})
	e.provider.setGate(make(chan struct{}))
	gate := e.provider.gateChan()
	defer close(gate)

	for i := 0; i < 2; i++ {
		go func() { _, _ = e.svc.SentenceClip(context.Background(), e.user, e.story, i) }()
	}
	waitFor(t, func() bool { return len(e.provider.calls()) == 2 })

	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() {
		_, err := e.svc.SentenceClip(ctx, e.user, e.story, 2)
		done <- err
	}()
	time.Sleep(50 * time.Millisecond) // it is queued behind the two
	cancel()
	if err := <-done; !errors.Is(err, context.Canceled) {
		t.Fatalf("err = %v, want context.Canceled", err)
	}
	if n := len(e.provider.calls()); n != 2 {
		t.Fatalf("the cancelled request reached the provider (%d calls)", n)
	}
}

func TestTheLimitIsPerLearner(t *testing.T) {
	e := newEnv(t)
	other := uuid.New()
	otherStory := uuid.New()
	e.stories.byID[otherStory] = &story.Story{ID: otherStory, UserID: other, Sentences: []story.Sentence{{Pos: 0, JA: "ほかの人。"}}}
	e.provider.setGate(make(chan struct{}))

	for i := 0; i < 2; i++ {
		go func() { _, _ = e.svc.SentenceClip(context.Background(), e.user, e.story, i) }()
	}
	waitFor(t, func() bool { return len(e.provider.calls()) == 2 })
	go func() { _, _ = e.svc.SentenceClip(context.Background(), other, otherStory, 0) }()
	waitFor(t, func() bool { return len(e.provider.calls()) == 3 })
	close(e.provider.gateChan())
}

func waitFor(t *testing.T, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for !cond() {
		if time.Now().After(deadline) {
			t.Fatal("timed out waiting")
		}
		time.Sleep(5 * time.Millisecond)
	}
}

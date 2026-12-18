package mining_test

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/aiprovider"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/llm"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/mining"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/mining/miningtest"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/story"
)

// --- fakes ---

var (
	pngBytes  = append([]byte("\x89PNG\r\n\x1a\n"), "pixels"...)
	jpegBytes = append([]byte("\xff\xd8\xff\xe0"), "pixels"...)
	webpBytes = append([]byte("RIFF\x10\x00\x00\x00WEBPVP8 "), "pixels"...)
)

// vision is a scripted OpenAI-compatible chat endpoint. It answers every request with
// reply and records the request bodies.
type vision struct {
	*httptest.Server
	mu     sync.Mutex
	bodies []map[string]any
	reply  string
	fail   func(w http.ResponseWriter)
}

func newVision(t *testing.T, reply string) *vision {
	t.Helper()
	v := &vision{reply: reply}
	v.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		var body map[string]any
		_ = json.Unmarshal(raw, &body)
		v.mu.Lock()
		v.bodies = append(v.bodies, body)
		fail, reply := v.fail, v.reply
		v.mu.Unlock()
		if fail != nil {
			fail(w)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"choices": []any{map[string]any{"finish_reason": "stop",
			"message": map[string]any{"role": "assistant", "content": reply}}}})
	}))
	t.Cleanup(v.Close)
	return v
}

// setReply changes what the endpoint answers from now on.
func (v *vision) setReply(reply string) {
	v.mu.Lock()
	defer v.mu.Unlock()
	v.reply = reply
}

// failWith makes the endpoint answer every request with the status.
func (v *vision) failWith(status int) {
	v.mu.Lock()
	defer v.mu.Unlock()
	v.fail = func(w http.ResponseWriter) { w.WriteHeader(status) }
}

func (v *vision) calls() []map[string]any {
	v.mu.Lock()
	defer v.mu.Unlock()
	return append([]map[string]any(nil), v.bodies...)
}

// resolver hands out endpoints as the providers of the ocr and story tasks, or none.
type resolver struct {
	client   *llm.Client // the ocr task's
	assigned bool
	story    *llm.Client // the story task's; none assigned when nil
}

func newClient(t *testing.T, v *vision) *llm.Client { return newClientAt(t, v.URL) }

func newClientAt(t *testing.T, url string) *llm.Client {
	t.Helper()
	c, err := llm.New(llm.Config{BaseURL: url, Model: "vision-test"},
		llm.WithSleep(func(context.Context, time.Duration) error { return nil }), llm.WithMaxAttempts(1))
	if err != nil {
		t.Fatal(err)
	}
	return c
}

func newResolver(t *testing.T, v *vision) *resolver {
	t.Helper()
	return &resolver{client: newClient(t, v), assigned: true}
}

func (r *resolver) ResolveProvider(_ context.Context, _ uuid.UUID, task aiprovider.Task) (aiprovider.Resolved, error) {
	switch task {
	case aiprovider.TaskOCR:
		if !r.assigned {
			return aiprovider.Resolved{}, aiprovider.ErrNotAssigned
		}
		return aiprovider.Resolved{Client: r.client}, nil
	case aiprovider.TaskStory:
		if r.story == nil {
			return aiprovider.Resolved{}, aiprovider.ErrNotAssigned
		}
		return aiprovider.Resolved{Client: r.story}, nil
	}
	panic("Mining must resolve the ocr or story task, got " + string(task))
}

// analyser records what it was asked to tokenize.
type analyser struct {
	texts []string
	err   error
}

func (a *analyser) Analyse(_ context.Context, _ uuid.UUID, text string) (story.Sentence, error) {
	a.texts = append(a.texts, text)
	return story.Sentence{JA: text}, a.err
}

type settings struct{ threshold int }

func (s settings) GetSettings(context.Context, uuid.UUID) (story.UserSettings, error) {
	return story.UserSettings{FuriganaThresholdSRSLevel: s.threshold}, nil
}

func newService(t *testing.T, v *vision) (*mining.Service, *resolver, *analyser) {
	t.Helper()
	r := newResolver(t, v)
	a := &analyser{}
	return mining.NewService(r, a, settings{threshold: 4}, miningtest.NewMemStore(), &minedLists{}, knownEntries{}), r, a
}

// --- reading the image ---

func TestDetectImageGoesByTheBytesNotTheDeclaredType(t *testing.T) {
	for _, tc := range []struct {
		name string
		data []byte
		mime string
	}{
		{"png", pngBytes, "image/png"},
		{"jpeg", jpegBytes, "image/jpeg"},
		{"webp", webpBytes, "image/webp"},
	} {
		if got, ok := mining.DetectImage(tc.data); !ok || got != tc.mime {
			t.Errorf("%s: DetectImage = %q, %v, want %q", tc.name, got, ok, tc.mime)
		}
	}
	for name, data := range map[string][]byte{
		"empty":     nil,
		"text":      []byte("just some text"),
		"gif":       []byte("GIF89a\x01\x00\x01\x00"),
		"pdf":       []byte("%PDF-1.7 ..."),
		"riff wav":  []byte("RIFF\x10\x00\x00\x00WAVEfmt "),
		"short png": []byte("\x89PNG"),
	} {
		if got, ok := mining.DetectImage(data); ok {
			t.Errorf("%s was taken for %q", name, got)
		}
	}
}

func TestReadTextSendsTheImageAndAsksForTheDialogueOnly(t *testing.T) {
	v := newVision(t, "  おはよう。\n今日もいい天気ですね。\r\n")
	svc, _, _ := newService(t, v)

	text, err := svc.ReadText(context.Background(), uuid.New(), pngBytes)
	if err != nil {
		t.Fatal(err)
	}
	if text != "おはよう。今日もいい天気ですね。" {
		t.Errorf("text = %q, want it trimmed with the line breaks joined", text)
	}
	calls := v.calls()
	if len(calls) != 1 {
		t.Fatalf("provider calls = %d, want 1", len(calls))
	}
	if calls[0]["model"] != "vision-test" {
		t.Errorf("model = %v", calls[0]["model"])
	}
	msgs := calls[0]["messages"].([]any)
	var instructions strings.Builder
	var imageURL string
	for _, m := range msgs {
		switch c := m.(map[string]any)["content"].(type) {
		case string:
			instructions.WriteString(c)
		case []any:
			for _, p := range c {
				part := p.(map[string]any)
				if part["type"] == "text" {
					instructions.WriteString(part["text"].(string))
				} else if part["type"] == "image_url" {
					imageURL = part["image_url"].(map[string]any)["url"].(string)
				}
			}
		}
	}
	if want := "data:image/png;base64," + base64.StdEncoding.EncodeToString(pngBytes); imageURL != want {
		t.Errorf("image url = %q, want %q", imageURL, want)
	}
	for _, want := range []string{"Japanese", "exactly as written", "speaker", "translat"} {
		if !strings.Contains(strings.ToLower(instructions.String()), strings.ToLower(want)) {
			t.Errorf("the prompt never says %q:\n%s", want, instructions.String())
		}
	}
}

func TestReadTextOfAPictureWithNoTextIsEmptyNotAnError(t *testing.T) {
	svc, _, _ := newService(t, newVision(t, ""))
	text, err := svc.ReadText(context.Background(), uuid.New(), pngBytes)
	if err != nil || text != "" {
		t.Fatalf("ReadText = %q, %v, want empty text and no error", text, err)
	}
}

func TestReadTextSendsTheTypeTheBytesHave(t *testing.T) {
	v := newVision(t, "はい")
	svc, _, _ := newService(t, v)
	if _, err := svc.ReadText(context.Background(), uuid.New(), webpBytes); err != nil {
		t.Fatal(err)
	}
	sent, _ := json.Marshal(v.calls()[0])
	if !strings.Contains(string(sent), "data:image/webp;base64,") {
		t.Errorf("request = %s, want a webp data URL", sent)
	}
}

func TestReadTextRefusesWhatIsNotAnImageWithoutCallingTheProvider(t *testing.T) {
	v := newVision(t, "x")
	svc, _, _ := newService(t, v)
	for name, data := range map[string][]byte{"empty": nil, "text": []byte("hello"), "gif": []byte("GIF89a....")} {
		if _, err := svc.ReadText(context.Background(), uuid.New(), data); !errors.Is(err, mining.ErrInvalidImage) {
			t.Errorf("%s: err = %v, want ErrInvalidImage", name, err)
		}
	}
	if n := len(v.calls()); n != 0 {
		t.Errorf("provider was called %d times for refused images", n)
	}
}

func TestReadTextRefusesAnImageOverTheCap(t *testing.T) {
	v := newVision(t, "x")
	svc, _, _ := newService(t, v)
	atCap := append(append([]byte(nil), pngBytes...), make([]byte, mining.MaxImageBytes-len(pngBytes))...)
	if len(atCap) != mining.MaxImageBytes {
		t.Fatalf("test image is %d bytes", len(atCap))
	}
	if _, err := svc.ReadText(context.Background(), uuid.New(), atCap); err != nil {
		t.Errorf("an image exactly at the cap: %v", err)
	}
	if _, err := svc.ReadText(context.Background(), uuid.New(), append(atCap, 0)); !errors.Is(err, mining.ErrImageTooLarge) {
		t.Errorf("one byte over: err = %v, want ErrImageTooLarge", err)
	}
}

func TestReadTextWithNoOCRProviderIsNotAssigned(t *testing.T) {
	v := newVision(t, "x")
	svc, r, _ := newService(t, v)
	r.assigned = false
	_, err := svc.ReadText(context.Background(), uuid.New(), pngBytes)
	if !errors.Is(err, mining.ErrNotAssigned) || !errors.Is(err, aiprovider.ErrNotAssigned) {
		t.Fatalf("err = %v, want ErrNotAssigned", err)
	}
}

func TestReadTextPassesProviderFailuresOnAsLLMErrors(t *testing.T) {
	v := newVision(t, "x")
	v.fail = func(w http.ResponseWriter) {
		w.WriteHeader(http.StatusUnauthorized)
		_, _ = io.WriteString(w, `{"error":{"message":"bad key"}}`)
	}
	svc, _, _ := newService(t, v)
	if _, err := svc.ReadText(context.Background(), uuid.New(), pngBytes); !errors.Is(err, llm.ErrAuth) {
		t.Fatalf("err = %v, want llm.ErrAuth", err)
	}
}

// --- tokenizing ---

func TestTokenizeTrimsTheTextAndCarriesTheFuriganaThreshold(t *testing.T) {
	svc, _, a := newService(t, newVision(t, "x"))
	got, err := svc.Tokenize(context.Background(), uuid.New(), "  猫がいる。\n")
	if err != nil {
		t.Fatal(err)
	}
	if len(a.texts) != 1 || a.texts[0] != "猫がいる。" || got.Sentence.JA != "猫がいる。" || got.FuriganaThreshold != 4 {
		t.Fatalf("analysed %q, got %+v", a.texts, got)
	}
}

func TestTokenizeAcceptsOneToTwoHundredCharacters(t *testing.T) {
	svc, _, _ := newService(t, newVision(t, "x"))
	for _, text := range []string{"あ", strings.Repeat("あ", mining.MaxTextRunes)} {
		if _, err := svc.Tokenize(context.Background(), uuid.New(), text); err != nil {
			t.Errorf("%d characters: %v", len([]rune(text)), err)
		}
	}
	for name, text := range map[string]string{
		"empty":      "",
		"whitespace": " \n\t　",
		"too long":   strings.Repeat("あ", mining.MaxTextRunes+1),
	} {
		if _, err := svc.Tokenize(context.Background(), uuid.New(), text); !errors.Is(err, mining.ErrInvalidText) {
			t.Errorf("%s: err = %v, want ErrInvalidText", name, err)
		}
	}
}

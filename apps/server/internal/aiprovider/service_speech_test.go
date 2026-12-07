package aiprovider_test

import (
	"errors"
	"net/http"
	"strings"
	"testing"

	"github.com/google/uuid"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/aiprovider"
)

// The Speech Test speaks a sample sentence through /audio/speech, so a chat-only endpoint
// shows up when the Learner sets Read Aloud up (issue #143).

func TestSpeechTestSpeaksTheSampleInTheLearnersVoice(t *testing.T) {
	e := newEnv(t)
	alice := as(uuid.New())
	f := newLLM(t, func(_ int, w http.ResponseWriter, body map[string]any) {
		if body["input"] != aiprovider.SpeechSample || body["voice"] != "jf_alpha" || body["response_format"] != "mp3" {
			t.Errorf("provider was sent %v", body)
		}
		w.Header().Set("Content-Type", "audio/mpeg")
		_, _ = w.Write([]byte("ID3-fake-mp3"))
	})
	p := e.providerFor(t, alice, f, secretKey)

	res, err := e.svc.TestSpeech(alice, p.ID, "jf_alpha")
	if err != nil || !res.OK || !strings.Contains(res.Message, "Speech works") || res.Structured != "" {
		t.Fatalf("result = %+v, %v", res, err)
	}
	if f.hits.Load() != 1 {
		t.Errorf("provider hits = %d", f.hits.Load())
	}
	if !strings.Contains(aiprovider.SpeechSample, "こんにちは") {
		t.Errorf("the sample is not Japanese: %q", aiprovider.SpeechSample)
	}
}

func TestSpeechTestFailuresAreReadableAndNotErrors(t *testing.T) {
	cases := []struct {
		name    string
		handler func(n int, w http.ResponseWriter, body map[string]any)
		want    []string // all must appear (case-insensitive)
	}{
		{"chat-only endpoint", func(_ int, w http.ResponseWriter, _ map[string]any) {
			w.WriteHeader(404)
			_, _ = w.Write([]byte("404 page not found"))
		}, []string{"does not support speech", "/audio/speech"}},
		{"401", func(_ int, w http.ResponseWriter, _ map[string]any) {
			jsonErr(w, 401, "Incorrect API key provided: "+secretKey)
		}, []string{"authentication failed", "api key"}},
		{"unknown model", func(_ int, w http.ResponseWriter, _ map[string]any) {
			w.WriteHeader(404)
			_, _ = w.Write([]byte(`{"error":{"message":"The model ` + "`gpt-test`" + ` does not exist","code":"model_not_found"}}`))
		}, []string{"model", "gpt-test", "not found"}},
		{"bad voice", func(_ int, w http.ResponseWriter, _ map[string]any) {
			jsonErr(w, 400, "invalid voice")
		}, []string{"rejected", "invalid voice", "voice"}},
		{"200 with JSON instead of audio", func(_ int, w http.ResponseWriter, _ map[string]any) {
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"ok":true}`))
		}, []string{"not with audio"}},
		{"500", func(_ int, w http.ResponseWriter, _ map[string]any) { jsonErr(w, 500, "boom") }, []string{"provider", "500"}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			e := newEnv(t)
			alice := as(uuid.New())
			p := e.providerFor(t, alice, newLLM(t, tc.handler), secretKey)
			res, err := e.svc.TestSpeech(alice, p.ID, "alloy")
			if err != nil {
				t.Fatalf("a failing provider must not be a service error: %v", err)
			}
			if res.OK {
				t.Fatalf("result = %+v, want ok=false", res)
			}
			low := strings.ToLower(res.Message)
			for _, w := range tc.want {
				if !strings.Contains(low, strings.ToLower(w)) {
					t.Errorf("message %q lacks %q", res.Message, w)
				}
			}
			if strings.Contains(res.Message, secretKey) {
				t.Errorf("message leaks the key: %q", res.Message)
			}
		})
	}
}

func TestSpeechTestOfAnotherUsersProviderIsNotFound(t *testing.T) {
	e := newEnv(t)
	f := newLLM(t, func(int, http.ResponseWriter, map[string]any) {})
	p := e.providerFor(t, as(uuid.New()), f, secretKey)
	if _, err := e.svc.TestSpeech(as(uuid.New()), p.ID, "alloy"); !errors.Is(err, aiprovider.ErrNotFound) {
		t.Fatalf("err = %v, want ErrNotFound", err)
	}
	if f.hits.Load() != 0 {
		t.Errorf("bob's test reached alice's provider")
	}
}

package llm_test

import (
	"bytes"
	"context"
	"errors"
	"io"
	"net/http"
	"strings"
	"testing"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/llm"
)

// audio is a stand-in for MP3 bytes: the client must hand them back untouched.
var audio = []byte("ID3\x04\x00\x00fake-mp3-bytes\xff\xfb\x90\x00")

func speak(body []byte) step {
	return func(w http.ResponseWriter, _ *http.Request, _ map[string]any) {
		w.Header().Set("Content-Type", "audio/mpeg")
		_, _ = w.Write(body)
	}
}

func TestSpeechBuildsOpenAICompatibleRequestAndReturnsTheAudio(t *testing.T) {
	f := newFake(t, speak(audio))
	got, err := newClient(t, f, &sleeps{}).Speech(context.Background(), llm.SpeechRequest{Input: "こんにちは。", Voice: "alloy"})
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(got, audio) {
		t.Errorf("audio = %q, want the response body untouched", got)
	}
	reqs := f.requests()
	if len(reqs) != 1 {
		t.Fatalf("requests = %d, want 1", len(reqs))
	}
	r := reqs[0]
	if r.Method != "POST" || r.Path != "/v1/audio/speech" {
		t.Errorf("request = %s %s, want POST /v1/audio/speech", r.Method, r.Path)
	}
	if r.Auth != "Bearer "+testKey {
		t.Errorf("Authorization = %q", r.Auth)
	}
	if !strings.HasPrefix(r.ContentType, "application/json") {
		t.Errorf("Content-Type = %q", r.ContentType)
	}
	want := map[string]any{"model": "gpt-test", "input": "こんにちは。", "voice": "alloy", "response_format": "mp3"}
	if len(r.Body) != len(want) {
		t.Errorf("body = %v, want exactly %v", r.Body, want)
	}
	for k, v := range want {
		if r.Body[k] != v {
			t.Errorf("body[%q] = %v, want %v", k, r.Body[k], v)
		}
	}
}

func TestSpeechMapsFailuresToTypedErrors(t *testing.T) {
	cases := []struct {
		name string
		step step
		want error
	}{
		{"401", fail(401, `{"error":{"message":"Incorrect API key provided: `+testKey+`"}}`), llm.ErrAuth},
		{"chat-only endpoint has no speech route", fail(404, `404 page not found`), llm.ErrEndpointNotFound},
		{"unknown voice engine", fail(404, `{"error":{"message":"The model `+"`gpt-test`"+` does not exist","code":"model_not_found"}}`), llm.ErrModelNotFound},
		{"bad voice", fail(400, `{"error":{"message":"invalid voice"}}`), llm.ErrBadRequest},
		{"200 with no audio", speak(nil), llm.ErrBadResponse},
		{"200 with a JSON error body", func(w http.ResponseWriter, _ *http.Request, _ map[string]any) {
			w.Header().Set("Content-Type", "application/json")
			_, _ = io.WriteString(w, `{"error":"voice not found"}`)
		}, llm.ErrBadResponse},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			f := newFake(t, tc.step)
			_, err := newClient(t, f, &sleeps{}).Speech(context.Background(), llm.SpeechRequest{Input: "x", Voice: "v"})
			if !errors.Is(err, tc.want) {
				t.Fatalf("err = %v, want %v", err, tc.want)
			}
			if n := len(f.requests()); n != 1 {
				t.Errorf("requests = %d, want 1 (not retryable)", n)
			}
			if strings.Contains(err.Error(), testKey) {
				t.Errorf("error leaks the API key: %v", err)
			}
		})
	}
}

func TestSpeechRetriesRateLimitAndServerErrorsLikeChat(t *testing.T) {
	f := newFake(t, fail(429, `{"error":{"message":"slow down"}}`, "Retry-After", "2"), fail(503, `{"error":{"message":"busy"}}`), speak(audio))
	s := &sleeps{}
	got, err := newClient(t, f, s).Speech(context.Background(), llm.SpeechRequest{Input: "x", Voice: "v"})
	if err != nil || !bytes.Equal(got, audio) {
		t.Fatalf("Speech = %q, %v", got, err)
	}
	if n := len(f.requests()); n != 3 {
		t.Errorf("requests = %d, want 3", n)
	}
	if ds := s.get(); len(ds) != 2 || ds[0].Seconds() != 2 {
		t.Errorf("waits = %v, want Retry-After 2s then a backoff", ds)
	}
}

func TestSpeechStopsWhenContextIsCancelled(t *testing.T) {
	f := newFake(t, speak(audio))
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := newClient(t, f, &sleeps{}).Speech(ctx, llm.SpeechRequest{Input: "x", Voice: "v"}); !errors.Is(err, context.Canceled) {
		t.Fatalf("err = %v, want context.Canceled", err)
	}
}

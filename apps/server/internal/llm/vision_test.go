package llm_test

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"testing"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/llm"
)

// A message with a picture is sent as OpenAI content parts (text, then image_url data
// URLs), so any vision model behind an OpenAI-compatible endpoint can read it (ADR 0020).

func TestChatSendsAnImageAsContentParts(t *testing.T) {
	f := newFake(t, reply("こんにちは"))
	png := []byte("\x89PNG\r\n\x1a\nfake")
	msgs := []llm.Message{
		{Role: llm.RoleSystem, Content: "read the text"},
		{Role: llm.RoleUser, Content: "What does it say?", Images: []llm.Image{{MIME: "image/png", Data: png}}},
	}
	if _, err := newClient(t, f, &sleeps{}).Chat(context.Background(), msgs, llm.Options{}); err != nil {
		t.Fatal(err)
	}
	sent := f.requests()[0].Body["messages"].([]any)
	if sys := sent[0].(map[string]any); sys["content"] != "read the text" {
		t.Errorf("a message without an image must keep its plain string content, got %v", sys["content"])
	}
	parts, ok := sent[1].(map[string]any)["content"].([]any)
	if !ok || len(parts) != 2 {
		t.Fatalf("content = %v, want text and image parts", sent[1])
	}
	if p := parts[0].(map[string]any); p["type"] != "text" || p["text"] != "What does it say?" {
		t.Errorf("text part = %v", p)
	}
	img := parts[1].(map[string]any)
	if img["type"] != "image_url" {
		t.Errorf("image part = %v", img)
	}
	want := "data:image/png;base64," + base64.StdEncoding.EncodeToString(png)
	if got := img["image_url"].(map[string]any)["url"]; got != want {
		t.Errorf("image url = %v, want %v", got, want)
	}
}

func TestAMessageWithoutImagesMarshalsAsBefore(t *testing.T) {
	// Message used to marshal through its own struct tags; callers that send text must
	// produce the same bytes, escaping included.
	type before struct {
		Role    string `json:"role"`
		Content string `json:"content"`
	}
	for _, content := range []string{"hi", "", "hi <&> 日本語\n\"quoted\"", " "} {
		got, err := json.Marshal([]llm.Message{{Role: llm.RoleUser, Content: content}})
		if err != nil {
			t.Fatal(err)
		}
		want, _ := json.Marshal([]before{{Role: llm.RoleUser, Content: content}})
		if string(got) != string(want) {
			t.Errorf("json = %s, want %s", got, want)
		}
	}
}

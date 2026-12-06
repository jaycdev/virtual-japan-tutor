package llm

import (
	"context"
	"encoding/json"
	"mime"
)

// SpeechRequest is one text-to-speech call (Read Aloud, GLOSSARY.md): the exact text to
// speak and the voice to speak it in. The engine is the client's configured model.
type SpeechRequest struct {
	Input string
	Voice string
}

type speechRequest struct {
	Model          string `json:"model"`
	Input          string `json:"input"`
	Voice          string `json:"voice"`
	ResponseFormat string `json:"response_format"`
}

// Speech calls the endpoint's OpenAI-compatible POST /audio/speech and returns the MP3
// bytes. It shares Chat's auth, per-attempt timeout, retries and typed errors; an
// endpoint with no speech route (a chat-only provider) answers ErrEndpointNotFound.
func (c *Client) Speech(ctx context.Context, req SpeechRequest) ([]byte, error) {
	body, err := json.Marshal(speechRequest{Model: c.cfg.Model, Input: req.Input, Voice: req.Voice, ResponseFormat: "mp3"})
	if err != nil {
		return nil, err
	}
	return withRetries(ctx, c, func() ([]byte, error) {
		raw, status, contentType, err := c.post(ctx, "/audio/speech", "audio/mpeg", body, c.timeout)
		if err != nil {
			return nil, err
		}
		return checkAudio(raw, status, contentType)
	})
}

// checkAudio refuses a 200 that is not audio: an empty body, or the JSON/HTML a proxy or
// a lenient server sends in place of an error.
func checkAudio(raw []byte, status int, contentType string) ([]byte, error) {
	if len(raw) == 0 {
		return nil, &Error{Kind: ErrBadResponse, Status: status, Detail: "the response contained no audio"}
	}
	if mt, _, err := mime.ParseMediaType(contentType); err == nil {
		switch mt {
		case "application/json", "text/html", "text/plain":
			return nil, &Error{Kind: ErrBadResponse, Status: status, Detail: "the endpoint did not return audio (is the base URL an OpenAI-compatible /v1 endpoint with speech support?)"}
		}
	}
	return raw, nil
}

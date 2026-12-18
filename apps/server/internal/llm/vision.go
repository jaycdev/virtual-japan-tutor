package llm

import (
	"encoding/base64"
	"encoding/json"
)

// Image is a picture sent along with a chat message to a vision model (Mining's OCR,
// ADR 0020). MIME is its media type, such as "image/png".
type Image struct {
	MIME string
	Data []byte
}

// dataURL is the image as the base64 data URL OpenAI-compatible endpoints accept.
func (i Image) dataURL() string {
	return "data:" + i.MIME + ";base64," + base64.StdEncoding.EncodeToString(i.Data)
}

// MarshalJSON writes a message the way chat endpoints read it. A message without images is
// the plain {"role","content"} string form every caller has always sent. One with images
// is the content-parts form: its text first, then an image_url part (a data URL) per image.
func (m Message) MarshalJSON() ([]byte, error) {
	if len(m.Images) == 0 {
		return json.Marshal(struct {
			Role    string `json:"role"`
			Content string `json:"content"`
		}{m.Role, m.Content})
	}
	type imageURL struct {
		URL string `json:"url"`
	}
	type part struct {
		Type     string    `json:"type"`
		Text     string    `json:"text,omitempty"`
		ImageURL *imageURL `json:"image_url,omitempty"`
	}
	parts := make([]part, 0, len(m.Images)+1)
	if m.Content != "" {
		parts = append(parts, part{Type: "text", Text: m.Content})
	}
	for _, img := range m.Images {
		parts = append(parts, part{Type: "image_url", ImageURL: &imageURL{URL: img.dataURL()}})
	}
	return json.Marshal(struct {
		Role    string `json:"role"`
		Content []part `json:"content"`
	}{m.Role, parts})
}

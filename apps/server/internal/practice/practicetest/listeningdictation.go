package practicetest

import (
	"context"

	"github.com/google/uuid"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/practice"
)

// AddSentences gives a user Story sentences for Listening Dictation.
func (c *Content) AddSentences(userID uuid.UUID, sentences ...practice.DictationSentence) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.Sentences == nil {
		c.Sentences = map[uuid.UUID][]practice.DictationSentence{}
	}
	c.Sentences[userID] = append(c.Sentences[userID], sentences...)
}

func (c *Content) DictationSentences(ctx context.Context, userID uuid.UUID) ([]practice.DictationSentence, error) {
	c.note("dictation-sentences")
	c.mu.Lock()
	defer c.mu.Unlock()
	return append([]practice.DictationSentence(nil), c.Sentences[userID]...), nil
}

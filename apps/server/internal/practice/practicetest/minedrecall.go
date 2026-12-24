package practicetest

import (
	"context"
	"slices"

	"github.com/google/uuid"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/practice"
)

// AddMined gives a user Mined Sentences for Mined Sentence Recall.
func (c *Content) AddMined(userID uuid.UUID, sentences ...practice.MinedSentence) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.Mined == nil {
		c.Mined = map[uuid.UUID][]practice.MinedSentence{}
	}
	c.Mined[userID] = append(c.Mined[userID], sentences...)
}

func (c *Content) MinedSentences(ctx context.Context, userID uuid.UUID) ([]practice.MinedSentence, error) {
	c.note("mined-sentences")
	c.mu.Lock()
	defer c.mu.Unlock()
	return slices.Clone(c.Mined[userID]), nil
}

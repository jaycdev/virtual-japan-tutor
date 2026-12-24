package practicetest

import (
	"context"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/practice"
)

func (c *Content) N3Words(ctx context.Context) ([]practice.DetectiveWord, error) {
	c.note("n3-words")
	return c.N3, nil
}

func (c *Content) BeginnerKanji(ctx context.Context) ([]string, error) {
	c.note("beginner-kanji")
	return c.Beginner, nil
}

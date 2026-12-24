package practicetest

import (
	"context"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/practice"
)

// AddGrammarPoint puts a Grammar Point in the fixture catalogue.
func (c *Content) AddGrammarPoint(ref practice.GrammarRef, id int64) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.GrammarPoints == nil {
		c.GrammarPoints = map[practice.GrammarRef]int64{}
	}
	c.GrammarPoints[ref] = id
}

func (c *Content) GrammarPointID(ctx context.Context, ref practice.GrammarRef) (int64, bool, error) {
	c.note("grammar-point:" + ref.Pattern)
	c.mu.Lock()
	defer c.mu.Unlock()
	id, ok := c.GrammarPoints[ref]
	return id, ok, nil
}

package practice

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
)

// GrammarPointID finds a Grammar Point; ok=false when the Grammar Catalogue
// doesn't hold it.
func (c *PostgresContent) GrammarPointID(ctx context.Context, ref GrammarRef) (int64, bool, error) {
	var id int64
	err := c.pool.QueryRow(ctx,
		`SELECT id FROM grammar_points WHERE jlpt_level = $1 AND normalised_pattern = $2 AND ordinal = $3`,
		ref.Level, ref.Pattern, ref.Ordinal).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, false, nil
	}
	return id, err == nil, err
}

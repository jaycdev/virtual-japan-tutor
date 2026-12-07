package readaloud

import (
	"context"
	"errors"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// PostgresStore is the Postgres implementation of Store (schema: migrations/00016_read_aloud_clips.sql).
type PostgresStore struct{ pool *pgxpool.Pool }

func NewPostgresStore(pool *pgxpool.Pool) *PostgresStore { return &PostgresStore{pool: pool} }

var _ Store = (*PostgresStore)(nil)

func (s *PostgresStore) Get(ctx context.Context, userID, storyID uuid.UUID, hash Hash) ([]byte, bool, error) {
	var audio []byte
	err := s.pool.QueryRow(ctx,
		`SELECT audio FROM read_aloud_clips WHERE story_id = $1 AND user_id = $2 AND input_hash = $3`,
		storyID, userID, hash[:]).Scan(&audio)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, false, nil
	}
	if err != nil {
		return nil, false, fmt.Errorf("read aloud clip: %w", err)
	}
	return audio, true, nil
}

// Put inserts through the Story row, so a Story that is not the user's inserts nothing.
func (s *PostgresStore) Put(ctx context.Context, userID, storyID uuid.UUID, hash Hash, audio []byte) error {
	tag, err := s.pool.Exec(ctx, `
		INSERT INTO read_aloud_clips (story_id, user_id, input_hash, audio)
		SELECT id, user_id, $3, $4 FROM stories WHERE id = $1 AND user_id = $2
		ON CONFLICT (story_id, input_hash) DO NOTHING`,
		storyID, userID, hash[:], audio)
	if err != nil {
		return fmt.Errorf("read aloud clip: %w", err)
	}
	if tag.RowsAffected() == 0 {
		// Either the clip is already kept (fine) or the Story is not the user's.
		var kept bool
		if err := s.pool.QueryRow(ctx,
			`SELECT EXISTS (SELECT 1 FROM read_aloud_clips WHERE story_id = $1 AND user_id = $2 AND input_hash = $3)`,
			storyID, userID, hash[:]).Scan(&kept); err != nil {
			return fmt.Errorf("read aloud clip: %w", err)
		}
		if !kept {
			return ErrNotFound
		}
	}
	return nil
}

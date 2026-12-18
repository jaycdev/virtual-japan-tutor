package mining

import (
	"context"
	"errors"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

// PostgresStore is the Postgres implementation of Store (schema:
// migrations/00019_mined_sentences.sql). It also answers which dictionary entries exist,
// for the Target Words a save names.
type PostgresStore struct{ pool *pgxpool.Pool }

func NewPostgresStore(pool *pgxpool.Pool) *PostgresStore { return &PostgresStore{pool: pool} }

var _ Store = (*PostgresStore)(nil)

// isUniqueViolation reports a duplicate (user, normalised text, Source).
func isUniqueViolation(err error) bool {
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && pgErr.Code == "23505"
}

// selectSentences is the sentence columns every read shares, without Target Words.
const selectSentences = `
	SELECT s.id, s.text, s.source, COALESCE(s.translation, ''), s.created_at, s.updated_at,
	       EXISTS (SELECT 1 FROM mined_sentence_snapshots m WHERE m.sentence_id = s.id),
	       EXISTS (SELECT 1 FROM mined_sentence_voice_clips m WHERE m.sentence_id = s.id)
	FROM mined_sentences s`

// querier is what pool and tx share.
type querier interface {
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
	Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error)
}

// sentences runs a query over selectSentences and fills in the Target Words.
func sentences(ctx context.Context, q querier, sql string, args ...any) ([]Sentence, error) {
	rows, err := q.Query(ctx, sql, args...)
	if err != nil {
		return nil, fmt.Errorf("mined sentences: %w", err)
	}
	var out []Sentence
	for rows.Next() {
		var s Sentence
		if err := rows.Scan(&s.ID, &s.Text, &s.Source, &s.Translation, &s.CreatedAt, &s.UpdatedAt, &s.HasSnapshot, &s.HasVoiceClip); err != nil {
			rows.Close()
			return nil, fmt.Errorf("mined sentences: %w", err)
		}
		out = append(out, s)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("mined sentences: %w", err)
	}
	if len(out) == 0 {
		return nil, nil
	}
	ids := make([]uuid.UUID, len(out))
	byID := make(map[uuid.UUID]*Sentence, len(out))
	for i := range out {
		ids[i] = out[i].ID
		out[i].Targets = []Target{}
		byID[out[i].ID] = &out[i]
	}
	trows, err := q.Query(ctx,
		`SELECT sentence_id, ent_seq, spelling FROM mined_sentence_targets
		 WHERE sentence_id = ANY($1) ORDER BY sentence_id, position`, ids)
	if err != nil {
		return nil, fmt.Errorf("mined sentence targets: %w", err)
	}
	defer trows.Close()
	for trows.Next() {
		var id uuid.UUID
		var t Target
		if err := trows.Scan(&id, &t.EntSeq, &t.Spelling); err != nil {
			return nil, fmt.Errorf("mined sentence targets: %w", err)
		}
		byID[id].Targets = append(byID[id].Targets, t)
	}
	return out, trows.Err()
}

func one(ss []Sentence, err error) (Sentence, bool, error) {
	if err != nil || len(ss) == 0 {
		return Sentence{}, false, err
	}
	return ss[0], true, nil
}

// uniqueTargets drops a repeated entry, keeping its first spelling and the order.
func uniqueTargets(ts []Target) []Target {
	seen := map[int64]bool{}
	out := make([]Target, 0, len(ts))
	for _, t := range ts {
		if !seen[t.EntSeq] {
			seen[t.EntSeq] = true
			out = append(out, t)
		}
	}
	return out
}

// insertTargets adds Target Words after position start, leaving one already there as it is.
func insertTargets(ctx context.Context, q querier, userID, sentenceID uuid.UUID, start int, ts []Target) error {
	for i, t := range ts {
		if _, err := q.Exec(ctx,
			`INSERT INTO mined_sentence_targets (sentence_id, user_id, ent_seq, spelling, position)
			 VALUES ($1, $2, $3, $4, $5)
			 ON CONFLICT (sentence_id, ent_seq) DO NOTHING`,
			sentenceID, userID, t.EntSeq, t.Spelling, start+i); err != nil {
			return fmt.Errorf("mined sentence target: %w", err)
		}
	}
	return nil
}

// putMedia keeps a Snapshot or Voice Clip, replacing the one there. A nil one is left alone.
func putMedia(ctx context.Context, q querier, userID, sentenceID uuid.UUID, snapshot, voiceClip []byte) error {
	if snapshot != nil {
		if _, err := q.Exec(ctx,
			`INSERT INTO mined_sentence_snapshots (sentence_id, user_id, image) VALUES ($1, $2, $3)
			 ON CONFLICT (sentence_id) DO UPDATE SET image = EXCLUDED.image`,
			sentenceID, userID, snapshot); err != nil {
			return fmt.Errorf("mined sentence snapshot: %w", err)
		}
	}
	if voiceClip != nil {
		if _, err := q.Exec(ctx,
			`INSERT INTO mined_sentence_voice_clips (sentence_id, user_id, audio) VALUES ($1, $2, $3)
			 ON CONFLICT (sentence_id) DO UPDATE SET audio = EXCLUDED.audio`,
			sentenceID, userID, voiceClip); err != nil {
			return fmt.Errorf("mined sentence voice clip: %w", err)
		}
	}
	return nil
}

func (s *PostgresStore) Create(ctx context.Context, userID uuid.UUID, in NewSentence) (Sentence, error) {
	targets := uniqueTargets(in.Targets)
	if len(targets) == 0 {
		return Sentence{}, ErrNoTargets
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return Sentence{}, fmt.Errorf("mined sentence: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	var id uuid.UUID
	err = tx.QueryRow(ctx,
		`INSERT INTO mined_sentences (user_id, text, normalised_text, source) VALUES ($1, $2, $3, $4) RETURNING id`,
		userID, in.Text, in.NormalisedText, in.Source).Scan(&id)
	if isUniqueViolation(err) {
		return Sentence{}, ErrDuplicate
	}
	if err != nil {
		return Sentence{}, fmt.Errorf("mined sentence: %w", err)
	}
	if err := insertTargets(ctx, tx, userID, id, 0, targets); err != nil {
		return Sentence{}, err
	}
	if err := putMedia(ctx, tx, userID, id, in.Snapshot, in.VoiceClip); err != nil {
		return Sentence{}, err
	}
	got, _, err := one(sentences(ctx, tx, selectSentences+` WHERE s.id = $1`, id))
	if err != nil {
		return Sentence{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return Sentence{}, fmt.Errorf("mined sentence: %w", err)
	}
	return got, nil
}

func (s *PostgresStore) FindDuplicate(ctx context.Context, userID uuid.UUID, normalisedText, source string) (Sentence, bool, error) {
	return one(sentences(ctx, s.pool,
		selectSentences+` WHERE s.user_id = $1 AND s.normalised_text = $2 AND s.source = $3`, userID, normalisedText, source))
}

func (s *PostgresStore) Get(ctx context.Context, userID, id uuid.UUID) (Sentence, bool, error) {
	return one(sentences(ctx, s.pool, selectSentences+` WHERE s.user_id = $1 AND s.id = $2`, userID, id))
}

func (s *PostgresStore) List(ctx context.Context, userID uuid.UUID, f ListFilter) ([]Sentence, int, error) {
	// A filter that is not set is NULL, which matches everything.
	const where = ` WHERE s.user_id = $1
		AND ($2::bigint IS NULL OR EXISTS (SELECT 1 FROM mined_sentence_targets t WHERE t.sentence_id = s.id AND t.ent_seq = $2))
		AND ($3::text IS NULL OR s.source = $3)`
	var total int
	if err := s.pool.QueryRow(ctx, `SELECT count(*) FROM mined_sentences s`+where, userID, f.EntSeq, f.Source).Scan(&total); err != nil {
		return nil, 0, fmt.Errorf("mined sentences: %w", err)
	}
	limit := f.Limit
	if limit <= 0 {
		limit = total
	}
	page, err := sentences(ctx, s.pool,
		selectSentences+where+` ORDER BY s.created_at DESC, s.id DESC LIMIT $4 OFFSET $5`,
		userID, f.EntSeq, f.Source, limit, f.Offset)
	if err != nil {
		return nil, 0, err
	}
	return page, total, nil
}

func (s *PostgresStore) Sources(ctx context.Context, userID uuid.UUID) ([]SourceCount, error) {
	rows, err := s.pool.Query(ctx,
		`SELECT source, count(*) FROM mined_sentences WHERE user_id = $1
		 GROUP BY source ORDER BY count(*) DESC, source`, userID)
	if err != nil {
		return nil, fmt.Errorf("mined sentence sources: %w", err)
	}
	defer rows.Close()
	var out []SourceCount
	for rows.Next() {
		var c SourceCount
		if err := rows.Scan(&c.Source, &c.Count); err != nil {
			return nil, fmt.Errorf("mined sentence sources: %w", err)
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

func (s *PostgresStore) media(ctx context.Context, sql string, userID, id uuid.UUID) ([]byte, bool, error) {
	var data []byte
	err := s.pool.QueryRow(ctx, sql, userID, id).Scan(&data)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, false, nil
	}
	if err != nil {
		return nil, false, fmt.Errorf("mined sentence media: %w", err)
	}
	return data, true, nil
}

func (s *PostgresStore) Snapshot(ctx context.Context, userID, id uuid.UUID) ([]byte, bool, error) {
	return s.media(ctx, `SELECT image FROM mined_sentence_snapshots WHERE user_id = $1 AND sentence_id = $2`, userID, id)
}

func (s *PostgresStore) VoiceClip(ctx context.Context, userID, id uuid.UUID) ([]byte, bool, error) {
	return s.media(ctx, `SELECT audio FROM mined_sentence_voice_clips WHERE user_id = $1 AND sentence_id = $2`, userID, id)
}

// lock takes the user's sentence for update inside tx; ErrNotFound when there is none.
func lock(ctx context.Context, tx pgx.Tx, userID, id uuid.UUID) error {
	var found uuid.UUID
	err := tx.QueryRow(ctx, `SELECT id FROM mined_sentences WHERE user_id = $1 AND id = $2 FOR UPDATE`, userID, id).Scan(&found)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return fmt.Errorf("mined sentence: %w", err)
	}
	return nil
}

func (s *PostgresStore) Merge(ctx context.Context, userID, id uuid.UUID, m Merge) (Sentence, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return Sentence{}, fmt.Errorf("mined sentence: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if err := lock(ctx, tx, userID, id); err != nil {
		return Sentence{}, err
	}
	var next int
	if err := tx.QueryRow(ctx,
		`SELECT COALESCE(max(position) + 1, 0) FROM mined_sentence_targets WHERE sentence_id = $1`, id).Scan(&next); err != nil {
		return Sentence{}, fmt.Errorf("mined sentence: %w", err)
	}
	if err := insertTargets(ctx, tx, userID, id, next, uniqueTargets(m.Targets)); err != nil {
		return Sentence{}, err
	}
	// The row is locked, so no other merge can slip words in between this count and the commit.
	var count int
	if err := tx.QueryRow(ctx,
		`SELECT count(*) FROM mined_sentence_targets WHERE sentence_id = $1`, id).Scan(&count); err != nil {
		return Sentence{}, fmt.Errorf("mined sentence: %w", err)
	}
	if count > MaxTargets {
		return Sentence{}, ErrTooManyTargets // the deferred rollback undoes the inserts
	}
	if err := putMedia(ctx, tx, userID, id, m.Snapshot, m.VoiceClip); err != nil {
		return Sentence{}, err
	}
	if _, err := tx.Exec(ctx, `UPDATE mined_sentences SET updated_at = now() WHERE id = $1`, id); err != nil {
		return Sentence{}, fmt.Errorf("mined sentence: %w", err)
	}
	got, _, err := one(sentences(ctx, tx, selectSentences+` WHERE s.id = $1`, id))
	if err != nil {
		return Sentence{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return Sentence{}, fmt.Errorf("mined sentence: %w", err)
	}
	return got, nil
}

func (s *PostgresStore) Edit(ctx context.Context, userID, id uuid.UUID, e Edit) (Sentence, bool, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return Sentence{}, false, fmt.Errorf("mined sentence: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if err := lock(ctx, tx, userID, id); err != nil {
		return Sentence{}, false, err
	}
	if e.Targets != nil && len(*e.Targets) == 0 {
		// The media and Target Words go with it (ON DELETE CASCADE).
		if _, err := tx.Exec(ctx, `DELETE FROM mined_sentences WHERE id = $1`, id); err != nil {
			return Sentence{}, false, fmt.Errorf("mined sentence: %w", err)
		}
		if err := tx.Commit(ctx); err != nil {
			return Sentence{}, false, fmt.Errorf("mined sentence: %w", err)
		}
		return Sentence{}, true, nil
	}
	var normalised *string
	if e.Text != nil {
		normalised = &e.NormalisedText
	}
	// One statement, so the text and Source are checked for a duplicate together. The
	// translation was of the old text, so a new text drops it.
	_, err = tx.Exec(ctx,
		`UPDATE mined_sentences SET
		   text = COALESCE($2, text),
		   normalised_text = COALESCE($3, normalised_text),
		   source = COALESCE($4, source),
		   translation = CASE WHEN $2::text IS NOT NULL AND $2 <> text THEN NULL ELSE translation END,
		   updated_at = now()
		 WHERE id = $1`, id, e.Text, normalised, e.Source)
	if isUniqueViolation(err) {
		return Sentence{}, false, ErrDuplicate
	}
	if err != nil {
		return Sentence{}, false, fmt.Errorf("mined sentence: %w", err)
	}
	if e.Targets != nil {
		if _, err := tx.Exec(ctx, `DELETE FROM mined_sentence_targets WHERE sentence_id = $1`, id); err != nil {
			return Sentence{}, false, fmt.Errorf("mined sentence: %w", err)
		}
		if err := insertTargets(ctx, tx, userID, id, 0, uniqueTargets(*e.Targets)); err != nil {
			return Sentence{}, false, err
		}
	}
	got, _, err := one(sentences(ctx, tx, selectSentences+` WHERE s.id = $1`, id))
	if err != nil {
		return Sentence{}, false, err
	}
	if err := tx.Commit(ctx); err != nil {
		return Sentence{}, false, fmt.Errorf("mined sentence: %w", err)
	}
	return got, false, nil
}

func (s *PostgresStore) SetTranslation(ctx context.Context, userID, id uuid.UUID, forText, translation string) error {
	_, err := s.pool.Exec(ctx,
		`UPDATE mined_sentences SET translation = $4 WHERE user_id = $1 AND id = $2 AND text = $3`,
		userID, id, forText, translation)
	if err != nil {
		return fmt.Errorf("mined sentence translation: %w", err)
	}
	return nil
}

func (s *PostgresStore) Delete(ctx context.Context, userID, id uuid.UUID) (bool, error) {
	tag, err := s.pool.Exec(ctx, `DELETE FROM mined_sentences WHERE user_id = $1 AND id = $2`, userID, id)
	if err != nil {
		return false, fmt.Errorf("mined sentence: %w", err)
	}
	return tag.RowsAffected() == 1, nil
}

// KnownEntSeqs returns which of the entries exist in the dictionary (JMdict), so a Target
// Word can be refused for an entry that is not there.
func (s *PostgresStore) KnownEntSeqs(ctx context.Context, entSeqs []int64) (map[int64]bool, error) {
	rows, err := s.pool.Query(ctx, `SELECT ent_seq FROM jmdict_entries WHERE ent_seq = ANY($1)`, entSeqs)
	if err != nil {
		return nil, fmt.Errorf("dictionary entries: %w", err)
	}
	defer rows.Close()
	known := map[int64]bool{}
	for rows.Next() {
		var seq int64
		if err := rows.Scan(&seq); err != nil {
			return nil, fmt.Errorf("dictionary entries: %w", err)
		}
		known[seq] = true
	}
	return known, rows.Err()
}

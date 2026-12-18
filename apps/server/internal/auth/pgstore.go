package auth

import (
	"context"
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

// PostgresStore is the Postgres implementation of Store.
type PostgresStore struct{ pool *pgxpool.Pool }

// NewPostgresStore returns a Store over pool (schema: migrations/00002_users_and_sessions.sql).
func NewPostgresStore(pool *pgxpool.Pool) *PostgresStore { return &PostgresStore{pool: pool} }

const uniqueViolation = "23505"

// bootstrapLockKey serialises CreateFirstUser across concurrent callers/replicas.
const bootstrapLockKey = 0x766a74_0001 // "vjt" + 1

func (s *PostgresStore) CreateUser(ctx context.Context, username, passwordHash string) (User, error) {
	var u User
	err := s.pool.QueryRow(ctx,
		`INSERT INTO users (username, password_hash) VALUES ($1, $2) RETURNING id, username`,
		username, passwordHash).Scan(&u.ID, &u.Username)
	return u, mapUnique(err)
}

func (s *PostgresStore) CreateFirstUser(ctx context.Context, username, passwordHash string) (User, bool, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return User{}, false, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock($1)`, int64(bootstrapLockKey)); err != nil {
		return User{}, false, err
	}
	var u User
	err = tx.QueryRow(ctx,
		`INSERT INTO users (username, password_hash)
		 SELECT $1, $2 WHERE NOT EXISTS (SELECT 1 FROM users)
		 RETURNING id, username`,
		username, passwordHash).Scan(&u.ID, &u.Username)
	if errors.Is(err, pgx.ErrNoRows) {
		return User{}, false, nil
	}
	if err != nil {
		return User{}, false, mapUnique(err)
	}
	return u, true, tx.Commit(ctx)
}

func (s *PostgresStore) UserByUsername(ctx context.Context, username string) (User, string, error) {
	var (
		u    User
		hash string
	)
	err := s.pool.QueryRow(ctx,
		`SELECT id, username, password_hash FROM users WHERE lower(username) = lower($1)`,
		username).Scan(&u.ID, &u.Username, &hash)
	if errors.Is(err, pgx.ErrNoRows) {
		return User{}, "", ErrNotFound
	}
	return u, hash, err
}

func (s *PostgresStore) CreateSession(ctx context.Context, tokenHash []byte, userID uuid.UUID, createdAt, expiresAt time.Time) error {
	// Opportunistic cleanup keeps the table small without a background job.
	if _, err := s.pool.Exec(ctx, `DELETE FROM sessions WHERE expires_at <= $1`, createdAt); err != nil {
		return err
	}
	_, err := s.pool.Exec(ctx,
		`INSERT INTO sessions (token_hash, user_id, created_at, last_used_at, expires_at)
		 VALUES ($1, $2, $3, $3, $4)`,
		tokenHash, userID, createdAt, expiresAt)
	return err
}

func (s *PostgresStore) SessionUser(ctx context.Context, tokenHash []byte, now time.Time) (User, error) {
	var u User
	err := s.pool.QueryRow(ctx,
		`WITH s AS (
		     UPDATE sessions SET last_used_at = $2
		     WHERE token_hash = $1 AND expires_at > $2
		     RETURNING user_id
		 )
		 SELECT u.id, u.username FROM s JOIN users u ON u.id = s.user_id`,
		tokenHash, now).Scan(&u.ID, &u.Username)
	if errors.Is(err, pgx.ErrNoRows) {
		return User{}, ErrNotFound
	}
	return u, err
}

func (s *PostgresStore) DeleteSession(ctx context.Context, tokenHash []byte) error {
	_, err := s.pool.Exec(ctx, `DELETE FROM sessions WHERE token_hash = $1`, tokenHash)
	return err
}

func mapUnique(err error) error {
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Code == uniqueViolation {
		return ErrUsernameTaken
	}
	return err
}

func (s *PostgresStore) CreateDeviceToken(ctx context.Context, tokenHash []byte, userID uuid.UUID, name string, scopes []Scope, createdAt time.Time) (DeviceToken, error) {
	dt := DeviceToken{Name: name, Scopes: scopes, CreatedAt: createdAt}
	err := s.pool.QueryRow(ctx,
		`INSERT INTO device_tokens (user_id, name, scopes, token_hash, created_at)
		 VALUES ($1, $2, $3, $4, $5) RETURNING id`,
		userID, name, scopeStrings(scopes), tokenHash, createdAt).Scan(&dt.ID)
	return dt, err
}

func (s *PostgresStore) DeviceTokenUser(ctx context.Context, tokenHash []byte) (User, DeviceToken, error) {
	var (
		u      User
		dt     DeviceToken
		scopes []string
	)
	err := s.pool.QueryRow(ctx,
		`SELECT u.id, u.username, d.id, d.name, d.scopes, d.created_at, d.last_used_at
		 FROM device_tokens d JOIN users u ON u.id = d.user_id
		 WHERE d.token_hash = $1`,
		tokenHash).Scan(&u.ID, &u.Username, &dt.ID, &dt.Name, &scopes, &dt.CreatedAt, &dt.LastUsedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return User{}, DeviceToken{}, ErrNotFound
	}
	dt.Scopes = scopeValues(scopes)
	return u, dt, err
}

func (s *PostgresStore) TouchDeviceToken(ctx context.Context, id uuid.UUID, now time.Time) error {
	_, err := s.pool.Exec(ctx, `UPDATE device_tokens SET last_used_at = $2 WHERE id = $1`, id, now)
	return err
}

func (s *PostgresStore) ListDeviceTokens(ctx context.Context, userID uuid.UUID) ([]DeviceToken, error) {
	rows, err := s.pool.Query(ctx,
		`SELECT id, name, scopes, created_at, last_used_at FROM device_tokens
		 WHERE user_id = $1 ORDER BY created_at, id`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []DeviceToken{}
	for rows.Next() {
		var (
			dt     DeviceToken
			scopes []string
		)
		if err := rows.Scan(&dt.ID, &dt.Name, &scopes, &dt.CreatedAt, &dt.LastUsedAt); err != nil {
			return nil, err
		}
		dt.Scopes = scopeValues(scopes)
		out = append(out, dt)
	}
	return out, rows.Err()
}

func (s *PostgresStore) DeleteDeviceToken(ctx context.Context, userID, id uuid.UUID) error {
	tag, err := s.pool.Exec(ctx, `DELETE FROM device_tokens WHERE id = $1 AND user_id = $2`, id, userID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

func scopeStrings(scopes []Scope) []string {
	out := make([]string, len(scopes))
	for i, sc := range scopes {
		out[i] = string(sc)
	}
	return out
}

func scopeValues(scopes []string) []Scope {
	out := make([]Scope, len(scopes))
	for i, sc := range scopes {
		out[i] = Scope(sc)
	}
	return out
}

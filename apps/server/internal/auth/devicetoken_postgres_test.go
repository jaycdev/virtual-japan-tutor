package auth_test

import (
	"context"
	"testing"
	"time"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/auth"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/dbtest"
)

// The table's own constraints back up the service's validation, so a bug above the store
// can never put a Device Token with no scope or an unknown scope in the database.
func TestDeviceTokenTableRefusesEmptyAndUnknownScopes(t *testing.T) {
	pool := dbtest.New(t)
	ctx := context.Background()
	store := auth.NewPostgresStore(pool)
	alice, err := store.CreateUser(ctx, "alice", "h")
	if err != nil {
		t.Fatal(err)
	}
	hash := make([]byte, 32)
	for name, scopes := range map[string][]string{
		"no scopes":     {},
		"unknown scope": {"mining:read", "settings:write"},
	} {
		_, err := pool.Exec(ctx,
			`INSERT INTO device_tokens (user_id, name, scopes, token_hash, created_at) VALUES ($1, 'x', $2, $3, now())`,
			alice.ID, scopes, hash)
		if err == nil {
			t.Errorf("%s: the insert was accepted", name)
		}
	}
}

func TestDeletingAUserDeletesTheirDeviceTokens(t *testing.T) {
	pool := dbtest.New(t)
	ctx := context.Background()
	store := auth.NewPostgresStore(pool)
	alice, _ := store.CreateUser(ctx, "alice", "h")
	hash := make([]byte, 32)
	if _, err := store.CreateDeviceToken(ctx, hash, alice.ID, "Scanner", []auth.Scope{auth.ScopeMiningRead}, time.Now()); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `DELETE FROM users WHERE id = $1`, alice.ID); err != nil {
		t.Fatal(err)
	}
	var n int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM device_tokens`).Scan(&n); err != nil || n != 0 {
		t.Fatalf("device_tokens rows after the user is gone = %d, %v; want 0", n, err)
	}
}

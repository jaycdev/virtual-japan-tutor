package auth_test

import (
	"context"
	"errors"
	"slices"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/auth"
)

// deviceTokenContract is the Device Token half of storeContract: the same behaviour for the
// in-memory fake and the Postgres store.
func deviceTokenContract(t *testing.T, newStore func(*testing.T) auth.Store) {
	ctx := context.Background()
	now := time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)
	hashOf := func(s string) []byte { return append([]byte(s), make([]byte, 32-len(s))...) } // 32 bytes

	t.Run("a Device Token resolves to its owner and scopes until revoked", func(t *testing.T) {
		s := newStore(t)
		alice, _ := s.CreateUser(ctx, "alice", "h")
		bob, _ := s.CreateUser(ctx, "bob", "h")
		scopes := []auth.Scope{auth.ScopeMiningRead, auth.ScopeMiningWrite}

		made, err := s.CreateDeviceToken(ctx, hashOf("alice-scanner"), alice.ID, "Scanner", scopes, now)
		if err != nil {
			t.Fatal(err)
		}
		if made.ID == uuid.Nil || made.Name != "Scanner" || !slices.Equal(made.Scopes, scopes) ||
			!made.CreatedAt.Equal(now) || made.LastUsedAt != nil {
			t.Fatalf("created = %+v", made)
		}
		if _, err := s.CreateDeviceToken(ctx, hashOf("bob-companion"), bob.ID, "Companion",
			[]auth.Scope{auth.ScopeMiningDelete}, now); err != nil {
			t.Fatal(err)
		}

		user, dt, err := s.DeviceTokenUser(ctx, hashOf("alice-scanner"))
		if err != nil || user != alice || dt.ID != made.ID || !slices.Equal(dt.Scopes, scopes) {
			t.Fatalf("DeviceTokenUser = %+v, %+v, %v", user, dt, err)
		}
		if _, _, err := s.DeviceTokenUser(ctx, hashOf("unknown")); !errors.Is(err, auth.ErrNotFound) {
			t.Fatalf("unknown token err = %v, want ErrNotFound", err)
		}
		// A session hash and a Device Token hash are different keys: neither opens the other.
		if _, err := s.SessionUser(ctx, hashOf("alice-scanner"), now); !errors.Is(err, auth.ErrNotFound) {
			t.Fatalf("a Device Token resolved as a session: %v", err)
		}

		if err := s.DeleteDeviceToken(ctx, alice.ID, made.ID); err != nil {
			t.Fatal(err)
		}
		if _, _, err := s.DeviceTokenUser(ctx, hashOf("alice-scanner")); !errors.Is(err, auth.ErrNotFound) {
			t.Fatalf("revoked token err = %v, want ErrNotFound", err)
		}
		if _, _, err := s.DeviceTokenUser(ctx, hashOf("bob-companion")); err != nil {
			t.Fatalf("revoking alice's token removed bob's: %v", err)
		}
	})

	t.Run("touching records the last use", func(t *testing.T) {
		s := newStore(t)
		alice, _ := s.CreateUser(ctx, "alice", "h")
		made, _ := s.CreateDeviceToken(ctx, hashOf("t"), alice.ID, "Scanner", []auth.Scope{auth.ScopeMiningRead}, now)

		used := now.Add(time.Hour)
		if err := s.TouchDeviceToken(ctx, made.ID, used); err != nil {
			t.Fatal(err)
		}
		_, dt, _ := s.DeviceTokenUser(ctx, hashOf("t"))
		if dt.LastUsedAt == nil || !dt.LastUsedAt.Equal(used) {
			t.Fatalf("last used = %v, want %v", dt.LastUsedAt, used)
		}
		if err := s.TouchDeviceToken(ctx, uuid.New(), used); err != nil {
			t.Fatalf("touching a missing token must not error: %v", err)
		}
	})

	t.Run("listing and revoking are scoped to the owner", func(t *testing.T) {
		s := newStore(t)
		alice, _ := s.CreateUser(ctx, "alice", "h")
		bob, _ := s.CreateUser(ctx, "bob", "h")
		first, _ := s.CreateDeviceToken(ctx, hashOf("a1"), alice.ID, "First", []auth.Scope{auth.ScopeMiningRead}, now)
		second, _ := s.CreateDeviceToken(ctx, hashOf("a2"), alice.ID, "Second", []auth.Scope{auth.ScopeMiningWrite}, now.Add(time.Minute))
		other, _ := s.CreateDeviceToken(ctx, hashOf("b1"), bob.ID, "Other", []auth.Scope{auth.ScopeMiningDelete}, now)

		got, err := s.ListDeviceTokens(ctx, alice.ID)
		if err != nil || len(got) != 2 || got[0].ID != first.ID || got[1].ID != second.ID {
			t.Fatalf("alice's list = %+v, %v; want oldest first", got, err)
		}
		if got, _ := s.ListDeviceTokens(ctx, uuid.New()); got == nil || len(got) != 0 {
			t.Fatalf("a user with no tokens gets %#v, want an empty non-nil list", got)
		}

		if err := s.DeleteDeviceToken(ctx, alice.ID, other.ID); !errors.Is(err, auth.ErrNotFound) {
			t.Fatalf("deleting bob's token as alice err = %v, want ErrNotFound", err)
		}
		if got, _ := s.ListDeviceTokens(ctx, bob.ID); len(got) != 1 {
			t.Fatalf("bob lost his token: %+v", got)
		}
		if err := s.DeleteDeviceToken(ctx, alice.ID, uuid.New()); !errors.Is(err, auth.ErrNotFound) {
			t.Fatalf("deleting an unknown id err = %v, want ErrNotFound", err)
		}
	})
}

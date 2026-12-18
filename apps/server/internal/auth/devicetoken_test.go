package auth_test

import (
	"bytes"
	"context"
	"crypto/sha256"
	"errors"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/auth"
)

// sessionCtx logs user in (creating them if needed) and returns a context carrying that
// session's Identity.
func (f fixture) sessionCtx(t *testing.T, user string) context.Context {
	t.Helper()
	ctx := context.Background()
	if _, err := f.svc.CreateUser(ctx, user, goodPassword); err != nil && !errors.Is(err, auth.ErrUsernameTaken) {
		t.Fatal(err)
	}
	sess, err := f.svc.Login(ctx, user, goodPassword)
	if err != nil {
		t.Fatal(err)
	}
	id, err := f.svc.Authenticate(ctx, sess.Token)
	if err != nil {
		t.Fatal(err)
	}
	return auth.WithIdentity(ctx, id)
}

func (f fixture) createDeviceToken(t *testing.T, ctx context.Context, name string, scopes ...auth.Scope) auth.CreatedDeviceToken {
	t.Helper()
	dt, err := f.svc.CreateDeviceToken(ctx, name, scopes)
	if err != nil {
		t.Fatalf("CreateDeviceToken(%q, %v): %v", name, scopes, err)
	}
	return dt
}

func TestADeviceTokenAuthenticatesAsADeviceWithItsScopes(t *testing.T) {
	f := newFixture(t)
	alice := f.sessionCtx(t, "alice")
	dt := f.createDeviceToken(t, alice, "Scanner", auth.ScopeMiningWrite, auth.ScopeMiningRead)

	id, err := f.svc.Authenticate(context.Background(), dt.Token)
	if err != nil {
		t.Fatalf("Authenticate: %v", err)
	}
	if !id.IsDeviceToken() || id.Username != "Alice" {
		t.Fatalf("identity = %+v, want Alice's Device Token", id)
	}
	if want := []auth.Scope{auth.ScopeMiningRead, auth.ScopeMiningWrite}; !slices.Equal(id.Scopes(), want) {
		t.Fatalf("scopes = %v, want %v", id.Scopes(), want)
	}
	if !id.Allows(auth.ScopeMiningRead) || !id.Allows(auth.ScopeMiningWrite) || id.Allows(auth.ScopeMiningDelete) {
		t.Fatalf("Allows is wrong for scopes %v", id.Scopes())
	}
}

func TestASessionIsNotADeviceTokenAndAllowsEveryScope(t *testing.T) {
	f := newFixture(t)
	id, ok := auth.IdentityFrom(f.sessionCtx(t, "alice"))
	if !ok {
		t.Fatal("no identity")
	}
	if id.IsDeviceToken() || len(id.Scopes()) != 0 {
		t.Fatalf("session identity = device %v, scopes %v", id.IsDeviceToken(), id.Scopes())
	}
	for _, sc := range auth.AllScopes {
		if !id.Allows(sc) {
			t.Errorf("a session must allow %s", sc)
		}
	}
}

func TestADeviceTokenNeverExpiresOnItsOwn(t *testing.T) {
	f := newFixture(t)
	dt := f.createDeviceToken(t, f.sessionCtx(t, "alice"), "Companion", auth.ScopeMiningRead)

	f.clock.Advance(10 * 365 * 24 * time.Hour)
	if _, err := f.svc.Authenticate(context.Background(), dt.Token); err != nil {
		t.Fatalf("a Device Token must outlive any session TTL: %v", err)
	}
}

func TestOnlyAHashOfTheDeviceTokenIsStored(t *testing.T) {
	f := newFixture(t)
	dt := f.createDeviceToken(t, f.sessionCtx(t, "alice"), "Scanner", auth.ScopeMiningRead)

	keys := f.store.DeviceTokenKeys()
	sum := sha256.Sum256([]byte(dt.Token))
	if len(keys) != 1 || !bytes.Equal(keys[0], sum[:]) {
		t.Fatalf("stored keys = %x, want the single SHA-256 of the token", keys)
	}
	if len(dt.Token) < 43 { // 32 random bytes in base64url, like a session token
		t.Fatalf("token %q is too short", dt.Token)
	}
}

func TestListShowsNameScopesCreatedAndLastUsed(t *testing.T) {
	f := newFixture(t)
	alice := f.sessionCtx(t, "alice")
	created := f.createDeviceToken(t, alice, "  Scanner  ", auth.ScopeMiningWrite)

	list, err := f.svc.ListDeviceTokens(alice)
	if err != nil || len(list) != 1 {
		t.Fatalf("list = %+v, %v", list, err)
	}
	got := list[0]
	if got.ID != created.ID || got.Name != "Scanner" || !slices.Equal(got.Scopes, []auth.Scope{auth.ScopeMiningWrite}) {
		t.Fatalf("listed = %+v", got)
	}
	if !got.CreatedAt.Equal(f.clock.Now()) || got.LastUsedAt != nil {
		t.Fatalf("created %v / last used %v; want now / never", got.CreatedAt, got.LastUsedAt)
	}

	f.clock.Advance(time.Hour)
	if _, err := f.svc.Authenticate(context.Background(), created.Token); err != nil {
		t.Fatal(err)
	}
	list, _ = f.svc.ListDeviceTokens(alice)
	if list[0].LastUsedAt == nil || !list[0].LastUsedAt.Equal(f.clock.Now()) {
		t.Fatalf("last used = %v, want %v", list[0].LastUsedAt, f.clock.Now())
	}
}

func TestLastUseIsWrittenAtMostOncePerMinute(t *testing.T) {
	f := newFixture(t)
	alice := f.sessionCtx(t, "alice")
	dt := f.createDeviceToken(t, alice, "Scanner", auth.ScopeMiningRead)
	lastUsed := func() time.Time {
		t.Helper()
		list, _ := f.svc.ListDeviceTokens(alice)
		if list[0].LastUsedAt == nil {
			t.Fatal("never used")
		}
		return *list[0].LastUsedAt
	}
	use := func() {
		t.Helper()
		if _, err := f.svc.Authenticate(context.Background(), dt.Token); err != nil {
			t.Fatal(err)
		}
	}

	use()
	first := lastUsed()
	f.clock.Advance(auth.DeviceTokenTouchEvery - time.Second)
	use()
	if got := lastUsed(); !got.Equal(first) {
		t.Fatalf("last use moved to %v within the throttle window (was %v)", got, first)
	}
	f.clock.Advance(time.Second)
	use()
	if got := lastUsed(); !got.Equal(f.clock.Now()) {
		t.Fatalf("last use = %v after the window, want %v", got, f.clock.Now())
	}
}

func TestCreateRejectsUnknownScopesNoScopesAndBadNames(t *testing.T) {
	f := newFixture(t)
	alice := f.sessionCtx(t, "alice")
	for name, tc := range map[string]struct {
		name   string
		scopes []auth.Scope
	}{
		"unknown scope":   {"Scanner", []auth.Scope{auth.ScopeMiningRead, "mining:admin"}},
		"empty scope":     {"Scanner", []auth.Scope{""}},
		"no scopes":       {"Scanner", nil},
		"empty list":      {"Scanner", []auth.Scope{}},
		"blank name":      {"   ", []auth.Scope{auth.ScopeMiningRead}},
		"too long name":   {strings.Repeat("n", 61), []auth.Scope{auth.ScopeMiningRead}},
		"control in name": {"Scan\x00ner", []auth.Scope{auth.ScopeMiningRead}},
	} {
		if _, err := f.svc.CreateDeviceToken(alice, tc.name, tc.scopes); !errors.Is(err, auth.ErrInvalidInput) {
			t.Errorf("%s: err = %v, want ErrInvalidInput", name, err)
		}
	}
	if list, _ := f.svc.ListDeviceTokens(alice); len(list) != 0 {
		t.Fatalf("a rejected create stored %+v", list)
	}
}

func TestDuplicateScopesCollapseIntoCanonicalOrder(t *testing.T) {
	f := newFixture(t)
	dt := f.createDeviceToken(t, f.sessionCtx(t, "alice"), "Companion",
		auth.ScopeMiningDelete, auth.ScopeMiningRead, auth.ScopeMiningDelete)
	if want := []auth.Scope{auth.ScopeMiningRead, auth.ScopeMiningDelete}; !slices.Equal(dt.Scopes, want) {
		t.Fatalf("scopes = %v, want %v", dt.Scopes, want)
	}
}

func TestRevokingADeviceTokenStopsItWorkingAtOnce(t *testing.T) {
	f := newFixture(t)
	alice := f.sessionCtx(t, "alice")
	keep := f.createDeviceToken(t, alice, "Companion", auth.ScopeMiningRead)
	drop := f.createDeviceToken(t, alice, "Scanner", auth.ScopeMiningWrite)

	if err := f.svc.RevokeDeviceToken(alice, drop.ID); err != nil {
		t.Fatalf("Revoke: %v", err)
	}
	if _, err := f.svc.Authenticate(context.Background(), drop.Token); !errors.Is(err, auth.ErrUnauthenticated) {
		t.Fatalf("revoked token err = %v, want ErrUnauthenticated", err)
	}
	if _, err := f.svc.Authenticate(context.Background(), keep.Token); err != nil {
		t.Fatalf("revoking one token removed another: %v", err)
	}
	if err := f.svc.RevokeDeviceToken(alice, drop.ID); !errors.Is(err, auth.ErrNotFound) {
		t.Fatalf("second revoke err = %v, want ErrNotFound", err)
	}
	if err := f.svc.RevokeDeviceToken(alice, uuid.New()); !errors.Is(err, auth.ErrNotFound) {
		t.Fatalf("unknown id err = %v, want ErrNotFound", err)
	}
}

func TestOneLearnerCannotListOrRevokeAnothersDeviceTokens(t *testing.T) {
	f := newFixture(t)
	alice, bob := f.sessionCtx(t, "alice"), f.sessionCtx(t, "bob")
	dt := f.createDeviceToken(t, alice, "Scanner", auth.ScopeMiningRead)

	if list, err := f.svc.ListDeviceTokens(bob); err != nil || len(list) != 0 {
		t.Fatalf("bob sees %+v, %v", list, err)
	}
	if err := f.svc.RevokeDeviceToken(bob, dt.ID); !errors.Is(err, auth.ErrNotFound) {
		t.Fatalf("bob revoking alice's token err = %v, want ErrNotFound", err)
	}
	if _, err := f.svc.Authenticate(context.Background(), dt.Token); err != nil {
		t.Fatalf("alice's token was revoked by bob: %v", err)
	}
}

func TestADeviceTokenActsAsItsOwner(t *testing.T) {
	f := newFixture(t)
	alice, bob := f.sessionCtx(t, "alice"), f.sessionCtx(t, "bob")
	f.createDeviceToken(t, bob, "Bob scanner", auth.ScopeMiningRead)
	dt := f.createDeviceToken(t, alice, "Alice scanner", auth.ScopeMiningRead)

	id, err := f.svc.Authenticate(context.Background(), dt.Token)
	aliceID, _ := auth.UserID(alice)
	if err != nil || id.ID != aliceID {
		t.Fatalf("token resolved to %v, %v; want alice %v", id.ID, err, aliceID)
	}
}

func TestADeviceTokenCannotManageDeviceTokensOrLogOut(t *testing.T) {
	f := newFixture(t)
	alice := f.sessionCtx(t, "alice")
	dt := f.createDeviceToken(t, alice, "Scanner", auth.AllScopes...)
	id, _ := f.svc.Authenticate(context.Background(), dt.Token)
	device := auth.WithIdentity(context.Background(), id)

	if _, err := f.svc.CreateDeviceToken(device, "Escalation", []auth.Scope{auth.ScopeMiningRead}); !errors.Is(err, auth.ErrInsufficientScope) {
		t.Errorf("create err = %v, want ErrInsufficientScope", err)
	}
	if _, err := f.svc.ListDeviceTokens(device); !errors.Is(err, auth.ErrInsufficientScope) {
		t.Errorf("list err = %v, want ErrInsufficientScope", err)
	}
	if err := f.svc.RevokeDeviceToken(device, dt.ID); !errors.Is(err, auth.ErrInsufficientScope) {
		t.Errorf("revoke err = %v, want ErrInsufficientScope", err)
	}
	if err := f.svc.Logout(device); !errors.Is(err, auth.ErrInsufficientScope) {
		t.Errorf("logout err = %v, want ErrInsufficientScope", err)
	}
	if _, err := f.svc.CreateDeviceToken(context.Background(), "x", []auth.Scope{auth.ScopeMiningRead}); !errors.Is(err, auth.ErrUnauthenticated) {
		t.Errorf("create without identity err = %v, want ErrUnauthenticated", err)
	}
}

package httpapi_test

import (
	"context"
	"net/http"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/api"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/auth"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/auth/authtest"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/httpapi"
)

type deviceTokenBody struct {
	Token       string `json:"token"`
	DeviceToken struct {
		ID         string     `json:"id"`
		Name       string     `json:"name"`
		Scopes     []string   `json:"scopes"`
		CreatedAt  time.Time  `json:"createdAt"`
		LastUsedAt *time.Time `json:"lastUsedAt"`
	} `json:"deviceToken"`
}

// createDeviceToken makes a Device Token through the API with the given session.
func (e env) createDeviceToken(t *testing.T, session, name string, scopes ...string) deviceTokenBody {
	t.Helper()
	rec := e.do(t, "POST", "/device-tokens", "Bearer "+session, map[string]any{"name": name, "scopes": scopes})
	if rec.Code != http.StatusCreated {
		t.Fatalf("create Device Token = %d %s", rec.Code, rec.Body)
	}
	var out deviceTokenBody
	mustJSON(t, rec, &out)
	return out
}

// newEnvWithDeviceRoutes is newEnv with its own route-to-scope map, because no production
// route opts into a Device Token scope yet.
func newEnvWithDeviceRoutes(t *testing.T, routes map[string]auth.Scope) env {
	t.Helper()
	clock := authtest.NewFakeClock()
	svc := auth.NewService(authtest.NewMemStore(), auth.Options{TTL: time.Hour, Now: clock.Now, PasswordParams: authtest.FastPasswordParams})
	for _, name := range []string{"alice", "bob"} {
		if _, err := svc.CreateUser(context.Background(), name, password); err != nil {
			t.Fatal(err)
		}
	}
	ai := newAI(t)
	h := httpapi.New(fakeDB{}, svc, httpapi.WithAIProviders(ai), httpapi.WithDeviceRoutes(routes))
	return env{h: h, svc: svc, clock: clock, ai: ai}
}

func TestCreatingADeviceTokenShowsTheTokenOnce(t *testing.T) {
	e := newEnv(t, fakeDB{})
	session := e.login(t, "alice")

	created := e.createDeviceToken(t, session, "Scanner", "mining:write", "mining:read")
	if len(created.Token) < 43 || created.DeviceToken.Name != "Scanner" ||
		strings.Join(created.DeviceToken.Scopes, ",") != "mining:read,mining:write" ||
		created.DeviceToken.LastUsedAt != nil {
		t.Fatalf("created = %+v", created)
	}

	rec := e.do(t, "GET", "/device-tokens", "Bearer "+session, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("list = %d %s", rec.Code, rec.Body)
	}
	if strings.Contains(rec.Body.String(), created.Token) || strings.Contains(strings.ToLower(rec.Body.String()), `"token"`) {
		t.Fatalf("the list must never carry the token: %s", rec.Body)
	}
	var list []map[string]any
	mustJSON(t, rec, &list)
	if len(list) != 1 || list[0]["id"] != created.DeviceToken.ID || list[0]["name"] != "Scanner" || list[0]["lastUsedAt"] != nil {
		t.Fatalf("list = %v", list)
	}
}

func TestAnEmptyDeviceTokenListIsAnArray(t *testing.T) {
	e := newEnv(t, fakeDB{})
	rec := e.do(t, "GET", "/device-tokens", "Bearer "+e.login(t, "alice"), nil)
	if rec.Code != http.StatusOK || strings.TrimSpace(rec.Body.String()) != "[]" {
		t.Fatalf("list = %d %q, want 200 []", rec.Code, rec.Body)
	}
}

func TestCreatingADeviceTokenValidatesNameAndScopes(t *testing.T) {
	e := newEnv(t, fakeDB{})
	session := "Bearer " + e.login(t, "alice")
	for _, body := range map[string]any{
		"unknown scope": map[string]any{"name": "Scanner", "scopes": []string{"mining:read", "settings:write"}},
		"no scopes":     map[string]any{"name": "Scanner", "scopes": []string{}},
		"blank name":    map[string]any{"name": "  ", "scopes": []string{"mining:read"}},
		"long name":     map[string]any{"name": strings.Repeat("n", 61), "scopes": []string{"mining:read"}},
	} {
		wantError(t, e.do(t, "POST", "/device-tokens", session, body), http.StatusBadRequest, "invalid_device_token")
	}
	wantError(t, e.do(t, "POST", "/device-tokens", session, "{not json"), http.StatusBadRequest, "bad_request")
}

func TestADeviceTokenAuthenticatesAndIsListedWithItsLastUse(t *testing.T) {
	e := newEnvWithDeviceRoutes(t, map[string]auth.Scope{"GET /me": auth.ScopeMiningRead})
	session := e.login(t, "alice")
	created := e.createDeviceToken(t, session, "Companion", "mining:read")

	e.clock.Advance(30 * time.Minute)
	if rec := e.do(t, "GET", "/me", "Bearer "+created.Token, nil); rec.Code != http.StatusOK {
		t.Fatalf("Device Token on its route = %d %s", rec.Code, rec.Body)
	}

	rec := e.do(t, "GET", "/device-tokens", "Bearer "+session, nil)
	var list []struct {
		LastUsedAt *time.Time `json:"lastUsedAt"`
	}
	mustJSON(t, rec, &list)
	if len(list) != 1 || list[0].LastUsedAt == nil || !list[0].LastUsedAt.Equal(e.clock.Now()) {
		t.Fatalf("list = %s, want last use at %v", rec.Body, e.clock.Now())
	}
}

func TestRevokingADeviceTokenRefusesItFromTheNextRequest(t *testing.T) {
	e := newEnvWithDeviceRoutes(t, map[string]auth.Scope{"GET /me": auth.ScopeMiningRead})
	session := e.login(t, "alice")
	created := e.createDeviceToken(t, session, "Companion", "mining:read")
	device := "Bearer " + created.Token

	if rec := e.do(t, "GET", "/me", device, nil); rec.Code != http.StatusOK {
		t.Fatalf("before revoke = %d", rec.Code)
	}
	if rec := e.do(t, "DELETE", "/device-tokens/"+created.DeviceToken.ID, "Bearer "+session, nil); rec.Code != http.StatusNoContent {
		t.Fatalf("revoke = %d %s", rec.Code, rec.Body)
	}
	wantError(t, e.do(t, "GET", "/me", device, nil), http.StatusUnauthorized, "unauthorized")
	if rec := e.do(t, "GET", "/me", "Bearer "+session, nil); rec.Code != http.StatusOK {
		t.Fatalf("revoking a Device Token ended the session: %d", rec.Code)
	}
}

func TestRevokingAnUnknownOrForeignDeviceTokenIs404(t *testing.T) {
	e := newEnv(t, fakeDB{})
	alice, bob := e.login(t, "alice"), e.login(t, "bob")
	created := e.createDeviceToken(t, alice, "Scanner", "mining:read")

	wantError(t, e.do(t, "DELETE", "/device-tokens/"+created.DeviceToken.ID, "Bearer "+bob, nil), http.StatusNotFound, "not_found")
	wantError(t, e.do(t, "DELETE", "/device-tokens/00000000-0000-4000-8000-000000000000", "Bearer "+alice, nil), http.StatusNotFound, "not_found")
	wantError(t, e.do(t, "DELETE", "/device-tokens/not-a-uuid", "Bearer "+alice, nil), http.StatusNotFound, "not_found")

	if rec := e.do(t, "GET", "/device-tokens", "Bearer "+bob, nil); strings.TrimSpace(rec.Body.String()) != "[]" {
		t.Fatalf("bob sees alice's tokens: %s", rec.Body)
	}
	if rec := e.do(t, "GET", "/device-tokens", "Bearer "+alice, nil); !strings.Contains(rec.Body.String(), created.DeviceToken.ID) {
		t.Fatalf("a foreign revoke removed alice's token: %s", rec.Body)
	}
}

// A Device Token must never reach settings, AI Provider keys, Item Lists or account routes
// (ADR 0021), and a session must keep full access.
func TestADeviceTokenIsRefusedOnANonMiningRoute(t *testing.T) {
	e := newEnv(t, fakeDB{})
	session := e.login(t, "alice")
	device := "Bearer " + e.createDeviceToken(t, session, "Scanner", "mining:read", "mining:write", "mining:delete").Token

	for _, route := range []struct{ method, path string }{
		{"GET", "/ai-providers"},
		{"POST", "/ai-providers"},
		{"GET", "/item-lists"},
		{"GET", "/me"},
		{"POST", "/auth/logout"},
		{"GET", "/stories"},
		{"GET", "/marumori"},
	} {
		wantError(t, e.do(t, route.method, route.path, device, nil), http.StatusForbidden, "insufficient_scope")
	}

	if rec := e.do(t, "GET", "/ai-providers", "Bearer "+session, nil); rec.Code != http.StatusOK {
		t.Fatalf("a session on /ai-providers = %d %s, want 200", rec.Code, rec.Body)
	}
	if rec := e.do(t, "GET", "/me", "Bearer "+session, nil); rec.Code != http.StatusOK {
		t.Fatalf("a session on /me = %d, want 200", rec.Code)
	}
}

func TestADeviceTokenCannotManageDeviceTokens(t *testing.T) {
	e := newEnv(t, fakeDB{})
	session := e.login(t, "alice")
	created := e.createDeviceToken(t, session, "Scanner", "mining:read", "mining:write", "mining:delete")
	device := "Bearer " + created.Token

	wantError(t, e.do(t, "GET", "/device-tokens", device, nil), http.StatusForbidden, "insufficient_scope")
	wantError(t, e.do(t, "POST", "/device-tokens", device, map[string]any{"name": "Escalation", "scopes": []string{"mining:read"}}),
		http.StatusForbidden, "insufficient_scope")
	wantError(t, e.do(t, "DELETE", "/device-tokens/"+created.DeviceToken.ID, device, nil), http.StatusForbidden, "insufficient_scope")

	if rec := e.do(t, "GET", "/device-tokens", "Bearer "+session, nil); strings.Count(rec.Body.String(), `"id"`) != 1 {
		t.Fatalf("a refused Device Token changed the list: %s", rec.Body)
	}
}

func TestEveryRouteThatDoesNotOptInIsRefusedToADeviceToken(t *testing.T) {
	spec, err := api.GetSwagger()
	if err != nil {
		t.Fatal(err)
	}
	e := newEnv(t, fakeDB{})
	device := "Bearer " + e.createDeviceToken(t, e.login(t, "alice"), "Scanner", "mining:read", "mining:write", "mining:delete").Token
	param := regexp.MustCompile(`\{[^}]+\}`)

	var walked int
	for path, item := range spec.Paths.Map() {
		for method, op := range item.Operations() {
			if _, optsIn := op.Extensions["x-device-scope"]; optsIn || (op.Security != nil && len(*op.Security) == 0) {
				continue // opted in to a scope, or public (no authentication at all)
			}
			walked++
			rec := e.do(t, method, param.ReplaceAllString(path, "x"), device, nil)
			if rec.Code != http.StatusForbidden {
				t.Errorf("%s %s answered a Device Token %d, want 403", method, path, rec.Code)
			}
		}
	}
	if walked < 10 {
		t.Fatalf("walked %d session-only operations; the spec walk is not exercising anything", walked)
	}
}

func TestADeviceTokenReachesARouteThatOptsInWithItsScopeOnly(t *testing.T) {
	e := newEnvWithDeviceRoutes(t, map[string]auth.Scope{"GET /ai-providers": auth.ScopeMiningRead})
	session := e.login(t, "alice")
	reader := "Bearer " + e.createDeviceToken(t, session, "Reader", "mining:read").Token
	writer := "Bearer " + e.createDeviceToken(t, session, "Writer", "mining:write", "mining:delete").Token

	if rec := e.do(t, "GET", "/ai-providers", reader, nil); rec.Code != http.StatusOK {
		t.Fatalf("a token with the scope = %d %s, want 200", rec.Code, rec.Body)
	}
	wantError(t, e.do(t, "GET", "/ai-providers", writer, nil), http.StatusForbidden, "insufficient_scope")
	// The opt-in is per route, not per scope: other routes stay closed to the reader.
	wantError(t, e.do(t, "GET", "/me", reader, nil), http.StatusForbidden, "insufficient_scope")
	wantError(t, e.do(t, "POST", "/ai-providers", reader, map[string]any{}), http.StatusForbidden, "insufficient_scope")
	if rec := e.do(t, "GET", "/ai-providers", "Bearer "+session, nil); rec.Code != http.StatusOK {
		t.Fatalf("a session = %d, want 200", rec.Code)
	}
}

func TestADeviceTokenIsRefusedBeforeTheRequestBodyIsRead(t *testing.T) {
	e := newEnv(t, fakeDB{})
	device := "Bearer " + e.createDeviceToken(t, e.login(t, "alice"), "Scanner", "mining:write").Token
	// Malformed JSON on a route the token cannot reach is still a 403, never a 400.
	wantError(t, e.do(t, "POST", "/ai-providers", device, "{not json"), http.StatusForbidden, "insufficient_scope")
}

// The deviceRoutes map and `x-device-scope` in api/openapi.yaml are two views of one fact,
// as publicRoutes and `security: []` are. Neither may name a route the other does not.
func TestDeviceRoutesAgreeWithTheSpec(t *testing.T) {
	spec, err := api.GetSwagger()
	if err != nil {
		t.Fatal(err)
	}
	fromSpec := map[string]auth.Scope{}
	for path, item := range spec.Paths.Map() {
		for method, op := range item.Operations() {
			raw, ok := op.Extensions["x-device-scope"]
			if !ok {
				continue
			}
			scope, ok := raw.(string)
			if !ok || !validScope(auth.Scope(scope)) {
				t.Errorf("%s %s: x-device-scope = %v, want one of %v", method, path, raw, auth.AllScopes)
			}
			if op.Security != nil && len(*op.Security) == 0 {
				t.Errorf("%s %s is public but declares a Device Token scope", method, path)
			}
			fromSpec[method+" "+path] = auth.Scope(scope)
		}
	}
	for route, scope := range httpapi.DeviceRoutes {
		if got, ok := fromSpec[route]; !ok {
			t.Errorf("deviceRoutes lists %s (%s) but the spec has no x-device-scope for it", route, scope)
		} else if got != scope {
			t.Errorf("%s: deviceRoutes says %s, the spec says %s", route, scope, got)
		}
	}
	for route, scope := range fromSpec {
		if _, ok := httpapi.DeviceRoutes[route]; !ok {
			t.Errorf("the spec gives %s the scope %s but deviceRoutes does not list it", route, scope)
		}
	}
}

func validScope(s auth.Scope) bool {
	for _, v := range auth.AllScopes {
		if v == s {
			return true
		}
	}
	return false
}

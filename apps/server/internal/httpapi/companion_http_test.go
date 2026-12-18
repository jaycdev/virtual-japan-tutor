package httpapi_test

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/auth"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/auth/authtest"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/companion"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/httpapi"
)

// GET /companion.user.js (issue #153, ADR 0021): the MaruMori Companion with this server's
// address written in, public because Tampermonkey fetches it without a token.

const companionTemplate = `// ==UserScript==
// @version      @@VJT_VERSION@@
// @connect      @@VJT_SERVER_HOST@@
// @updateURL    @@VJT_SERVER_ORIGIN@@/companion.user.js
// ==/UserScript==
var SERVER = "@@VJT_SERVER_ORIGIN@@";
`

func companionHandler(t *testing.T, script *companion.Script, trustProxy bool) http.Handler {
	t.Helper()
	clock := authtest.NewFakeClock()
	svc := auth.NewService(authtest.NewMemStore(), auth.Options{TTL: time.Hour, Now: clock.Now, PasswordParams: authtest.FastPasswordParams})
	var opts []httpapi.Option
	if script != nil {
		opts = append(opts, httpapi.WithCompanion(script, trustProxy))
	}
	return httpapi.New(fakeDB{}, svc, opts...)
}

func builtCompanion(t *testing.T) *companion.Script {
	t.Helper()
	script, err := companion.New([]byte(companionTemplate), "1.4.0")
	if err != nil {
		t.Fatal(err)
	}
	return script
}

func getCompanion(h http.Handler, host string, headers map[string]string) *httptest.ResponseRecorder {
	return getCompanionAt(h, "/companion.user.js", host, headers)
}

func getCompanionAt(h http.Handler, target, host string, headers map[string]string) *httptest.ResponseRecorder {
	req := httptest.NewRequest("GET", target, nil)
	req.Host = host
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func TestTwoOriginHintsAreIgnoredNotRefused(t *testing.T) {
	h := companionHandler(t, builtCompanion(t), false)
	rec := getCompanionAt(h, "/companion.user.js?origin=https%3A%2F%2Fvjt.example&origin=https%3A%2F%2Fother.example", "vjt.example", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d %s, want 200 as if there were no hint", rec.Code, rec.Body)
	}
	if got := rec.Header().Get("X-VJT-Companion-Origin"); got != "http://vjt.example" {
		t.Errorf("baked origin = %q, want the unhinted http://vjt.example", got)
	}
	if body := rec.Body.String(); strings.Contains(body, "https://") || strings.Contains(body, "origin=") {
		t.Errorf("an ignored hint must leave no trace in the script:\n%s", body)
	}
}

func TestTheCompanionIsServedWithoutAnyLoginAsJavaScript(t *testing.T) {
	rec := getCompanion(companionHandler(t, builtCompanion(t), false), "vjt.lan:8080", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d %s, want 200 with no Authorization header", rec.Code, rec.Body)
	}
	if got := rec.Header().Get("Content-Type"); got != "text/javascript; charset=utf-8" {
		t.Errorf("Content-Type = %q", got)
	}
	body := rec.Body.String()
	for _, want := range []string{
		"// @version      1.4.0\n",
		"// @connect      vjt.lan\n",
		"// @updateURL    http://vjt.lan:8080/companion.user.js\n",
		`var SERVER = "http://vjt.lan:8080";`,
	} {
		if !strings.Contains(body, want) {
			t.Errorf("body lacks %q:\n%s", want, body)
		}
	}
	if strings.Contains(body, "@@") {
		t.Errorf("a placeholder is left in the body:\n%s", body)
	}
}

func TestTheCompanionIsRevalidatedOnEveryUse(t *testing.T) {
	h := companionHandler(t, builtCompanion(t), false)
	first := getCompanion(h, "vjt.lan", nil)
	etag := first.Header().Get("ETag")
	if etag == "" || first.Header().Get("Cache-Control") != "no-cache" {
		t.Fatalf("Cache-Control = %q, ETag = %q; want no-cache and an ETag", first.Header().Get("Cache-Control"), etag)
	}

	again := getCompanion(h, "vjt.lan", map[string]string{"If-None-Match": etag})
	if again.Code != http.StatusNotModified || again.Body.Len() != 0 || again.Header().Get("ETag") != etag {
		t.Fatalf("a current copy = %d %q (ETag %q), want an empty 304", again.Code, again.Body, again.Header().Get("ETag"))
	}
	weak := getCompanion(h, "vjt.lan", map[string]string{"If-None-Match": `"other", W/` + etag})
	if weak.Code != http.StatusNotModified {
		t.Fatalf("a weak validator in a list = %d, want 304", weak.Code)
	}
	stale := getCompanion(h, "vjt.lan", map[string]string{"If-None-Match": `"old"`})
	if stale.Code != http.StatusOK {
		t.Fatalf("a stale copy = %d, want 200", stale.Code)
	}
	// Another address is another script, so it must not be told its copy is current.
	other := getCompanion(h, "other.lan", map[string]string{"If-None-Match": etag})
	if other.Code != http.StatusOK {
		t.Fatalf("the ETag of another address = %d, want 200", other.Code)
	}
}

func TestTheCompanionIgnoresForwardedHeadersUnlessTheServerTrustsThem(t *testing.T) {
	headers := map[string]string{"X-Forwarded-Proto": "https", "X-Forwarded-Host": "vjt.example.com"}

	rec := getCompanion(companionHandler(t, builtCompanion(t), false), "10.0.0.5:8080", headers)
	if !strings.Contains(rec.Body.String(), `var SERVER = "http://10.0.0.5:8080";`) {
		t.Errorf("untrusted: the forwarded headers changed the address:\n%s", rec.Body)
	}

	rec = getCompanion(companionHandler(t, builtCompanion(t), true), "10.0.0.5:8080", headers)
	if vary := strings.Join(rec.Header().Values("Vary"), ","); !strings.Contains(vary, "X-Forwarded-Host") || !strings.Contains(vary, "X-Forwarded-Proto") {
		t.Errorf("trusted: Vary = %q, want both forwarded headers named", vary)
	}
	for _, want := range []string{"// @connect      vjt.example.com\n", "// @updateURL    https://vjt.example.com/companion.user.js\n", `var SERVER = "https://vjt.example.com";`} {
		if !strings.Contains(rec.Body.String(), want) {
			t.Errorf("trusted: body lacks %q:\n%s", want, rec.Body)
		}
	}
}

func TestTheCompanionRefusesAnAddressItCannotWriteIntoTheScript(t *testing.T) {
	h := companionHandler(t, builtCompanion(t), true)
	rec := getCompanion(h, "vjt.lan", map[string]string{"X-Forwarded-Host": `evil.test"; steal(); "`})
	wantError(t, rec, http.StatusBadRequest, "invalid_host")
	if strings.Contains(rec.Body.String(), "steal") && strings.Contains(rec.Body.String(), "SERVER") {
		t.Errorf("the hostile host reached the script: %s", rec.Body)
	}
}

func TestTheCompanionIsNotFoundWhenTheServerWasStartedWithoutIt(t *testing.T) {
	wantError(t, getCompanion(companionHandler(t, nil, false), "vjt.lan", nil), http.StatusNotFound, "companion_unavailable")
}

// The web app compares the origin the script bakes with the one the Learner is on, so it can
// warn before a token is sent in the clear (a TLS proxy that passes Host but not the scheme).
func TestTheCompanionSaysWhichOriginItBakesIn(t *testing.T) {
	h := companionHandler(t, builtCompanion(t), true)
	rec := getCompanion(h, "vjt.example", map[string]string{"X-Forwarded-Proto": "https"})
	if got := rec.Header().Get("X-VJT-Companion-Origin"); got != "https://vjt.example" {
		t.Errorf("X-VJT-Companion-Origin = %q, want https://vjt.example", got)
	}

	// Without trust in the proxy's headers the server bakes in what it saw: plain http.
	rec = getCompanion(companionHandler(t, builtCompanion(t), false), "vjt.example", map[string]string{"X-Forwarded-Proto": "https"})
	if got := rec.Header().Get("X-VJT-Companion-Origin"); got != "http://vjt.example" {
		t.Errorf("untrusted proxy: X-VJT-Companion-Origin = %q, want http://vjt.example", got)
	}
	if !strings.Contains(rec.Body.String(), `var SERVER = "http://vjt.example";`) {
		t.Errorf("the header must name the origin the body bakes in:\n%s", rec.Body)
	}
}

func TestTheOriginHeaderIsAlsoOnAHeadRequest(t *testing.T) {
	h := companionHandler(t, builtCompanion(t), false)
	req := httptest.NewRequest("HEAD", "/companion.user.js", nil)
	req.Host = "vjt.lan:8080"
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("HEAD status = %d, want 200", rec.Code)
	}
	if got := rec.Header().Get("X-VJT-Companion-Origin"); got != "http://vjt.lan:8080" {
		t.Errorf("X-VJT-Companion-Origin = %q", got)
	}
}

// Behind a TLS proxy that passes the Host but sets no X-Forwarded-* the server sees plain http.
// The install link carries the page's own origin, and that raises the script to https.
func TestTheInstallLinkOriginRaisesTheScriptToHTTPSBehindAProxyThatHidesIt(t *testing.T) {
	const hint = "/companion.user.js?origin=https%3A%2F%2Fvjt.example.com"
	for _, trust := range []bool{false, true} {
		h := companionHandler(t, builtCompanion(t), trust)
		rec := getCompanionAt(h, hint, "vjt.example.com", nil)
		if rec.Code != http.StatusOK {
			t.Fatalf("trust %v: status = %d %s", trust, rec.Code, rec.Body)
		}
		body := rec.Body.String()
		for _, want := range []string{
			"// @connect      vjt.example.com\n",
			"// @updateURL    https://vjt.example.com/companion.user.js?origin=https%3A%2F%2Fvjt.example.com\n",
			`var SERVER = "https://vjt.example.com";`,
		} {
			if !strings.Contains(body, want) {
				t.Errorf("trust %v: body lacks %q:\n%s", trust, want, body)
			}
		}
		if got := rec.Header().Get("X-VJT-Companion-Origin"); got != "https://vjt.example.com" {
			t.Errorf("trust %v: X-VJT-Companion-Origin = %q, want the baked https origin", trust, got)
		}
	}
}

func TestTheUpdateURLsKeepTheHintSoAnUpdateCheckGetsTheSameScript(t *testing.T) {
	h := companionHandler(t, builtCompanion(t), false)
	first := getCompanionAt(h, "/companion.user.js?origin=https%3A%2F%2Fvjt.example.com", "vjt.example.com", nil)
	// What Tampermonkey fetches from the @updateURL it was given.
	var updateURL string
	for _, line := range strings.Split(first.Body.String(), "\n") {
		if rest, ok := strings.CutPrefix(line, "// @updateURL"); ok {
			updateURL = strings.TrimSpace(rest)
		}
	}
	path := strings.TrimPrefix(updateURL, "https://vjt.example.com")
	again := getCompanionAt(h, path, "vjt.example.com", nil)
	if again.Body.String() != first.Body.String() || again.Header().Get("ETag") != first.Header().Get("ETag") {
		t.Fatalf("the update check (%s) got a different script:\n%s", updateURL, again.Body)
	}
	// Without the hint it is the http script, with another ETag: a validator of one is not a hit for the other.
	plain := getCompanion(h, "vjt.example.com", map[string]string{"If-None-Match": first.Header().Get("ETag")})
	if plain.Code != http.StatusOK || !strings.Contains(plain.Body.String(), `var SERVER = "http://vjt.example.com";`) {
		t.Fatalf("the unhinted script = %d %s; want the http script, not a 304", plain.Code, plain.Body)
	}
	if strings.Contains(plain.Body.String(), "?origin=") {
		t.Errorf("the unhinted script carries a hint:\n%s", plain.Body)
	}
	// The hinted script is revalidated with its own ETag.
	revalidated := getCompanionAt(h, path, "vjt.example.com", map[string]string{"If-None-Match": first.Header().Get("ETag")})
	if revalidated.Code != http.StatusNotModified || revalidated.Header().Get("Cache-Control") != "no-cache" {
		t.Fatalf("revalidating the hinted script = %d, want 304 with no-cache", revalidated.Code)
	}
}

func TestTheInstallLinkOriginIsIgnoredWhenItIsNotAnUpgradeOfTheSameHost(t *testing.T) {
	h := companionHandler(t, builtCompanion(t), false)
	for name, query := range map[string]string{
		"another host": "origin=https%3A%2F%2Fevil.example",
		"another port": "origin=https%3A%2F%2Fvjt.lan%3A9443",
		"downgrade":    "origin=http%3A%2F%2Fvjt.lan",
		"malformed":    "origin=%zz",
		"a path":       "origin=https%3A%2F%2Fvjt.lan%2Fx",
		"empty":        "origin=",
	} {
		rec := getCompanionAt(h, "/companion.user.js?"+query, "vjt.lan", nil)
		if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `var SERVER = "http://vjt.lan";`) || strings.Contains(rec.Body.String(), "?origin=") {
			t.Errorf("%s: %d, want the plain http script:\n%s", name, rec.Code, rec.Body)
		}
		if got := rec.Header().Get("X-VJT-Companion-Origin"); got != "http://vjt.lan" {
			t.Errorf("%s: X-VJT-Companion-Origin = %q", name, got)
		}
	}
	// Over https already, a downgrading hint changes nothing.
	req := httptest.NewRequest("GET", "/companion.user.js?origin=http%3A%2F%2Fvjt.lan", nil)
	req.Host = "vjt.lan"
	req.Header.Set("X-Forwarded-Proto", "https")
	rec := httptest.NewRecorder()
	companionHandler(t, builtCompanion(t), true).ServeHTTP(rec, req)
	if !strings.Contains(rec.Body.String(), `var SERVER = "https://vjt.lan";`) {
		t.Errorf("a downgrading hint changed an https script:\n%s", rec.Body)
	}
}

func TestAHostileInstallLinkOriginReachesNeitherTheHeadersNorTheScript(t *testing.T) {
	h := companionHandler(t, builtCompanion(t), false)
	for _, hint := range []string{
		"https://vjt.lan\r\nX-Evil: 1",
		"https://vjt.lan\"; steal(); \"",
		"https://vjt.lan\n// @grant GM_download",
		"https://vjt.lan'+alert(1)+'",
	} {
		rec := getCompanionAt(h, "/companion.user.js?origin="+url.QueryEscape(hint), "vjt.lan", nil)
		if rec.Code != http.StatusOK || rec.Header().Get("X-Evil") != "" {
			t.Errorf("hint %q: status %d, headers %v", hint, rec.Code, rec.Header())
		}
		body := rec.Body.String()
		if strings.Contains(body, "steal") || strings.Contains(body, "@grant") || strings.Contains(body, "alert") || !strings.Contains(body, `var SERVER = "http://vjt.lan";`) {
			t.Errorf("hint %q reached the script:\n%s", hint, body)
		}
		if got := rec.Header().Get("X-VJT-Companion-Origin"); got != "http://vjt.lan" {
			t.Errorf("hint %q: X-VJT-Companion-Origin = %q", hint, got)
		}
	}
}

func TestTheOriginHeaderIsNotSentWhenTheAddressIsRefused(t *testing.T) {
	rec := getCompanion(companionHandler(t, builtCompanion(t), false), "bad host", nil)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, want 400", rec.Code)
	}
	if got := rec.Header().Get("X-VJT-Companion-Origin"); got != "" {
		t.Errorf("X-VJT-Companion-Origin = %q on a refused address", got)
	}
}

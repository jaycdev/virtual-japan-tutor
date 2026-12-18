package companion_test

import (
	"crypto/tls"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/companion"
)

const template = `// ==UserScript==
// @version      @@VJT_VERSION@@
// @connect      @@VJT_SERVER_HOST@@
// @updateURL    @@VJT_SERVER_ORIGIN@@/companion.user.js
// ==/UserScript==
(function () { var SERVER = "@@VJT_SERVER_ORIGIN@@"; })();
`

func newScript(t *testing.T, version string) *companion.Script {
	t.Helper()
	s, err := companion.New([]byte(template), version)
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func request(host string, headers map[string]string) *http.Request {
	r := httptest.NewRequest("GET", "http://"+host+"/companion.user.js", nil)
	r.Host = host
	for k, v := range headers {
		r.Header.Set(k, v)
	}
	return r
}

func TestRenderWritesTheServersAddressAndVersionEverywhere(t *testing.T) {
	out := newScript(t, "1.2.3").Render(companion.Origin{Scheme: "https", Host: "vjt.example.com:8443"})
	body := string(out.Body)
	for _, want := range []string{
		"// @version      1.2.3\n",
		"// @connect      vjt.example.com\n",
		"// @updateURL    https://vjt.example.com:8443/companion.user.js\n",
		`var SERVER = "https://vjt.example.com:8443";`,
	} {
		if !strings.Contains(body, want) {
			t.Errorf("rendered script lacks %q:\n%s", want, body)
		}
	}
	if strings.Contains(body, "@@") {
		t.Errorf("a placeholder is left in the rendered script:\n%s", body)
	}
}

func TestRenderGivesAStrongETagThatFollowsTheContent(t *testing.T) {
	s := newScript(t, "1.2.3")
	a := s.Render(companion.Origin{Scheme: "http", Host: "a.test"})
	again := s.Render(companion.Origin{Scheme: "http", Host: "a.test"})
	b := s.Render(companion.Origin{Scheme: "http", Host: "b.test"})
	if a.ETag != again.ETag {
		t.Errorf("the same address gave two ETags: %s, %s", a.ETag, again.ETag)
	}
	if a.ETag == b.ETag {
		t.Errorf("two addresses share the ETag %s", a.ETag)
	}
	if !strings.HasPrefix(a.ETag, `"`) || !strings.HasSuffix(a.ETag, `"`) {
		t.Errorf("ETag %s is not a quoted strong tag", a.ETag)
	}
}

func TestHostnameDropsThePortAndTheBracketsOfAnIPv6Address(t *testing.T) {
	for origin, want := range map[companion.Origin]string{
		{Scheme: "http", Host: "localhost:8080"}: "localhost",
		{Scheme: "https", Host: "vjt.example"}:   "vjt.example",
		{Scheme: "http", Host: "[::1]:8080"}:     "::1",
		{Scheme: "http", Host: "192.168.1.5:80"}: "192.168.1.5",
	} {
		if got := origin.Hostname(); got != want {
			t.Errorf("Hostname(%+v) = %q, want %q", origin, got, want)
		}
	}
}

func TestTheUserscriptVersionIsOneTampermonkeyCanOrder(t *testing.T) {
	for in, want := range map[string]string{
		"1.2.3":        "1.2.3",
		"1.2.3-rc.1":   "1.2.3-rc.1",
		"dev+abc1234":  "0.0.0",
		"unknown":      "0.0.0",
		"":             "0.0.0",
		"1.2.3\n// x":  "0.0.0",
		"1.2.3 -evil@": "0.0.0",
	} {
		s, err := companion.New([]byte(template), in)
		if err != nil {
			t.Fatal(err)
		}
		if got := s.Version(); got != want {
			t.Errorf("version %q became %q, want %q", in, got, want)
		}
	}
}

func TestNewRefusesAScriptThatLacksAPlaceholder(t *testing.T) {
	for _, missing := range []string{"@@VJT_VERSION@@", "@@VJT_SERVER_HOST@@", "@@VJT_SERVER_ORIGIN@@"} {
		_, err := companion.New([]byte(strings.ReplaceAll(template, missing, "x")), "1.0.0")
		if err == nil || !strings.Contains(err.Error(), missing) {
			t.Errorf("without %s: err = %v, want one naming it", missing, err)
		}
	}
}

func TestLoadReadsTheBuiltFileAndNamesItWhenItIsMissing(t *testing.T) {
	path := filepath.Join(t.TempDir(), "companion.user.js")
	if _, err := companion.Load(path, "1.0.0"); !errors.Is(err, os.ErrNotExist) || !strings.Contains(err.Error(), path) {
		t.Fatalf("a missing file: err = %v, want one that is os.ErrNotExist and names %s", err, path)
	}
	if err := os.WriteFile(path, []byte(template), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := companion.Load(path, "1.0.0"); err != nil {
		t.Fatal(err)
	}
}

func TestOriginComesFromTheRequestItself(t *testing.T) {
	got, err := companion.OriginOf(request("vjt.lan:8080", nil), false)
	if err != nil || got != (companion.Origin{Scheme: "http", Host: "vjt.lan:8080"}) {
		t.Fatalf("plain = %+v, %v", got, err)
	}

	tlsReq := request("vjt.example", nil)
	tlsReq.TLS = &tls.ConnectionState{}
	got, err = companion.OriginOf(tlsReq, false)
	if err != nil || got != (companion.Origin{Scheme: "https", Host: "vjt.example"}) {
		t.Fatalf("over TLS = %+v, %v", got, err)
	}
}

func TestForwardedHeadersAreIgnoredUnlessTrusted(t *testing.T) {
	r := request("10.0.0.5:8080", map[string]string{
		"X-Forwarded-Proto": "https",
		"X-Forwarded-Host":  "vjt.example",
	})
	got, err := companion.OriginOf(r, false)
	if err != nil || got != (companion.Origin{Scheme: "http", Host: "10.0.0.5:8080"}) {
		t.Fatalf("untrusted = %+v, %v; the headers must not count", got, err)
	}
	got, err = companion.OriginOf(r, true)
	if err != nil || got != (companion.Origin{Scheme: "https", Host: "vjt.example"}) {
		t.Fatalf("trusted = %+v, %v", got, err)
	}
}

func TestTrustedForwardedHeadersUseTheirFirstValueAndFallBackToTheRequest(t *testing.T) {
	r := request("10.0.0.5:8080", map[string]string{
		"X-Forwarded-Proto": "HTTPS, http",
		"X-Forwarded-Host":  " Vjt.Example , internal",
	})
	got, err := companion.OriginOf(r, true)
	if err != nil || got != (companion.Origin{Scheme: "https", Host: "vjt.example"}) {
		t.Fatalf("first values = %+v, %v", got, err)
	}
	// A proxy that sets neither leaves the request's own address.
	got, err = companion.OriginOf(request("vjt.lan", nil), true)
	if err != nil || got != (companion.Origin{Scheme: "http", Host: "vjt.lan"}) {
		t.Fatalf("no forwarded headers = %+v, %v", got, err)
	}
}

func TestAHostThatCouldBreakOutOfTheScriptIsRefused(t *testing.T) {
	for _, host := range []string{
		"",
		`evil.test"; steal(); "`,
		"evil.test\n// @grant GM_download",
		"a b.test",
		"evil.test/path",
		"user@evil.test",
		"evil.test:99999999",
		"evil.test:",
		"-evil.test",
		"[::1",
		strings.Repeat("a", 300),
	} {
		if _, err := companion.OriginOf(request("ok.test", map[string]string{"X-Forwarded-Host": host}), true); host != "" && !errors.Is(err, companion.ErrInvalidOrigin) {
			t.Errorf("forwarded host %q: err = %v, want ErrInvalidOrigin", host, err)
		}
		r := request("ok.test", nil)
		r.Host = host
		if _, err := companion.OriginOf(r, false); !errors.Is(err, companion.ErrInvalidOrigin) {
			t.Errorf("host %q: err = %v, want ErrInvalidOrigin", host, err)
		}
	}
	r := request("ok.test", map[string]string{"X-Forwarded-Proto": "javascript"})
	if _, err := companion.OriginOf(r, true); !errors.Is(err, companion.ErrInvalidOrigin) {
		t.Errorf("forwarded proto javascript: err = %v, want ErrInvalidOrigin", err)
	}
}

// The build in apps/companion/dist, when it has been made (pnpm --filter @vjt/companion build),
// is a script this package can serve: it keeps every placeholder, and nothing is left over once
// they are filled. This is the check that the build and this package still agree.
func TestTheCompanionBuildCanBeServed(t *testing.T) {
	path := filepath.Join("..", "..", "..", "companion", "dist", "companion.user.js")
	if _, err := os.Stat(path); err != nil {
		t.Skipf("apps/companion is not built (%v)", err)
	}
	script, err := companion.Load(path, "1.2.3")
	if err != nil {
		t.Fatal(err)
	}
	body := string(script.Render(companion.Origin{Scheme: "https", Host: "vjt.example.com:8443"}).Body)
	for _, want := range []string{
		`(?m)^// ==UserScript==$`,
		`(?m)^// @version\s+1\.2\.3$`,
		`(?m)^// @connect\s+vjt\.example\.com$`,
		`(?m)^// @updateURL\s+https://vjt\.example\.com:8443/companion\.user\.js$`,
		`(?m)^// @downloadURL\s+https://vjt\.example\.com:8443/companion\.user\.js$`,
		`"https://vjt\.example\.com:8443"`,
	} {
		if !regexp.MustCompile(want).MatchString(body) {
			t.Errorf("the rendered build lacks a match for %s", want)
		}
	}
	if strings.Contains(body, "@@VJT_") {
		t.Errorf("a placeholder is left in the rendered build")
	}
}

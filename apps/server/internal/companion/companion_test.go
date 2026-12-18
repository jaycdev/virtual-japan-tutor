package companion_test

import (
	"crypto/tls"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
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

func TestRenderCarriesTheHintInTheUpdateURLsOnlyWhenItWasUsed(t *testing.T) {
	s := newScript(t, "1.2.3")
	hinted := string(s.Render(companion.Origin{Scheme: "https", Host: "vjt.example.com:8443", Hinted: true}).Body)
	for _, want := range []string{
		"// @updateURL    https://vjt.example.com:8443/companion.user.js?origin=https%3A%2F%2Fvjt.example.com%3A8443\n",
		`var SERVER = "https://vjt.example.com:8443";`,
	} {
		if !strings.Contains(hinted, want) {
			t.Errorf("hinted script lacks %q:\n%s", want, hinted)
		}
	}
	plain := s.Render(companion.Origin{Scheme: "https", Host: "vjt.example.com"})
	if strings.Contains(string(plain.Body), "?origin=") {
		t.Errorf("an unhinted script carries a hint:\n%s", plain.Body)
	}
	if h := s.Render(companion.Origin{Scheme: "https", Host: "vjt.example.com", Hinted: true}); h.ETag == plain.ETag {
		t.Errorf("a hinted and an unhinted script share the ETag %s", h.ETag)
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

func hintedRequest(host, hint string, headers map[string]string) *http.Request {
	r := request(host, headers)
	r.URL.RawQuery = "origin=" + url.QueryEscape(hint)
	return r
}

// A TLS proxy that passes the Host and not the scheme leaves the server seeing http; the
// page's own origin, sent as ?origin=, raises it to https for the same host.
func TestAHintRaisesHTTPToHTTPSForTheSameHost(t *testing.T) {
	for _, tc := range []struct {
		name, host, hint string
		trust            bool
		headers          map[string]string
		want             string
		hinted           bool
	}{
		{"same host", "vjt.example.com", "https://vjt.example.com", false, nil, "https://vjt.example.com", true},
		{"case of the hint", "vjt.example.com", "HTTPS://VJT.Example.COM", false, nil, "https://vjt.example.com", true},
		{"default port written in the hint", "vjt.example.com", "https://vjt.example.com:443", false, nil, "https://vjt.example.com", true},
		{"same non-default port", "vjt.example.com:8443", "https://vjt.example.com:8443", false, nil, "https://vjt.example.com:8443", true},
		{"IPv6 host", "[::1]:8443", "https://[0:0:0:0:0:0:0:1]:8443", false, nil, "https://[::1]:8443", true},
		{"trusted proxy that sent only the host", "10.0.0.5", "https://vjt.example.com", true, map[string]string{"X-Forwarded-Host": "vjt.example.com"}, "https://vjt.example.com", true},
		{"trusted proxy that sent nothing", "vjt.example.com", "https://vjt.example.com", true, nil, "https://vjt.example.com", true},
		{"already https from the proxy: nothing to raise", "10.0.0.5", "https://vjt.example.com", true, map[string]string{"X-Forwarded-Host": "vjt.example.com", "X-Forwarded-Proto": "https"}, "https://vjt.example.com", false},
	} {
		got, err := companion.OriginOf(hintedRequest(tc.host, tc.hint, tc.headers), tc.trust)
		if err != nil || got.String() != tc.want || got.Hinted != tc.hinted {
			t.Errorf("%s: %+v, %v; want %s (hinted %v)", tc.name, got, err, tc.want, tc.hinted)
		}
	}
}

func TestAHintThatIsNotAnUpgradeOfTheSameHostIsIgnored(t *testing.T) {
	for _, tc := range []struct {
		name, host, hint string
		trust            bool
		headers          map[string]string
		want             string
	}{
		{"another host", "vjt.example.com", "https://evil.example", false, nil, "http://vjt.example.com"},
		{"a subdomain", "vjt.example.com", "https://a.vjt.example.com", false, nil, "http://vjt.example.com"},
		{"a longer host with the same start", "vjt.example.com", "https://vjt.example.com.evil.test", false, nil, "http://vjt.example.com"},
		{"the hint has a port, the host has none", "vjt.example.com", "https://vjt.example.com:8443", false, nil, "http://vjt.example.com"},
		{"the host has a port, the hint has none", "vjt.example.com:8080", "https://vjt.example.com", false, nil, "http://vjt.example.com:8080"},
		{"another port", "vjt.example.com:8080", "https://vjt.example.com:9090", false, nil, "http://vjt.example.com:8080"},
		{"the host named port 80", "vjt.example.com:80", "https://vjt.example.com", false, nil, "http://vjt.example.com"},
		{"the host named port 443 over http", "vjt.example.com:443", "https://vjt.example.com", false, nil, "http://vjt.example.com:443"},
		{"the hint is http", "vjt.example.com", "http://vjt.example.com", false, nil, "http://vjt.example.com"},
		{"the forwarded host is not the hint's", "vjt.example.com", "https://vjt.example.com", true, map[string]string{"X-Forwarded-Host": "other.example"}, "http://other.example"},
		{"the forwarded headers are not trusted, so the host is the internal one", "10.0.0.5", "https://vjt.example.com", false, map[string]string{"X-Forwarded-Host": "vjt.example.com"}, "http://10.0.0.5"},
	} {
		got, err := companion.OriginOf(hintedRequest(tc.host, tc.hint, tc.headers), tc.trust)
		if err != nil || got.String() != tc.want || got.Hinted {
			t.Errorf("%s: %+v, %v; want %s, no hint used", tc.name, got, err, tc.want)
		}
	}
}

func TestAHintNeverLowersHTTPS(t *testing.T) {
	r := hintedRequest("vjt.example.com", "http://vjt.example.com", nil)
	r.TLS = &tls.ConnectionState{}
	got, err := companion.OriginOf(r, false)
	if err != nil || got.String() != "https://vjt.example.com" || got.Hinted {
		t.Fatalf("over TLS = %+v, %v; the hint must not lower https", got, err)
	}
	r = hintedRequest("vjt.example.com", "http://vjt.example.com", map[string]string{"X-Forwarded-Proto": "https"})
	got, err = companion.OriginOf(r, true)
	if err != nil || got.String() != "https://vjt.example.com" || got.Hinted {
		t.Fatalf("forwarded https = %+v, %v; the hint must not lower https", got, err)
	}
}

func TestAMalformedOrHostileHintIsIgnored(t *testing.T) {
	for _, hint := range []string{
		"",
		"vjt.example.com",
		"//vjt.example.com",
		"https://",
		"https:vjt.example.com",
		"ftp://vjt.example.com",
		"javascript://vjt.example.com",
		"https://vjt.example.com/",
		"https://vjt.example.com/path",
		"https://vjt.example.com?x=1",
		"https://vjt.example.com?",
		"https://vjt.example.com#frag",
		"https://user@vjt.example.com",
		"https://user:pw@vjt.example.com",
		"https://evil.test@vjt.example.com",
		"https://vjt.example.com\\@evil.test",
		"https://vjt.example.com\n// @grant GM_download",
		"https://vjt.example.com\"; steal(); \"",
		"https://vjt.example.com:99999",
		"https://vjt.example.com:0",
		"https://" + strings.Repeat("a", 300),
		"https://vjt.example.com %",
		"%zz",
	} {
		got, err := companion.OriginOf(hintedRequest("vjt.example.com", hint, nil), false)
		if err != nil || got.String() != "http://vjt.example.com" || got.Hinted {
			t.Errorf("hint %q: %+v, %v; want it ignored", hint, got, err)
		}
	}
}

func TestMoreThanOneHintIsIgnored(t *testing.T) {
	r := request("vjt.example.com", nil)
	r.URL.RawQuery = "origin=https%3A%2F%2Fvjt.example.com&origin=https%3A%2F%2Fvjt.example.com"
	got, err := companion.OriginOf(r, false)
	if err != nil || got.String() != "http://vjt.example.com" || got.Hinted {
		t.Fatalf("two hints = %+v, %v; want them ignored", got, err)
	}
}

func TestAnInvalidHostIsStillRefusedWhateverTheHint(t *testing.T) {
	r := hintedRequest("ok.test", "https://bad host", nil)
	r.Host = "bad host"
	if _, err := companion.OriginOf(r, false); !errors.Is(err, companion.ErrInvalidOrigin) {
		t.Fatalf("err = %v, want ErrInvalidOrigin", err)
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

// A browser writes an origin one way (new URL(...).origin), and the Companion compares the origin
// written into the script with it, so the server writes it the same way.
func TestTheOriginIsWrittenTheWayABrowserWritesIt(t *testing.T) {
	for _, tc := range []struct {
		scheme, host, want string
	}{
		{"https", "vjt.example:443", "https://vjt.example"},
		{"http", "vjt.example:80", "http://vjt.example"},
		{"https", "vjt.example:80", "https://vjt.example:80"},
		{"http", "vjt.example:443", "http://vjt.example:443"},
		{"https", "vjt.example:8443", "https://vjt.example:8443"},
		{"https", "VJT.Example:08443", "https://vjt.example:8443"},
		{"https", "[::1]:443", "https://[::1]"},
		{"http", "[0:0:0:0:0:0:0:1]:8080", "http://[::1]:8080"},
		{"https", "[2001:DB8:0:0:0:0:0:1]", "https://[2001:db8::1]"},
		{"http", "192.168.1.5:8080", "http://192.168.1.5:8080"},
		{"http", "10.0.0.5", "http://10.0.0.5"},
	} {
		r := request("ok.test", nil)
		r.Host = tc.host
		if tc.scheme == "https" {
			r.TLS = &tls.ConnectionState{}
		}
		got, err := companion.OriginOf(r, false)
		if err != nil || got.String() != tc.want {
			t.Errorf("%s://%s = %q, %v; want %q", tc.scheme, tc.host, got.String(), err, tc.want)
		}
	}
}

func TestTheNormalisedHostStillGivesTheConnectName(t *testing.T) {
	r := request("vjt.example:443", map[string]string{"X-Forwarded-Proto": "https"})
	got, err := companion.OriginOf(r, true)
	if err != nil || got.Hostname() != "vjt.example" {
		t.Fatalf("hostname = %q, %v", got.Hostname(), err)
	}
	r = request("[0:0:0:0:0:0:0:1]:8080", nil)
	got, _ = companion.OriginOf(r, false)
	if got.Hostname() != "::1" {
		t.Errorf("IPv6 hostname = %q, want ::1", got.Hostname())
	}
}

func TestAHostABrowserWouldReadAsSomethingElseIsRefused(t *testing.T) {
	for _, host := range []string{"vjt.example:0", "vjt.example:65536", "0x7f.1", "127.1", "10.0.0.256", "01.2.3.4", "123", "[::1]x", "[1.2.3.4]", "[fe80::1%25eth0]"} {
		r := request("ok.test", nil)
		r.Host = host
		if got, err := companion.OriginOf(r, false); !errors.Is(err, companion.ErrInvalidOrigin) {
			t.Errorf("host %q = %q, %v; want ErrInvalidOrigin", host, got.String(), err)
		}
	}
}

// versionLess orders versions as a userscript manager does: dot-separated parts, numbers by
// value with a missing part as 0, and a "-rc.N" suffix below the same version without it.
func versionLess(a, b string) bool {
	split := func(v string) ([]int, string) {
		core, pre, _ := strings.Cut(v, "-")
		var parts []int
		for _, p := range strings.Split(core, ".") {
			n, _ := strconv.Atoi(p)
			parts = append(parts, n)
		}
		return parts, pre
	}
	pa, prea := split(a)
	pb, preb := split(b)
	for i := 0; i < len(pa) || i < len(pb); i++ {
		var x, y int
		if i < len(pa) {
			x = pa[i]
		}
		if i < len(pb) {
			y = pb[i]
		}
		if x != y {
			return x < y
		}
	}
	if (prea == "") != (preb == "") {
		return prea != ""
	}
	return prea < preb
}

func TestADevBuildGrowsWithEveryBuildAndSitsBetweenReleases(t *testing.T) {
	versionOf := func(version string, opts ...companion.Option) string {
		t.Helper()
		s, err := companion.New([]byte(template), version, opts...)
		if err != nil {
			t.Fatal(err)
		}
		return s.Version()
	}
	release := versionOf("1.4.0")
	dev1 := versionOf("dev+abc1234", companion.WithDevBuild("1.4.0", "1797575045"))
	dev2 := versionOf("dev+def5678", companion.WithDevBuild("1.4.0", "1797661445"))
	rc := versionOf("1.5.0-rc.1")
	final := versionOf("1.5.0")
	patch := versionOf("1.4.1")

	if dev1 != "1.4.0.1797575045" {
		t.Fatalf("dev version = %q, want 1.4.0.1797575045", dev1)
	}
	chain := []string{release, dev1, dev2, patch, rc, final}
	for i := 0; i+1 < len(chain); i++ {
		if !versionLess(chain[i], chain[i+1]) {
			t.Errorf("%s must order below %s", chain[i], chain[i+1])
		}
	}
	if !versionLess(rc, final) {
		t.Errorf("a release candidate (%s) must order below its release (%s)", rc, final)
	}
}

func TestADevBuildWithNoReleaseBeforeItOrNoBuildTimeIsNeverAnUpdate(t *testing.T) {
	for name, opts := range map[string][]companion.Option{
		"no release before it": {companion.WithDevBuild("", "1797575045")},
		"release is not final": {companion.WithDevBuild("1.5.0-rc.1", "1797575045")},
		"hostile release":      {companion.WithDevBuild("1.4.0\n// @grant GM_download", "1797575045")},
	} {
		s, err := companion.New([]byte(template), "dev+abc1234", opts...)
		if err != nil {
			t.Fatal(err)
		}
		if got := s.Version(); got != "0.0.0.1797575045" {
			t.Errorf("%s: version = %q, want 0.0.0.1797575045", name, got)
		}
	}
	for _, builtAt := range []string{"", "yesterday", "12", "1797575045\n// x"} {
		s, _ := companion.New([]byte(template), "dev+abc1234", companion.WithDevBuild("1.4.0", builtAt))
		if got := s.Version(); got != "0.0.0" {
			t.Errorf("build time %q: version = %q, want 0.0.0", builtAt, got)
		}
	}
	// A release ignores the dev options.
	s, _ := companion.New([]byte(template), "1.4.0", companion.WithDevBuild("1.3.0", "1797575045"))
	if s.Version() != "1.4.0" {
		t.Errorf("release version = %q", s.Version())
	}
}

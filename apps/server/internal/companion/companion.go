// Package companion serves the MaruMori Companion (issue #153, ADR 0021): the userscript
// built from apps/companion, with the address of the server that serves it written in.
//
// The built script is a template. It carries three placeholders, and Render replaces each
// everywhere it occurs: the server's origin (its @updateURL, @downloadURL and the address
// the Companion calls), its host (the @connect line) and its version. The script is never
// given a token: the Learner pastes a Device Token into the Companion once.
package companion

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"os"
	"regexp"
	"strconv"
	"strings"
)

// The placeholders apps/companion's build leaves in the script (apps/companion/vite.config.ts).
const (
	originPlaceholder  = "@@VJT_SERVER_ORIGIN@@"
	hostPlaceholder    = "@@VJT_SERVER_HOST@@"
	versionPlaceholder = "@@VJT_VERSION@@"
)

// unknownVersion is what a build with no release version reports: never newer than a
// release, so a Learner who runs a release is not offered it as an update.
const unknownVersion = "0.0.0"

// Script is the built Companion, ready to be rendered for the address a request came to.
type Script struct {
	template string
	version  string
}

// Option adjusts how the script is served.
type Option func(*options)

type options struct {
	base    string
	builtAt string
}

// WithDevBuild tells the script which release a build of main comes after (base, "1.4.0", or ""
// when there is none) and when it was built (builtAt, Unix seconds). They give a dev build a
// version that grows with every build; see userscriptVersion.
func WithDevBuild(base, builtAt string) Option {
	return func(o *options) { o.base, o.builtAt = base, builtAt }
}

// Load reads the built script from path. It fails when the file cannot be read or is not the
// Companion's build, so a mis-built image stops at startup rather than serving a script that
// points nowhere.
func Load(path, version string, opts ...Option) (*Script, error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return nil, fmt.Errorf("companion script %q: %w", path, err)
	}
	s, err := New(raw, version, opts...)
	if err != nil {
		return nil, fmt.Errorf("companion script %q: %w", path, err)
	}
	return s, nil
}

// New wraps a built script. version is the server's version (buildinfo.Version).
func New(template []byte, version string, opts ...Option) (*Script, error) {
	var o options
	for _, opt := range opts {
		opt(&o)
	}
	text := string(template)
	for _, placeholder := range []string{originPlaceholder, hostPlaceholder, versionPlaceholder} {
		if !strings.Contains(text, placeholder) {
			return nil, fmt.Errorf("not the Companion's build: it has no %s", placeholder)
		}
	}
	return &Script{template: text, version: userscriptVersion(version, o)}, nil
}

// Version is the @version the script is served with.
func (s *Script) Version() string { return s.version }

// Rendered is the script for one origin.
type Rendered struct {
	Body []byte
	// ETag is a strong entity tag, quoted: it changes whenever the body does.
	ETag string
}

// ScriptPath is where the server serves the script, and the path its @updateURL and @downloadURL name.
const ScriptPath = "/companion.user.js"

// OriginHintParam is the query parameter that carries the origin the Learner's browser used, for
// a server behind a TLS proxy that hides it (see OriginOf).
const OriginHintParam = "origin"

// Render writes the origin and the version into the script. When o was raised to https by the
// request's hint (o.Hinted), the script's own update URLs carry the same hint, so Tampermonkey's
// update checks reach the server the way the install did and get the same https script.
func (s *Script) Render(o Origin) Rendered {
	updateURL := o.String() + ScriptPath
	if o.Hinted {
		updateURL += "?" + OriginHintParam + "=" + url.QueryEscape(o.String())
	}
	body := strings.NewReplacer(
		// First, so it wins over the bare origin placeholder at the same position (a Replacer
		// compares in argument order).
		originPlaceholder+ScriptPath, updateURL,
		originPlaceholder, o.String(),
		hostPlaceholder, o.Hostname(),
		versionPlaceholder, s.version,
	).Replace(s.template)
	sum := sha256.Sum256([]byte(body))
	return Rendered{Body: []byte(body), ETag: `"` + hex.EncodeToString(sum[:16]) + `"`}
}

// versionPattern is what a userscript manager can order: dotted numbers, with an optional
// pre-release such as -rc.1 (the forms publish.yml releases as).
var versionPattern = regexp.MustCompile(`^\d+(\.\d+){0,3}(-[0-9A-Za-z.]+)?$`)

var (
	releasePattern = regexp.MustCompile(`^\d+\.\d+\.\d+$`)
	unixPattern    = regexp.MustCompile(`^\d{9,11}$`)
)

// userscriptVersion is the server's version as a userscript @version. The managers
// (Tampermonkey compares as Firefox's toolkit version format does; Violentmonkey similarly)
// offer an update only when the new @version is greater, comparing dot-separated numbers
// part by part, with a missing part counting as 0 and a "-rc.N" suffix ordering below the
// same version without it. The rule here is built on that:
//
//   - a release, "1.5.0", is itself, and a release candidate, "1.5.0-rc.1", is itself: it
//     orders below 1.5.0 and above every build of the release before it;
//   - a build of main ("dev+<commit>", with the release it follows and its build time given by
//     WithDevBuild) is "<release>.<build time>", such as 1.4.0.1797575045. It is greater than
//     1.4.0 (the extra part), greater than the dev build before it (a later time), and less
//     than the next release, 1.4.1 or 1.5.0 (a greater earlier part). With no release before
//     it, the release is 0.0.0;
//   - anything else ("unknown", or whatever cannot be a version) is 0.0.0: never an update.
//
// The value goes into the script's header, so it only ever takes one of these digit forms.
func userscriptVersion(version string, o options) string {
	if versionPattern.MatchString(version) {
		return version
	}
	if strings.HasPrefix(version, "dev+") && unixPattern.MatchString(o.builtAt) {
		base := o.base
		if !releasePattern.MatchString(base) {
			base = unknownVersion
		}
		return base + "." + o.builtAt
	}
	return unknownVersion
}

// ErrInvalidOrigin is a request whose scheme or host cannot be written into the script.
var ErrInvalidOrigin = errors.New("the request's address is not one the Companion can use")

// Origin is the address a request reached the server at.
type Origin struct {
	Scheme string // "http" or "https"
	// Host is the host name or IP address, with the port when there is one ("[::1]:8080" for IPv6).
	Host string
	// Hinted is set when the request's ?origin= hint raised Scheme from http to https (see OriginOf).
	Hinted bool
}

// String is the origin as a URL prefix: "https://vjt.example.com".
func (o Origin) String() string { return o.Scheme + "://" + o.Host }

// Hostname is the host without its port or brackets: the form an @connect line takes.
func (o Origin) Hostname() string {
	if host, _, err := net.SplitHostPort(o.Host); err == nil {
		return host
	}
	return strings.Trim(o.Host, "[]")
}

// hostPattern is a DNS name, an IPv4 address or a bracketed IPv6 address, with an optional
// port. The value ends up in the script's header and in a string in its body, so nothing
// outside this set may pass.
var hostPattern = regexp.MustCompile(`^(?:[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?|\[[0-9A-Fa-f:.]+\])(?::[0-9]{1,5})?$`)

const maxHostLength = 255

// maxHintLength bounds the ?origin= hint, which is longer than a host by its scheme only.
const maxHintLength = maxHostLength + len("https://")

// OriginOf is the address r reached the server at: the scheme it came in on and the Host it
// asked for. X-Forwarded-Proto and X-Forwarded-Host count only when trustProxy is set, for a
// server behind a reverse proxy that sets them; anyone can send them otherwise, and the
// answer decides where the Companion sends the Learner's token.
//
// A TLS-terminating proxy that passes the Host but not the scheme leaves the server believing the
// request was plain http, so the request may also carry the origin the browser used, in its
// ?origin= query (the web app's install link does). That hint is only ever taken as an upgrade
// of what the server derived, and only when it cannot move the Companion's token anywhere
// else: see raiseToHint. A hint that fails the rule is ignored, never an error: the script is then
// the one the request would have got without it.
func OriginOf(r *http.Request, trustProxy bool) (Origin, error) {
	scheme := "http"
	if r.TLS != nil {
		scheme = "https"
	}
	host := r.Host
	if trustProxy {
		if proto := firstValue(r.Header.Get("X-Forwarded-Proto")); proto != "" {
			scheme = strings.ToLower(proto)
		}
		if forwarded := firstValue(r.Header.Get("X-Forwarded-Host")); forwarded != "" {
			host = forwarded
		}
	}
	host = strings.ToLower(host)
	if (scheme != "http" && scheme != "https") || len(host) > maxHostLength || !hostPattern.MatchString(host) {
		return Origin{}, ErrInvalidOrigin
	}
	canonical, ok := canonicalHost(scheme, host)
	if !ok {
		return Origin{}, ErrInvalidOrigin
	}
	origin := Origin{Scheme: scheme, Host: canonical}
	// A Host that named the http default port (":80") is not the https default port the hint would mean.
	namedDefaultPort := hasPort(host) && !hasPort(canonical)
	if r.URL != nil && !namedDefaultPort {
		if values := r.URL.Query()[OriginHintParam]; len(values) == 1 {
			origin = raiseToHint(origin, values[0])
		}
	}
	return origin, nil
}

// hasPort reports whether host (already checked against hostPattern) ends in ":port".
func hasPort(host string) bool {
	if strings.HasPrefix(host, "[") {
		return !strings.HasSuffix(host, "]")
	}
	return strings.Contains(host, ":")
}

// raiseToHint is origin raised to https when hint, the page's own origin ("https://vjt.example.com"),
// asks for it. It is accepted only when all of these hold, and origin is returned as it was otherwise:
//
//   - hint is an http(s) origin and nothing more: no userinfo, path, query or fragment, and a host
//     that is one the script may carry (hostPattern);
//   - origin is plain http and the hint is https: a hint can raise http to https, never lower
//     https to http, so it cannot make the Companion send the token over a weaker connection;
//   - the hint's host, written the way a browser writes an origin's host (canonicalHost, for the
//     hint's scheme), is exactly the host the server derived (written the same way for its own
//     scheme). That includes the port: a Host with no port (the proxy case: the browser leaves out
//     the default port) matches https://vjt.example, and "vjt.example:8080" matches only a hint with
//     :8080. A Host that named ":80" never matches (OriginOf skips the hint), since an https hint
//     means port 443. The hint therefore never changes the host the token is sent to. It can move
//     a port-less address from port 80 to 443, which is exactly the proxy case it exists for: the
//     same host name, over https.
func raiseToHint(origin Origin, hint string) Origin {
	if origin.Scheme != "http" || len(hint) > maxHintLength {
		return origin
	}
	u, err := url.Parse(hint)
	if err != nil || u.Scheme != "https" || u.Opaque != "" || u.User != nil || u.Path != "" || u.RawPath != "" ||
		u.RawQuery != "" || u.ForceQuery || u.Fragment != "" || u.RawFragment != "" || strings.ContainsAny(hint, "?#") {
		return origin
	}
	host := strings.ToLower(u.Host)
	if len(host) > maxHostLength || !hostPattern.MatchString(host) {
		return origin
	}
	host, ok := canonicalHost("https", host)
	if !ok || host != origin.Host {
		return origin
	}
	return Origin{Scheme: "https", Host: host, Hinted: true}
}

// canonicalHost writes host the way a browser writes an origin's host (what new URL(...).origin
// gives), because the Companion compares the two: the default port of the scheme (:443 for https,
// :80 for http) is dropped, a port has no leading zeros, an IPv6 address is in its shortest
// form, and an IPv4 address is four plain decimal numbers. It refuses what a browser would read
// as something else (a port of 0 or above 65535, "0x7f.1", "127.1").
func canonicalHost(scheme, host string) (string, bool) {
	name, port := host, ""
	if strings.HasPrefix(host, "[") {
		end := strings.Index(host, "]")
		if end < 0 {
			return "", false
		}
		name = host[1:end]
		if rest := host[end+1:]; rest != "" {
			if !strings.HasPrefix(rest, ":") {
				return "", false
			}
			port = rest[1:]
		}
		addr, err := netip.ParseAddr(name)
		if err != nil || !addr.Is6() || addr.Zone() != "" {
			return "", false
		}
		name = "[" + addr.String() + "]"
	} else {
		if i := strings.LastIndex(host, ":"); i >= 0 {
			name, port = host[:i], host[i+1:]
		}
		if last := name[strings.LastIndex(name, ".")+1:]; isNumber(last) || strings.HasPrefix(last, "0x") {
			addr, err := netip.ParseAddr(name)
			if err != nil || !addr.Is4() {
				return "", false
			}
			name = addr.String()
		}
	}
	if port == "" {
		return name, true
	}
	n, err := strconv.Atoi(port)
	if err != nil || n < 1 || n > 65535 {
		return "", false
	}
	if (scheme == "https" && n == 443) || (scheme == "http" && n == 80) {
		return name, true
	}
	return name + ":" + strconv.Itoa(n), true
}

func isNumber(s string) bool {
	if s == "" {
		return false
	}
	for _, r := range s {
		if r < '0' || r > '9' {
			return false
		}
	}
	return true
}

// firstValue is the first of a comma-separated header value, trimmed: the one the proxy
// nearest the client added.
func firstValue(header string) string {
	first, _, _ := strings.Cut(header, ",")
	return strings.TrimSpace(first)
}

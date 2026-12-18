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
	"os"
	"regexp"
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

// Load reads the built script from path. It fails when the file cannot be read or is not the
// Companion's build, so a mis-built image stops at startup rather than serving a script that
// points nowhere.
func Load(path, version string) (*Script, error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return nil, fmt.Errorf("companion script %q: %w", path, err)
	}
	s, err := New(raw, version)
	if err != nil {
		return nil, fmt.Errorf("companion script %q: %w", path, err)
	}
	return s, nil
}

// New wraps a built script. version is the server's version (buildinfo.Version).
func New(template []byte, version string) (*Script, error) {
	text := string(template)
	for _, placeholder := range []string{originPlaceholder, hostPlaceholder, versionPlaceholder} {
		if !strings.Contains(text, placeholder) {
			return nil, fmt.Errorf("not the Companion's build: it has no %s", placeholder)
		}
	}
	return &Script{template: text, version: userscriptVersion(version)}, nil
}

// Version is the @version the script is served with.
func (s *Script) Version() string { return s.version }

// Rendered is the script for one origin.
type Rendered struct {
	Body []byte
	// ETag is a strong entity tag, quoted: it changes whenever the body does.
	ETag string
}

// Render writes the origin and the version into the script.
func (s *Script) Render(o Origin) Rendered {
	body := strings.NewReplacer(
		originPlaceholder, o.String(),
		hostPlaceholder, o.Hostname(),
		versionPlaceholder, s.version,
	).Replace(s.template)
	sum := sha256.Sum256([]byte(body))
	return Rendered{Body: []byte(body), ETag: `"` + hex.EncodeToString(sum[:16]) + `"`}
}

// versionPattern is what Tampermonkey can order: dotted numbers, with an optional
// pre-release such as -rc.1 (the forms publish.yml releases as).
var versionPattern = regexp.MustCompile(`^\d+(\.\d+){0,3}(-[0-9A-Za-z.]+)?$`)

// userscriptVersion is the server's version as a userscript @version. A build of main
// ("dev+<commit>") or an unversioned one ("unknown") is not a version Tampermonkey can
// compare, and the value goes into the script's header, so anything that is not a plain
// version becomes 0.0.0.
func userscriptVersion(version string) string {
	if versionPattern.MatchString(version) {
		return version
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

// OriginOf is the address r reached the server at: the scheme it came in on and the Host it
// asked for. X-Forwarded-Proto and X-Forwarded-Host count only when trustProxy is set, for a
// server behind a reverse proxy that sets them; anyone can send them otherwise, and the
// answer decides where the Companion sends the Learner's token.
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
	if (scheme != "http" && scheme != "https") || len(host) > maxHostLength || !hostPattern.MatchString(host) || !validPort(host) {
		return Origin{}, ErrInvalidOrigin
	}
	return Origin{Scheme: scheme, Host: host}, nil
}

// validPort refuses a port above 65535, which the pattern's digits alone allow.
func validPort(host string) bool {
	i := strings.LastIndex(host, ":")
	if i < 0 || strings.HasSuffix(host, "]") {
		return true
	}
	port := host[i+1:]
	return len(port) <= 4 || (len(port) == 5 && port <= "65535")
}

// firstValue is the first of a comma-separated header value, trimmed: the one the proxy
// nearest the client added.
func firstValue(header string) string {
	first, _, _ := strings.Cut(header, ",")
	return strings.TrimSpace(first)
}

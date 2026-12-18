package httpapi

import (
	"bytes"
	"context"
	"errors"
	"net/http"
	"strings"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/api"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/companion"
)

// The MaruMori Companion's download (issue #153, ADR 0021): GET /companion.user.js.

// companionOriginHeader names, on every answer to /companion.user.js, the origin the script was
// written for. The web app reads it (a HEAD request is enough) to warn when it would be plain http
// behind a proxy that serves https, which would send the Device Token in the clear.
const companionOriginHeader = "X-VJT-Companion-Origin"

const (
	codeCompanionUnavailable = "companion_unavailable"
	codeInvalidHost          = "invalid_host"

	// companionCacheControl lets a cache keep the script but makes it ask again on every use
	// (the ETag answers that cheaply), so an update on the server reaches Tampermonkey's next check.
	companionCacheControl = "no-cache"
)

// WithCompanion enables GET /companion.user.js, serving script. With trustProxy the request's
// X-Forwarded-Proto and X-Forwarded-Host decide the address written into the script; without it
// they are ignored. Either way the request's ?origin= hint can raise http to https for the same
// host, and an invalid hint is ignored rather than refused (see companion.OriginOf). Caches key on
// the URL, query included, and the ETag follows the rendered body, so a hinted and an unhinted
// answer never share a validator unless they are the same script.
func WithCompanion(script *companion.Script, trustProxy bool) Option {
	return func(s *server) { s.companion, s.trustProxy = script, trustProxy }
}

// originKey carries the address the request reached the server at, from the middleware that
// can see the request to the strict handler that cannot.
type originKey struct{}

// originResult is what companion.OriginOf made of the request.
type originResult struct {
	origin companion.Origin
	err    error
}

// withRequestOrigin records, for the handlers behind it, the address each request reached the server at.
func (s *server) withRequestOrigin(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if s.companion == nil || !strings.HasSuffix(r.URL.Path, "/companion.user.js") {
			next.ServeHTTP(w, r)
			return
		}
		if s.trustProxy {
			// What the answer depends on, so a shared cache in front of the proxy keeps one copy per address.
			w.Header().Add("Vary", "X-Forwarded-Proto")
			w.Header().Add("Vary", "X-Forwarded-Host")
		}
		origin, err := companion.OriginOf(r, s.trustProxy)
		if err == nil {
			w.Header().Set(companionOriginHeader, origin.String())
		}
		// OriginOf ignores a repeated ?origin=, but the generated binding would refuse it as a 400:
		// drop the repeats so the answer is as if there were no hint, as the spec says.
		if q := r.URL.Query(); len(q["origin"]) > 1 {
			q.Del("origin")
			r = r.Clone(r.Context())
			r.URL.RawQuery = q.Encode()
		}
		next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), originKey{}, originResult{origin, err})))
	})
}

func (s *server) GetCompanionScript(ctx context.Context, request api.GetCompanionScriptRequestObject) (api.GetCompanionScriptResponseObject, error) {
	if s.companion == nil {
		return api.GetCompanionScript404JSONResponse(apiErr(codeCompanionUnavailable, "This server was started without the MaruMori Companion.")), nil
	}
	from, ok := ctx.Value(originKey{}).(originResult)
	if !ok {
		return nil, errors.New("companion: request origin missing from the context")
	}
	if from.err != nil {
		return api.GetCompanionScript400JSONResponse(apiErr(codeInvalidHost, "The address this request was made to cannot be written into the Companion.")), nil
	}
	script := s.companion.Render(from.origin)
	if ifNoneMatch := request.Params.IfNoneMatch; ifNoneMatch != nil && etagMatches(*ifNoneMatch, script.ETag) {
		return api.GetCompanionScript304Response{Headers: api.GetCompanionScript304ResponseHeaders{CacheControl: companionCacheControl, ETag: script.ETag}}, nil
	}
	return api.GetCompanionScript200TextjavascriptCharsetUtf8Response{
		Body:          bytes.NewReader(script.Body),
		ContentLength: int64(len(script.Body)),
		Headers:       api.GetCompanionScript200ResponseHeaders{CacheControl: companionCacheControl, ETag: script.ETag},
	}, nil
}

// etagMatches reports whether an If-None-Match header names etag (or is "*"), comparing weakly as
// RFC 9110 says a GET must.
func etagMatches(header, etag string) bool {
	for _, candidate := range strings.Split(header, ",") {
		candidate = strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(candidate), "W/"))
		if candidate == "*" || candidate == etag {
			return true
		}
	}
	return false
}

// Package httpapi wires the generated OpenAPI stubs to their implementations.
package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"math"
	"net/http"
	"strings"
	"time"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/aiprovider"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/api"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/auth"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/buildinfo"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/companion"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/dictionary"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/grammar"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/itemlist"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/knowngrammar"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/marumorisync"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/mastery"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/mining"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/practice"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/readaloud"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/story"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/studylist"
)

// Pinger reports whether the database is reachable.
type Pinger interface {
	Ping(ctx context.Context) error
}

const pingTimeout = 2 * time.Second

// publicRoutes are the only routes reachable without a session. Everything else is
// authenticated by default: a new route added to the spec is protected unless it is
// listed here (and opts out with `security: []` in api/openapi.yaml; a test keeps the
// two in agreement). Keys are Go ServeMux patterns, "METHOD /path".
var publicRoutes = map[string]bool{
	"GET /health":            true,
	"POST /auth/login":       true,
	"GET /companion.user.js": true,
}

// deviceRoutes are the only routes a Device Token (ADR 0021) can reach, each with the scope
// it needs. Every other route is session-only: a Device Token on it gets 403
// insufficient_scope, and so does one without the route's scope. A route opts in with
// `x-device-scope: <scope>` in api/openapi.yaml (a test keeps the two in agreement), so a
// new route is session-only unless it is listed here. Keys are Go ServeMux patterns,
// "METHOD /path", like publicRoutes.
var deviceRoutes = map[string]auth.Scope{
	"POST /mining/ocr":                        auth.ScopeMiningWrite,
	"POST /mining/tokenize":                   auth.ScopeMiningWrite,
	"POST /mining/sentences":                  auth.ScopeMiningWrite,
	"POST /mining/sentences/{id}/translation": auth.ScopeMiningWrite,
	"GET /mining/sentences":                   auth.ScopeMiningRead,
	"GET /mining/sentences/{id}":              auth.ScopeMiningRead,
	"GET /mining/sentences/{id}/snapshot":     auth.ScopeMiningRead,
	"GET /mining/sentences/{id}/voice-clip":   auth.ScopeMiningRead,
	"GET /mining/sources":                     auth.ScopeMiningRead,
	"DELETE /mining/sentences/{id}":           auth.ScopeMiningDelete,

	"GET /mining/marumori/study-lists":       auth.ScopeMiningWrite,
	"POST /mining/marumori/study-list-items": auth.ScopeMiningWrite,
}

// DefaultMaxBodyBytes is the request body cap when WithMaxBodyBytes is not used.
const DefaultMaxBodyBytes = 1 << 20

type server struct {
	db           Pinger
	deviceRoutes map[string]auth.Scope
	auth         *auth.Service
	ai           *aiprovider.Service
	marumori     *marumorisync.Service
	grammar      grammar.Store
	grammarGen   *grammar.Generator
	knownGrammar *knowngrammar.Service
	mastery      *mastery.Service
	practice     *practice.Service
	story        *story.Service
	readAloud    *readaloud.Service
	mining       *mining.Service
	studyLists   *studylist.Service
	dictionary   *dictionary.Service
	itemLists    *itemlist.Service
	companion    *companion.Script
	trustProxy   bool
	maxBody      int64
}

// WithMaxBodyBytes sets the cap applied to every request body (default 1 MiB).
func WithMaxBodyBytes(n int64) Option { return func(s *server) { s.maxBody = n } }

// Option wires an optional feature service into the handler.
type Option func(*server)

// WithAIProviders enables the /ai-providers and /ai-tasks routes.
func WithAIProviders(svc *aiprovider.Service) Option { return func(s *server) { s.ai = svc } }

// WithMaruMori enables the /marumori routes.
func WithMaruMori(svc *marumorisync.Service) Option { return func(s *server) { s.marumori = svc } }

// WithKnownGrammar enables the /starting-level and /grammar/review routes
// (issue #6: onboarding and Observed Grammar review).
func WithKnownGrammar(svc *knowngrammar.Service) Option {
	return func(s *server) { s.knownGrammar = svc }
}

// WithFocusSet enables the /focus-set route (issue #7: Mastery scoring and
// the rotating Focus Set).
func WithFocusSet(svc *mastery.Service) Option {
	return func(s *server) { s.mastery = svc }
}

// New returns the HTTP handler serving the API defined in api/openapi.yaml.
func New(db Pinger, authn *auth.Service, opts ...Option) http.Handler {
	s := &server{db: db, auth: authn, maxBody: DefaultMaxBodyBytes, deviceRoutes: deviceRoutes}
	for _, o := range opts {
		o(s)
	}
	strict := api.NewStrictHandlerWithOptions(s, nil, api.StrictHTTPServerOptions{
		RequestErrorHandlerFunc: func(w http.ResponseWriter, _ *http.Request, err error) {
			var tooBig *http.MaxBytesError
			if errors.As(err, &tooBig) {
				writePayloadTooLarge(w)
				return
			}
			writeError(w, http.StatusBadRequest, "bad_request", "Malformed request")
		},
		ResponseErrorHandlerFunc: func(w http.ResponseWriter, r *http.Request, err error) {
			slog.Error("request failed", "method", r.Method, "path", r.URL.Path, "err", err)
			writeError(w, http.StatusInternalServerError, "internal", "Internal server error")
		},
	})
	inner := api.HandlerWithOptions(strict, api.StdHTTPServerOptions{
		Middlewares: []api.MiddlewareFunc{extendSlowWriteDeadline, s.requireSession},
		ErrorHandlerFunc: func(w http.ResponseWriter, _ *http.Request, _ error) {
			writeError(w, http.StatusBadRequest, "bad_request", "Malformed request")
		},
	})
	return s.limitBody(s.withRequestOrigin(inner))
}

// limitBody caps every request body, public routes included, before anything decodes it.
// A declared Content-Length over the cap is refused outright; otherwise the reader errors
// once the cap is exceeded, which the JSON decoding error handler turns into a 413. The cap
// is the default one except for the routes in routeBodyLimits.
func (s *server) limitBody(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		limit := s.bodyLimitFor(r)
		if r.ContentLength > limit {
			writePayloadTooLarge(w)
			return
		}
		if r.Body != nil {
			r.Body = http.MaxBytesReader(w, r.Body, limit)
		}
		next.ServeHTTP(w, r)
	})
}

func writePayloadTooLarge(w http.ResponseWriter) {
	writeError(w, http.StatusRequestEntityTooLarge, "payload_too_large", "Request body too large")
}

// requireSession authenticates every route not in publicRoutes, before the request body
// is read, and attaches the caller's auth.Identity to the request context. A session may
// reach every route; a Device Token only the routes in deviceRoutes it holds the scope for.
func (s *server) requireSession(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if publicRoutes[r.Pattern] {
			next.ServeHTTP(w, r)
			return
		}
		token, ok := bearerToken(r)
		if !ok {
			unauthorized(w)
			return
		}
		id, err := s.auth.Authenticate(r.Context(), token)
		switch {
		case errors.Is(err, auth.ErrUnauthenticated):
			unauthorized(w)
		case err != nil:
			slog.Error("authenticate", "err", err)
			writeError(w, http.StatusInternalServerError, "internal", "Internal server error")
		case id.IsDeviceToken() && !s.deviceMayReach(id, r.Pattern):
			writeError(w, http.StatusForbidden, "insufficient_scope", "This Device Token is not allowed to use this route")
		default:
			next.ServeHTTP(w, r.WithContext(auth.WithIdentity(r.Context(), id)))
		}
	})
}

// deviceMayReach reports whether a Device Token may call the route: the route must be in
// deviceRoutes and the token must hold the scope it names.
func (s *server) deviceMayReach(id auth.Identity, pattern string) bool {
	scope, ok := s.deviceRoutes[pattern]
	return ok && id.Allows(scope)
}

// bearerToken extracts the token from "Authorization: Bearer <token>" (scheme is case-insensitive).
func bearerToken(r *http.Request) (string, bool) {
	scheme, token, found := strings.Cut(r.Header.Get("Authorization"), " ")
	token = strings.TrimSpace(token)
	if !found || !strings.EqualFold(scheme, "Bearer") || token == "" {
		return "", false
	}
	return token, true
}

func unauthorized(w http.ResponseWriter) {
	w.Header().Set("WWW-Authenticate", `Bearer realm="vjt"`)
	writeError(w, http.StatusUnauthorized, "unauthorized", "Missing, invalid or expired session token")
}

func writeError(w http.ResponseWriter, status int, code, message string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(api.Error{Code: code, Message: message})
}

func (s *server) GetHealth(ctx context.Context, _ api.GetHealthRequestObject) (api.GetHealthResponseObject, error) {
	ctx, cancel := context.WithTimeout(ctx, pingTimeout)
	defer cancel()
	version := buildinfo.Version
	if err := s.db.Ping(ctx); err != nil {
		return api.GetHealth503JSONResponse{Status: api.HealthStatusDegraded, Database: api.Unreachable, Version: &version}, nil
	}
	return api.GetHealth200JSONResponse{Status: api.HealthStatusOk, Database: api.Connected, Version: &version}, nil
}

func (s *server) Login(ctx context.Context, req api.LoginRequestObject) (api.LoginResponseObject, error) {
	if req.Body == nil || req.Body.Username == "" || req.Body.Password == "" {
		return api.Login400JSONResponse{Code: "bad_request", Message: "username and password are required"}, nil
	}
	sess, err := s.auth.Login(ctx, req.Body.Username, req.Body.Password)
	var locked *auth.LockedError
	switch {
	case errors.As(err, &locked):
		secs := max(1, int(math.Ceil(locked.RetryAfter.Seconds())))
		return api.Login429JSONResponse{
			Body:    api.Error{Code: "too_many_attempts", Message: "Too many failed attempts; try again later"},
			Headers: api.Login429ResponseHeaders{RetryAfter: secs},
		}, nil
	case errors.Is(err, auth.ErrInvalidCredentials):
		return api.Login401JSONResponse{Code: "invalid_credentials", Message: "Invalid username or password"}, nil
	case err != nil:
		return nil, err
	}
	return api.Login200JSONResponse{
		Token:     sess.Token,
		ExpiresAt: sess.ExpiresAt,
		User:      api.User{Id: sess.User.ID, Username: sess.User.Username},
	}, nil
}

func (s *server) Logout(ctx context.Context, _ api.LogoutRequestObject) (api.LogoutResponseObject, error) {
	if err := s.auth.Logout(ctx); err != nil {
		return nil, err
	}
	return api.Logout204Response{}, nil
}

func (s *server) GetMe(ctx context.Context, _ api.GetMeRequestObject) (api.GetMeResponseObject, error) {
	id, ok := auth.IdentityFrom(ctx)
	if !ok {
		return nil, auth.ErrUnauthenticated // unreachable behind requireSession; fail closed
	}
	return api.GetMe200JSONResponse{Id: id.ID, Username: id.Username}, nil
}

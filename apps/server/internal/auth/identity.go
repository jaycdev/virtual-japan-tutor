package auth

import (
	"context"
	"slices"

	"github.com/google/uuid"
)

// Identity is the authenticated caller attached to a request context by the HTTP middleware.
// It is either a session (full access) or a Device Token (only its scopes, ADR 0021).
type Identity struct {
	User
	sessionKey []byte // hash of the bearer token; lets Logout delete exactly this session
	device     bool   // true when the bearer token is a Device Token, not a session
	scopes     []Scope
}

// IsDeviceToken reports whether the caller authenticated with a Device Token rather than
// a session.
func (i Identity) IsDeviceToken() bool { return i.device }

// Scopes returns the Device Token's scopes; a session has none because it has full access.
func (i Identity) Scopes() []Scope { return slices.Clone(i.scopes) }

// Allows reports whether the caller may use something that needs scope: a session always,
// a Device Token only when it holds the scope.
func (i Identity) Allows(scope Scope) bool {
	return !i.device || slices.Contains(i.scopes, scope)
}

type identityKey struct{}

// WithIdentity returns ctx carrying id.
func WithIdentity(ctx context.Context, id Identity) context.Context {
	return context.WithValue(ctx, identityKey{}, id)
}

// IdentityFrom returns the Identity in ctx, if the request was authenticated.
func IdentityFrom(ctx context.Context) (Identity, bool) {
	id, ok := ctx.Value(identityKey{}).(Identity)
	return id, ok
}

// UserID returns the authenticated user's id, or ErrUnauthenticated. Every query on a
// user-scoped table takes its user_id from here (never from request input), so a handler
// cannot forget the scope: no id in context, no query.
func UserID(ctx context.Context) (uuid.UUID, error) {
	id, ok := IdentityFrom(ctx)
	if !ok {
		return uuid.Nil, ErrUnauthenticated
	}
	return id.ID, nil
}

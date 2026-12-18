package auth

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/google/uuid"
)

// Scope is what a Device Token may reach (ADR 0021). A session carries no scopes because it
// has full access.
type Scope string

// The scopes a Device Token can hold. A route opts into one of them (httpapi's
// deviceRoutes); a route that opts into none is session-only.
const (
	ScopeMiningRead   Scope = "mining:read"
	ScopeMiningWrite  Scope = "mining:write"
	ScopeMiningDelete Scope = "mining:delete"
)

// AllScopes is every valid Scope, in the order they are listed and stored.
var AllScopes = []Scope{ScopeMiningRead, ScopeMiningWrite, ScopeMiningDelete}

// ErrInsufficientScope is returned when a Device Token asks for something only a session
// may do, such as creating another Device Token.
var ErrInsufficientScope = errors.New("insufficient scope")

const (
	maxDeviceNameRunes = 60
	// DeviceTokenTouchEvery is the most often a Device Token's last use is written, so a
	// busy client does not turn every request into a database write.
	DeviceTokenTouchEvery = time.Minute
)

// DeviceToken is a Connected Device's credential, without the secret. LastUsedAt is nil
// until the token is first used.
type DeviceToken struct {
	ID         uuid.UUID
	Name       string
	Scopes     []Scope
	CreatedAt  time.Time
	LastUsedAt *time.Time
}

// CreatedDeviceToken is what creating a Device Token hands back. Token is shown once; only
// its hash is stored.
type CreatedDeviceToken struct {
	DeviceToken
	Token string
}

// CreateDeviceToken makes a Device Token for the Learner in ctx. It is refused for a caller
// that is itself a Device Token: only a session may mint credentials.
func (s *Service) CreateDeviceToken(ctx context.Context, name string, scopes []Scope) (CreatedDeviceToken, error) {
	userID, err := sessionUserID(ctx)
	if err != nil {
		return CreatedDeviceToken{}, err
	}
	name, scopes, err = validateDeviceToken(name, scopes)
	if err != nil {
		return CreatedDeviceToken{}, err
	}
	token, hash, err := newToken()
	if err != nil {
		return CreatedDeviceToken{}, err
	}
	dt, err := s.store.CreateDeviceToken(ctx, hash, userID, name, scopes, s.opts.Now())
	if err != nil {
		return CreatedDeviceToken{}, err
	}
	return CreatedDeviceToken{DeviceToken: dt, Token: token}, nil
}

// ListDeviceTokens returns the Learner's Device Tokens, oldest first. Never the secrets.
func (s *Service) ListDeviceTokens(ctx context.Context) ([]DeviceToken, error) {
	userID, err := sessionUserID(ctx)
	if err != nil {
		return nil, err
	}
	return s.store.ListDeviceTokens(ctx, userID)
}

// RevokeDeviceToken deletes one of the Learner's Device Tokens; ErrNotFound if it is
// unknown or belongs to someone else.
func (s *Service) RevokeDeviceToken(ctx context.Context, id uuid.UUID) error {
	userID, err := sessionUserID(ctx)
	if err != nil {
		return err
	}
	return s.store.DeleteDeviceToken(ctx, userID, id)
}

// sessionUserID is UserID for operations only a session may perform.
func sessionUserID(ctx context.Context) (uuid.UUID, error) {
	id, ok := IdentityFrom(ctx)
	switch {
	case !ok:
		return uuid.Nil, ErrUnauthenticated
	case id.IsDeviceToken():
		return uuid.Nil, ErrInsufficientScope
	}
	return id.ID, nil
}

// validateDeviceToken trims the name and puts the scopes in canonical order without
// duplicates. At least one scope is required and every scope must be known.
func validateDeviceToken(name string, scopes []Scope) (string, []Scope, error) {
	name = strings.TrimSpace(name)
	if n := utf8.RuneCountInString(name); n == 0 || n > maxDeviceNameRunes {
		return "", nil, fmt.Errorf("%w: name must be 1-%d characters", ErrInvalidInput, maxDeviceNameRunes)
	}
	if strings.IndexFunc(name, unicode.IsControl) >= 0 {
		return "", nil, fmt.Errorf("%w: name must not contain control characters", ErrInvalidInput)
	}
	if len(scopes) == 0 {
		return "", nil, fmt.Errorf("%w: at least one scope is required", ErrInvalidInput)
	}
	for _, sc := range scopes {
		if !slices.Contains(AllScopes, sc) {
			return "", nil, fmt.Errorf("%w: unknown scope %q", ErrInvalidInput, sc)
		}
	}
	canonical := make([]Scope, 0, len(scopes))
	for _, sc := range AllScopes {
		if slices.Contains(scopes, sc) {
			canonical = append(canonical, sc)
		}
	}
	return name, canonical, nil
}

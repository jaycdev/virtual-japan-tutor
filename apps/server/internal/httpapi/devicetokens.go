package httpapi

import (
	"context"
	"errors"

	openapi_types "github.com/oapi-codegen/runtime/types"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/api"
	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/auth"
)

// These routes manage Device Tokens (ADR 0021) and are session-only: none is in
// deviceRoutes, so a Device Token never reaches them.

func deviceTokenView(d auth.DeviceToken) api.DeviceToken {
	scopes := make([]api.DeviceTokenScope, len(d.Scopes))
	for i, sc := range d.Scopes {
		scopes[i] = api.DeviceTokenScope(sc)
	}
	return api.DeviceToken{
		Id:         openapi_types.UUID(d.ID),
		Name:       d.Name,
		Scopes:     scopes,
		CreatedAt:  d.CreatedAt,
		LastUsedAt: d.LastUsedAt,
	}
}

func (s *server) ListDeviceTokens(ctx context.Context, _ api.ListDeviceTokensRequestObject) (api.ListDeviceTokensResponseObject, error) {
	tokens, err := s.auth.ListDeviceTokens(ctx)
	if err != nil {
		return nil, err
	}
	out := make(api.ListDeviceTokens200JSONResponse, len(tokens))
	for i, d := range tokens {
		out[i] = deviceTokenView(d)
	}
	return out, nil
}

func (s *server) CreateDeviceToken(ctx context.Context, req api.CreateDeviceTokenRequestObject) (api.CreateDeviceTokenResponseObject, error) {
	if req.Body == nil {
		return api.CreateDeviceToken400JSONResponse(apiErr("invalid_device_token", "name and scopes are required")), nil
	}
	scopes := make([]auth.Scope, len(req.Body.Scopes))
	for i, sc := range req.Body.Scopes {
		scopes[i] = auth.Scope(sc)
	}
	created, err := s.auth.CreateDeviceToken(ctx, req.Body.Name, scopes)
	switch {
	case errors.Is(err, auth.ErrInvalidInput):
		return api.CreateDeviceToken400JSONResponse(apiErr("invalid_device_token", err.Error())), nil
	case err != nil:
		return nil, err
	}
	return api.CreateDeviceToken201JSONResponse{Token: created.Token, DeviceToken: deviceTokenView(created.DeviceToken)}, nil
}

func (s *server) RevokeDeviceToken(ctx context.Context, req api.RevokeDeviceTokenRequestObject) (api.RevokeDeviceTokenResponseObject, error) {
	id, ok := parseID(req.Id)
	if !ok {
		return api.RevokeDeviceToken404JSONResponse{NotFoundJSONResponse: notFound("Device Token not found")}, nil
	}
	err := s.auth.RevokeDeviceToken(ctx, id)
	switch {
	case errors.Is(err, auth.ErrNotFound):
		return api.RevokeDeviceToken404JSONResponse{NotFoundJSONResponse: notFound("Device Token not found")}, nil
	case err != nil:
		return nil, err
	}
	return api.RevokeDeviceToken204Response{}, nil
}

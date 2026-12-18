package httpapi

import "github.com/jaycdev/virtual-japan-tutor/apps/server/internal/auth"

var SlowRoutes = slowRoutes

// DeviceRoutes is the production route-to-scope map, for the test that keeps it in
// agreement with the spec.
var DeviceRoutes = deviceRoutes

// WithDeviceRoutes replaces the route-to-scope map, so tests can exercise the scope check
// before any production route opts in.
func WithDeviceRoutes(routes map[string]auth.Scope) Option {
	return func(s *server) { s.deviceRoutes = routes }
}

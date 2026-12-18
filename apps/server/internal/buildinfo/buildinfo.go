// Package buildinfo holds the version this binary was built as. The image build sets it with
// -ldflags "-X .../buildinfo.Version=<version>" (apps/server/Dockerfile); local builds keep "unknown".
package buildinfo

// Version is a release such as 1.2.3 or 1.2.3-rc.1, dev+<short commit> for builds of main, or unknown.
var Version = "unknown"

// DevBase is, for a build of main, the latest final release before it (such as 1.4.0), and
// BuiltAt the commit's time in Unix seconds. Both are empty for a release or a local build. The
// MaruMori Companion's @version is made from them, so each build of main is newer than the last.
var (
	DevBase = ""
	BuiltAt = ""
)

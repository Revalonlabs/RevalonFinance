package loans

import (
	"os"
	"testing"

	"github.com/revalon/api/internal/testdb"
)

// TestMain stops the embedded Postgres cluster after the package tests
// finish so its shared-memory segment doesn't leak across `go test ./...`
// invocations on macOS (default SHMMNI is small).
func TestMain(m *testing.M) {
	code := m.Run()
	testdb.Shutdown()
	os.Exit(code)
}

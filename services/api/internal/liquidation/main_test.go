package liquidation

import (
	"os"
	"testing"

	"github.com/revalon/api/internal/testdb"
)

func TestMain(m *testing.M) {
	code := m.Run()
	testdb.Shutdown()
	os.Exit(code)
}

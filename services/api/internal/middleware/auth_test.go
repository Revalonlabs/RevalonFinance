package middleware

import (
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/lestrrat-go/jwx/v2/jwt"
)

func TestExtractWalletAddresses_IncludesWalletAndLinkedAccounts(t *testing.T) {
	tok := jwt.New()
	_ = tok.Set("wallet", map[string]any{"address": "0x000000000000000000000000000000000000AAAA"})
	_ = tok.Set("linked_accounts", `[
		{"type":"email","address":"person@example.com"},
		{"type":"wallet","address":"0x000000000000000000000000000000000000BBBB"},
		{"type":"smart_wallet","address":"0x000000000000000000000000000000000000CCCC"}
	]`)

	got := extractWalletAddresses(tok)
	want := []string{
		"0x000000000000000000000000000000000000aaaa",
		"0x000000000000000000000000000000000000bbbb",
		"0x000000000000000000000000000000000000cccc",
	}
	if strings.Join(got, ",") != strings.Join(want, ",") {
		t.Fatalf("addresses = %#v, want %#v", got, want)
	}
}

func TestAddressMatches_AcceptsAnyLinkedWallet(t *testing.T) {
	gin.SetMode(gin.TestMode)
	c, _ := gin.CreateTestContext(nil)
	c.Set(ctxAddrKey, "0x000000000000000000000000000000000000aaaa")
	c.Set(ctxWalletsKey, []string{
		"0x000000000000000000000000000000000000aaaa",
		"0x000000000000000000000000000000000000bbbb",
	})

	if !AddressMatches(c, "0x000000000000000000000000000000000000BBBB") {
		t.Fatal("expected second linked wallet to match")
	}
	if AddressMatches(c, "0x000000000000000000000000000000000000cccc") {
		t.Fatal("unexpected match for unlinked wallet")
	}
}

func TestExtractWalletAddresses_AcceptsCamelCaseAndTopLevel(t *testing.T) {
	tok := jwt.New()
	_ = tok.Set("walletAddress", "0x000000000000000000000000000000000000DDDD")
	_ = tok.Set("linkedAccounts", []any{
		map[string]any{"type": "wallet", "address": "0x000000000000000000000000000000000000EEEE"},
	})

	got := extractWalletAddresses(tok)
	if len(got) != 2 {
		t.Fatalf("addresses = %#v, want 2", got)
	}
	if got[0] != "0x000000000000000000000000000000000000dddd" {
		t.Errorf("got[0] = %q, want top-level walletAddress", got[0])
	}
	if got[1] != "0x000000000000000000000000000000000000eeee" {
		t.Errorf("got[1] = %q, want camelCase linkedAccounts wallet", got[1])
	}
}

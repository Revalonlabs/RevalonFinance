package httpapi

import (
	"bytes"
	"encoding/json"
	"math/big"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"

	"github.com/revalon/api/internal/config"
)

func TestDecodeLoanID(t *testing.T) {
	tests := []struct {
		name    string
		input   string
		wantErr bool
		want0   byte
		want31  byte
	}{
		{
			name:    "valid lowercase",
			input:   "0x" + "0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20",
			wantErr: false,
			want0:   0x01,
			want31:  0x20,
		},
		{
			name:    "valid uppercase",
			input:   "0x" + "DEADBEEF00000000000000000000000000000000000000000000000000000000",
			wantErr: false,
			want0:   0xDE,
			want31:  0x00,
		},
		{
			name:    "missing 0x prefix",
			input:   "0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20",
			wantErr: true,
		},
		{
			name:    "too short",
			input:   "0xabcd",
			wantErr: true,
		},
		{
			name:    "too long",
			input:   "0x" + "0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f2000",
			wantErr: true,
		},
		{
			name:    "non-hex",
			input:   "0x" + "01020304zz060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20",
			wantErr: true,
		},
		{
			name:    "empty",
			input:   "",
			wantErr: true,
		},
		{
			name:    "whitespace trimmed",
			input:   "  0x" + "ff00000000000000000000000000000000000000000000000000000000000001" + "  ",
			wantErr: false,
			want0:   0xff,
			want31:  0x01,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := decodeLoanID(tt.input)
			if tt.wantErr {
				if err == nil {
					t.Fatalf("expected error, got %x", got)
				}
				return
			}
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if got[0] != tt.want0 {
				t.Errorf("byte 0 = %#x, want %#x", got[0], tt.want0)
			}
			if got[31] != tt.want31 {
				t.Errorf("byte 31 = %#x, want %#x", got[31], tt.want31)
			}
		})
	}
}

func TestParseAtomicBigInt(t *testing.T) {
	defaultVal := big.NewInt(500_000)

	tests := []struct {
		name    string
		input   string
		want    *big.Int
		wantErr bool
	}{
		{"empty falls back to default", "", defaultVal, false},
		{"whitespace falls back to default", "   ", defaultVal, false},
		{"valid", "1000000", big.NewInt(1_000_000), false},
		{"zero allowed", "0", big.NewInt(0), false},
		{"negative rejected", "-1", nil, true},
		{"malformed rejected", "1.5", nil, true},
		{"malformed rejected (hex)", "0x10", nil, true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := parseAtomicBigInt(tt.input, defaultVal)
			if tt.wantErr {
				if err == nil {
					t.Fatalf("expected error, got %v", got)
				}
				return
			}
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if got.Cmp(tt.want) != 0 {
				t.Errorf("= %s, want %s", got.String(), tt.want.String())
			}
		})
	}
}

// TestTestnetGuard_RejectsMainnet checks the chain-id gate without spinning up
// a full server. We construct a single guard middleware bound to a mainnet
// Cfg and verify it short-circuits with 403.
func TestTestnetGuard_RejectsMainnet(t *testing.T) {
	gin.SetMode(gin.TestMode)

	d := Deps{Cfg: &config.Config{ChainID: 137}, KeeperWallet: nil}
	r := gin.New()
	r.POST("/x", testnetGuard(d), func(c *gin.Context) {
		c.JSON(http.StatusOK, gin.H{"ok": true})
	})

	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/x", bytes.NewReader([]byte(`{}`)))
	r.ServeHTTP(w, req)

	if w.Code != http.StatusForbidden {
		t.Fatalf("expected 403 on mainnet, got %d (body=%s)", w.Code, w.Body.String())
	}
	if got := errCodeFromBody(t, w.Body.Bytes()); got != "testnet_only" {
		t.Errorf("expected code=testnet_only, got %q", got)
	}
}

// TestTestnetGuard_RejectsMissingKeeperWallet checks the wallet gate.
func TestTestnetGuard_RejectsMissingKeeperWallet(t *testing.T) {
	gin.SetMode(gin.TestMode)

	d := Deps{Cfg: &config.Config{ChainID: 80002}, KeeperWallet: nil}
	r := gin.New()
	r.POST("/x", testnetGuard(d), func(c *gin.Context) {
		c.JSON(http.StatusOK, gin.H{"ok": true})
	})

	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/x", bytes.NewReader([]byte(`{}`)))
	r.ServeHTTP(w, req)

	if w.Code != http.StatusServiceUnavailable {
		t.Fatalf("expected 503 with nil wallet, got %d (body=%s)", w.Code, w.Body.String())
	}
	if got := errCodeFromBody(t, w.Body.Bytes()); got != "keeper_wallet_unset" {
		t.Errorf("expected code=keeper_wallet_unset, got %q", got)
	}
}

// errCodeFromBody extracts the `error.code` field from the canonical
// httpx.AbortJSON envelope: `{"error": {"code": "...", "message": "..."}}`.
func errCodeFromBody(t *testing.T, body []byte) string {
	t.Helper()
	var env struct {
		Error struct {
			Code string `json:"code"`
		} `json:"error"`
	}
	if err := json.Unmarshal(body, &env); err != nil {
		t.Fatalf("body not JSON: %v (body=%s)", err, string(body))
	}
	return env.Error.Code
}

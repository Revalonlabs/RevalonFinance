package invites

import (
	"testing"
	"time"
)

func TestBetaTokenRoundTrip(t *testing.T) {
	tok, err := SignBetaToken("test-secret-key", "0xabc0000000000000000000000000000000000001", time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	claims, err := VerifyBetaToken("test-secret-key", tok)
	if err != nil {
		t.Fatal(err)
	}
	if claims.Wallet != "0xabc0000000000000000000000000000000000001" {
		t.Fatalf("wallet: %s", claims.Wallet)
	}
}

func TestBetaTokenRejectsTamper(t *testing.T) {
	tok, err := SignBetaToken("secret", "0xabc0000000000000000000000000000000000001", time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	_, err = VerifyBetaToken("secret", tok+"x")
	if err == nil {
		t.Fatal("expected invalid signature")
	}
}

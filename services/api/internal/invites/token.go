package invites

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"strings"
	"time"
)

// BetaClaims is embedded in the HMAC-signed beta access token returned after redeem.
type BetaClaims struct {
	Wallet string `json:"wallet"`
	Exp    int64  `json:"exp"`
}

// SignBetaToken issues a compact HMAC token for frontend beta gate checks.
func SignBetaToken(secret, wallet string, ttl time.Duration) (string, error) {
	secret = strings.TrimSpace(secret)
	if secret == "" {
		return "", errors.New("invite signing key not configured")
	}
	wallet = strings.ToLower(strings.TrimSpace(wallet))
	if wallet == "" {
		return "", errors.New("empty wallet")
	}
	claims := BetaClaims{
		Wallet: wallet,
		Exp:    time.Now().Add(ttl).Unix(),
	}
	raw, err := json.Marshal(claims)
	if err != nil {
		return "", err
	}
	payload := base64.RawURLEncoding.EncodeToString(raw)
	mac := hmac.New(sha256.New, []byte(secret))
	_, _ = mac.Write([]byte(payload))
	sig := base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
	return payload + "." + sig, nil
}

// VerifyBetaToken validates the HMAC beta token and returns claims.
func VerifyBetaToken(secret, token string) (*BetaClaims, error) {
	secret = strings.TrimSpace(secret)
	if secret == "" {
		return nil, errors.New("invite signing key not configured")
	}
	parts := strings.Split(token, ".")
	if len(parts) != 2 {
		return nil, errors.New("malformed token")
	}
	mac := hmac.New(sha256.New, []byte(secret))
	_, _ = mac.Write([]byte(parts[0]))
	expected := base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
	if !hmac.Equal([]byte(expected), []byte(parts[1])) {
		return nil, errors.New("invalid signature")
	}
	raw, err := base64.RawURLEncoding.DecodeString(parts[0])
	if err != nil {
		return nil, err
	}
	var claims BetaClaims
	if err := json.Unmarshal(raw, &claims); err != nil {
		return nil, err
	}
	if time.Now().Unix() > claims.Exp {
		return nil, errors.New("token expired")
	}
	return &claims, nil
}

package userprofile

import (
	"net/http"
	"strings"
	"unicode/utf8"

	"github.com/revalon/api/pkg/httpx"
)

const displayNameMaxRunes = 64

// NormalizeDisplayName trims and validates a user-supplied display name.
// Returns a non-empty normalised string or an API-safe error.
func NormalizeDisplayName(raw string) (string, *httpx.APIError) {
	s := strings.TrimSpace(raw)
	if s == "" {
		return "", httpx.New(http.StatusBadRequest, "invalid_display_name", "display name is required")
	}
	if strings.ContainsAny(s, "\r\n\t\x00") {
		return "", httpx.New(http.StatusBadRequest, "invalid_display_name", "display name cannot contain line breaks or control characters")
	}
	if utf8.RuneCountInString(s) > displayNameMaxRunes {
		return "", httpx.New(http.StatusBadRequest, "invalid_display_name", "display name must be at most 64 characters")
	}
	return s, nil
}

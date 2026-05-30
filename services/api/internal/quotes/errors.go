package quotes

import (
	"net/http"
	"strings"

	"github.com/revalon/api/pkg/httpx"
)

// MapCreateError turns internal quote validation failures into client-safe API errors.
func MapCreateError(err error) *httpx.APIError {
	if err == nil {
		return httpx.New(http.StatusBadRequest, "quote_failed", "could not create quote with current inputs")
	}
	msg := err.Error()
	switch {
	case strings.Contains(msg, "principal below minLoanPrincipal"):
		return httpx.New(
			http.StatusBadRequest,
			"quote_principal_too_low",
			"loan amount is below the protocol minimum (100 USDC)",
		)
	case strings.Contains(msg, "exceeds borrow base"):
		return httpx.New(
			http.StatusBadRequest,
			"quote_exceeds_borrow_base",
			"loan amount exceeds your borrow base — refresh portfolio and try a lower amount",
		)
	case strings.Contains(msg, "empty allowlisted bundle"):
		return httpx.New(
			http.StatusBadRequest,
			"quote_no_collateral",
			"portfolio snapshot has no allowlisted collateral — mint faucet positions and refresh portfolio",
		)
	case strings.Contains(msg, "policy_version"):
		return httpx.New(
			http.StatusBadRequest,
			"quote_stale_snapshot",
			"portfolio snapshot is stale — refresh portfolio and retry",
		)
	case strings.Contains(msg, "term ") && strings.Contains(msg, "outside"):
		return httpx.New(
			http.StatusBadRequest,
			"quote_invalid_term",
			"loan term is outside the allowed range",
		)
	default:
		return httpx.New(
			http.StatusBadRequest,
			"quote_failed",
			"could not create quote with current inputs",
		)
	}
}

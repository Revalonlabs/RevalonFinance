package quotes

import (
	"errors"
	"net/http"
	"testing"
)

func TestMapCreateError(t *testing.T) {
	t.Parallel()
	cases := []struct {
		err  error
		code string
	}{
		{errors.New("quotes: principal below minLoanPrincipal=100000000"), "quote_principal_too_low"},
		{errors.New("quotes: principal 90000000 exceeds borrow base 85000000"), "quote_exceeds_borrow_base"},
		{errors.New("quotes: empty allowlisted bundle"), "quote_no_collateral"},
		{errors.New("quotes: snapshot policy_version=1 != active=2"), "quote_stale_snapshot"},
		{errors.New("quotes: term 3600s outside [604800..5184000]"), "quote_invalid_term"},
		{errors.New("quotes: sign: boom"), "quote_failed"},
	}
	for _, tc := range cases {
		apiErr := MapCreateError(tc.err)
		if apiErr.Code != tc.code {
			t.Fatalf("MapCreateError(%q).Code = %q, want %q", tc.err, apiErr.Code, tc.code)
		}
		if apiErr.Status != http.StatusBadRequest {
			t.Fatalf("status = %d, want 400", apiErr.Status)
		}
	}
}

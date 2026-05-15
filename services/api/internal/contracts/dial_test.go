package contracts

import (
	"context"
	"fmt"
	"net"
	"testing"
)

func TestIsRetryableRPCError(t *testing.T) {
	t.Parallel()
	cases := []struct {
		err  error
		want bool
	}{
		{nil, false},
		{context.Canceled, false},
		{context.DeadlineExceeded, true},
		{&net.DNSError{IsTimeout: true}, true},
		{fmt.Errorf("Post \"https://x\": net/http: TLS handshake timeout"), true},
		{fmt.Errorf("contracts: chain mismatch want=1 have=2"), false},
	}
	for _, tc := range cases {
		if got := isRetryableRPCError(tc.err); got != tc.want {
			t.Errorf("isRetryableRPCError(%v) = %v, want %v", tc.err, got, tc.want)
		}
	}
}

func TestUniqueRPCURLs(t *testing.T) {
	t.Parallel()
	dup := uniqueRPCURLs(" https://a ", "https://a")
	if len(dup) != 1 || dup[0] != "https://a" {
		t.Fatalf("dedup = %#v", dup)
	}
	two := uniqueRPCURLs(" https://a ", "https://b")
	if len(two) != 2 || two[0] != "https://a" || two[1] != "https://b" {
		t.Fatalf("two urls = %#v", two)
	}
}

package db

import (
	"context"
	"errors"
	"strings"
	"testing"
)

func TestIsRetryableConnectErr(t *testing.T) {
	tests := []struct {
		name string
		err  error
		want bool
	}{
		{name: "nil", err: nil, want: false},
		{name: "neon quota", err: errors.New("compute time quota exceeded"), want: true},
		{name: "connection refused", err: errors.New("connection refused"), want: true},
		{name: "auth failure", err: errors.New("password authentication failed"), want: false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := IsRetryableConnectErr(tt.err); got != tt.want {
				t.Fatalf("IsRetryableConnectErr(%v) = %v, want %v", tt.err, got, tt.want)
			}
		})
	}
}

func TestOpenWithFallback_noURLs(t *testing.T) {
	_, idx, err := OpenWithFallback(context.Background(), nil)
	if err == nil {
		t.Fatal("expected error")
	}
	if idx != -1 {
		t.Fatalf("idx = %d, want -1", idx)
	}
	if !strings.Contains(err.Error(), "no database URLs") {
		t.Fatalf("unexpected error: %v", err)
	}
}

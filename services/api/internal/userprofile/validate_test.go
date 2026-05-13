package userprofile

import (
	"strings"
	"testing"
)

func TestNormalizeDisplayName(t *testing.T) {
	t.Parallel()
	got, err := NormalizeDisplayName("  Alice  ")
	if err != nil || got != "Alice" {
		t.Fatalf("want Alice, nil err; got %q, %v", got, err)
	}
	_, err = NormalizeDisplayName("   ")
	if err == nil {
		t.Fatal("expected error for empty")
	}
	_, err = NormalizeDisplayName("a\nb")
	if err == nil {
		t.Fatal("expected error for newline")
	}
	s65 := strings.Repeat("a", 65)
	_, err = NormalizeDisplayName(s65)
	if err == nil {
		t.Fatal("expected error for too long")
	}
}

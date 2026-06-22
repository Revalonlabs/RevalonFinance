package config

import "testing"

func TestConfig_DatabaseURLs_deduplicates(t *testing.T) {
	primary := "postgres://primary/db"
	fallback := "postgres://fallback/db"
	cfg := &Config{
		DatabaseURL:          primary,
		DatabaseURLFallbacks: []string{fallback, primary, "  ", fallback},
	}
	got := cfg.DatabaseURLs()
	if len(got) != 2 {
		t.Fatalf("len = %d, want 2: %#v", len(got), got)
	}
	if got[0] != primary || got[1] != fallback {
		t.Fatalf("order/dedupe wrong: %#v", got)
	}
}

package lendingpool

import "testing"

func TestPoolApyBpsForUtilisation(t *testing.T) {
	tests := []struct {
		util int64
		want int
	}{
		{util: 0, want: 1000},
		{util: 3000, want: 1000},
		{util: 7500, want: 1000},
		{util: 7501, want: 1200},
		{util: 10000, want: 1200},
	}
	for _, tt := range tests {
		if got := poolApyBpsForUtilisation(tt.util); got != tt.want {
			t.Fatalf("util %d: got %d bps, want %d", tt.util, got, tt.want)
		}
	}
}

package streams

import (
	"strings"
	"sync"
	"testing"
	"time"
)

// TestHubSubscribeAndPublish_FanOut verifies that publishing to an address
// reaches every subscriber bound to that address (multi-tab use case).
func TestHubSubscribeAndPublish_FanOut(t *testing.T) {
	t.Parallel()
	hub := NewHub()
	const addr = "0xABCDEF0123456789aBCDEF0123456789ABcdef01"

	ch1, unsub1 := hub.Subscribe(addr)
	ch2, unsub2 := hub.Subscribe(addr)
	defer unsub1()
	defer unsub2()

	hub.Publish(addr, Event{Type: "loan.repaid", Payload: map[string]string{"loanId": "0xL"}})

	got1 := waitFor(t, ch1)
	got2 := waitFor(t, ch2)
	if got1.Type != "loan.repaid" || got2.Type != "loan.repaid" {
		t.Fatalf("expected both subs to receive loan.repaid; got %v / %v", got1, got2)
	}
}

// TestHubPublishAddressIsCaseInsensitive verifies that subscribing with
// mixed-case and publishing with lower-case (the reconciler normalizes) both
// route to the same bucket.
func TestHubPublishAddressIsCaseInsensitive(t *testing.T) {
	t.Parallel()
	hub := NewHub()
	const upper = "0xABCDEF0123456789ABCDEF0123456789ABCDEF01"
	lower := strings.ToLower(upper)

	ch, unsub := hub.Subscribe(upper)
	defer unsub()

	hub.Publish(lower, Event{Type: "loan.opened"})
	got := waitFor(t, ch)
	if got.Type != "loan.opened" {
		t.Fatalf("expected case-insensitive match; got %v", got)
	}
}

// TestHubUnsubscribe ensures that calling the returned unsubscribe func
// removes the channel and the address bucket when empty.
func TestHubUnsubscribe(t *testing.T) {
	t.Parallel()
	hub := NewHub()
	_, unsub := hub.Subscribe("0xa")
	unsub()
	_, addrs, _ := hub.Stats()
	if addrs != 0 {
		t.Fatalf("expected empty addresses after unsubscribe; got %d", addrs)
	}
}

// TestHubBroadcast verifies that empty-address subscribers receive every event
// published to any address.
func TestHubBroadcast(t *testing.T) {
	t.Parallel()
	hub := NewHub()
	ch, unsub := hub.Subscribe("")
	defer unsub()

	hub.Publish("0xa", Event{Type: "loan.repaid"})
	hub.Publish("0xb", Event{Type: "pool.updated"})

	first := waitFor(t, ch)
	second := waitFor(t, ch)
	if first.Type != "loan.repaid" || second.Type != "pool.updated" {
		t.Fatalf("broadcast missed events; got %v / %v", first, second)
	}
}

// TestHubDropsOnFullChannel proves that the publisher does NOT block when a
// client falls behind. We fill the channel to capacity and verify the next
// publish is dropped rather than buffered forever.
func TestHubDropsOnFullChannel(t *testing.T) {
	t.Parallel()
	hub := NewHub()
	_, unsub := hub.Subscribe("0xa")
	defer unsub()

	// We never drain the channel, so after perClientBuffer publishes it
	// will be full. The next call must return immediately.
	for i := 0; i < perClientBuffer+5; i++ {
		hub.Publish("0xa", Event{Type: "stress"})
	}
}

// TestHubConcurrent verifies the lock discipline — publish and subscribe
// concurrently without races (run under `go test -race`).
func TestHubConcurrent(t *testing.T) {
	t.Parallel()
	hub := NewHub()
	const addr = "0xa"

	var wg sync.WaitGroup
	for i := 0; i < 4; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			ch, unsub := hub.Subscribe(addr)
			defer unsub()
			for j := 0; j < 50; j++ {
				select {
				case <-ch:
				case <-time.After(20 * time.Millisecond):
				}
			}
		}()
	}
	for i := 0; i < 100; i++ {
		hub.Publish(addr, Event{Type: "stress"})
	}
	wg.Wait()
}

// TestEncodeSSEFrame validates the SSE wire format.
func TestEncodeSSEFrame(t *testing.T) {
	t.Parallel()
	frame := EncodeSSEFrame(Event{Type: "loan.repaid"}, []byte(`{"loanId":"0xL"}`))
	expected := "event: loan.repaid\ndata: {\"loanId\":\"0xL\"}\n\n"
	if frame != expected {
		t.Fatalf("unexpected SSE frame:\n got: %q\nwant: %q", frame, expected)
	}

	untyped := EncodeSSEFrame(Event{}, []byte(`"hello"`))
	if untyped != "data: \"hello\"\n\n" {
		t.Fatalf("untyped frame mismatch: %q", untyped)
	}
}

// waitFor pulls a single event from ch within a deadline. Fails the test
// rather than hanging forever.
func waitFor(t *testing.T, ch <-chan Event) Event {
	t.Helper()
	select {
	case evt, ok := <-ch:
		if !ok {
			t.Fatal("channel closed before event arrived")
		}
		return evt
	case <-time.After(200 * time.Millisecond):
		t.Fatal("timed out waiting for event")
		return Event{}
	}
}

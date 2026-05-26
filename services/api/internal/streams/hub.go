// Package streams implements the server-sent-events fan-out used by the
// RealtimeProvider on the frontend. The Hub is a thin in-memory pub/sub:
//
//   - clients connect via /api/v1/streams/loans?address=0x…&token=<jwt>
//   - the reconciler / lending pool service / drift monitor call Hub.Publish
//     after a state change is persisted
//   - the Hub fans the event out to the matching address subscribers
//
// Critically, this is best-effort. If the channel is full (slow client) we
// drop. The reconciler still owns canonical truth in the DB; SSE is a
// latency optimisation. Frontend reconciles via viem chain watchers and
// periodic TanStack Query background refetches.
//
// Spec reference: §4 RealtimeProvider — backend half.
package streams

import (
	"fmt"
	"strings"
	"sync"
)

// Event is the wire format pushed to clients. JSON-encoded by the handler.
type Event struct {
	// Type drives the EventSource event listener on the client.
	// Examples: "loan.opened", "loan.repaid", "loan.overdue",
	// "loan.liquidation_pending", "loan.closed_liquidated", "pool.updated",
	// "drift.alert", "tx.confirmed".
	Type    string `json:"type"`
	Payload any    `json:"payload,omitempty"`
}

const (
	// perClientBuffer caps the channel depth per subscriber. A slow client
	// will start dropping events instead of slowing the publisher.
	perClientBuffer = 32
)

// Hub fans events out to address-scoped subscribers.
//
// A Hub instance is safe for concurrent use.
type Hub struct {
	mu sync.RWMutex
	// clients maps lowercase address → set of active subscriber channels.
	// A single user (address) can have multiple tabs open; each tab gets
	// its own channel and receives every event.
	clients map[string]map[chan Event]struct{}
	// broadcast subscribers receive every published event regardless of
	// the address argument. Used for global panels (admin dashboards).
	broadcast map[chan Event]struct{}
}

// NewHub returns a fresh, empty Hub.
func NewHub() *Hub {
	return &Hub{
		clients:   make(map[string]map[chan Event]struct{}),
		broadcast: make(map[chan Event]struct{}),
	}
}

// Subscribe registers a new subscriber channel for `address`. Returns the
// channel + an unsubscribe func. The caller MUST call unsubscribe when the
// connection closes so the Hub doesn't leak goroutines / channels.
//
// Pass address = "" to subscribe to the global broadcast (admin streams).
func (h *Hub) Subscribe(address string) (<-chan Event, func()) {
	ch := make(chan Event, perClientBuffer)
	h.mu.Lock()
	if address == "" {
		h.broadcast[ch] = struct{}{}
	} else {
		key := strings.ToLower(strings.TrimSpace(address))
		set, ok := h.clients[key]
		if !ok {
			set = make(map[chan Event]struct{})
			h.clients[key] = set
		}
		set[ch] = struct{}{}
	}
	h.mu.Unlock()
	return ch, func() {
		h.mu.Lock()
		if address == "" {
			delete(h.broadcast, ch)
		} else {
			key := strings.ToLower(strings.TrimSpace(address))
			if set, ok := h.clients[key]; ok {
				delete(set, ch)
				if len(set) == 0 {
					delete(h.clients, key)
				}
			}
		}
		h.mu.Unlock()
		// Best-effort close — Subscribers may still hold the ref but
		// since we close inside the lock-after-delete, no further
		// Publish can target this channel. A blocked receiver will
		// observe the close and exit.
		close(ch)
	}
}

// Publish fans `evt` to every subscriber bound to `address`, plus every
// global broadcast subscriber. Non-blocking — a slow client drops the event.
//
// Pass address = "" to publish only to broadcast subscribers (still also
// hits a no-op fan-out for the address map).
func (h *Hub) Publish(address string, evt Event) {
	key := strings.ToLower(strings.TrimSpace(address))
	h.mu.RLock()
	defer h.mu.RUnlock()

	if key != "" {
		for ch := range h.clients[key] {
			select {
			case ch <- evt:
			default:
				// channel full — client will reconcile via viem
				// chain watcher / next TanStack background refetch.
			}
		}
	}
	for ch := range h.broadcast {
		select {
		case ch <- evt:
		default:
		}
	}
}

// PublishMany delivers the same event to many addresses at once. Used by
// pool.updated which affects every active lender.
func (h *Hub) PublishMany(addresses []string, evt Event) {
	for _, a := range addresses {
		h.Publish(a, evt)
	}
}

// PublishAll delivers the event to every connected client across every
// address. Used for global events like policy version changes or system
// mode transitions.
func (h *Hub) PublishAll(evt Event) {
	h.mu.RLock()
	defer h.mu.RUnlock()
	for _, set := range h.clients {
		for ch := range set {
			select {
			case ch <- evt:
			default:
			}
		}
	}
	for ch := range h.broadcast {
		select {
		case ch <- evt:
		default:
		}
	}
}

// Stats returns a snapshot of subscriber counts. Used by /healthz.
func (h *Hub) Stats() (totalSubscribers, totalAddresses, broadcastSubs int) {
	h.mu.RLock()
	defer h.mu.RUnlock()
	for _, set := range h.clients {
		totalSubscribers += len(set)
	}
	totalAddresses = len(h.clients)
	broadcastSubs = len(h.broadcast)
	return
}

// EncodeSSEFrame serialises a single SSE frame (type + JSON body). Exposed
// for the handler package so tests can verify the wire format.
func EncodeSSEFrame(evt Event, data []byte) string {
	if evt.Type == "" {
		return fmt.Sprintf("data: %s\n\n", data)
	}
	return fmt.Sprintf("event: %s\ndata: %s\n\n", evt.Type, data)
}

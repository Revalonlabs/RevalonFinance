package contracts

import (
	"context"
	"encoding/hex"
	"encoding/json"
	"io"
	"math/big"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/ethereum/go-ethereum/accounts/abi"
	"github.com/ethereum/go-ethereum/common"
)

// ─────── nil-safety on the new view helpers ───────
//
// Every helper added in this PR (ERC20BalanceOf / ERC20Allowance / CTFPayout*
// / LoanManagerGracePeriod) must return zero (and no error) when the
// underlying client is nil. The API relies on that to keep the repay-preview
// endpoint working in CI / unit tests with no chain dial.

func TestNewViewHelpers_NilSafe(t *testing.T) {
	t.Parallel()
	var c *Client
	ctx := context.Background()

	if got, err := c.ERC20BalanceOf(ctx, common.Address{}, common.Address{}); err != nil || got.Sign() != 0 {
		t.Errorf("ERC20BalanceOf nil = %v %v", got, err)
	}
	if got, err := c.ERC20Allowance(ctx, common.Address{}, common.Address{}, common.Address{}); err != nil || got.Sign() != 0 {
		t.Errorf("ERC20Allowance nil = %v %v", got, err)
	}
	if got, err := c.CTFPayoutDenominator(ctx, [32]byte{}); err != nil || got.Sign() != 0 {
		t.Errorf("CTFPayoutDenominator nil = %v %v", got, err)
	}
	if got, err := c.CTFPayoutNumerator(ctx, [32]byte{}, big.NewInt(0)); err != nil || got.Sign() != 0 {
		t.Errorf("CTFPayoutNumerator nil = %v %v", got, err)
	}
	if got, err := c.LoanManagerGracePeriod(ctx); err != nil || got.Sign() != 0 {
		t.Errorf("LoanManagerGracePeriod nil = %v %v", got, err)
	}
}

// A Client whose embedded ethclient is nil but the wrapper exists. The
// helpers must still short-circuit cleanly.
func TestNewViewHelpers_EmbeddedEthClientNil(t *testing.T) {
	t.Parallel()
	c := &Client{Client: nil}
	ctx := context.Background()
	if got, _ := c.ERC20BalanceOf(ctx, common.Address{}, common.Address{}); got.Sign() != 0 {
		t.Errorf("ERC20BalanceOf nil-eth = %v", got)
	}
	if got, _ := c.ERC20Allowance(ctx, common.Address{}, common.Address{}, common.Address{}); got.Sign() != 0 {
		t.Errorf("ERC20Allowance nil-eth = %v", got)
	}
	if got, _ := c.CTFPayoutDenominator(ctx, [32]byte{}); got.Sign() != 0 {
		t.Errorf("denom nil-eth = %v", got)
	}
	if got, _ := c.CTFPayoutNumerator(ctx, [32]byte{}, big.NewInt(0)); got.Sign() != 0 {
		t.Errorf("num nil-eth = %v", got)
	}
	if got, _ := c.LoanManagerGracePeriod(ctx); got.Sign() != 0 {
		t.Errorf("grace nil-eth = %v", got)
	}
}

// A Client whose ethclient.Client is set but the relevant address is the
// zero-address must also return zero without making any RPC calls.
func TestNewViewHelpers_ZeroAddrShortCircuits(t *testing.T) {
	t.Parallel()
	c := &Client{}
	ctx := context.Background()
	if got, _ := c.ERC20BalanceOf(ctx, common.Address{}, common.Address{}); got.Sign() != 0 {
		t.Errorf("zero-addr ERC20 != 0")
	}
	if got, _ := c.ERC20Allowance(ctx, common.Address{}, common.Address{}, common.Address{}); got.Sign() != 0 {
		t.Errorf("zero-addr allowance != 0")
	}
	if got, _ := c.CTFPayoutDenominator(ctx, [32]byte{}); got.Sign() != 0 {
		t.Errorf("zero CTF denom != 0")
	}
	if got, _ := c.CTFPayoutNumerator(ctx, [32]byte{}, big.NewInt(0)); got.Sign() != 0 {
		t.Errorf("zero CTF num != 0")
	}
	if got, _ := c.LoanManagerGracePeriod(ctx); got.Sign() != 0 {
		t.Errorf("zero LM grace != 0")
	}
}

// ─────── end-to-end via stubbed JSON-RPC server ───────

type rpcRequest struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id"`
	Method  string          `json:"method"`
	Params  []any           `json:"params"`
}

type rpcResponse struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id"`
	Result  any             `json:"result,omitempty"`
	Error   any             `json:"error,omitempty"`
}

// stubRPC is a minimal JSON-RPC server suitable for go-ethereum's HTTP
// transport. Tests register a handler per method; unknown methods return
// `0x` (empty result) so eth_call decoders short-circuit gracefully.
type stubRPC struct {
	mu       sync.Mutex
	handlers map[string]func(req rpcRequest) any
	calls    []string
}

func newStubRPC() *stubRPC {
	return &stubRPC{handlers: map[string]func(req rpcRequest) any{}}
}

func (s *stubRPC) on(method string, fn func(req rpcRequest) any) *stubRPC {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.handlers[method] = fn
	return s
}

func (s *stubRPC) server(t *testing.T) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		var req rpcRequest
		// the request can be a single object or a batch. We only need single
		// for our tests; ethclient does single calls for these helpers.
		if err := json.Unmarshal(body, &req); err != nil {
			http.Error(w, "bad json", http.StatusBadRequest)
			return
		}
		s.mu.Lock()
		s.calls = append(s.calls, req.Method)
		fn, ok := s.handlers[req.Method]
		s.mu.Unlock()
		var result any
		if ok {
			result = fn(req)
		} else {
			result = "0x"
		}
		resp := rpcResponse{JSONRPC: "2.0", ID: req.ID, Result: result}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(resp)
	}))
	t.Cleanup(srv.Close)
	return srv
}

// encodeUint256 returns a hex-encoded ABI-style uint256 value.
func encodeUint256(t *testing.T, n *big.Int) string {
	t.Helper()
	u256, _ := abi.NewType("uint256", "", nil)
	args := abi.Arguments{{Type: u256}}
	packed, err := args.Pack(n)
	if err != nil {
		t.Fatalf("pack: %v", err)
	}
	return "0x" + hex.EncodeToString(packed)
}

func dialStub(t *testing.T, srv *httptest.Server) *Client {
	t.Helper()
	c, err := Dial(context.Background(), srv.URL, 80002, Addresses{
		CTF:                 "0x0000000000000000000000000000000000000001",
		SettlementAsset:     "0x0000000000000000000000000000000000000002",
		Vault:               "0x0000000000000000000000000000000000000003",
		PolicyRegistry:      "0x0000000000000000000000000000000000000004",
		LoanManager:         "0x0000000000000000000000000000000000000005",
		LiquidationExecutor: "0x0000000000000000000000000000000000000006",
		LendingPool:         "0x0000000000000000000000000000000000000007",
	})
	if err != nil {
		t.Fatalf("Dial: %v", err)
	}
	t.Cleanup(c.Close)
	return c
}

func TestERC20BalanceOf_HitsRPC(t *testing.T) {
	stub := newStubRPC().
		on("eth_chainId", func(rpcRequest) any { return "0x13882" }). // 80002
		on("eth_call", func(req rpcRequest) any {
			// First param is the call object; the second is the block tag.
			return encodeUint256(t, big.NewInt(123_456_789))
		})
	srv := stub.server(t)
	c := dialStub(t, srv)

	token := common.HexToAddress("0xAAA")
	owner := common.HexToAddress("0xBBB")
	got, err := c.ERC20BalanceOf(context.Background(), token, owner)
	if err != nil {
		t.Fatalf("ERC20BalanceOf: %v", err)
	}
	if got.Int64() != 123_456_789 {
		t.Errorf("balance = %s", got)
	}
}

func TestERC20Allowance_HitsRPC(t *testing.T) {
	stub := newStubRPC().
		on("eth_chainId", func(rpcRequest) any { return "0x13882" }).
		on("eth_call", func(req rpcRequest) any {
			return encodeUint256(t, big.NewInt(987))
		})
	srv := stub.server(t)
	c := dialStub(t, srv)
	got, err := c.ERC20Allowance(context.Background(),
		common.HexToAddress("0xAAA"), common.HexToAddress("0xBBB"), common.HexToAddress("0xCCC"))
	if err != nil {
		t.Fatalf("ERC20Allowance: %v", err)
	}
	if got.Int64() != 987 {
		t.Errorf("allowance = %s", got)
	}
}

func TestCTFPayoutDenominator_AndNumerator(t *testing.T) {
	// Return 0 first (unresolved), then 1, then 0/1 for numerators.
	var calls int
	stub := newStubRPC().
		on("eth_chainId", func(rpcRequest) any { return "0x13882" }).
		on("eth_call", func(req rpcRequest) any {
			calls++
			switch calls {
			case 1:
				return encodeUint256(t, big.NewInt(0))
			case 2:
				return encodeUint256(t, big.NewInt(1))
			default:
				return encodeUint256(t, big.NewInt(99))
			}
		})
	srv := stub.server(t)
	c := dialStub(t, srv)

	var cond [32]byte
	cond[0] = 0xAA
	denom, err := c.CTFPayoutDenominator(context.Background(), cond)
	if err != nil {
		t.Fatalf("CTFPayoutDenominator: %v", err)
	}
	if denom.Sign() != 0 {
		t.Errorf("expected 0 unresolved; got %s", denom)
	}
	denom2, _ := c.CTFPayoutDenominator(context.Background(), cond)
	if denom2.Sign() == 0 {
		t.Errorf("expected non-zero after resolve")
	}
	num, err := c.CTFPayoutNumerator(context.Background(), cond, big.NewInt(1))
	if err != nil {
		t.Fatalf("CTFPayoutNumerator: %v", err)
	}
	if num.Int64() != 99 {
		t.Errorf("numerator = %s", num)
	}
}

func TestLoanManagerGracePeriod_HitsRPC(t *testing.T) {
	stub := newStubRPC().
		on("eth_chainId", func(rpcRequest) any { return "0x13882" }).
		on("eth_call", func(req rpcRequest) any {
			return encodeUint256(t, big.NewInt(172_800))
		})
	srv := stub.server(t)
	c := dialStub(t, srv)
	got, err := c.LoanManagerGracePeriod(context.Background())
	if err != nil {
		t.Fatalf("LoanManagerGracePeriod: %v", err)
	}
	if got.Int64() != 172_800 {
		t.Errorf("grace = %s", got)
	}
}

// ─────── RPC error propagation ───────

func TestERC20BalanceOf_PropagatesRPCError(t *testing.T) {
	stub := newStubRPC().
		on("eth_chainId", func(rpcRequest) any { return "0x13882" }).
		on("eth_call", func(req rpcRequest) any { return "0x" }) // empty output → unpack error
	srv := stub.server(t)
	c := dialStub(t, srv)
	if _, err := c.ERC20BalanceOf(context.Background(),
		common.HexToAddress("0xAAA"), common.HexToAddress("0xBBB")); err == nil {
		t.Errorf("expected unpack error on empty output")
	}
}

// All view helpers wrap CallView errors in their own fmt.Errorf — verify
// each propagates a non-nil error so the wrap branch is exercised.
func TestNewViewHelpers_PropagateRPCErrors(t *testing.T) {
	stub := newStubRPC().
		on("eth_chainId", func(rpcRequest) any { return "0x13882" }).
		on("eth_call", func(rpcRequest) any { return "0x" }) // unpack-error trigger
	c := dialStub(t, stub.server(t))
	ctx := context.Background()
	if _, err := c.ERC20Allowance(ctx, common.HexToAddress("0xA"), common.HexToAddress("0xB"), common.HexToAddress("0xC")); err == nil {
		t.Errorf("ERC20Allowance expected err")
	}
	if _, err := c.CTFPayoutDenominator(ctx, [32]byte{0xAA}); err == nil {
		t.Errorf("CTFPayoutDenominator expected err")
	}
	if _, err := c.CTFPayoutNumerator(ctx, [32]byte{0xAA}, big.NewInt(0)); err == nil {
		t.Errorf("CTFPayoutNumerator expected err")
	}
	if _, err := c.LoanManagerGracePeriod(ctx); err == nil {
		t.Errorf("LoanManagerGracePeriod expected err")
	}
}

// ─────── CallView ───────

func TestCallView_HappyAndPackErrors(t *testing.T) {
	stub := newStubRPC().
		on("eth_chainId", func(rpcRequest) any { return "0x13882" }).
		on("eth_call", func(req rpcRequest) any { return encodeUint256(t, big.NewInt(7)) })
	srv := stub.server(t)
	c := dialStub(t, srv)
	out, err := c.CallView(context.Background(), ERC20ABI, common.HexToAddress("0xAAA"), "balanceOf",
		common.HexToAddress("0xBBB"))
	if err != nil {
		t.Fatalf("CallView: %v", err)
	}
	if got := out[0].(*big.Int); got.Int64() != 7 {
		t.Errorf("CallView decode = %s", got)
	}

	// Pack error: wrong arg count.
	if _, err := c.CallView(context.Background(), ERC20ABI, common.HexToAddress("0xAAA"), "balanceOf"); err == nil {
		t.Errorf("expected pack error")
	}
}

// ─────── Dial errors ───────

func TestDial_RejectsEmptyURL(t *testing.T) {
	if _, err := dialOnce(context.Background(), "", 0, Addresses{}); err == nil {
		t.Errorf("expected empty URL error")
	}
	if !strings.Contains(mustDialErr(t, "", 0).Error(), "empty rpcURL") {
		t.Errorf("expected empty rpc URL message")
	}
}

func TestDial_ChainMismatch(t *testing.T) {
	stub := newStubRPC().on("eth_chainId", func(rpcRequest) any { return "0x1" })
	srv := stub.server(t)
	if _, err := Dial(context.Background(), srv.URL, 80002, Addresses{}); err == nil {
		t.Errorf("expected chain mismatch")
	} else if !strings.Contains(err.Error(), "chain mismatch") {
		t.Errorf("expected chain-mismatch msg; got %v", err)
	}
}

func mustDialErr(t *testing.T, url string, chain int64) error {
	_, err := dialOnce(context.Background(), url, chain, Addresses{})
	if err == nil {
		t.Fatalf("expected error")
	}
	return err
}

func TestRedactRPCURL(t *testing.T) {
	t.Parallel()
	if got := redactRPCURL("https://eth.example.com:443/api"); got != "eth.example.com:443" {
		t.Errorf("redactRPCURL = %q", got)
	}
	if got := redactRPCURL("not-a-url"); got != "rpc" {
		t.Errorf("redactRPCURL fallback = %q", got)
	}
	if got := redactRPCURL(""); got != "rpc" {
		t.Errorf("redactRPCURL empty = %q", got)
	}
}

func TestDialWithFallback_AllFail(t *testing.T) {
	_, err := DialWithFallback(context.Background(), "http://127.0.0.1:1", "", 80002, Addresses{})
	if err == nil {
		t.Errorf("expected dial error against unreachable URL")
	}
}

func TestDialWithFallback_NoURLs(t *testing.T) {
	if _, err := DialWithFallback(context.Background(), "", "", 80002, Addresses{}); err == nil {
		t.Errorf("expected error with no URLs")
	}
}

// ─── Pre-existing view helpers ───────────────────────────────────
//
// These existed before the repay/liquidation work and were untested in CI.
// Stubbed RPC tests give us deterministic coverage of their happy and error
// paths so the same RPC plumbing covers every helper.

func TestBalanceOfCTF_HitsRPC(t *testing.T) {
	stub := newStubRPC().
		on("eth_chainId", func(rpcRequest) any { return "0x13882" }).
		on("eth_call", func(rpcRequest) any { return encodeUint256(t, big.NewInt(42)) })
	c := dialStub(t, stub.server(t))
	got, err := c.BalanceOfCTF(context.Background(), common.HexToAddress("0xA"), big.NewInt(1))
	if err != nil || got.Int64() != 42 {
		t.Fatalf("BalanceOfCTF got=%s err=%v", got, err)
	}
}

func TestBalanceOfCTF_PropagatesError(t *testing.T) {
	stub := newStubRPC().
		on("eth_chainId", func(rpcRequest) any { return "0x13882" }).
		on("eth_call", func(rpcRequest) any { return "0x" })
	c := dialStub(t, stub.server(t))
	if _, err := c.BalanceOfCTF(context.Background(), common.HexToAddress("0xA"), big.NewInt(1)); err == nil {
		t.Errorf("expected unpack error")
	}
}

func TestPoolBalanceOf_HitsRPC(t *testing.T) {
	stub := newStubRPC().
		on("eth_chainId", func(rpcRequest) any { return "0x13882" }).
		on("eth_call", func(rpcRequest) any { return encodeUint256(t, big.NewInt(123)) })
	c := dialStub(t, stub.server(t))
	got, err := c.PoolBalanceOf(context.Background(), common.HexToAddress("0xA"))
	if err != nil || got.Int64() != 123 {
		t.Fatalf("PoolBalanceOf got=%s err=%v", got, err)
	}
}

func TestPoolBalanceOf_PropagatesError(t *testing.T) {
	stub := newStubRPC().
		on("eth_chainId", func(rpcRequest) any { return "0x13882" }).
		on("eth_call", func(rpcRequest) any { return "0x" })
	c := dialStub(t, stub.server(t))
	if _, err := c.PoolBalanceOf(context.Background(), common.HexToAddress("0xA")); err == nil {
		t.Errorf("expected unpack error")
	}
}

func TestFetchPoolState_HitsAllViews(t *testing.T) {
	stub := newStubRPC().
		on("eth_chainId", func(rpcRequest) any { return "0x13882" }).
		on("eth_call", func(rpcRequest) any { return encodeUint256(t, big.NewInt(7)) })
	c := dialStub(t, stub.server(t))
	ps, err := c.FetchPoolState(context.Background())
	if err != nil {
		t.Fatalf("FetchPoolState: %v", err)
	}
	if ps.TotalLenderAssets.Int64() != 7 || ps.ExchangeRate.Int64() != 7 {
		t.Errorf("unexpected pool state %+v", ps)
	}
}

func TestFetchPoolState_PropagatesError(t *testing.T) {
	stub := newStubRPC().
		on("eth_chainId", func(rpcRequest) any { return "0x13882" }).
		on("eth_call", func(rpcRequest) any { return "0x" })
	c := dialStub(t, stub.server(t))
	if _, err := c.FetchPoolState(context.Background()); err == nil {
		t.Errorf("expected error from unpacking zero output")
	}
}

// BatchBalanceOfCTF returns []uint256. We encode a one-element slice.
func TestBatchBalanceOfCTF_HitsRPC(t *testing.T) {
	u256Slice, _ := abi.NewType("uint256[]", "", nil)
	args := abi.Arguments{{Type: u256Slice}}
	encoded, err := args.Pack([]*big.Int{big.NewInt(99)})
	if err != nil {
		t.Fatalf("pack: %v", err)
	}
	stub := newStubRPC().
		on("eth_chainId", func(rpcRequest) any { return "0x13882" }).
		on("eth_call", func(rpcRequest) any { return "0x" + hex.EncodeToString(encoded) })
	c := dialStub(t, stub.server(t))
	got, err := c.BatchBalanceOfCTF(context.Background(),
		[]common.Address{common.HexToAddress("0xA")}, []*big.Int{big.NewInt(1)})
	if err != nil {
		t.Fatalf("BatchBalanceOfCTF: %v", err)
	}
	if len(got) != 1 || got[0].Int64() != 99 {
		t.Errorf("BatchBalanceOfCTF = %v", got)
	}
}

func TestBatchBalanceOfCTF_PropagatesError(t *testing.T) {
	stub := newStubRPC().
		on("eth_chainId", func(rpcRequest) any { return "0x13882" }).
		on("eth_call", func(rpcRequest) any { return "0x" })
	c := dialStub(t, stub.server(t))
	if _, err := c.BatchBalanceOfCTF(context.Background(),
		[]common.Address{common.HexToAddress("0xA")}, []*big.Int{big.NewInt(1)}); err == nil {
		t.Errorf("expected unpack error")
	}
}

// FetchPolicy: each view is a separate eth_call; encode based on call order.
// The order in the source is: mode (uint8), policySigner (address), version
// (uint64), then a bunch of uint16, two *big.Int, more uint16/64, etc.
func TestFetchPolicy_HappyPath(t *testing.T) {
	u8, _ := abi.NewType("uint8", "", nil)
	u16, _ := abi.NewType("uint16", "", nil)
	u64, _ := abi.NewType("uint64", "", nil)
	u256, _ := abi.NewType("uint256", "", nil)
	addr, _ := abi.NewType("address", "", nil)

	pack := func(typ abi.Type, val any) string {
		args := abi.Arguments{{Type: typ}}
		out, err := args.Pack(val)
		if err != nil {
			t.Fatalf("pack: %v", err)
		}
		return "0x" + hex.EncodeToString(out)
	}

	// Sequence matches FetchPolicy's calls slice.
	responses := []string{
		pack(u8, uint8(1)),
		pack(addr, common.HexToAddress("0xABC")),
		pack(u64, uint64(7)),
		pack(u16, uint16(8500)),
		pack(u16, uint16(7500)),
		pack(u16, uint16(7000)),
		pack(u16, uint16(6000)),
		pack(u256, big.NewInt(1_000_000)),
		pack(u256, big.NewInt(10_000_000)),
		pack(u256, big.NewInt(100)),
		pack(u64, uint64(120)),
		pack(u64, uint64(86_400)),
		pack(u64, uint64(2_592_000)),
		pack(u256, big.NewInt(2000)),
		pack(u16, uint16(50)),
	}
	var idx int
	stub := newStubRPC().
		on("eth_chainId", func(rpcRequest) any { return "0x13882" }).
		on("eth_call", func(rpcRequest) any {
			if idx >= len(responses) {
				return "0x"
			}
			r := responses[idx]
			idx++
			return r
		})
	c := dialStub(t, stub.server(t))
	pc, err := c.FetchPolicy(context.Background())
	if err != nil {
		t.Fatalf("FetchPolicy: %v", err)
	}
	if pc.Mode != 1 || pc.PolicyVersion != 7 || pc.LtvFloorBps != 8500 {
		t.Errorf("unexpected policy %+v", pc)
	}
	if pc.MinLoanPrincipal == nil || pc.MinLoanPrincipal.Int64() != 100 {
		t.Errorf("MinLoanPrincipal = %v", pc.MinLoanPrincipal)
	}
}

func TestFetchPolicy_PropagatesError(t *testing.T) {
	stub := newStubRPC().
		on("eth_chainId", func(rpcRequest) any { return "0x13882" }).
		on("eth_call", func(rpcRequest) any { return "0x" })
	c := dialStub(t, stub.server(t))
	if _, err := c.FetchPolicy(context.Background()); err == nil {
		t.Errorf("expected error from unpacking")
	}
}

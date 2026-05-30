package faucet

import (
	"context"
	"errors"
	"math/big"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	"github.com/ethereum/go-ethereum/common"
	"github.com/redis/go-redis/v9"
	"go.uber.org/zap"

	"github.com/revalon/api/internal/markets"
)

// ─── Test fakes ────────────────────────────────────────────────────────

type fakeRepo struct {
	mu        sync.Mutex
	rows      []*ClaimRow
	insertErr error
}

func (f *fakeRepo) LastByWallet(_ context.Context, addr string) (*ClaimRow, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	for i := len(f.rows) - 1; i >= 0; i-- {
		if strings.EqualFold(f.rows[i].WalletAddress, addr) && f.rows[i].Success {
			return f.rows[i], nil
		}
	}
	return nil, nil
}

func (f *fakeRepo) Insert(_ context.Context, p InsertParams) (int64, error) {
	if f.insertErr != nil {
		return 0, f.insertErr
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	row := &ClaimRow{
		ID:            int64(len(f.rows) + 1),
		WalletAddress: p.Wallet,
		IPAddress:     p.IP,
		PusdAtomic:    p.PusdAtomic,
		UsdcAtomic:    p.UsdcAtomic,
		PolWei:        p.PolWei,
		MarketsMinted: p.MarketsMinted,
		TxHashes:      p.TxHashes,
		Success:       p.Success,
		ErrorMessage:  p.ErrorMessage,
		ClaimedAt:     time.Now().UTC(),
	}
	f.rows = append(f.rows, row)
	return row.ID, nil
}

func (f *fakeRepo) CountAllSuccessful(_ context.Context) (int64, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	var n int64
	for _, r := range f.rows {
		if r.Success {
			n++
		}
	}
	return n, nil
}

func (f *fakeRepo) CountUniqueWallets(_ context.Context) (int64, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	seen := map[string]bool{}
	for _, r := range f.rows {
		if r.Success {
			seen[strings.ToLower(r.WalletAddress)] = true
		}
	}
	return int64(len(seen)), nil
}

type fakeMarkets struct{ items []*markets.Market }

func (f *fakeMarkets) ListActive(_ context.Context, _ string) ([]*markets.Market, error) {
	return f.items, nil
}

type fakeWallet struct {
	mu              sync.Mutex
	mintCalls       []mintCall
	nativeCalls     []nativeCall
	deployerBalance *big.Int
	userBalances    map[common.Address]*big.Int
	pusdBalances    map[common.Address]*big.Int
	usdcBalances    map[common.Address]*big.Int
	pusd            common.Address
	usdc            common.Address
	mintErr         error
}

type mintCall struct {
	Token  common.Address
	To     common.Address
	Amount *big.Int
}
type nativeCall struct {
	To  common.Address
	Wei *big.Int
}

func newFakeWallet() *fakeWallet {
	return &fakeWallet{
		deployerBalance: new(big.Int).Mul(big.NewInt(10), big.NewInt(1e18)), // 10 POL
		userBalances:    map[common.Address]*big.Int{},
		pusdBalances:    map[common.Address]*big.Int{},
		usdcBalances:    map[common.Address]*big.Int{},
	}
}

func (f *fakeWallet) Address() common.Address {
	return common.HexToAddress("0xDEADBEEF00000000000000000000000000000001")
}

func (f *fakeWallet) BalanceOf(_ context.Context, addr common.Address) (*big.Int, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if addr == f.Address() {
		return new(big.Int).Set(f.deployerBalance), nil
	}
	if v, ok := f.userBalances[addr]; ok {
		return new(big.Int).Set(v), nil
	}
	return new(big.Int), nil
}

func (f *fakeWallet) ERC20BalanceOf(_ context.Context, token, addr common.Address) (*big.Int, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	switch token {
	case f.pusd:
		if v, ok := f.pusdBalances[addr]; ok {
			return new(big.Int).Set(v), nil
		}
	case f.usdc:
		if v, ok := f.usdcBalances[addr]; ok {
			return new(big.Int).Set(v), nil
		}
	}
	return new(big.Int), nil
}

func (f *fakeWallet) MintERC20(_ context.Context, token, to common.Address, amount *big.Int) (common.Hash, error) {
	if f.mintErr != nil {
		return common.Hash{}, f.mintErr
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	f.mintCalls = append(f.mintCalls, mintCall{Token: token, To: to, Amount: new(big.Int).Set(amount)})
	switch token {
	case f.pusd:
		cur, ok := f.pusdBalances[to]
		if !ok {
			cur = new(big.Int)
		}
		f.pusdBalances[to] = new(big.Int).Add(cur, amount)
	case f.usdc:
		cur, ok := f.usdcBalances[to]
		if !ok {
			cur = new(big.Int)
		}
		f.usdcBalances[to] = new(big.Int).Add(cur, amount)
	}
	return common.BytesToHash([]byte("mint-tx-hash-stub")), nil
}

func (f *fakeWallet) SendNative(_ context.Context, to common.Address, wei *big.Int) (common.Hash, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.nativeCalls = append(f.nativeCalls, nativeCall{To: to, Wei: new(big.Int).Set(wei)})
	cur, ok := f.userBalances[to]
	if !ok {
		cur = new(big.Int)
	}
	f.userBalances[to] = new(big.Int).Add(cur, wei)
	f.deployerBalance = new(big.Int).Sub(f.deployerBalance, wei)
	return common.BytesToHash([]byte("native-tx-hash-stub")), nil
}

// ─── Test helpers ──────────────────────────────────────────────────────

func newTestService(t *testing.T) (*Service, *fakeRepo, *fakeWallet, *miniredis.Miniredis) {
	t.Helper()
	mr := miniredis.RunT(t)
	rdb := redis.NewClient(&redis.Options{Addr: mr.Addr()})

	repo := &fakeRepo{}
	w := newFakeWallet()

	pusd := common.HexToAddress("0xFF255E06eFc490B4364becc964A3f70F14409F3d")
	usdc := common.HexToAddress("0x30Cfd434fC5965027F145682D41A303dE9bf98d7")
	w.pusd, w.usdc = pusd, usdc

	mk := &fakeMarkets{items: []*markets.Market{
		{ConditionID: "0x" + strings.Repeat("aa", 32), Title: "ETH > $3000 by Jun 1", YesTokenID: "1", NoTokenID: "2", Source: "polymarket", Status: "active", MaturityTs: time.Now().Add(30 * 24 * time.Hour).Unix()},
		{ConditionID: "0x" + strings.Repeat("bb", 32), Title: "BTC > $70k by May 31", YesTokenID: "3", NoTokenID: "4", Source: "polymarket", Status: "active", MaturityTs: time.Now().Add(20 * 24 * time.Hour).Unix()},
	}}

	svc, err := NewService(zap.NewNop(), rdb, repo, mk, w, Config{
		PusdAddress:     pusd.Hex(),
		UsdcAddress:     usdc.Hex(),
		PusdAtomic:      "1000000000",         // 1,000 pUSD
		UsdcAtomic:      "1000000000",         // 1,000 USDC
		CtfYesAtomic:    "120000000",          // 120 YES
		CtfNoAtomic:     "120000000",          // 120 NO
		PolDripWei:      "500000000000000000", // 0.5 POL
		PolMinTopupWei:  "100000000000000000", // 0.1 POL
		CooldownSeconds: 60,
	})
	if err != nil {
		t.Fatalf("NewService: %v", err)
	}
	return svc, repo, w, mr
}

// ─── Happy path ────────────────────────────────────────────────────────

func TestClaim_HappyPath(t *testing.T) {
	svc, repo, w, _ := newTestService(t)
	user := "0x000000000000000000000000000000000000aaaa"

	receipt, err := svc.Claim(context.Background(), user, "1.2.3.4")
	if err != nil {
		t.Fatalf("Claim: %v", err)
	}
	if got, want := receipt.PusdAtomic, "1000000000"; got != want {
		t.Errorf("PusdAtomic = %s, want %s", got, want)
	}
	if got, want := receipt.UsdcAtomic, "1000000000"; got != want {
		t.Errorf("UsdcAtomic = %s, want %s", got, want)
	}
	// pol drip should fire (user balance starts at 0 < 0.1 POL threshold).
	if !receipt.PolDripped || receipt.PolWei == "0" {
		t.Errorf("expected POL drip, got polDripped=%v polWei=%s", receipt.PolDripped, receipt.PolWei)
	}
	if receipt.PolSkipReason != "" {
		t.Errorf("PolSkipReason = %q, want empty", receipt.PolSkipReason)
	}
	if got := receipt.MarketsCount; got != 2 {
		t.Errorf("MarketsCount = %d, want 2", got)
	}
	// 2 ERC20 mints + 1 native = 3 hashes
	if got := len(receipt.TxHashes); got != 3 {
		t.Errorf("TxHashes len = %d, want 3", got)
	}
	// repo has the row + DB-side cooldown is now active
	if n := len(repo.rows); n != 1 {
		t.Errorf("rows = %d, want 1", n)
	}
	// wallet recorded the right amounts
	if len(w.mintCalls) != 2 {
		t.Errorf("mintCalls = %d, want 2", len(w.mintCalls))
	}
	if len(w.nativeCalls) != 1 {
		t.Errorf("nativeCalls = %d, want 1", len(w.nativeCalls))
	}
}

func TestClaim_SkipPolWhenBalanceSufficient(t *testing.T) {
	svc, _, w, _ := newTestService(t)
	user := common.HexToAddress("0x000000000000000000000000000000000000bbbb")
	w.mu.Lock()
	w.userBalances[user] = mustBigInt("500000000000000000") // 0.5 POL >= 0.1 min topup
	w.mu.Unlock()

	receipt, err := svc.Claim(context.Background(), user.Hex(), "1.2.3.4")
	if err != nil {
		t.Fatalf("Claim: %v", err)
	}
	if receipt.PolDripped {
		t.Errorf("PolDripped = true, want false")
	}
	if receipt.PolSkipReason != "already_sufficient" {
		t.Errorf("PolSkipReason = %q, want already_sufficient", receipt.PolSkipReason)
	}
	if len(receipt.TxHashes) != 2 {
		t.Errorf("TxHashes len = %d, want 2 (pUSD + USDC only)", len(receipt.TxHashes))
	}
	if len(w.nativeCalls) != 0 {
		t.Errorf("nativeCalls = %d, want 0", len(w.nativeCalls))
	}
}

func mustBigInt(s string) *big.Int {
	n, ok := new(big.Int).SetString(s, 10)
	if !ok {
		panic("bad big int: " + s)
	}
	return n
}

// ─── Cooldown ──────────────────────────────────────────────────────────

func TestClaim_RedisCooldownBlocksRepeat(t *testing.T) {
	svc, _, _, _ := newTestService(t)
	user := "0x000000000000000000000000000000000000bbbb"

	if _, err := svc.Claim(context.Background(), user, "10.0.0.1"); err != nil {
		t.Fatalf("first claim: %v", err)
	}
	_, err := svc.Claim(context.Background(), user, "10.0.0.1")
	if err == nil {
		t.Fatal("expected cooldown error on second claim")
	}
	var ce *ClaimError
	if !errors.As(err, &ce) || ce.Code != "cooldown" {
		t.Errorf("err = %v, want cooldown ClaimError", err)
	}
	if ce.Status != 429 {
		t.Errorf("status = %d, want 429", ce.Status)
	}
}

func TestClaim_DBCooldownBeatsRedisOnRestart(t *testing.T) {
	// Simulate a Redis flush (e.g. dev restart) — DB row alone should still gate.
	svc, _, _, mr := newTestService(t)
	user := "0x000000000000000000000000000000000000cccc"

	if _, err := svc.Claim(context.Background(), user, "10.0.0.2"); err != nil {
		t.Fatalf("first claim: %v", err)
	}
	mr.FlushAll()

	_, err := svc.Claim(context.Background(), user, "10.0.0.2")
	if err == nil {
		t.Fatal("expected cooldown enforced via DB even after Redis flush")
	}
	var ce *ClaimError
	if !errors.As(err, &ce) || ce.Code != "cooldown" {
		t.Errorf("err = %v, want cooldown ClaimError", err)
	}
}

// ─── Validation ────────────────────────────────────────────────────────

func TestClaim_RejectsInvalidAddress(t *testing.T) {
	svc, _, _, _ := newTestService(t)
	cases := []string{"", "not-an-address", "0x123"}
	for _, addr := range cases {
		if _, err := svc.Claim(context.Background(), addr, "1.1.1.1"); err == nil {
			t.Errorf("Claim(%q) expected error", addr)
		}
	}
}

// ─── Mint failure ──────────────────────────────────────────────────────

func TestClaim_MintFailureReleasesCooldownForRetry(t *testing.T) {
	svc, _, w, mr := newTestService(t)
	w.mintErr = errors.New("rpc: nonce too low")
	user := "0x000000000000000000000000000000000000dddd"

	_, err := svc.Claim(context.Background(), user, "10.0.0.3")
	if err == nil {
		t.Fatal("expected mint failure")
	}
	// Redis key should be cleared so the user can immediately retry.
	if val, _ := mr.Get(walletCooldownKey(user)); val != "" {
		t.Errorf("expected cooldown key released, got %q", val)
	}
}

// ─── Status ────────────────────────────────────────────────────────────

func TestStatus_NoClaimsYet(t *testing.T) {
	svc, _, _, _ := newTestService(t)
	st, err := svc.Status(context.Background(), "0x000000000000000000000000000000000000eeee", "")
	if err != nil {
		t.Fatalf("Status: %v", err)
	}
	if st.CooldownSeconds != 0 {
		t.Errorf("CooldownSeconds = %d, want 0", st.CooldownSeconds)
	}
	if !st.Enabled {
		t.Error("Enabled should be true")
	}
	if !st.GasCovered {
		t.Error("GasCovered should be true (POL drip enabled)")
	}
	if got := len(st.Markets); got != 2 {
		t.Errorf("Markets = %d, want 2", got)
	}
}

func TestStatus_ReportsCooldownAfterClaim(t *testing.T) {
	svc, _, _, _ := newTestService(t)
	user := "0x000000000000000000000000000000000000ffff"
	if _, err := svc.Claim(context.Background(), user, ""); err != nil {
		t.Fatalf("Claim: %v", err)
	}
	st, err := svc.Status(context.Background(), user, "")
	if err != nil {
		t.Fatalf("Status: %v", err)
	}
	if st.CooldownSeconds <= 0 || st.CooldownSeconds > 60 {
		t.Errorf("CooldownSeconds = %d, want 0 < x <= 60", st.CooldownSeconds)
	}
	if st.LastClaimTs == 0 {
		t.Error("LastClaimTs should be set")
	}
}

// ─── Markets ───────────────────────────────────────────────────────────

func TestMarkets_ReturnsAllowlistAndAmounts(t *testing.T) {
	svc, _, _, _ := newTestService(t)
	mm, err := svc.Markets(context.Background())
	if err != nil {
		t.Fatalf("Markets: %v", err)
	}
	if len(mm) != 2 {
		t.Fatalf("len = %d, want 2", len(mm))
	}
	for _, m := range mm {
		if m.YesAtomic != "120000000" || m.NoAtomic != "120000000" {
			t.Errorf("market %s: yes=%s no=%s, want 120000000", m.ConditionID, m.YesAtomic, m.NoAtomic)
		}
	}
}

// ─── Metrics ───────────────────────────────────────────────────────────

func TestMetrics_TracksUniqueWallets(t *testing.T) {
	svc, _, _, _ := newTestService(t)
	// Two distinct wallets, one repeating.
	users := []string{
		"0x0000000000000000000000000000000000001111",
		"0x0000000000000000000000000000000000002222",
	}
	for _, u := range users {
		if _, err := svc.Claim(context.Background(), u, ""); err != nil {
			t.Fatalf("Claim(%s): %v", u, err)
		}
	}

	m, err := svc.MetricsSnapshot(context.Background())
	if err != nil {
		t.Fatalf("Metrics: %v", err)
	}
	if m.TotalClaims != 2 {
		t.Errorf("TotalClaims = %d, want 2", m.TotalClaims)
	}
	if m.UniqueWallets != 2 {
		t.Errorf("UniqueWallets = %d, want 2", m.UniqueWallets)
	}
}

// ─── Helpers ───────────────────────────────────────────────────────────

func TestSafeBig(t *testing.T) {
	if got := safeBig(""); got.Sign() != 0 {
		t.Errorf("safeBig(\"\") = %s, want 0", got)
	}
	if got := safeBig("not a number"); got.Sign() != 0 {
		t.Errorf("safeBig(garbage) = %s, want 0", got)
	}
	if got := safeBig("12345"); got.String() != "12345" {
		t.Errorf("safeBig(12345) = %s", got)
	}
}

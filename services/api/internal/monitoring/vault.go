package monitoring

import (
	"context"
	"fmt"
	"math/big"
	"time"

	"go.uber.org/zap"

	"github.com/revalon/api/internal/contracts"
	"github.com/revalon/api/internal/db"
)

// VaultReconciler compares on-chain vault USDC balance to indexed pool deposits.
type VaultReconciler struct {
	db       *db.Pool
	chain    *contracts.Client
	alerter  *Alerter
	log      *zap.Logger
	interval time.Duration
	// maxDriftBps — alert when |chain-db|/db > this (10 = 0.1%).
	maxDriftBps int64
}

func NewVaultReconciler(p *db.Pool, c *contracts.Client, a *Alerter, log *zap.Logger) *VaultReconciler {
	return &VaultReconciler{
		db:          p,
		chain:       c,
		alerter:     a,
		log:         log,
		interval:    5 * time.Minute,
		maxDriftBps: 10,
	}
}

func (v *VaultReconciler) Run(ctx context.Context) {
	if v == nil || v.db == nil || v.chain == nil {
		return
	}
	ticker := time.NewTicker(v.interval)
	defer ticker.Stop()
	v.tick(ctx)
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			v.tick(ctx)
		}
	}
}

func (v *VaultReconciler) tick(ctx context.Context) {
	var dbTotal string
	err := v.db.QueryRow(ctx, `
        SELECT COALESCE(total_deposits_atomic::text, '0') FROM pool_state LIMIT 1`).Scan(&dbTotal)
	if err != nil {
		v.log.Warn("vault reconcile: db read", zap.Error(err))
		return
	}
	dbVal, ok := new(big.Int).SetString(dbTotal, 10)
	if !ok {
		dbVal = big.NewInt(0)
	}

	// RelayVault.vaultUsdcBalance() — settlement asset held in vault.
	out, err := v.chain.CallView(ctx, contracts.VaultABI, v.chain.Vault, "vaultUsdcBalance")
	if err != nil {
		// Fallback: ERC20 balanceOf(vault) on settlement asset.
		bal, balErr := v.chain.ERC20BalanceOf(ctx, v.chain.SettlementAsset, v.chain.Vault)
		if balErr != nil {
			v.log.Warn("vault reconcile: chain read", zap.Error(err), zap.Error(balErr))
			return
		}
		v.compareAndAlert(ctx, dbVal, bal)
		return
	}
	chainVal := out[0].(*big.Int)
	v.compareAndAlert(ctx, dbVal, chainVal)
}

func (v *VaultReconciler) compareAndAlert(ctx context.Context, dbVal, chainVal *big.Int) {
	if dbVal.Sign() == 0 && chainVal.Sign() == 0 {
		return
	}
	diff := new(big.Int).Sub(chainVal, dbVal)
	if diff.Sign() < 0 {
		diff.Neg(diff)
	}
	driftBps := int64(0)
	if dbVal.Sign() > 0 {
		driftBps = new(big.Int).Div(new(big.Int).Mul(diff, big.NewInt(10_000)), dbVal).Int64()
	} else if chainVal.Sign() > 0 {
		driftBps = 10_000
	}
	if driftBps <= v.maxDriftBps {
		return
	}
	msg := fmt.Sprintf(
		"vault USDC %s vs pool_state.total_deposits %s (drift %d bps, threshold %d bps)",
		chainVal.String(), dbVal.String(), driftBps, v.maxDriftBps,
	)
	v.log.Error("vault balance drift", zap.String("detail", msg))
	v.alerter.Notify(ctx, "P0", "Vault balance deviation", msg)
}

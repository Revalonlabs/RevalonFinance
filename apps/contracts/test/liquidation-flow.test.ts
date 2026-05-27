/**
 * End-to-end liquidation lifecycle tests.
 *
 * Covers every recovery path the production spec demands:
 *
 *   1. Grace-period repay (Overdue → Repaid, no penalty).
 *   2. Merge-only liquidation (UMA never resolves; YES+NO pair → 1 USDC each).
 *   3. Redeem path triggered by MockCTF.reportPayouts (simulated UMA).
 *   4. Residual sale path (off-chain proceeds recorded on-chain).
 *   5. Bad-debt absorption when recovery < outstanding debt.
 *
 * Each test uses the deploy → fund → openLoan → manipulate-time → keeper-flow
 * pattern that the Go keeper will follow in production. The MockCTF stands in
 * for Gnosis CTF; UMA resolution is simulated by calling
 * `MockCTF.reportPayouts(conditionId, [no, yes])` from the contract owner.
 */
import { expect } from 'chai';
import { ethers } from 'hardhat';
import {
  MockCTF,
  MockCTF__factory,
  MockPUSD,
  MockPUSD__factory,
  RelayLendingPool,
  RelayLendingPool__factory,
  RelayLiquidationExecutor,
  RelayLiquidationExecutor__factory,
  RelayLoanManager,
  RelayLoanManager__factory,
  RelayPolicyRegistry,
  RelayPolicyRegistry__factory,
  RelayVault,
  RelayVault__factory,
} from '../typechain-types';

const ONE_DAY = 24 * 60 * 60;
const GRACE_SECONDS = 48 * 60 * 60;

type Wired = {
  admin: any;
  lender: any;
  borrower: any;
  treasury: any;
  pusd: MockPUSD;
  ctf: MockCTF;
  registry: RelayPolicyRegistry;
  vault: RelayVault;
  pool: RelayLendingPool;
  lm: RelayLoanManager;
  exec: RelayLiquidationExecutor;
};

async function deployStack(graceSeconds: number = GRACE_SECONDS): Promise<Wired> {
  const [admin, lender, borrower, treasury] = await ethers.getSigners();

  const pusd = await new MockPUSD__factory(admin).deploy(admin.address);
  const ctf = await new MockCTF__factory(admin).deploy(await pusd.getAddress(), admin.address);
  // Authorise MockCTF to mint backing collateral for faucet-issued positions.
  await pusd.setMinter(await ctf.getAddress(), true);
  const registry = await new RelayPolicyRegistry__factory(admin).deploy(
    admin.address,
    admin.address,
    admin.address,
    admin.address,
  );
  const vault = await new RelayVault__factory(admin).deploy(
    admin.address,
    admin.address,
    await pusd.getAddress(),
    await ctf.getAddress(),
  );
  const pool = await new RelayLendingPool__factory(admin).deploy(
    await vault.getAddress(),
    await pusd.getAddress(),
    admin.address,
    treasury.address,
    admin.address,
  );
  const lm = await new RelayLoanManager__factory(admin).deploy(
    admin.address,
    await vault.getAddress(),
    await registry.getAddress(),
    await pool.getAddress(),
    await ctf.getAddress(),
    treasury.address,
    graceSeconds,
  );
  const exec = await new RelayLiquidationExecutor__factory(admin).deploy(
    admin.address,
    admin.address,
    admin.address, // keeper = admin in tests
    await vault.getAddress(),
    await lm.getAddress(),
    await ctf.getAddress(),
    await pusd.getAddress(),
  );

  // Roles
  await vault.grantRole(await vault.LOAN_MANAGER_ROLE(), await lm.getAddress());
  await vault.grantRole(await vault.EXECUTOR_ROLE(), await exec.getAddress());
  await vault.grantRole(await vault.LIQUIDITY_ROLE(), await pool.getAddress());
  await pool.grantRole(await pool.LOAN_MANAGER_ROLE(), await lm.getAddress());
  await lm.grantRole(await lm.EXECUTOR_ROLE(), await exec.getAddress());
  await lm.grantRole(await lm.KEEPER_ROLE(), admin.address);

  await registry.setPolicySigner(admin.address);
  await registry.addToAllowlist(borrower.address);

  // Seed lender pool with 10,000 pUSD
  const seed = 10_000n * 1_000_000n;
  await pusd.mint(lender.address, seed);
  await pusd.connect(lender).approve(await pool.getAddress(), seed);
  await pool.connect(lender).deposit(seed);

  return { admin, lender, borrower, treasury, pusd, ctf, registry, vault, pool, lm, exec };
}

interface OpenedLoan {
  loanId: string;
  conditionId: string;
  yesId: bigint;
  noId: bigint;
  principal: bigint;
  fee: bigint;
  debtAtMaturity: bigint;
  maturityTs: bigint;
}

async function openLoan(
  w: Wired,
  opts: {
    principal?: bigint;
    fee?: bigint;
    yesQty?: bigint;
    noQty?: bigint;
    termDays?: number;
    marketSlug?: string;
    nonceSalt?: string;
  } = {},
): Promise<OpenedLoan> {
  const principal = opts.principal ?? 100n * 1_000_000n; // 100 pUSD
  const fee = opts.fee ?? 500_000n; // 0.5 pUSD
  const yesQty = opts.yesQty ?? 200n * 1_000_000n; // 200 YES
  const noQty = opts.noQty ?? 200n * 1_000_000n; // 200 NO
  const termDays = opts.termDays ?? 7;
  const slug = opts.marketSlug ?? `mkt-${Math.random().toString(36).slice(2, 10)}`;
  const nonceSalt = opts.nonceSalt ?? slug;

  const conditionId = ethers.keccak256(ethers.toUtf8Bytes(slug));
  await w.ctf.connect(w.borrower).mintTestPositions(conditionId, yesQty, noQty);
  await w.ctf.connect(w.borrower).setApprovalForAll(await w.vault.getAddress(), true);

  const yesId = await w.ctf.tid(conditionId, 1);
  const noId = await w.ctf.tid(conditionId, 2);

  const now = await ethers.provider.getBlock('latest').then((b) => b!.timestamp);
  const maturityTs = BigInt(now + termDays * ONE_DAY);
  const expiresAt = BigInt(now + 300);
  const policyVersion = await w.registry.policyVersion();
  const nonce = ethers.keccak256(ethers.toUtf8Bytes(`nonce-${nonceSalt}-${now}`));
  const debtAtMaturity = principal + fee;

  const bundle = [
    { tokenId: yesId, amount: yesQty },
    { tokenId: noId, amount: noQty },
  ];
  const collateralHash = await w.lm.bundleHash(bundle);

  const quote = {
    borrower: w.borrower.address,
    principal,
    fee,
    debtAtMaturity,
    maturityTs,
    expiresAt,
    collateralHash,
    policyVersion,
    nonce,
    settlementAsset: await w.pusd.getAddress(),
  };

  const domain = {
    name: 'RevalonLoanManager',
    version: '1',
    chainId: (await ethers.provider.getNetwork()).chainId,
    verifyingContract: await w.lm.getAddress(),
  };
  const types = {
    Quote: [
      { name: 'borrower', type: 'address' },
      { name: 'principal', type: 'uint256' },
      { name: 'fee', type: 'uint256' },
      { name: 'debtAtMaturity', type: 'uint256' },
      { name: 'maturityTs', type: 'uint64' },
      { name: 'expiresAt', type: 'uint64' },
      { name: 'collateralHash', type: 'bytes32' },
      { name: 'policyVersion', type: 'uint64' },
      { name: 'nonce', type: 'bytes32' },
      { name: 'settlementAsset', type: 'address' },
    ],
  };
  const sig = await w.admin.signTypedData(domain, types, quote);

  const tx = await w.lm.connect(w.borrower).openLoan(quote, sig, bundle);
  const rcpt = await tx.wait();
  const opened = rcpt!.logs.find((l: any) => l.fragment?.name === 'LoanOpened') as any;

  return {
    loanId: opened.args.loanId,
    conditionId,
    yesId,
    noId,
    principal,
    fee,
    debtAtMaturity,
    maturityTs,
  };
}

async function fastForwardTo(ts: bigint) {
  const target = Number(ts);
  await ethers.provider.send('evm_setNextBlockTimestamp', [target]);
  await ethers.provider.send('evm_mine', []);
}

async function fastForwardBy(seconds: number) {
  await ethers.provider.send('evm_increaseTime', [seconds]);
  await ethers.provider.send('evm_mine', []);
}

describe('Revalon liquidation lifecycle', () => {
  describe('Grace period repay', () => {
    it('lets a borrower repay penalty-free during the 48h grace window', async () => {
      const w = await deployStack();
      const loan = await openLoan(w);

      // Past maturity → keeper flips to Overdue.
      await fastForwardTo(loan.maturityTs + 1n);
      await w.lm.markOverdue(loan.loanId);

      const rec = await w.lm.getLoan(loan.loanId);
      expect(rec.state).to.equal(3); // Overdue
      expect(rec.gracePeriodEndsAt).to.equal(loan.maturityTs + BigInt(GRACE_SECONDS));

      // Borrower repays while still inside the grace window.
      await w.pusd.mint(w.borrower.address, loan.fee);
      await w.pusd.connect(w.borrower).approve(await w.lm.getAddress(), loan.debtAtMaturity);
      await w.lm.connect(w.borrower).repayFullAndClose(loan.loanId);

      const closed = await w.lm.getLoan(loan.loanId);
      expect(closed.state).to.equal(2); // Repaid
      expect(closed.outstandingDebt).to.equal(0n);
      // Collateral fully restored.
      expect(await w.ctf.balanceOf(w.borrower.address, loan.yesId)).to.equal(200n * 1_000_000n);
      expect(await w.ctf.balanceOf(w.borrower.address, loan.noId)).to.equal(200n * 1_000_000n);
    });

    it('blocks triggerLiquidation until grace period has elapsed', async () => {
      const w = await deployStack();
      const loan = await openLoan(w);
      await fastForwardTo(loan.maturityTs + 1n);
      await w.lm.markOverdue(loan.loanId);
      await expect(w.lm.triggerLiquidation(loan.loanId)).to.be.revertedWithCustomError(
        w.lm,
        'GraceStillActive',
      );
    });
  });

  describe('Merge-only liquidation (UMA never resolves)', () => {
    it('recovers debt entirely through merge, returns surplus, charges 0.50 ops fee', async () => {
      const w = await deployStack();
      const loan = await openLoan(w, {
        principal: 100n * 1_000_000n,
        fee: 500_000n,
        yesQty: 200n * 1_000_000n,
        noQty: 200n * 1_000_000n,
      });

      // Past maturity + grace → keeper triggers liquidation.
      await fastForwardTo(loan.maturityTs + BigInt(GRACE_SECONDS + 1));
      await w.lm.markOverdue(loan.loanId);
      await w.lm.triggerLiquidation(loan.loanId);

      // Open plan with default fees (0.50 USDC + 5%).
      await w.exec.openPlan(loan.loanId, w.borrower.address, loan.debtAtMaturity, 0, 0);

      // 200 floor pairs × 1 USDC = 200 USDC recovered.
      const floorPairs = 200n * 1_000_000n;
      const treasuryBefore = await w.pusd.balanceOf(w.treasury.address);
      const borrowerBefore = await w.pusd.balanceOf(w.borrower.address);

      await w.exec.executeMerge(loan.loanId, loan.conditionId, loan.yesId, loan.noId, floorPairs);

      const plan = await w.exec.getPlan(loan.loanId);
      expect(plan.recoveredFloor).to.equal(floorPairs);

      await w.exec.finalize(loan.loanId);

      const final = await w.lm.getLoan(loan.loanId);
      expect(final.state).to.equal(5); // Liquidated
      expect(final.badDebt).to.equal(false);

      // Treasury got ops fee.
      expect(await w.pusd.balanceOf(w.treasury.address)).to.be.gte(treasuryBefore + 500_000n);

      // Borrower got the surplus: recovered − ops − debt.
      const expectedSurplus = floorPairs - 500_000n - loan.debtAtMaturity;
      expect(await w.pusd.balanceOf(w.borrower.address)).to.equal(borrowerBefore + expectedSurplus);
    });
  });

  describe('Redeem path (UMA reports payouts)', () => {
    it('routes to redeem when payoutDenominator > 0 and recovers the winning side', async () => {
      const w = await deployStack();
      const loan = await openLoan(w, {
        principal: 100n * 1_000_000n,
        fee: 500_000n,
        yesQty: 300n * 1_000_000n,
        noQty: 100n * 1_000_000n,
      });

      // Pre-resolution, payoutDenominator should be 0 — UMA semantic.
      expect(await w.ctf.payoutDenominator(loan.conditionId)).to.equal(0n);

      // UMA / MockCTF owner resolves the market YES.
      await w.ctf.reportPayouts(loan.conditionId, [0, 1]);
      expect(await w.ctf.payoutDenominator(loan.conditionId)).to.equal(1n);

      // Maturity + grace → trigger.
      await fastForwardTo(loan.maturityTs + BigInt(GRACE_SECONDS + 1));
      await w.lm.markOverdue(loan.loanId);
      await w.lm.triggerLiquidation(loan.loanId);
      await w.exec.openPlan(loan.loanId, w.borrower.address, loan.debtAtMaturity, 0, 0);

      // The vault holds 300 YES + 100 NO. Floor pairs would be 100 (min).
      // First merge the 100 floor pairs.
      const floor = 100n * 1_000_000n;
      await w.exec.executeMerge(loan.loanId, loan.conditionId, loan.yesId, loan.noId, floor);

      // Now redeem the remaining 200 YES tokens for 200 pUSD payout.
      // Revalon convention: indexSet=1 → YES leg (tid(c,1)); indexSet=2 → NO.
      const remainingYes = 200n * 1_000_000n;
      await w.exec.executeRedeem(loan.loanId, loan.conditionId, loan.yesId, 1, remainingYes);

      await w.exec.finalize(loan.loanId);
      const plan = await w.exec.getPlan(loan.loanId);
      expect(plan.finalized).to.equal(true);
      expect(plan.badDebt).to.equal(false);
      // floor recovery includes both merge AND redeem proceeds
      expect(plan.recoveredFloor).to.equal(floor + remainingYes);
    });

    it('refuses redeem before UMA reports (NotResolved)', async () => {
      const w = await deployStack();
      const loan = await openLoan(w);
      await fastForwardTo(loan.maturityTs + BigInt(GRACE_SECONDS + 1));
      await w.lm.markOverdue(loan.loanId);
      await w.lm.triggerLiquidation(loan.loanId);
      await w.exec.openPlan(loan.loanId, w.borrower.address, loan.debtAtMaturity, 0, 0);

      await expect(
        w.exec.executeRedeem(loan.loanId, loan.conditionId, loan.yesId, 1, 1n * 1_000_000n),
      ).to.be.revertedWithCustomError(w.exec, 'NotResolved');
    });
  });

  describe('Residual sale', () => {
    it('charges the 5% residual ops fee on recorded sale proceeds', async () => {
      const w = await deployStack();
      const loan = await openLoan(w, {
        principal: 100n * 1_000_000n,
        fee: 500_000n,
        yesQty: 300n * 1_000_000n,
        noQty: 100n * 1_000_000n,
      });

      await fastForwardTo(loan.maturityTs + BigInt(GRACE_SECONDS + 1));
      await w.lm.markOverdue(loan.loanId);
      await w.lm.triggerLiquidation(loan.loanId);
      await w.exec.openPlan(loan.loanId, w.borrower.address, loan.debtAtMaturity, 0, 0);

      // Merge floor pairs (100 pairs → 100 USDC).
      await w.exec.executeMerge(
        loan.loanId,
        loan.conditionId,
        loan.yesId,
        loan.noId,
        100n * 1_000_000n,
      );

      // Simulate the off-chain DEX sale of residual 200 YES → 80 USDC (40% of par).
      // Defender transfers the proceeds into the vault first.
      const residualProceeds = 80n * 1_000_000n;
      await w.pusd.mint(await w.vault.getAddress(), residualProceeds);
      await w.exec.recordResidualSale(
        loan.loanId,
        loan.conditionId,
        loan.yesId,
        200n * 1_000_000n,
        residualProceeds,
      );

      const treasuryBefore = await w.pusd.balanceOf(w.treasury.address);
      await w.exec.finalize(loan.loanId);
      const treasuryAfter = await w.pusd.balanceOf(w.treasury.address);

      // ops_fee = 0.50 flat + 5% of 80 USDC = 0.5 + 4 = 4.5 USDC
      const expectedFee = 500_000n + (residualProceeds * 500n) / 10_000n;
      expect(treasuryAfter - treasuryBefore).to.be.gte(expectedFee);
    });
  });

  describe('Bad debt', () => {
    it('absorbs shortfall via reserve fund and marks the loan as bad debt', async () => {
      const w = await deployStack();
      // Tiny floor pairs, large principal → guaranteed shortfall.
      const loan = await openLoan(w, {
        principal: 100n * 1_000_000n,
        fee: 1_000_000n,
        yesQty: 5n * 1_000_000n,
        noQty: 5n * 1_000_000n,
      });

      await fastForwardTo(loan.maturityTs + BigInt(GRACE_SECONDS + 1));
      await w.lm.markOverdue(loan.loanId);
      await w.lm.triggerLiquidation(loan.loanId);
      await w.exec.openPlan(loan.loanId, w.borrower.address, loan.debtAtMaturity, 0, 0);

      // Merge the only 5 floor pairs → 5 USDC recovered.
      await w.exec.executeMerge(
        loan.loanId,
        loan.conditionId,
        loan.yesId,
        loan.noId,
        5n * 1_000_000n,
      );

      await w.exec.finalize(loan.loanId);

      const final = await w.lm.getLoan(loan.loanId);
      expect(final.state).to.equal(5); // Liquidated
      expect(final.badDebt).to.equal(true);
    });
  });

  describe('Active state operations', () => {
    it('rejects markOverdue before maturity', async () => {
      const w = await deployStack();
      const loan = await openLoan(w, { termDays: 10 });
      await expect(w.lm.markOverdue(loan.loanId)).to.be.revertedWithCustomError(w.lm, 'NotMatured');
    });

    it('markOverdue is idempotent (safe for keeper retries)', async () => {
      const w = await deployStack();
      const loan = await openLoan(w);
      await fastForwardTo(loan.maturityTs + 1n);
      await w.lm.markOverdue(loan.loanId);
      // second call should not revert
      await w.lm.markOverdue(loan.loanId);
      expect((await w.lm.getLoan(loan.loanId)).state).to.equal(3);
    });

    it('repayFullAndClose is rejected once liquidation is pending', async () => {
      const w = await deployStack();
      const loan = await openLoan(w);
      await fastForwardTo(loan.maturityTs + BigInt(GRACE_SECONDS + 1));
      await w.lm.markOverdue(loan.loanId);
      await w.lm.triggerLiquidation(loan.loanId);

      await w.pusd.mint(w.borrower.address, loan.fee);
      await w.pusd.connect(w.borrower).approve(await w.lm.getAddress(), loan.debtAtMaturity);
      await expect(
        w.lm.connect(w.borrower).repayFullAndClose(loan.loanId),
      ).to.be.revertedWithCustomError(w.lm, 'LoanNotRepayable');
    });
  });
});

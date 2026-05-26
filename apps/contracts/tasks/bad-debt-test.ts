/**
 * Hardhat task: bad-debt:run
 *
 * Drives a loan all the way to `closed_bad_debt` on the configured network
 * (typically Polygon Amoy) so a human can validate the full liquidation
 * pipeline end-to-end in ~3 minutes — no `cast` commands, no manual ABI
 * lookups.
 *
 * What it automates:
 *   1. Sets `RelayLoanManager.gracePeriod` to a short value (default 60s).
 *   2. Sets `RelayPolicyRegistry.minLoanTermSeconds` to a short value (default
 *      60s) so the next quote can be a sub-day loan.
 *   3. Mints YES-only `MockCTF` positions to the borrower so the resulting
 *      loan has zero floor pairs → guaranteed bad debt at finalize.
 *   4. Pauses while the human opens a loan via http://localhost:3000/borrow
 *      and pastes the loan id back into the terminal.
 *   5. Polls `getLoan(...)` until the keeper transitions the loan from Active
 *      → Overdue → LiquidationPending (`markOverdue` + `triggerLiquidation`).
 *   6. Calls `RelayLiquidationExecutor.openPlan(...)` then `.finalize(...)`.
 *      With no floor pairs, `totalRecovered = 0`, so the executor reports
 *      `badDebt = true` to `RelayLoanManager.closeLiquidated(...)`.
 *
 * The Go reconciler picks up `PlanFinalized` + `LoanClosedByLiquidation`
 * events and flips the DB loan to `closed_bad_debt`, then the SSE hub
 * pushes the change to any open Revalon UI tabs.
 *
 * Required env (resolved from repo-root `.env` per hardhat.config.ts):
 *   DEPLOYER_PRIVATE_KEY      — must hold ADMIN_ROLE + GOVERNANCE_ROLE + KEEPER_ROLE
 *   RPC_URL_PRIMARY           — Amoy RPC
 *   LOAN_MANAGER_ADDRESS
 *   LIQUIDATION_EXECUTOR_ADDRESS
 *   POLICY_REGISTRY_ADDRESS
 *   CTF_CONTRACT_ADDRESS
 *
 * Usage:
 *   pnpm --filter @revalon/contracts bad-debt:run -- \
 *     --grace-secs 60 --min-term-secs 60
 *
 *   # Skip the mint+wait UI step if you already have a YES-only loan open:
 *   pnpm --filter @revalon/contracts bad-debt:run -- --loan-id 0xabc… --skip-create
 */

import { task, types } from 'hardhat/config';
import * as readline from 'node:readline';

const LOAN_STATE_NAMES = [
  'None',
  'Active',
  'Repaid',
  'Overdue',
  'LiquidationPending',
  'Liquidated',
] as const;

function loanStateName(state: bigint | number): string {
  const idx = typeof state === 'bigint' ? Number(state) : state;
  return LOAN_STATE_NAMES[idx] ?? `Unknown(${idx})`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function prompt(question: string): Promise<string> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await new Promise<string>((resolve) => {
      rl.question(question, (answer) => resolve(answer.trim()));
    });
  } finally {
    rl.close();
  }
}

function envOrThrow(name: string): string {
  const v = process.env[name];
  if (!v || !v.trim()) {
    throw new Error(`bad-debt:run — env ${name} is required (set it in repo-root .env)`);
  }
  return v.trim();
}

interface BadDebtTaskArgs {
  loanId: string;
  graceSecs: number;
  minTermSecs: number;
  maxTermSecs: number;
  quoteValiditySecs: number;
  minPrincipal: string;
  conditionId: string;
  yesQty: string;
  skipCreate: boolean;
  skipSetup: boolean;
  pollMs: number;
  timeoutSecs: number;
  opsFlatFeeAtomic: string;
  opsResidualPctBps: number;
}

task('bad-debt:run', 'Drive a loan to closed_bad_debt end-to-end on Amoy testnet')
  .addOptionalParam(
    'loanId',
    'Existing loan id (0x…) to drive. Omit (or use "new") to mint a YES-only position + pause for UI loan creation.',
    'new',
    types.string,
  )
  .addOptionalParam('graceSecs', 'New gracePeriod in seconds', 60, types.int)
  .addOptionalParam('minTermSecs', 'New policy.minLoanTermSeconds', 60, types.int)
  .addOptionalParam(
    'maxTermSecs',
    'New policy.maxLoanTermSeconds (kept at current value if unchanged in deploy script: 5184000 = 60 days)',
    5_184_000,
    types.int,
  )
  .addOptionalParam(
    'quoteValiditySecs',
    'New policy.quoteValiditySeconds (default current value: 300 = 5 min)',
    300,
    types.int,
  )
  .addOptionalParam(
    'minPrincipal',
    'New policy.minLoanPrincipal in atomic USDC (default 1 USDC = 1000000)',
    '1000000',
    types.string,
  )
  .addOptionalParam(
    'conditionId',
    'bytes32 conditionId for the YES-only test market. Auto-derived if omitted.',
    '',
    types.string,
  )
  .addOptionalParam('yesQty', 'YES quantity to mint, in atomic 6dp units', '100000000', types.string)
  .addFlag('skipCreate', 'Skip the position mint + UI loan-creation pause')
  .addFlag('skipSetup', 'Skip the setGracePeriod + setTerms governance writes')
  .addOptionalParam('pollMs', 'Poll interval (ms) while waiting for keeper', 5_000, types.int)
  .addOptionalParam('timeoutSecs', 'Max seconds to wait for keeper', 600, types.int)
  .addOptionalParam(
    'opsFlatFeeAtomic',
    'opsFlatFeeAtomic for openPlan (atomic 6dp; default 500000 = 0.50 USDC)',
    '500000',
    types.string,
  )
  .addOptionalParam(
    'opsResidualPctBps',
    'opsResidualPctBps for openPlan (default 500 = 5%)',
    500,
    types.int,
  )
  .setAction(async (args: BadDebtTaskArgs, hre) => {
    const { ethers, network } = hre;

    console.log(`\n┌─ bad-debt:run on network=${network.name} (chainId=${network.config.chainId})`);

    const [signer] = await ethers.getSigners();
    if (!signer) {
      throw new Error('bad-debt:run — no signer. Ensure DEPLOYER_PRIVATE_KEY is in repo .env.');
    }
    console.log(`├─ signer: ${signer.address}`);

    const loanManagerAddr = envOrThrow('LOAN_MANAGER_ADDRESS');
    const executorAddr = envOrThrow('LIQUIDATION_EXECUTOR_ADDRESS');
    const policyAddr = envOrThrow('POLICY_REGISTRY_ADDRESS');
    const ctfAddr = envOrThrow('CTF_CONTRACT_ADDRESS');

    console.log(`├─ LoanManager:         ${loanManagerAddr}`);
    console.log(`├─ LiquidationExecutor: ${executorAddr}`);
    console.log(`├─ PolicyRegistry:      ${policyAddr}`);
    console.log(`└─ MockCTF:             ${ctfAddr}\n`);

    const loanManager = await ethers.getContractAt(
      'RelayLoanManager',
      loanManagerAddr,
      signer,
    );
    const executor = await ethers.getContractAt(
      'RelayLiquidationExecutor',
      executorAddr,
      signer,
    );
    const policy = await ethers.getContractAt('RelayPolicyRegistry', policyAddr, signer);
    const ctf = await ethers.getContractAt('MockCTF', ctfAddr, signer);

    // ── Step 1: shorten gracePeriod ─────────────────────────────────────
    if (!args.skipSetup) {
      console.log(`[1/6] Setting gracePeriod to ${args.graceSecs}s …`);
      const tx1 = await loanManager.setGracePeriod(args.graceSecs);
      const r1 = await tx1.wait();
      console.log(`      ✓ tx=${r1?.hash}`);

      // ── Step 2: lower minLoanTermSeconds so a sub-day loan can be quoted ─
      console.log(
        `[2/6] Setting policy.minLoanTermSeconds=${args.minTermSecs}, ` +
          `maxLoanTermSeconds=${args.maxTermSecs}, quoteValiditySeconds=${args.quoteValiditySecs}, ` +
          `minLoanPrincipal=${args.minPrincipal} …`,
      );
      const tx2 = await policy.setTerms(
        args.minTermSecs,
        args.maxTermSecs,
        args.quoteValiditySecs,
        args.minPrincipal,
      );
      const r2 = await tx2.wait();
      console.log(`      ✓ tx=${r2?.hash}`);
    } else {
      console.log('[1/6 + 2/6] --skip-setup — leaving gracePeriod and policy.terms untouched');
    }

    // ── Step 3: mint YES-only CTF for the human borrower ───────────────
    let targetLoanId = args.loanId.trim();
    if (!args.skipCreate) {
      const conditionId = args.conditionId
        ? args.conditionId
        : ethers.encodeBytes32String(`bad-debt-test-${Date.now()}`);
      console.log(`[3/6] Minting ${args.yesQty} YES (and 0 NO) for ${signer.address}`);
      console.log(`      conditionId = ${conditionId}`);
      // MockCTF.mintTestPositions credits msg.sender — i.e. the deployer here.
      // The human running this task will need to either also be the deployer
      // OR transfer the YES tokens to their UI wallet. We surface both paths
      // in the prompt below.
      const tx3 = await ctf.mintTestPositions(conditionId, args.yesQty, 0);
      const r3 = await tx3.wait();
      console.log(`      ✓ tx=${r3?.hash}`);
      console.log(`      YES token id: ${await ctf.tid(conditionId, 1)}`);
      console.log(`      NO  token id: ${await ctf.tid(conditionId, 2)} (none minted)\n`);

      console.log('[4/6] HUMAN STEP — open a loan against this YES-only position.');
      console.log('      1. Open http://localhost:3000/borrow in your browser.');
      console.log('      2. Connect a wallet that holds the YES tokens (deployer wallet).');
      console.log('      3. Pick a 1-day term (now allowed by the policy update above).');
      console.log('      4. Get signed quote → confirm openLoan tx.');
      console.log('      5. Copy the loan id (0x…) from /loans/<loanId> and paste below.\n');
      const entered = await prompt('Paste loan id (0x…): ');
      if (!entered.startsWith('0x') || entered.length !== 66) {
        throw new Error(`bad-debt:run — invalid loan id format: ${entered}`);
      }
      targetLoanId = entered;
    } else {
      if (targetLoanId === 'new' || !targetLoanId.startsWith('0x')) {
        throw new Error('bad-debt:run — --skip-create requires --loan-id 0x…');
      }
      console.log(`[3/6 + 4/6] --skip-create — using provided loan id ${targetLoanId}`);
    }

    // ── Step 5: poll until keeper has driven the loan to LiquidationPending ──
    console.log(`[5/6] Polling getLoan(${targetLoanId}) every ${args.pollMs}ms …`);
    console.log('      Keeper runs every ~30s. Expected timeline (after maturity):');
    console.log('      • markOverdue        → state Active(1) → Overdue(3)');
    console.log('      • (wait gracePeriod) → grace_period_ends_at_unix passes');
    console.log('      • triggerLiquidation → Overdue(3) → LiquidationPending(4)');
    const deadlineMs = Date.now() + args.timeoutSecs * 1000;
    let lastPrinted = '';
    while (true) {
      const loan = await loanManager.getLoan(targetLoanId);
      const stateIdx = Number(loan.state);
      const stateLabel = loanStateName(stateIdx);
      const line = `      [${new Date().toISOString().slice(11, 19)}] state=${stateIdx} (${stateLabel})`;
      if (line !== lastPrinted) {
        process.stdout.write(`\r${line.padEnd(80, ' ')}\n`);
        lastPrinted = line;
      }
      if (stateLabel === 'LiquidationPending') break;
      if (stateLabel === 'Repaid' || stateLabel === 'Liquidated') {
        throw new Error(
          `bad-debt:run — loan reached terminal state ${stateLabel} before LiquidationPending`,
        );
      }
      if (Date.now() > deadlineMs) {
        throw new Error(
          `bad-debt:run — timeout after ${args.timeoutSecs}s; last state=${stateLabel}`,
        );
      }
      await sleep(args.pollMs);
    }
    console.log('      ✓ state=LiquidationPending\n');

    // ── Step 6: drive executor — openPlan → finalize (skipping merge/redeem) ──
    console.log('[6/6] Driving LiquidationExecutor …');
    const loan = await loanManager.getLoan(targetLoanId);

    console.log(
      `      openPlan(loanId, borrower=${loan.borrower}, outstandingDebt=${loan.outstandingDebt.toString()}, opsFlatFeeAtomic=${args.opsFlatFeeAtomic}, opsResidualPctBps=${args.opsResidualPctBps}) …`,
    );
    const tx6a = await executor.openPlan(
      targetLoanId,
      loan.borrower,
      loan.outstandingDebt,
      args.opsFlatFeeAtomic,
      args.opsResidualPctBps,
    );
    const r6a = await tx6a.wait();
    console.log(`      ✓ openPlan tx=${r6a?.hash}`);

    // No merge (zero NO tokens) and no redeem (market unresolved) → recovered=0.
    console.log('      Skipping executeMerge (zero NO tokens → no floor pairs).');
    console.log('      Skipping executeRedeem (market unresolved on MockCTF).');

    console.log('      finalize(loanId) …');
    const tx6b = await executor.finalize(targetLoanId);
    const r6b = await tx6b.wait();
    console.log(`      ✓ finalize tx=${r6b?.hash}\n`);

    // ── Post-run: read the final loan state for human verification ─────
    const closed = await loanManager.getLoan(targetLoanId);
    console.log('Final on-chain state:');
    console.log(`  state              = ${Number(closed.state)} (${loanStateName(closed.state)})`);
    console.log(`  badDebt            = ${closed.badDebt}`);
    console.log(`  outstandingDebt    = ${closed.outstandingDebt.toString()}`);
    console.log(`  gracePeriodEndsAt  = ${closed.gracePeriodEndsAt.toString()}`);

    console.log('\n✅ Bad-debt path complete on-chain.');
    console.log(
      `   • Reconciler will pick up PlanFinalized + LoanClosedByLiquidation and set state=closed_bad_debt`,
    );
    console.log(`   • Check /loans/${targetLoanId} — badge should flip to "Bad debt" via SSE`);
    console.log(`   • Verify:  curl -s http://localhost:8080/api/v1/loans/${targetLoanId} | jq .state`);
  });

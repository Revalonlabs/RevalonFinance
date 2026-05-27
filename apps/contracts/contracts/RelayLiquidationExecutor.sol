// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControl} from '@openzeppelin/contracts/access/AccessControl.sol';
import {ReentrancyGuard} from '@openzeppelin/contracts/utils/ReentrancyGuard.sol';
import {IERC20} from '@openzeppelin/contracts/token/ERC20/IERC20.sol';

import {IConditionalTokens} from './interfaces/IConditionalTokens.sol';

interface IRelayVaultExecutor {
  function executeMergeFromVault(
    bytes32 loanId,
    bytes32 conditionId,
    uint256 yesTokenId,
    uint256 noTokenId,
    uint256 amount
  ) external returns (uint256 recovered);

  function executeRedeemFromVault(
    bytes32 loanId,
    bytes32 conditionId,
    uint256 winningTokenId,
    uint256 indexSet,
    uint256 amount
  ) external returns (uint256 recovered);

  function recordRecoveryCredit(uint256 amount) external;

  function vaultUsdcBalance() external view returns (uint256);
}

interface IRelayLoanManagerExec {
  function closeLiquidated(
    bytes32 loanId,
    uint256 recoveredUsdc,
    uint256 opsFeeAtomic
  ) external returns (uint256 surplusToBorrower, uint256 lenderHaircut, bool isBadDebt);
}

/**
 * RelayLiquidationExecutor (Production)
 *
 * Executes the merge → redeem → residual-sale → finalise recovery sequence for
 * a defaulted loan. Each plan is opened once on-chain (`openPlan`) with the
 * borrower's outstanding debt and the fee schedule. The keeper then walks the
 * plan step-by-step (merge / redeem / residual_sale) and finalises with
 * `finalize`, which delegates the actual ledger close to `RelayLoanManager`.
 *
 * Step type | When                                        | Result
 * ──────────┼─────────────────────────────────────────────┼─────────────────────────────────────
 * Merge     | conditionId still live (UMA hasn't reported)| burn YES+NO pair → USDC (1:1 floor)
 * Redeem    | conditionId resolved (UMA / MockCTF report) | burn winning side → USDC (payout)
 * Residual  | YES/NO imbalance + recovery still short     | OZ Defender sells off-chain
 *
 * Fee model (system design §3.4, §7):
 *
 *   ops_flat_fee      = 0.50 USDC, charged once per finalised liquidation.
 *   ops_residual_pct  = 500 bps (5%) of any residual sale proceeds.
 *   origination_fee   = already collected at openLoan; not charged again.
 *
 * The fees are deducted from `recoveredUsdc` before the LoanManager applies it
 * to the outstanding debt. Any surplus after debt + ops fee returns to the
 * borrower. Any shortfall is absorbed by the reserve fund then by the lender
 * pool (proportional NAV haircut).
 */
contract RelayLiquidationExecutor is AccessControl, ReentrancyGuard {
  bytes32 public constant KEEPER_ROLE = keccak256('KEEPER_ROLE');
  bytes32 public constant OPERATOR_ROLE = keccak256('OPERATOR_ROLE');

  enum StepType {
    Merge,
    Redeem,
    ResidualSale
  }

  enum StepState {
    Pending,
    Executed,
    Skipped,
    Failed
  }

  struct StepResult {
    StepType stepType;
    bytes32 conditionId;
    uint256 yesTokenId;
    uint256 noTokenId;
    // indexSet bitmask the planner observed in the CTF condition; relevant for redeem only
    uint256 indexSet;
    uint256 amount;
    uint256 actualRecovery;
    StepState state;
  }

  struct Plan {
    bytes32 loanId;
    address borrower;
    uint256 outstandingDebt; // owed at the moment liquidation was triggered
    uint256 opsFlatFeeAtomic; // 0.50 USDC fixed per liquidation
    uint256 opsResidualPctBps; // 500 = 5% of residual sale proceeds
    uint256 recoveredFloor; // sum of merge + redeem proceeds
    uint256 recoveredResidual; // sum of residual sale proceeds
    bool opened;
    bool finalized;
    bool badDebt;
    uint256 surplusToBorrower;
    uint256 lenderHaircut;
    uint256 createdAt;
    uint256 finalizedAt;
  }

  /// @notice Default ops flat fee charged on every liquidation finalisation.
  uint256 public constant DEFAULT_OPS_FLAT_FEE = 500_000; // 0.50 USDC (6 decimals)
  /// @notice Default residual-sale ops fee, in basis points (500 = 5%).
  uint256 public constant DEFAULT_OPS_RESIDUAL_BPS = 500;

  IRelayVaultExecutor public immutable vault;
  IRelayLoanManagerExec public immutable loanManager;
  IConditionalTokens public immutable ctf;
  address public immutable settlementAsset;

  /// @dev loanId → plan
  mapping(bytes32 => Plan) private _plans;
  /// @dev loanId → step list
  mapping(bytes32 => StepResult[]) private _steps;

  event PlanOpened(
    bytes32 indexed loanId,
    address indexed borrower,
    uint256 outstandingDebt,
    uint256 opsFlatFeeAtomic,
    uint256 opsResidualPctBps,
    uint256 createdAt
  );
  event StepExecuted(
    bytes32 indexed loanId,
    uint256 indexed stepIdx,
    StepType stepType,
    bytes32 conditionId,
    uint256 amount,
    uint256 actualRecovery,
    StepState state
  );
  event PlanFinalized(
    bytes32 indexed loanId,
    uint256 totalRecovered,
    uint256 opsFeeCharged,
    uint256 surplusToBorrower,
    uint256 lenderHaircut,
    bool badDebt
  );

  error PlanAlreadyOpen();
  error PlanNotOpen();
  error PlanFinalised();
  error ZeroAmount();
  error NotResolved();
  error BadIndexSet();

  constructor(
    address admin,
    address operator,
    address keeper,
    address _vault,
    address _loanManager,
    address _ctf,
    address _settlementAsset
  ) {
    require(_vault != address(0) && _loanManager != address(0), 'Exec: zero addr');
    require(_ctf != address(0) && _settlementAsset != address(0), 'Exec: zero addr');
    _grantRole(DEFAULT_ADMIN_ROLE, admin);
    _grantRole(OPERATOR_ROLE, operator);
    if (keeper != address(0)) _grantRole(KEEPER_ROLE, keeper);
    vault = IRelayVaultExecutor(_vault);
    loanManager = IRelayLoanManagerExec(_loanManager);
    ctf = IConditionalTokens(_ctf);
    settlementAsset = _settlementAsset;
  }

  /* ─────────  PLAN LIFECYCLE  ───────── */

  /**
   * Records the recovery plan for a loan. Called once by the keeper after the
   * LoanManager flips the loan into LiquidationPending.
   *
   * `outstandingDebt` MUST equal the LoanManager's record at trigger time. The
   * keeper reads it on-chain (RelayLoanManager.getLoan) before calling this.
   */
  function openPlan(
    bytes32 loanId,
    address borrower,
    uint256 outstandingDebt,
    uint256 opsFlatFeeAtomic,
    uint256 opsResidualPctBps
  ) external onlyRole(KEEPER_ROLE) {
    Plan storage p = _plans[loanId];
    if (p.opened) revert PlanAlreadyOpen();
    require(borrower != address(0), 'Exec: zero borrower');
    require(opsResidualPctBps <= 10_000, 'Exec: bps OOB');

    p.loanId = loanId;
    p.borrower = borrower;
    p.outstandingDebt = outstandingDebt;
    p.opsFlatFeeAtomic = opsFlatFeeAtomic == 0 ? DEFAULT_OPS_FLAT_FEE : opsFlatFeeAtomic;
    p.opsResidualPctBps = opsResidualPctBps == 0 ? DEFAULT_OPS_RESIDUAL_BPS : opsResidualPctBps;
    p.opened = true;
    p.createdAt = block.timestamp;

    emit PlanOpened(
      loanId,
      borrower,
      outstandingDebt,
      p.opsFlatFeeAtomic,
      p.opsResidualPctBps,
      block.timestamp
    );
  }

  /**
   * Merges `amount` (YES, NO) pairs through the vault and credits the
   * recovered USDC to the plan. UMA-agnostic — always available for live
   * markets.
   */
  function executeMerge(
    bytes32 loanId,
    bytes32 conditionId,
    uint256 yesTokenId,
    uint256 noTokenId,
    uint256 amount
  ) external nonReentrant onlyRole(KEEPER_ROLE) {
    Plan storage p = _plans[loanId];
    if (!p.opened) revert PlanNotOpen();
    if (p.finalized) revert PlanFinalised();
    if (amount == 0) revert ZeroAmount();

    uint256 recovered = vault.executeMergeFromVault(
      loanId,
      conditionId,
      yesTokenId,
      noTokenId,
      amount
    );
    p.recoveredFloor += recovered;

    StepResult memory s = StepResult({
      stepType: StepType.Merge,
      conditionId: conditionId,
      yesTokenId: yesTokenId,
      noTokenId: noTokenId,
      indexSet: 0,
      amount: amount,
      actualRecovery: recovered,
      state: StepState.Executed
    });
    _steps[loanId].push(s);
    emit StepExecuted(
      loanId,
      _steps[loanId].length - 1,
      StepType.Merge,
      conditionId,
      amount,
      recovered,
      StepState.Executed
    );
  }

  /**
   * Redeems `amount` of the winning side after UMA / MockCTF resolution.
   * Reverts if `payoutDenominator(conditionId) == 0` (still in dispute window
   * or unresolved) — keeper must fall back to merge in that case.
   *
   * `indexSet`: the planner-observed bitmask (1 or 2 for binary markets).
   * The matching `winningTokenId` must be the CTF token id for that index.
   */
  function executeRedeem(
    bytes32 loanId,
    bytes32 conditionId,
    uint256 winningTokenId,
    uint256 indexSet,
    uint256 amount
  ) external nonReentrant onlyRole(KEEPER_ROLE) {
    Plan storage p = _plans[loanId];
    if (!p.opened) revert PlanNotOpen();
    if (p.finalized) revert PlanFinalised();
    if (amount == 0) revert ZeroAmount();
    if (indexSet != 1 && indexSet != 2) revert BadIndexSet();
    if (ctf.payoutDenominator(conditionId) == 0) revert NotResolved();

    uint256 recovered = vault.executeRedeemFromVault(
      loanId,
      conditionId,
      winningTokenId,
      indexSet,
      amount
    );
    p.recoveredFloor += recovered;

    StepResult memory s = StepResult({
      stepType: StepType.Redeem,
      conditionId: conditionId,
      // Revalon binary convention: indexSet=1 → YES, indexSet=2 → NO.
      // Indexers should use `indexSet` as the source of truth; the YES/NO
      // fields are populated for human-readable logs only.
      yesTokenId: indexSet == 1 ? winningTokenId : 0,
      noTokenId: indexSet == 2 ? winningTokenId : 0,
      indexSet: indexSet,
      amount: amount,
      actualRecovery: recovered,
      state: StepState.Executed
    });
    _steps[loanId].push(s);
    emit StepExecuted(
      loanId,
      _steps[loanId].length - 1,
      StepType.Redeem,
      conditionId,
      amount,
      recovered,
      StepState.Executed
    );
  }

  /**
   * Records the result of an off-chain residual sale. OZ Defender executes the
   * swap (Polymarket order book), the resulting USDC is transferred into the
   * vault, then the keeper calls this to commit the recovery to the plan.
   *
   * `usdcReceived` is the gross sale proceeds — the 5% ops fee is computed at
   * finalisation by aggregating across all residual sales for the plan.
   *
   * The borrower's residual tokens are debited from the vault's collateral
   * ledger via vault.debitMergedCollateral (kept as a separate call so the
   * Defender swap-and-record flow stays modular).
   */
  function recordResidualSale(
    bytes32 loanId,
    bytes32 conditionId,
    uint256 tokenId,
    uint256 amount,
    uint256 usdcReceived
  ) external onlyRole(KEEPER_ROLE) {
    Plan storage p = _plans[loanId];
    if (!p.opened) revert PlanNotOpen();
    if (p.finalized) revert PlanFinalised();
    if (amount == 0) revert ZeroAmount();

    // Effects first (CEI): record plan recovery before touching vault accounting.
    p.recoveredResidual += usdcReceived;

    // Defender flow already topped up vault liquidity; just record the credit.
    // Trusted boundary: immutable vault + KEEPER_ROLE + non-reentrant flow.
    vault.recordRecoveryCredit(usdcReceived);

    StepResult memory s = StepResult({
      stepType: StepType.ResidualSale,
      conditionId: conditionId,
      yesTokenId: tokenId,
      noTokenId: 0,
      indexSet: 0,
      amount: amount,
      actualRecovery: usdcReceived,
      state: StepState.Executed
    });
    _steps[loanId].push(s);
    emit StepExecuted(
      loanId,
      _steps[loanId].length - 1,
      StepType.ResidualSale,
      conditionId,
      amount,
      usdcReceived,
      StepState.Executed
    );
  }

  /**
   * Closes out the plan. Computes total ops fee as
   *   ops_total = ops_flat_fee + (recoveredResidual * opsResidualPctBps / 10_000)
   * and delegates the actual ledger close (surplus payout / bad-debt
   * absorption) to RelayLoanManager.closeLiquidated.
   */
  function finalize(
    bytes32 loanId
  )
    external
    nonReentrant
    onlyRole(KEEPER_ROLE)
    returns (uint256 surplus, uint256 haircut, bool badDebt)
  {
    Plan storage p = _plans[loanId];
    if (!p.opened) revert PlanNotOpen();
    if (p.finalized) revert PlanFinalised();

    uint256 totalRecovered = p.recoveredFloor + p.recoveredResidual;
    uint256 opsFee = p.opsFlatFeeAtomic;
    if (p.recoveredResidual > 0) {
      opsFee += (p.recoveredResidual * p.opsResidualPctBps) / 10_000;
    }
    // Bound ops fee by what we actually recovered — never charge negative.
    if (opsFee > totalRecovered) opsFee = totalRecovered;

    p.finalized = true;
    p.finalizedAt = block.timestamp;

    // Trusted external boundary: immutable LoanManager controlled by protocol
    // roles. We persist returned accounting outputs for auditability.
    (surplus, haircut, badDebt) = loanManager.closeLiquidated(loanId, totalRecovered, opsFee);
    p.surplusToBorrower = surplus;
    p.lenderHaircut = haircut;
    p.badDebt = badDebt;

    emit PlanFinalized(loanId, totalRecovered, opsFee, surplus, haircut, badDebt);
  }

  /* ─────────  VIEWS  ───────── */

  function getPlan(bytes32 loanId) external view returns (Plan memory) {
    return _plans[loanId];
  }

  function getSteps(bytes32 loanId) external view returns (StepResult[] memory) {
    return _steps[loanId];
  }

  /**
   * UMA / resolution check (used by the keeper before choosing redeem vs
   * merge). Returns true if the CTF reports a non-zero payout denominator,
   * which on mainnet means UMA's Optimistic Oracle has settled the market
   * and the dispute window is closed.
   */
  function isMarketResolved(bytes32 conditionId) external view returns (bool) {
    return ctf.payoutDenominator(conditionId) > 0;
  }
}

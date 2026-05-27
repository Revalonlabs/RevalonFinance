// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControl} from '@openzeppelin/contracts/access/AccessControl.sol';
import {ECDSA} from '@openzeppelin/contracts/utils/cryptography/ECDSA.sol';
import {EIP712} from '@openzeppelin/contracts/utils/cryptography/EIP712.sol';
import {IERC20} from '@openzeppelin/contracts/token/ERC20/IERC20.sol';
import {SafeERC20} from '@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol';
import {ReentrancyGuard} from '@openzeppelin/contracts/utils/ReentrancyGuard.sol';

import {RelayPolicyRegistry} from './RelayPolicyRegistry.sol';

interface IRelayVault {
  function pullCollateral(
    bytes32 loanId,
    address from,
    uint256[] calldata tokenIds,
    uint256[] calldata amounts
  ) external;
  function releaseCollateral(
    bytes32 loanId,
    address to,
    uint256[] calldata tokenIds,
    uint256[] calldata amounts
  ) external;
  function payOut(address to, uint256 amount, bytes32 loanId, string calldata reason) external;
  function recordRepayment(uint256 amount) external;
}

interface IRelayLendingPool {
  function accrueYield(uint256 feeAmount) external;
  function notifyDeployment(int256 delta) external;
  function absorbBadDebt(uint256 shortfall) external returns (uint256 lenderHaircut);
}

/**
 * RelayLoanManager
 *
 * Verifies a backend-signed Quote (EIP-712), pulls ERC-1155 collateral into the vault,
 * disburses USDC to the borrower, and records the loan. Repayment closes the loan and
 * routes the fee through the LendingPool.accrueYield split.
 *
 * Loan lifecycle:
 *
 *   Active ──repayFullAndClose──► Repaid
 *      │
 *      └─(maturityTs)─► Overdue ──repayFullAndClose──► Repaid
 *                           │
 *                           └─(gracePeriodEnds)─► LiquidationPending
 *                                                       │
 *                                                       └─closeLiquidated─► Liquidated
 *
 *   Repay is permitted in BOTH Active and Overdue states (no late fee in v1).
 *   Only the keeper (KEEPER_ROLE) can transition Active→Overdue and Overdue→Pending.
 *   Only the executor (EXECUTOR_ROLE) can finalise a liquidation.
 *
 * The 7 mandatory openLoan guards (system design §5.2):
 *   1.  q.expiresAt > block.timestamp                  (quote not expired)
 *   2.  consumedQuoteHash[hash] == false               (quote not consumed)
 *   3.  ECDSA.recover(hash, sig) == policySigner       (valid signature)
 *   4.  msg.sender == q.borrower                       (correct borrower)
 *   5.  keccak256(bundle) == q.collateralHash          (bundle matches commitment)
 *   6.  systemMode == NORMAL                           (system operational)
 *   7.  q.principal + outstanding[borrower] <= caps    (within caps)
 *
 *   plus: nonce single-use & policyVersion match active.
 */
contract RelayLoanManager is AccessControl, EIP712, ReentrancyGuard {
  using SafeERC20 for IERC20;
  using ECDSA for bytes32;

  bytes32 public constant ADMIN_ROLE = keccak256('ADMIN_ROLE');
  /// @notice Keeper role: may flip Active→Overdue and Overdue→LiquidationPending.
  bytes32 public constant KEEPER_ROLE = keccak256('KEEPER_ROLE');
  /// @notice Executor role: may finalise a liquidation. Granted to RelayLiquidationExecutor.
  bytes32 public constant EXECUTOR_ROLE = keccak256('EXECUTOR_ROLE');

  /// EIP-712 typed-data type hashes
  bytes32 public constant QUOTE_TYPEHASH =
    keccak256(
      'Quote(address borrower,uint256 principal,uint256 fee,uint256 debtAtMaturity,uint64 maturityTs,uint64 expiresAt,bytes32 collateralHash,uint64 policyVersion,bytes32 nonce,address settlementAsset)'
    );

  /// @notice Default 48 hour grace window between maturity and liquidation. The
  /// constructor accepts an override so testnet deployments can shorten it for
  /// rapid demo cycles. Stored mutable so governance can update it once a
  /// timelock proposal lands; the constructor seeds the immutable default.
  uint48 public constant DEFAULT_GRACE_PERIOD = 48 hours;
  uint48 public gracePeriod;

  enum LoanState {
    None, // 0 — unused
    Active, // 1 — open, before maturity
    Repaid, // 2 — closed via repayFullAndClose
    Overdue, // 3 — matured but within grace period
    LiquidationPending, // 4 — grace expired, executor scheduled
    Liquidated // 5 — closed by executor (closeLiquidated)
  }

  struct Quote {
    address borrower;
    uint256 principal;
    uint256 fee;
    uint256 debtAtMaturity;
    uint64 maturityTs;
    uint64 expiresAt;
    bytes32 collateralHash;
    uint64 policyVersion;
    bytes32 nonce;
    address settlementAsset;
  }

  struct CollateralLeg {
    uint256 tokenId;
    uint256 amount;
  }

  struct LoanRecord {
    address borrower;
    uint128 principal;
    uint128 fee;
    uint128 debtAtMaturity;
    uint128 outstandingDebt;
    uint64 openedAt;
    uint64 maturityTs;
    LoanState state;
    bytes32 collateralHash;
    uint64 policyVersion;
    address settlementAsset;
    /// @notice Wall-clock at which the loan flipped Active→Overdue (set by markOverdue).
    uint48 gracePeriodEndsAt;
    /// @notice True when liquidation closed without fully recovering the debt.
    bool badDebt;
  }

  IRelayVault public immutable vault;
  RelayPolicyRegistry public immutable policyRegistry;
  IRelayLendingPool public immutable lendingPool;
  address public immutable conditionalTokens;
  /// @notice Where ops-fee proceeds from liquidations go (also receives the
  /// treasury share of repaid fees through LendingPool.accrueYield).
  address public treasury;

  /// @dev quoteHash → consumed flag
  mapping(bytes32 => bool) public consumedQuoteHash;
  /// @dev borrower → nonce → consumed flag
  mapping(address => mapping(bytes32 => bool)) public consumedNonce;
  /// @dev loanId → record
  mapping(bytes32 => LoanRecord) private _loans;
  /// @dev loanId → token leg list (for vault interactions)
  mapping(bytes32 => CollateralLeg[]) private _loanLegs;
  /// @dev borrower → outstanding principal across active loans (cap enforcement)
  mapping(address => uint256) public outstandingByBorrower;
  /// @dev sum of all active outstanding principal (global cap enforcement)
  uint256 public globalOutstanding;
  /// @dev monotonic loan counter for deterministic loanId assignment
  uint256 public loanCounter;

  event LoanOpened(
    bytes32 indexed loanId,
    address indexed borrower,
    bytes32 indexed quoteHash,
    uint256 principal,
    uint256 fee,
    uint256 debtAtMaturity,
    uint64 maturityTs,
    uint64 policyVersion
  );
  event LoanRepaid(
    bytes32 indexed loanId,
    address indexed borrower,
    uint256 totalRepaid,
    uint256 fee
  );
  /// @notice Emitted when a matured loan enters the 48h grace window.
  event LoanOverdue(bytes32 indexed loanId, uint64 maturedAt, uint48 gracePeriodEndsAt);
  /// @notice Emitted when grace expires and the executor is cleared to start recovery.
  event LiquidationTriggered(bytes32 indexed loanId, uint256 triggeredAt);
  /// @notice Emitted from closeLiquidated after the executor finalises recovery.
  event LoanClosedByLiquidation(
    bytes32 indexed loanId,
    uint256 recoveredUsdc,
    uint256 opsFeeAtomic,
    uint256 surplusToBorrower,
    uint256 lenderHaircut,
    bool badDebt
  );
  event GracePeriodUpdated(uint48 oldValue, uint48 newValue);
  event TreasuryUpdated(address indexed previousTreasury, address indexed newTreasury);

  error QuoteExpired();
  error QuoteAlreadyUsed();
  error NonceAlreadyUsed();
  error BadSignature();
  error WrongBorrower();
  error CollateralMismatch();
  error WrongMode();
  error CapExceeded();
  error PolicyVersionMismatch();
  error PrincipalOutOfRange();
  error TermOutOfRange();
  error LoanNotRepayable();
  error WrongAsset();
  error NotMatured();
  error NotOverdue();
  error GraceStillActive();
  error BadState();

  modifier onlyExecutor() {
    require(hasRole(EXECUTOR_ROLE, msg.sender) || hasRole(ADMIN_ROLE, msg.sender), 'LM: !executor');
    _;
  }

  modifier onlyKeeper() {
    require(hasRole(KEEPER_ROLE, msg.sender) || hasRole(ADMIN_ROLE, msg.sender), 'LM: !keeper');
    _;
  }

  constructor(
    address admin,
    address _vault,
    address _registry,
    address _pool,
    address _ctf,
    address _treasury,
    uint48 _gracePeriod
  ) EIP712('RevalonLoanManager', '1') {
    require(
      _vault != address(0) && _registry != address(0) && _pool != address(0),
      'LM: zero addr'
    );
    require(_treasury != address(0), 'LM: zero treasury');
    _grantRole(DEFAULT_ADMIN_ROLE, admin);
    _grantRole(ADMIN_ROLE, admin);
    vault = IRelayVault(_vault);
    policyRegistry = RelayPolicyRegistry(_registry);
    lendingPool = IRelayLendingPool(_pool);
    conditionalTokens = _ctf;
    treasury = _treasury;
    gracePeriod = _gracePeriod == 0 ? DEFAULT_GRACE_PERIOD : _gracePeriod;
  }

  /* ───────────────────  GOVERNANCE  ─────────────────── */

  /**
   * Updates the grace window. Mainnet should pin this to 48h; testnet can
   * lower it (e.g. 10 minutes) for accelerated liquidation demos.
   */
  function setGracePeriod(uint48 newValue) external onlyRole(ADMIN_ROLE) {
    require(newValue > 0 && newValue <= 30 days, 'LM: grace OOB');
    emit GracePeriodUpdated(gracePeriod, newValue);
    gracePeriod = newValue;
  }

  function setTreasury(address newTreasury) external onlyRole(ADMIN_ROLE) {
    require(newTreasury != address(0), 'LM: zero treasury');
    emit TreasuryUpdated(treasury, newTreasury);
    treasury = newTreasury;
  }

  /* ───────────────────  OPEN LOAN  ─────────────────── */

  /**
   * Opens a loan against ERC-1155 collateral. Pulls the bundle into the vault and
   * disburses `principal` USDC from the vault to the borrower.
   *
   * Bundle is the canonical (tokenId, amount) list. Its keccak256 hash MUST equal
   * q.collateralHash (computed off-chain by the Go underwriting service).
   */
  function openLoan(
    Quote calldata q,
    bytes calldata signature,
    CollateralLeg[] calldata bundle
  ) external nonReentrant returns (bytes32 loanId) {
    // (6) System operational
    RelayPolicyRegistry.SystemMode mode = policyRegistry.systemMode();
    if (mode != RelayPolicyRegistry.SystemMode.NORMAL) revert WrongMode();
    // Private beta: on-chain borrower allowlist (no API/invite bypass).
    if (!policyRegistry.isBorrowerAllowlisted(msg.sender)) revert WrongBorrower();
    // (1) Quote not expired
    if (q.expiresAt <= block.timestamp) revert QuoteExpired();
    // (4) Correct borrower
    if (q.borrower != msg.sender) revert WrongBorrower();
    // Policy version matches active
    if (q.policyVersion != policyRegistry.policyVersion()) revert PolicyVersionMismatch();

    // Term & principal sanity (we trust signed quote but this is cheap defence-in-depth).
    if (q.principal < policyRegistry.minLoanPrincipal()) revert PrincipalOutOfRange();
    uint64 term = q.maturityTs > block.timestamp ? uint64(q.maturityTs - block.timestamp) : 0;
    if (term < policyRegistry.minLoanTermSeconds() || term > policyRegistry.maxLoanTermSeconds()) {
      revert TermOutOfRange();
    }

    // Compute typed-data hash — this is the message KMS signed.
    bytes32 qHash = _hashQuote(q);

    // (2) Quote not already consumed
    if (consumedQuoteHash[qHash]) revert QuoteAlreadyUsed();
    // Nonce single-use
    if (consumedNonce[q.borrower][q.nonce]) revert NonceAlreadyUsed();

    // (3) Valid signature
    address signer = qHash.recover(signature);
    if (signer != policyRegistry.policySigner() || signer == address(0)) revert BadSignature();

    // (5) Collateral matches commitment
    bytes32 bHash = _hashBundle(bundle);
    if (bHash != q.collateralHash) revert CollateralMismatch();

    // (7) Within caps
    uint256 newOutstanding = outstandingByBorrower[q.borrower] + q.principal;
    if (newOutstanding > policyRegistry.perBorrowerCap()) revert CapExceeded();
    if (globalOutstanding + q.principal > policyRegistry.globalCap()) revert CapExceeded();

    // Effects: mark consumed, allocate loanId, record state.
    consumedQuoteHash[qHash] = true;
    consumedNonce[q.borrower][q.nonce] = true;

    unchecked {
      loanCounter++;
    }
    loanId = keccak256(abi.encodePacked(address(this), q.borrower, q.nonce, loanCounter));

    _loans[loanId] = LoanRecord({
      borrower: q.borrower,
      principal: uint128(q.principal),
      fee: uint128(q.fee),
      debtAtMaturity: uint128(q.debtAtMaturity),
      outstandingDebt: uint128(q.debtAtMaturity),
      openedAt: uint64(block.timestamp),
      maturityTs: q.maturityTs,
      state: LoanState.Active,
      collateralHash: q.collateralHash,
      policyVersion: q.policyVersion,
      settlementAsset: q.settlementAsset,
      gracePeriodEndsAt: 0,
      badDebt: false
    });
    outstandingByBorrower[q.borrower] = newOutstanding;
    globalOutstanding += q.principal;

    // Persist legs & expand bundle into parallel arrays for the vault call.
    uint256 n = bundle.length;
    uint256[] memory ids = new uint256[](n);
    uint256[] memory amounts = new uint256[](n);
    for (uint256 i = 0; i < n; i++) {
      _loanLegs[loanId].push(bundle[i]);
      ids[i] = bundle[i].tokenId;
      amounts[i] = bundle[i].amount;
    }

    // Interactions: pull ERC-1155 from borrower, disburse USDC from vault, notify pool.
    vault.pullCollateral(loanId, q.borrower, ids, amounts);
    vault.payOut(q.borrower, q.principal, loanId, 'openLoan');
    lendingPool.notifyDeployment(int256(q.principal));

    emit LoanOpened(
      loanId,
      q.borrower,
      qHash,
      q.principal,
      q.fee,
      q.debtAtMaturity,
      q.maturityTs,
      q.policyVersion
    );
  }

  /* ───────────────────  REPAY LOAN  ─────────────────── */

  /**
   * Borrower pays back the full outstanding debt (principal + origination fee)
   * and reclaims collateral. Accepted from BOTH `Active` and `Overdue` states —
   * the grace period exists precisely so borrowers can repay penalty-free for
   * 48 hours past maturity (system design §2.4).
   *
   * Liquidation-pending loans MUST go through the executor — repay is locked
   * once the keeper has begun the recovery sequence.
   */
  function repayFullAndClose(bytes32 loanId) external nonReentrant {
    LoanRecord storage l = _loans[loanId];
    if (l.state != LoanState.Active && l.state != LoanState.Overdue) revert LoanNotRepayable();
    require(l.borrower == msg.sender, 'LM: !borrower');

    uint256 totalRepay = uint256(l.outstandingDebt);
    uint256 fee = l.fee;

    // Effects
    l.outstandingDebt = 0;
    l.state = LoanState.Repaid;
    outstandingByBorrower[l.borrower] -= l.principal;
    globalOutstanding -= l.principal;

    CollateralLeg[] memory legs = _loanLegs[loanId];
    uint256 n = legs.length;
    uint256[] memory ids = new uint256[](n);
    uint256[] memory amts = new uint256[](n);
    for (uint256 i = 0; i < n; i++) {
      ids[i] = legs[i].tokenId;
      amts[i] = legs[i].amount;
    }

    // Interactions: pull USDC from borrower into vault accounting, return collateral.
    IERC20(l.settlementAsset).safeTransferFrom(msg.sender, address(vault), totalRepay);
    vault.recordRepayment(totalRepay);
    vault.releaseCollateral(loanId, msg.sender, ids, amts);
    lendingPool.notifyDeployment(-int256(uint256(l.principal)));
    // Yield split applies to the fee component.
    if (fee > 0) lendingPool.accrueYield(fee);

    emit LoanRepaid(loanId, msg.sender, totalRepay, fee);
  }

  /* ───────────────────  KEEPER TRANSITIONS  ─────────────────── */

  /**
   * Flips an active loan whose maturity has passed into Overdue. Borrower
   * still has `gracePeriod` to repay penalty-free; only after that the
   * executor may be cleared via `triggerLiquidation`.
   *
   * Idempotent — calling twice for the same loanId silently no-ops if already
   * Overdue (so the keeper job stays simple even with retries).
   */
  function markOverdue(bytes32 loanId) external onlyKeeper {
    LoanRecord storage l = _loans[loanId];
    if (l.state == LoanState.Overdue || l.state == LoanState.LiquidationPending) {
      return; // already past Active; nothing to do
    }
    if (l.state != LoanState.Active) revert BadState();
    if (block.timestamp <= l.maturityTs) revert NotMatured();

    l.state = LoanState.Overdue;
    l.gracePeriodEndsAt = uint48(uint256(l.maturityTs) + gracePeriod);
    emit LoanOverdue(loanId, l.maturityTs, l.gracePeriodEndsAt);
  }

  /**
   * Confirms that the grace window has expired and authorises the executor to
   * begin recovery. The executor MUST observe `LiquidationPending` (or its own
   * post-trigger state in DB) before invoking any merge/redeem/sell step.
   *
   * Idempotent.
   */
  function triggerLiquidation(bytes32 loanId) external onlyKeeper {
    LoanRecord storage l = _loans[loanId];
    if (l.state == LoanState.LiquidationPending) return;
    if (l.state != LoanState.Overdue) revert NotOverdue();
    if (block.timestamp <= l.gracePeriodEndsAt) revert GraceStillActive();

    l.state = LoanState.LiquidationPending;
    emit LiquidationTriggered(loanId, block.timestamp);
  }

  /**
   * Convenience for monitoring & debug — does NOT advance state.
   */
  function isGraceExpired(bytes32 loanId) external view returns (bool) {
    LoanRecord storage l = _loans[loanId];
    if (l.state != LoanState.Overdue) return false;
    return block.timestamp > l.gracePeriodEndsAt;
  }

  /* ───────────────────  LIQUIDATION CLOSE  ─────────────────── */

  /**
   * Closes a loan after the executor has finished its recovery sequence.
   * Called by RelayLiquidationExecutor (which holds EXECUTOR_ROLE).
   *
   * Fee waterfall (system design §3.2 + §7):
   *
   *   recoveredUsdc lives in the vault's `liquidityReserve` (the executor's
   *   merge/redeem/residual-sale steps recorded credits there).
   *
   *   1. Treasury takes `opsFeeAtomic` first (0.50 USDC flat + 5% of any
   *      residual sale proceeds). Bounded by `recoveredUsdc` — if the recovery
   *      didn't even cover the ops fee, treasury gets whatever was recovered.
   *   2. Remaining `available` is applied to outstanding debt. If `available
   *      >= owed`, the surplus returns to the borrower. The fee component of
   *      the recovered USDC (anything above principal) is run through
   *      `lendingPool.accrueYield` — the 60/30/10 split.
   *   3. If `available < owed`, the shortfall is absorbed via
   *      `lendingPool.absorbBadDebt`: reserve fund first, then proportional
   *      lender NAV haircut.
   *
   * Surplus is paid out from the vault to the borrower wallet (no automatic
   * return of ERC-1155 collateral — at this point the underlying positions
   * have already been merged / redeemed / sold).
   */
  function closeLiquidated(
    bytes32 loanId,
    uint256 recoveredUsdc,
    uint256 opsFeeAtomic
  )
    external
    onlyExecutor
    nonReentrant
    returns (uint256 surplusToBorrower, uint256 lenderHaircut, bool isBadDebt)
  {
    LoanRecord storage l = _loans[loanId];
    if (
      l.state != LoanState.LiquidationPending &&
      l.state != LoanState.Overdue &&
      l.state != LoanState.Active
    ) {
      revert BadState();
    }

    address borrower = l.borrower;
    uint256 owed = uint256(l.outstandingDebt);
    uint256 principal = uint256(l.principal);

    // Effects — close the loan before any external value movement.
    l.outstandingDebt = 0;
    l.state = LoanState.Liquidated;
    outstandingByBorrower[borrower] -= principal;
    globalOutstanding -= principal;

    // (1) Ops fee → treasury. Bounded by what was recovered.
    uint256 paidOpsFee = opsFeeAtomic;
    if (paidOpsFee > recoveredUsdc) paidOpsFee = recoveredUsdc;
    uint256 available = recoveredUsdc - paidOpsFee;
    bool badDebtPath = available < owed;
    // Effects-first annotation for analyzers/reviewers: once liquidation closes,
    // snapshot bad-debt intent before any downstream external value movement.
    l.badDebt = badDebtPath;

    if (paidOpsFee > 0) {
      vault.payOut(treasury, paidOpsFee, loanId, 'liquidation_ops_fee');
    }

    if (!badDebtPath) {
      // (2) Lenders whole. Fee component of recovered USDC fuels the
      // 60/30/10 split through accrueYield.
      surplusToBorrower = available - owed;
      uint256 feeRecovered = owed > principal ? owed - principal : 0;
      if (feeRecovered > 0) {
        lendingPool.accrueYield(feeRecovered);
      }
      if (surplusToBorrower > 0) {
        vault.payOut(borrower, surplusToBorrower, loanId, 'liquidation_surplus');
      }
      isBadDebt = false;
    } else {
      // (3) Shortfall. Reserve fund first, then proportional lender haircut.
      uint256 shortfall = owed - available;
      lenderHaircut = lendingPool.absorbBadDebt(shortfall);
      isBadDebt = true;
    }

    lendingPool.notifyDeployment(-int256(principal));

    emit LoanClosedByLiquidation(
      loanId,
      recoveredUsdc,
      paidOpsFee,
      surplusToBorrower,
      lenderHaircut,
      isBadDebt
    );
  }

  /* ───────────────────  VIEWS  ─────────────────── */

  function getLoan(bytes32 loanId) external view returns (LoanRecord memory) {
    return _loans[loanId];
  }

  function getLoanLegs(bytes32 loanId) external view returns (CollateralLeg[] memory) {
    return _loanLegs[loanId];
  }

  /// EIP-712 helpers — exposed for Go signer & frontend.
  function quoteHash(Quote calldata q) external view returns (bytes32) {
    return _hashQuote(q);
  }

  function bundleHash(CollateralLeg[] calldata bundle) external pure returns (bytes32) {
    return _hashBundle(bundle);
  }

  function domainSeparatorView() external view returns (bytes32) {
    return _domainSeparatorV4();
  }

  function _hashQuote(Quote calldata q) internal view returns (bytes32) {
    bytes32 structHash = keccak256(
      abi.encode(
        QUOTE_TYPEHASH,
        q.borrower,
        q.principal,
        q.fee,
        q.debtAtMaturity,
        q.maturityTs,
        q.expiresAt,
        q.collateralHash,
        q.policyVersion,
        q.nonce,
        q.settlementAsset
      )
    );
    return _hashTypedDataV4(structHash);
  }

  function _hashBundle(CollateralLeg[] calldata bundle) internal pure returns (bytes32) {
    bytes memory packed = new bytes(0);
    for (uint256 i = 0; i < bundle.length; i++) {
      packed = abi.encodePacked(packed, bundle[i].tokenId, bundle[i].amount);
    }
    return keccak256(packed);
  }
}

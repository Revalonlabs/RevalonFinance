// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControl} from '@openzeppelin/contracts/access/AccessControl.sol';

/**
 * RelayPolicyRegistry
 *
 * Stores all tunable parameters for the Revalon protocol:
 * - policy signer (matches private key in AWS KMS)
 * - LTV bps (floor + risk buckets)
 * - system mode (NORMAL | QUOTE_PAUSE | BORROW_PAUSE | REPAY_ONLY)
 * - per-borrower & global caps
 * - origination fee tiers
 * - policy version (monotonic, embedded in every signed quote)
 *
 * Owned by a Gnosis Safe → TimelockController in production. Most setters require GOVERNANCE_ROLE
 * which is granted only to the timelock; emergency setters that pause without delay require
 * EMERGENCY_ROLE which is granted to the multisig directly.
 */
contract RelayPolicyRegistry is AccessControl {
  bytes32 public constant GOVERNANCE_ROLE = keccak256('GOVERNANCE_ROLE');
  bytes32 public constant EMERGENCY_ROLE = keccak256('EMERGENCY_ROLE');
  /// @notice Beta ops: add/remove borrower allowlist entries (keeper hot wallet in testnet).
  bytes32 public constant BETA_OPS_ROLE = keccak256('BETA_OPS_ROLE');

  enum SystemMode {
    NORMAL,
    QUOTE_PAUSE,
    BORROW_PAUSE,
    REPAY_ONLY
  }

  struct FeeTier {
    // Inclusive floor share lower bound, in bps.
    uint16 minFloorShareBps;
    // Inclusive max term in seconds.
    uint64 maxTermSeconds;
    // Origination fee in bps applied to principal.
    uint16 feeBps;
  }

  address public policySigner;
  SystemMode public systemMode;
  uint16 public ltvFloorBps; // default 8500 (85%)
  uint16 public ltvRiskBps; // default 2500 (25%)
  uint16 public ltvKalshiFloorBps; // default 7000 (70%)
  uint16 public ltvKalshiRiskBps; // default 1500 (15%)
  uint64 public maxLoanTermSeconds; // default 60 days
  uint64 public minLoanTermSeconds; // default 1 day
  uint64 public quoteValiditySeconds; // default 5 minutes
  uint256 public perBorrowerCap; // pilot: 500 USDC (atomic)
  uint256 public globalCap; // pilot: 10_000 USDC (atomic)
  uint256 public minLoanPrincipal; // pilot: 100 USDC
  uint256 public kalshiSecurityDepositBps; // 2000 = 20%
  uint16 public kalshiFeePremiumBps; // 50 = +0.5%

  /// Monotonically increasing — embedded in every quote.
  uint64 public policyVersion;

  /// @dev Origination fee tiers, evaluated in order. First match wins.
  FeeTier[] private _feeTiers;

  string public pauseReason;

  /// @dev Private-beta borrower gate. When `allowlistRequired` is true, only
  /// allowlisted addresses may open loans (enforced in RelayLoanManager).
  mapping(address => bool) public betaAllowlist;
  bool public allowlistRequired;

  event PolicySignerUpdated(
    address indexed oldSigner,
    address indexed newSigner,
    uint64 newVersion
  );
  event SystemModeUpdated(SystemMode mode, string reason, uint64 newVersion);
  event LTVUpdated(
    uint16 floorBps,
    uint16 riskBps,
    uint16 kalshiFloorBps,
    uint16 kalshiRiskBps,
    uint64 newVersion
  );
  event CapsUpdated(uint256 perBorrowerCap, uint256 globalCap, uint64 newVersion);
  event TermsUpdated(
    uint64 minTerm,
    uint64 maxTerm,
    uint64 quoteValidity,
    uint256 minPrincipal,
    uint64 newVersion
  );
  event KalshiParamsUpdated(uint256 securityDepositBps, uint16 feePremiumBps, uint64 newVersion);
  event FeeTiersUpdated(uint64 newVersion);
  event BorrowerAllowlisted(address indexed borrower);
  event BorrowerRemovedFromAllowlist(address indexed borrower);
  event AllowlistRequiredUpdated(bool required, uint64 newVersion);

  error InvalidLTV();
  error InvalidTerm();
  error InvalidCap();

  constructor(address admin, address governance, address emergency, address betaOps) {
    require(
      admin != address(0) && governance != address(0) && emergency != address(0),
      'PolicyRegistry: zero addr'
    );
    _grantRole(DEFAULT_ADMIN_ROLE, admin);
    _grantRole(GOVERNANCE_ROLE, governance);
    _grantRole(EMERGENCY_ROLE, emergency);
    if (betaOps != address(0)) {
      _grantRole(BETA_OPS_ROLE, betaOps);
    }

    ltvFloorBps = 8500;
    ltvRiskBps = 2500;
    ltvKalshiFloorBps = 7000;
    ltvKalshiRiskBps = 1500;
    maxLoanTermSeconds = 60 days;
    minLoanTermSeconds = 1 days;
    quoteValiditySeconds = 5 minutes;
    perBorrowerCap = 500 * 1e6;
    globalCap = 10_000 * 1e6;
    minLoanPrincipal = 100 * 1e6;
    kalshiSecurityDepositBps = 2000;
    kalshiFeePremiumBps = 50;
    systemMode = SystemMode.NORMAL;
    policyVersion = 1;
    allowlistRequired = true;

    // Default tiers per system design §7.2:
    //  Tier 1 — Floor heavy: floorShare ≥ 80% & term ≤ 30d  → 0.5%
    //  Tier 2 — Mixed:        floorShare ≥ 40% or term ≤ 60d → 1.0%
    //  Tier 3 — Risk heavy:   else                            → 1.5%
    _feeTiers.push(FeeTier({minFloorShareBps: 8000, maxTermSeconds: 30 days, feeBps: 50}));
    _feeTiers.push(FeeTier({minFloorShareBps: 4000, maxTermSeconds: 60 days, feeBps: 100}));
    _feeTiers.push(FeeTier({minFloorShareBps: 0, maxTermSeconds: type(uint64).max, feeBps: 150}));
  }

  /* ───────────────────  GOVERNANCE SETTERS  ─────────────────── */

  function setPolicySigner(address newSigner) external onlyRole(GOVERNANCE_ROLE) {
    require(newSigner != address(0), 'PolicyRegistry: signer=0');
    emit PolicySignerUpdated(policySigner, newSigner, _bumpVersion());
    policySigner = newSigner;
  }

  function setLTV(
    uint16 floorBps,
    uint16 riskBps,
    uint16 kalshiFloorBps,
    uint16 kalshiRiskBps
  ) external onlyRole(GOVERNANCE_ROLE) {
    if (floorBps > 9500 || riskBps > 5000 || kalshiFloorBps > 9000 || kalshiRiskBps > 4000) {
      revert InvalidLTV();
    }
    ltvFloorBps = floorBps;
    ltvRiskBps = riskBps;
    ltvKalshiFloorBps = kalshiFloorBps;
    ltvKalshiRiskBps = kalshiRiskBps;
    emit LTVUpdated(floorBps, riskBps, kalshiFloorBps, kalshiRiskBps, _bumpVersion());
  }

  function setCaps(uint256 _perBorrowerCap, uint256 _globalCap) external onlyRole(GOVERNANCE_ROLE) {
    if (_perBorrowerCap == 0 || _globalCap < _perBorrowerCap) revert InvalidCap();
    perBorrowerCap = _perBorrowerCap;
    globalCap = _globalCap;
    emit CapsUpdated(_perBorrowerCap, _globalCap, _bumpVersion());
  }

  function setTerms(
    uint64 _minTerm,
    uint64 _maxTerm,
    uint64 _quoteValidity,
    uint256 _minPrincipal
  ) external onlyRole(GOVERNANCE_ROLE) {
    if (_minTerm == 0 || _maxTerm < _minTerm || _quoteValidity == 0 || _minPrincipal == 0) {
      revert InvalidTerm();
    }
    minLoanTermSeconds = _minTerm;
    maxLoanTermSeconds = _maxTerm;
    quoteValiditySeconds = _quoteValidity;
    minLoanPrincipal = _minPrincipal;
    emit TermsUpdated(_minTerm, _maxTerm, _quoteValidity, _minPrincipal, _bumpVersion());
  }

  function setKalshiParams(
    uint256 _depositBps,
    uint16 _premiumBps
  ) external onlyRole(GOVERNANCE_ROLE) {
    require(_depositBps <= 5000, 'PolicyRegistry: deposit too high');
    require(_premiumBps <= 1000, 'PolicyRegistry: premium too high');
    kalshiSecurityDepositBps = _depositBps;
    kalshiFeePremiumBps = _premiumBps;
    emit KalshiParamsUpdated(_depositBps, _premiumBps, _bumpVersion());
  }

  function setFeeTiers(FeeTier[] calldata tiers) external onlyRole(GOVERNANCE_ROLE) {
    require(tiers.length > 0 && tiers.length <= 8, 'PolicyRegistry: tiers len');
    delete _feeTiers;
    for (uint256 i = 0; i < tiers.length; i++) {
      require(tiers[i].feeBps <= 500, 'PolicyRegistry: fee too high');
      _feeTiers.push(tiers[i]);
    }
    emit FeeTiersUpdated(_bumpVersion());
  }

  /* ───────────────────  EMERGENCY  ─────────────────── */

  function setSystemMode(
    SystemMode mode,
    string calldata reason
  ) external onlyRole(EMERGENCY_ROLE) {
    systemMode = mode;
    pauseReason = reason;
    emit SystemModeUpdated(mode, reason, _bumpVersion());
  }

  /* ───────────────────  PRIVATE BETA ALLOWLIST  ─────────────────── */

  function addToAllowlist(address borrower) external onlyRole(BETA_OPS_ROLE) {
    require(borrower != address(0), 'PolicyRegistry: zero borrower');
    betaAllowlist[borrower] = true;
    emit BorrowerAllowlisted(borrower);
  }

  function removeFromAllowlist(address borrower) external onlyRole(BETA_OPS_ROLE) {
    betaAllowlist[borrower] = false;
    emit BorrowerRemovedFromAllowlist(borrower);
  }

  function setAllowlistRequired(bool required) external onlyRole(GOVERNANCE_ROLE) {
    allowlistRequired = required;
    emit AllowlistRequiredUpdated(required, _bumpVersion());
  }

  function isBorrowerAllowlisted(address borrower) external view returns (bool) {
    if (!allowlistRequired) return true;
    return betaAllowlist[borrower];
  }

  /* ───────────────────  VIEWS  ─────────────────── */

  function feeTiers() external view returns (FeeTier[] memory) {
    return _feeTiers;
  }

  function feeTierCount() external view returns (uint256) {
    return _feeTiers.length;
  }

  /**
   * Resolve the origination fee in bps for the given (floorShareBps, termSeconds, isKalshi).
   * Adds Kalshi premium bps if applicable.
   */
  function resolveFeeBps(
    uint16 floorShareBps,
    uint64 termSeconds,
    bool isKalshi
  ) external view returns (uint16 feeBps) {
    for (uint256 i = 0; i < _feeTiers.length; i++) {
      FeeTier storage t = _feeTiers[i];
      if (floorShareBps >= t.minFloorShareBps && termSeconds <= t.maxTermSeconds) {
        feeBps = t.feeBps;
        break;
      }
    }
    if (isKalshi) feeBps += kalshiFeePremiumBps;
  }

  function _bumpVersion() internal returns (uint64 newVersion) {
    unchecked {
      policyVersion += 1;
    }
    return policyVersion;
  }
}

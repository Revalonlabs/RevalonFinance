// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from '@openzeppelin/contracts/token/ERC20/ERC20.sol';
import {AccessControl} from '@openzeppelin/contracts/access/AccessControl.sol';
import {IERC20} from '@openzeppelin/contracts/token/ERC20/IERC20.sol';
import {SafeERC20} from '@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol';
import {ReentrancyGuard} from '@openzeppelin/contracts/utils/ReentrancyGuard.sol';

interface IRelayVault {
  function depositLiquidity(address from, uint256 amount) external;
  function payOut(address to, uint256 amount, bytes32 loanId, string calldata reason) external;
  function liquidityReserve() external view returns (uint256);
}

/**
 * RelayLendingPool
 *
 * USDC ↔ rlUSDC accounting + yield distribution.
 *
 * - deposit(amount): pulls USDC, mints rlUSDC at currentExchangeRate, forwards USDC to vault.
 * - withdraw(rlUsdcAmount): burns rlUSDC, pays USDC at current rate. Earnings = USDC out - USDC in.
 * - accrueYield(feeAmount): called by LoanManager on repayment. 60% lender / 30% treasury / 10% reserve.
 *
 * Exchange rate scaled by 1e18: rate = (totalDeposits + totalAccruedYield) / totalSupply.
 * Starts at 1e18.
 */
contract RelayLendingPool is ERC20, AccessControl, ReentrancyGuard {
  using SafeERC20 for IERC20;

  bytes32 public constant LOAN_MANAGER_ROLE = keccak256('LOAN_MANAGER_ROLE');
  bytes32 public constant GOVERNANCE_ROLE = keccak256('GOVERNANCE_ROLE');

  uint256 public constant RATE_PRECISION = 1e18;
  /// Yield split bps. 6000 / 3000 / 1000 = 100%.
  uint16 public lenderSplitBps = 6000;
  uint16 public treasurySplitBps = 3000;
  uint16 public reserveSplitBps = 1000;

  IERC20 public immutable settlementAsset;
  IRelayVault public immutable vault;
  address public treasury;
  address public reserve;

  /// @notice Total USDC ever deposited (high-water sum). Used by /earn for cumulative metrics.
  uint256 public totalDepositsCumulative;
  /// @notice Total USDC currently allocated to lender principal + yield.
  uint256 public totalLenderAssets;
  /// @notice Total USDC paid into the reserve fund (covers bad debt).
  uint256 public reserveFundBalance;
  /// @notice Total USDC paid to the treasury (cumulative).
  uint256 public treasuryPaidCumulative;

  /// @notice Total deployed (= disbursed to borrowers and not yet repaid).
  uint256 public deployedCapital;

  event Deposited(address indexed lender, uint256 usdcIn, uint256 rlUsdcOut, uint256 exchangeRate);
  event Withdrawn(address indexed lender, uint256 rlUsdcIn, uint256 usdcOut, uint256 exchangeRate);
  event YieldAccrued(uint256 feeIn, uint256 toLenders, uint256 toTreasury, uint256 toReserve);
  event SplitsUpdated(uint16 lenderBps, uint16 treasuryBps, uint16 reserveBps);
  event TreasuryUpdated(address indexed newTreasury);
  event ReserveUpdated(address indexed newReserve);
  event DeployedCapitalChanged(int256 delta, uint256 newTotal);
  /**
   * Emitted whenever the pool absorbs a liquidation shortfall.
   * - `shortfall`         : total bad-debt requested by LoanManager.
   * - `fromReserveFund`   : amount paid out of `reserveFundBalance`.
   * - `lenderHaircut`     : remainder that reduced `totalLenderAssets`
   *                        (i.e. the lender NAV write-down).
   */
  event BadDebtAbsorbed(uint256 shortfall, uint256 fromReserveFund, uint256 lenderHaircut);

  constructor(
    address _vault,
    address _settlementAsset,
    address admin,
    address _treasury,
    address _reserve
  ) ERC20('Revalon Lender USDC', 'rlUSDC') {
    require(_vault != address(0) && _settlementAsset != address(0), 'Pool: zero addr');
    require(_treasury != address(0) && _reserve != address(0), 'Pool: zero addr');
    _grantRole(DEFAULT_ADMIN_ROLE, admin);
    _grantRole(GOVERNANCE_ROLE, admin);
    vault = IRelayVault(_vault);
    settlementAsset = IERC20(_settlementAsset);
    treasury = _treasury;
    reserve = _reserve;
  }

  function decimals() public pure override returns (uint8) {
    return 6;
  }

  /* ───────────────────  ADMIN  ─────────────────── */

  function setSplits(
    uint16 _lender,
    uint16 _treasury,
    uint16 _reserve
  ) external onlyRole(GOVERNANCE_ROLE) {
    require(uint256(_lender) + _treasury + _reserve == 10_000, 'Pool: splits != 100%');
    lenderSplitBps = _lender;
    treasurySplitBps = _treasury;
    reserveSplitBps = _reserve;
    emit SplitsUpdated(_lender, _treasury, _reserve);
  }

  function setTreasury(address t) external onlyRole(GOVERNANCE_ROLE) {
    require(t != address(0), 'Pool: zero');
    treasury = t;
    emit TreasuryUpdated(t);
  }

  function setReserve(address r) external onlyRole(GOVERNANCE_ROLE) {
    require(r != address(0), 'Pool: zero');
    reserve = r;
    emit ReserveUpdated(r);
  }

  /* ───────────────────  LENDER FLOW  ─────────────────── */

  /**
   * Deposit USDC into the pool. Mints rlUSDC at the current exchange rate.
   * Vault pulls the USDC via depositLiquidity (this contract holds LIQUIDITY_ROLE on the vault).
   */
  function deposit(uint256 usdcAmount) external nonReentrant returns (uint256 rlUsdcMinted) {
    require(usdcAmount > 0, 'Pool: zero');
    uint256 rate = exchangeRate();
    rlUsdcMinted = (usdcAmount * RATE_PRECISION) / rate;
    require(rlUsdcMinted > 0, 'Pool: dust');

    // Effects
    totalLenderAssets += usdcAmount;
    totalDepositsCumulative += usdcAmount;
    _mint(msg.sender, rlUsdcMinted);

    // Interactions: pull USDC into this contract, then forward to vault.
    settlementAsset.safeTransferFrom(msg.sender, address(this), usdcAmount);
    // Approve vault to pull from this contract.
    settlementAsset.forceApprove(address(vault), usdcAmount);
    vault.depositLiquidity(address(this), usdcAmount);

    emit Deposited(msg.sender, usdcAmount, rlUsdcMinted, rate);
  }

  /**
   * Burn rlUSDC and receive the equivalent USDC at the current exchange rate.
   * Will revert if vault liquidity is insufficient (queue handled off-chain).
   */
  function withdraw(uint256 rlUsdcAmount) external nonReentrant returns (uint256 usdcOut) {
    require(rlUsdcAmount > 0, 'Pool: zero');
    require(balanceOf(msg.sender) >= rlUsdcAmount, 'Pool: balance');
    uint256 rate = exchangeRate();
    usdcOut = (rlUsdcAmount * rate) / RATE_PRECISION;
    require(usdcOut > 0, 'Pool: dust');
    require(vault.liquidityReserve() >= usdcOut, 'Pool: insufficient liquidity');

    // Effects
    _burn(msg.sender, rlUsdcAmount);
    if (totalLenderAssets >= usdcOut) {
      totalLenderAssets -= usdcOut;
    } else {
      totalLenderAssets = 0;
    }

    // Interactions
    vault.payOut(msg.sender, usdcOut, bytes32(0), 'withdraw');
    emit Withdrawn(msg.sender, rlUsdcAmount, usdcOut, rate);
  }

  /* ───────────────────  YIELD (LoanManager)  ─────────────────── */

  /**
   * Called by the LoanManager when a borrower repays principal+fee. The fee is split:
   * 60% → lender NAV (causing exchange rate to rise)
   * 30% → treasury (paid out from vault to treasury wallet)
   * 10% → reserve (recorded internally, capital stays in vault)
   *
   * The `feeAmount` of USDC must already be sitting in the vault's liquidityReserve
   * (LoanManager.recordRepayment was called for principal+fee).
   */
  function accrueYield(uint256 feeAmount) external onlyRole(LOAN_MANAGER_ROLE) {
    if (feeAmount == 0) return;
    uint256 toLenders = (feeAmount * lenderSplitBps) / 10_000;
    uint256 toTreasury = (feeAmount * treasurySplitBps) / 10_000;
    uint256 toReserve = feeAmount - toLenders - toTreasury;

    // Effects
    totalLenderAssets += toLenders;
    reserveFundBalance += toReserve;
    treasuryPaidCumulative += toTreasury;

    // Treasury cash-out (if non-zero)
    if (toTreasury > 0) {
      vault.payOut(treasury, toTreasury, bytes32(0), 'treasury_split');
    }
    emit YieldAccrued(feeAmount, toLenders, toTreasury, toReserve);
  }

  /**
   * Track loan disbursement. LoanManager calls this when funds leave the vault on openLoan
   * and again on repayment to net out.
   */
  function notifyDeployment(int256 delta) external onlyRole(LOAN_MANAGER_ROLE) {
    if (delta >= 0) {
      deployedCapital += uint256(delta);
    } else {
      uint256 d = uint256(-delta);
      deployedCapital = deployedCapital >= d ? deployedCapital - d : 0;
    }
    emit DeployedCapitalChanged(delta, deployedCapital);
  }

  /**
   * Used by LiquidationExecutor when a liquidation results in a shortfall: charge the reserve
   * fund first, then proportionally reduce lender NAV.
   */
  function absorbBadDebt(
    uint256 shortfall
  ) external onlyRole(LOAN_MANAGER_ROLE) returns (uint256 lenderHaircut) {
    if (shortfall == 0) return 0;
    if (reserveFundBalance >= shortfall) {
      reserveFundBalance -= shortfall;
      emit BadDebtAbsorbed(shortfall, shortfall, 0);
      return 0;
    }
    uint256 absorbed = reserveFundBalance;
    reserveFundBalance = 0;
    uint256 remaining = shortfall - absorbed;
    if (totalLenderAssets >= remaining) {
      totalLenderAssets -= remaining;
      emit BadDebtAbsorbed(shortfall, absorbed, remaining);
      return remaining;
    }
    lenderHaircut = totalLenderAssets;
    totalLenderAssets = 0;
    emit BadDebtAbsorbed(shortfall, absorbed, lenderHaircut);
    return lenderHaircut;
  }

  /* ───────────────────  VIEWS  ─────────────────── */

  /**
   * Exchange rate scaled by 1e18. Starts at 1e18 and rises with yield.
   */
  function exchangeRate() public view returns (uint256) {
    uint256 supply = totalSupply();
    if (supply == 0) return RATE_PRECISION;
    return (totalLenderAssets * RATE_PRECISION) / supply;
  }

  /**
   * Utilisation in bps: deployedCapital / totalLenderAssets.
   */
  function utilisationBps() external view returns (uint256) {
    if (totalLenderAssets == 0) return 0;
    return (deployedCapital * 10_000) / totalLenderAssets;
  }
}

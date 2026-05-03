// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {ERC1155Holder} from "@openzeppelin/contracts/token/ERC1155/utils/ERC1155Holder.sol";
import {IERC1155} from "@openzeppelin/contracts/token/ERC1155/IERC1155.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/**
 * RelayVault
 *
 * The ONLY contract that holds ERC-1155 collateral and pool USDC liquidity.
 * Has zero business logic. Releases assets only on authorised paths called by
 * the LoanManager (loan open/close) or LiquidationExecutor (recovery).
 *
 * The vault never directly calls the CTF.merge/redeem — it just holds the tokens
 * and authorises the LiquidationExecutor to call them. To do that, the executor
 * must be approved as an operator on the CTF, which the vault toggles via
 * `approveCTFOperator` (admin-only).
 */
contract RelayVault is AccessControl, ERC1155Holder, Pausable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    bytes32 public constant LOAN_MANAGER_ROLE = keccak256("LOAN_MANAGER_ROLE");
    bytes32 public constant EXECUTOR_ROLE = keccak256("EXECUTOR_ROLE");
    bytes32 public constant LIQUIDITY_ROLE = keccak256("LIQUIDITY_ROLE");
    bytes32 public constant PAUSER_ROLE = keccak256("PAUSER_ROLE");

    address public immutable settlementAsset; // USDC / pUSD ERC-20 address.
    address public immutable conditionalTokens; // Trusted CTF address.

    /// @dev Per-loan ERC-1155 holdings: loanId → tokenId → amount.
    mapping(bytes32 => mapping(uint256 => uint256)) public collateralByLoan;
    /// @dev Loan token id list for enumeration during liquidation.
    mapping(bytes32 => uint256[]) private _loanTokenIds;

    /// @dev Total USDC reserved as pool liquidity (vs. random transfers).
    uint256 public liquidityReserve;

    event CollateralReceived(
        bytes32 indexed loanId,
        address indexed from,
        uint256[] tokenIds,
        uint256[] amounts
    );
    event CollateralReleased(
        bytes32 indexed loanId,
        address indexed to,
        uint256[] tokenIds,
        uint256[] amounts
    );
    event CollateralBurnedToCTF(
        bytes32 indexed loanId,
        uint256 indexed tokenId,
        uint256 amount
    );
    event LiquidityIn(address indexed from, uint256 amount);
    event LiquidityOut(address indexed to, uint256 amount);
    event Paid(address indexed to, uint256 amount, bytes32 indexed loanId, string reason);
    event CTFApprovalSet(address indexed operator, bool approved);

    error UnknownToken();
    error InsufficientCollateral();
    error InsufficientLiquidity();

    constructor(
        address admin,
        address pauser,
        address _settlementAsset,
        address _conditionalTokens
    ) {
        require(_settlementAsset != address(0) && _conditionalTokens != address(0), "Vault: zero addr");
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(PAUSER_ROLE, pauser);
        settlementAsset = _settlementAsset;
        conditionalTokens = _conditionalTokens;
    }

    /* ───────────────────  PAUSE  ─────────────────── */

    function pause() external onlyRole(PAUSER_ROLE) { _pause(); }
    function unpause() external onlyRole(PAUSER_ROLE) { _unpause(); }

    /* ───────────────────  COLLATERAL (LoanManager) ─────────────────── */

    /**
     * Pulls ERC-1155 batch from `from` into the vault and records it under `loanId`.
     * Caller must hold LOAN_MANAGER_ROLE.
     */
    function pullCollateral(
        bytes32 loanId,
        address from,
        uint256[] calldata tokenIds,
        uint256[] calldata amounts
    ) external whenNotPaused nonReentrant onlyRole(LOAN_MANAGER_ROLE) {
        require(tokenIds.length == amounts.length, "Vault: len");
        // Effects first (CEI)
        for (uint256 i = 0; i < tokenIds.length; i++) {
            if (collateralByLoan[loanId][tokenIds[i]] == 0 && amounts[i] > 0) {
                _loanTokenIds[loanId].push(tokenIds[i]);
            }
            collateralByLoan[loanId][tokenIds[i]] += amounts[i];
        }
        // Interaction
        IERC1155(conditionalTokens).safeBatchTransferFrom(from, address(this), tokenIds, amounts, "");
        emit CollateralReceived(loanId, from, tokenIds, amounts);
    }

    /**
     * Returns ERC-1155 collateral to `to`. Caller must hold LOAN_MANAGER_ROLE
     * (full repayment) or EXECUTOR_ROLE (surplus return after liquidation).
     */
    function releaseCollateral(
        bytes32 loanId,
        address to,
        uint256[] calldata tokenIds,
        uint256[] calldata amounts
    ) external whenNotPaused nonReentrant {
        require(
            hasRole(LOAN_MANAGER_ROLE, msg.sender) || hasRole(EXECUTOR_ROLE, msg.sender),
            "Vault: !auth"
        );
        require(tokenIds.length == amounts.length, "Vault: len");
        // Effects
        for (uint256 i = 0; i < tokenIds.length; i++) {
            uint256 held = collateralByLoan[loanId][tokenIds[i]];
            if (held < amounts[i]) revert InsufficientCollateral();
            collateralByLoan[loanId][tokenIds[i]] = held - amounts[i];
        }
        // Interaction
        IERC1155(conditionalTokens).safeBatchTransferFrom(address(this), to, tokenIds, amounts, "");
        emit CollateralReleased(loanId, to, tokenIds, amounts);
    }

    /**
     * Decrement loan-tracked collateral when the LiquidationExecutor consumes
     * tokens via merge/redeem (they leave the vault as part of the CTF op).
     * Only EXECUTOR_ROLE.
     */
    function debitMergedCollateral(bytes32 loanId, uint256 tokenId, uint256 amount)
        external
        onlyRole(EXECUTOR_ROLE)
    {
        uint256 held = collateralByLoan[loanId][tokenId];
        if (held < amount) revert InsufficientCollateral();
        collateralByLoan[loanId][tokenId] = held - amount;
        emit CollateralBurnedToCTF(loanId, tokenId, amount);
    }

    /**
     * Approve the LiquidationExecutor as an ERC-1155 operator on the CTF so it
     * can call merge/redeem on tokens this vault holds.
     */
    function setCTFOperator(address operator, bool approved) external onlyRole(DEFAULT_ADMIN_ROLE) {
        IERC1155(conditionalTokens).setApprovalForAll(operator, approved);
        emit CTFApprovalSet(operator, approved);
    }

    /* ───────────────────  USDC LIQUIDITY  ─────────────────── */

    /**
     * Pull USDC from `from` into the vault as pool liquidity.
     * Caller must hold LIQUIDITY_ROLE (the LendingPool).
     */
    function depositLiquidity(address from, uint256 amount)
        external
        whenNotPaused
        nonReentrant
        onlyRole(LIQUIDITY_ROLE)
    {
        liquidityReserve += amount;
        IERC20(settlementAsset).safeTransferFrom(from, address(this), amount);
        emit LiquidityIn(from, amount);
    }

    /**
     * Pay USDC out from the vault to `to`. Used by LoanManager (disbursement) and
     * LendingPool (withdrawals). The caller is responsible for accounting.
     */
    function payOut(
        address to,
        uint256 amount,
        bytes32 loanId,
        string calldata reason
    ) external whenNotPaused nonReentrant {
        require(
            hasRole(LOAN_MANAGER_ROLE, msg.sender)
                || hasRole(LIQUIDITY_ROLE, msg.sender)
                || hasRole(EXECUTOR_ROLE, msg.sender),
            "Vault: !auth"
        );
        if (liquidityReserve < amount) revert InsufficientLiquidity();
        liquidityReserve -= amount;
        IERC20(settlementAsset).safeTransfer(to, amount);
        emit Paid(to, amount, loanId, reason);
    }

    /**
     * Account for USDC entering the vault from a CTF merge/redeem (already on the
     * vault's balance, no transfer needed). Caller must hold EXECUTOR_ROLE.
     */
    function recordRecoveryCredit(uint256 amount) external onlyRole(EXECUTOR_ROLE) {
        liquidityReserve += amount;
    }

    /**
     * Account for borrower repayments returning to the pool. Caller must hold LOAN_MANAGER_ROLE.
     * Tokens themselves are pulled by the LoanManager (it calls IERC20.transferFrom).
     */
    function recordRepayment(uint256 amount) external onlyRole(LOAN_MANAGER_ROLE) {
        liquidityReserve += amount;
    }

    /* ───────────────────  VIEWS  ─────────────────── */

    function getLoanTokenIds(bytes32 loanId) external view returns (uint256[] memory) {
        return _loanTokenIds[loanId];
    }

    function vaultUsdcBalance() external view returns (uint256) {
        return IERC20(settlementAsset).balanceOf(address(this));
    }

    function supportsInterface(bytes4 interfaceId)
        public
        view
        override(AccessControl, ERC1155Holder)
        returns (bool)
    {
        return super.supportsInterface(interfaceId);
    }
}

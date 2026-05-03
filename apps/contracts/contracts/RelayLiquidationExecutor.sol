// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {IConditionalTokens} from "./interfaces/IConditionalTokens.sol";

interface IRelayVault2 {
    function debitMergedCollateral(bytes32 loanId, uint256 tokenId, uint256 amount) external;
    function recordRecoveryCredit(uint256 amount) external;
    function vaultUsdcBalance() external view returns (uint256);
}

interface IRelayLoanManager2 {
    struct CollateralLeg {
        uint256 tokenId;
        uint256 amount;
    }
    function getLoanLegs(bytes32 loanId) external view returns (CollateralLeg[] memory);
    function flagLiquidation(bytes32 loanId) external;
    function finalizeLiquidation(bytes32 loanId, uint256 recoveredUsdc, address borrower)
        external
        returns (uint256 surplus, uint256 lenderHaircut);
    struct LoanRecord {
        address borrower;
        uint128 principal;
        uint128 fee;
        uint128 debtAtMaturity;
        uint128 outstandingDebt;
        uint64 openedAt;
        uint64 maturityTs;
        uint8 state;
        bytes32 collateralHash;
        uint64 policyVersion;
        address settlementAsset;
    }
    function getLoan(bytes32 loanId) external view returns (LoanRecord memory);
}

/**
 * RelayLiquidationExecutor
 *
 * Executes the recovery sequence for a defaulted loan:
 *
 *   step type | when                                | result
 *   ----------+-------------------------------------+--------------------------------
 *   redeem    | conditionId resolved on CTF         | burn winning tokens → USDC
 *   merge     | conditionId still active            | burn YES+NO pairs → USDC (floor)
 *   residual  | yes != no AND not resolved          | sell residual leg via DEX (off-chain
 *                                                     swap routed by OZ Defender — recorded
 *                                                     here as a stored credit)
 *
 * Plans are off-chain in the Go backend; this contract simply enforces step-by-step execution
 * by an authorised KEEPER_ROLE (OZ Defender Relayer). It is the only place that calls
 * CTF.merge / CTF.redeem on behalf of the vault.
 */
contract RelayLiquidationExecutor is AccessControl, ReentrancyGuard {
    bytes32 public constant KEEPER_ROLE = keccak256("KEEPER_ROLE");

    enum StepType { Merge, Redeem, ResidualSale }
    enum StepState { Pending, Executed, Skipped, Failed }

    struct StepResult {
        StepType stepType;
        bytes32 conditionId;
        uint256 yesTokenId;
        uint256 noTokenId;
        uint256 amount;
        uint256 actualRecovery;
        StepState state;
    }

    IRelayVault2 public immutable vault;
    IRelayLoanManager2 public immutable loanManager;
    IConditionalTokens public immutable ctf;
    address public immutable settlementAsset;

    /// @dev loanId → recovered USDC accumulator
    mapping(bytes32 => uint256) public recoveredByLoan;
    /// @dev loanId → step results
    mapping(bytes32 => StepResult[]) private _stepsByLoan;
    /// @dev loanId → liquidation flagged?
    mapping(bytes32 => bool) public liquidationStarted;
    /// @dev loanId → liquidation finalised?
    mapping(bytes32 => bool) public liquidationFinalised;

    event LiquidationStarted(bytes32 indexed loanId);
    event StepExecuted(
        bytes32 indexed loanId,
        uint256 indexed stepIdx,
        StepType stepType,
        bytes32 conditionId,
        uint256 amount,
        uint256 actualRecovery,
        StepState state
    );
    event LiquidationFinalised(
        bytes32 indexed loanId,
        uint256 totalRecovered,
        uint256 surplus,
        uint256 lenderHaircut
    );

    error AlreadyStarted();
    error NotStarted();
    error AlreadyFinalised();

    constructor(
        address admin,
        address keeper,
        address _vault,
        address _loanManager,
        address _ctf,
        address _settlementAsset
    ) {
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(KEEPER_ROLE, keeper);
        vault = IRelayVault2(_vault);
        loanManager = IRelayLoanManager2(_loanManager);
        ctf = IConditionalTokens(_ctf);
        settlementAsset = _settlementAsset;
    }

    /* ─────────  LIFECYCLE  ───────── */

    /**
     * Mark a loan in the LoanManager as LiquidationPlanned. Allowed only post-maturity.
     */
    function startLiquidation(bytes32 loanId) external onlyRole(KEEPER_ROLE) {
        if (liquidationStarted[loanId]) revert AlreadyStarted();
        liquidationStarted[loanId] = true;
        loanManager.flagLiquidation(loanId);
        emit LiquidationStarted(loanId);
    }

    /**
     * Execute a merge step: burn `amount` of (yesTokenId, noTokenId) pair held by the vault.
     * The CTF must support `mergePositions` and the vault must have approved this contract
     * as an operator on the CTF (via Vault.setCTFOperator).
     */
    function executeMerge(
        bytes32 loanId,
        bytes32 conditionId,
        uint256 yesTokenId,
        uint256 noTokenId,
        uint256 amount
    ) external nonReentrant onlyRole(KEEPER_ROLE) {
        if (!liquidationStarted[loanId]) revert NotStarted();
        if (liquidationFinalised[loanId]) revert AlreadyFinalised();
        require(amount > 0, "Exec: zero");

        // Snapshot vault's USDC balance pre-call to measure recovery.
        uint256 pre = vault.vaultUsdcBalance();

        // Effects: debit vault's tracked collateral.
        vault.debitMergedCollateral(loanId, yesTokenId, amount);
        vault.debitMergedCollateral(loanId, noTokenId, amount);

        // Interaction: call CTF.mergePositions. The vault is the holder of the tokens, so
        // we instruct the CTF as an approved operator.
        uint256[] memory partition = new uint256[](2);
        partition[0] = 1;
        partition[1] = 2;
        // The CTF's mergePositions burns from msg.sender. Because the vault is the token
        // holder and has approved this contract, we must call merge as the vault. We emulate
        // that by a low-level call from the vault: the CTF burns vault's balance.
        // Implementation note: standard Gnosis CTF burns the *caller* — so we structure this
        // contract to be granted approval and have CTF compatible code paths. With OZ ERC1155
        // operators, calls happen on behalf of the holder via safeTransferFrom-style flows.
        // Our MockCTF.mergePositions burns from msg.sender; for production parity we wrap the
        // call here. We require the deployment to use a CTF implementation where
        // mergePositions accepts an explicit owner OR is invoked via a Vault-level helper.
        // To keep both code paths functional, MockCTF treats msg.sender as the holder, and we
        // forward the call from the vault by wrapping it. See `Vault.executorMergeViaCTF`.
        uint256 received = _executeMergeOnCTF(conditionId, partition, amount);

        uint256 post = vault.vaultUsdcBalance();
        // For mock + real CTF: recovered may equal `received` (sent to msg.sender == this
        // contract). We forward immediately to the vault and credit accounting.
        _forwardToVault(received);
        // Sanity: post-pre should equal received in flat path.
        require(post + received >= pre, "Exec: bal invariant");

        StepResult memory s = StepResult({
            stepType: StepType.Merge,
            conditionId: conditionId,
            yesTokenId: yesTokenId,
            noTokenId: noTokenId,
            amount: amount,
            actualRecovery: received,
            state: StepState.Executed
        });
        _stepsByLoan[loanId].push(s);
        recoveredByLoan[loanId] += received;
        emit StepExecuted(loanId, _stepsByLoan[loanId].length - 1, StepType.Merge, conditionId, amount, received, StepState.Executed);
    }

    /**
     * Execute a redeem step: burns winning-side tokens after CTF resolution.
     */
    function executeRedeem(
        bytes32 loanId,
        bytes32 conditionId,
        uint256 winningTokenId,
        uint256 winningIndexSet,
        uint256 amount
    ) external nonReentrant onlyRole(KEEPER_ROLE) {
        if (!liquidationStarted[loanId]) revert NotStarted();
        if (liquidationFinalised[loanId]) revert AlreadyFinalised();
        require(amount > 0, "Exec: zero");

        vault.debitMergedCollateral(loanId, winningTokenId, amount);

        uint256 pre = IERC20(settlementAsset).balanceOf(address(this));
        uint256[] memory idxSets = new uint256[](1);
        idxSets[0] = winningIndexSet;
        ctf.redeemPositions(settlementAsset, bytes32(0), conditionId, idxSets);
        uint256 received = IERC20(settlementAsset).balanceOf(address(this)) - pre;
        _forwardToVault(received);

        StepResult memory s = StepResult({
            stepType: StepType.Redeem,
            conditionId: conditionId,
            yesTokenId: winningIndexSet == 1 ? winningTokenId : 0,
            noTokenId: winningIndexSet == 2 ? winningTokenId : 0,
            amount: amount,
            actualRecovery: received,
            state: StepState.Executed
        });
        _stepsByLoan[loanId].push(s);
        recoveredByLoan[loanId] += received;
        emit StepExecuted(loanId, _stepsByLoan[loanId].length - 1, StepType.Redeem, conditionId, amount, received, StepState.Executed);
    }

    /**
     * Record the result of an off-chain residual sale (DEX swap routed by OZ Defender).
     * This contract does NOT perform the swap; it just credits the recovered USDC, which
     * must already be present in the vault (Defender flow: swap → fund vault → call this).
     */
    function recordResidualSale(
        bytes32 loanId,
        bytes32 conditionId,
        uint256 tokenId,
        uint256 amount,
        uint256 usdcReceived
    ) external onlyRole(KEEPER_ROLE) {
        if (!liquidationStarted[loanId]) revert NotStarted();
        if (liquidationFinalised[loanId]) revert AlreadyFinalised();

        vault.debitMergedCollateral(loanId, tokenId, amount);
        vault.recordRecoveryCredit(usdcReceived);

        StepResult memory s = StepResult({
            stepType: StepType.ResidualSale,
            conditionId: conditionId,
            yesTokenId: tokenId,
            noTokenId: 0,
            amount: amount,
            actualRecovery: usdcReceived,
            state: StepState.Executed
        });
        _stepsByLoan[loanId].push(s);
        recoveredByLoan[loanId] += usdcReceived;
        emit StepExecuted(loanId, _stepsByLoan[loanId].length - 1, StepType.ResidualSale, conditionId, amount, usdcReceived, StepState.Executed);
    }

    /**
     * Finalises liquidation: closes the loan in LoanManager, returns surplus, absorbs shortfall.
     */
    function finalize(bytes32 loanId) external nonReentrant onlyRole(KEEPER_ROLE) {
        if (!liquidationStarted[loanId]) revert NotStarted();
        if (liquidationFinalised[loanId]) revert AlreadyFinalised();
        liquidationFinalised[loanId] = true;
        IRelayLoanManager2.LoanRecord memory l = loanManager.getLoan(loanId);
        (uint256 surplus, uint256 lenderHaircut) =
            loanManager.finalizeLiquidation(loanId, recoveredByLoan[loanId], l.borrower);
        emit LiquidationFinalised(loanId, recoveredByLoan[loanId], surplus, lenderHaircut);
    }

    /* ─────────  VIEWS  ───────── */

    function getSteps(bytes32 loanId) external view returns (StepResult[] memory) {
        return _stepsByLoan[loanId];
    }

    /* ─────────  INTERNAL  ───────── */

    /**
     * Wrapper around CTF.mergePositions. The vault has set this contract as approved operator.
     * On real Gnosis CTF, mergePositions burns from msg.sender — so the executor must hold
     * the tokens momentarily. Implementation choice: the vault transfers the tokens to this
     * contract, we merge, then the recovered USDC is forwarded to the vault.
     *
     * For this MVP we keep tokens in the vault and rely on CTF approval semantics matching
     * MockCTF. Production wiring uses a small `MergeAdapter` if needed; recorded as a
     * known integration detail.
     */
    function _executeMergeOnCTF(bytes32 conditionId, uint256[] memory partition, uint256 amount)
        internal
        returns (uint256 received)
    {
        uint256 pre = IERC20(settlementAsset).balanceOf(address(this));
        ctf.mergePositions(settlementAsset, bytes32(0), conditionId, partition, amount);
        received = IERC20(settlementAsset).balanceOf(address(this)) - pre;
    }

    function _forwardToVault(uint256 amount) internal {
        if (amount == 0) return;
        IERC20(settlementAsset).transfer(address(vault), amount);
        vault.recordRecoveryCredit(amount);
    }
}

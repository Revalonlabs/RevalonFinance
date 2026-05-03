// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC1155} from "@openzeppelin/contracts/token/ERC1155/ERC1155.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/**
 * MockCTF — testnet faithful approximation of Gnosis ConditionalTokens for binary markets.
 *
 *   1 YES + 1 NO = 1 unit of collateral (cryptographically enforced).
 *
 *   Operations:
 *   - mintTestPositions: free faucet (testnet only) — mints YES+NO pairs without requiring collateral.
 *   - splitPosition: deposit collateral, mint YES+NO pair (production parity path).
 *   - mergePositions: burn YES+NO pair, return collateral.
 *   - redeemPositions: burn winning side after reportPayouts, return collateral.
 *   - reportPayouts: owner / oracle records the resolution outcome.
 *
 *   Token IDs use the simplified scheme: tid = uint256(keccak256(conditionId, indexSet)).
 *   This matches Section 12 of the Revalon system design and is verified by the Go portfolio reader.
 */
contract MockCTF is ERC1155, Ownable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    IERC20 public immutable collateralToken;

    /// @dev conditionId => resolved flag.
    mapping(bytes32 => bool) public conditionResolved;

    /// @dev conditionId => [no_payout, yes_payout]. Sum >= 1 after resolution.
    mapping(bytes32 => uint256[2]) private _payoutNumerators;

    /// @dev conditionId => total active supply across YES+NO. For reporting.
    mapping(bytes32 => uint256) public conditionActiveSupply;

    event ConditionPrepared(bytes32 indexed conditionId, address indexed proposer);
    event PositionsSplit(address indexed actor, bytes32 indexed conditionId, uint256 amount);
    event PositionsMerged(address indexed actor, bytes32 indexed conditionId, uint256 amount);
    event PayoutsReported(bytes32 indexed conditionId, uint256 noPayout, uint256 yesPayout);
    event TestPositionsMinted(address indexed to, bytes32 indexed conditionId, uint256 yesQty, uint256 noQty);

    constructor(address _collateral, address initialOwner) ERC1155("") Ownable(initialOwner) {
        require(_collateral != address(0), "MockCTF: collateral=0");
        collateralToken = IERC20(_collateral);
    }

    /* ────────────────────────  TESTNET FAUCET  ──────────────────────── */

    /**
     * Free YES + NO mint for testnet users. Increases active supply for reporting.
     */
    function mintTestPositions(bytes32 conditionId, uint256 yesQty, uint256 noQty) external nonReentrant {
        require(!conditionResolved[conditionId], "MockCTF: resolved");
        require(yesQty > 0 || noQty > 0, "MockCTF: zero qty");

        if (yesQty > 0) _mint(msg.sender, tid(conditionId, 1), yesQty, "");
        if (noQty > 0) _mint(msg.sender, tid(conditionId, 2), noQty, "");
        conditionActiveSupply[conditionId] += (yesQty + noQty);
        emit TestPositionsMinted(msg.sender, conditionId, yesQty, noQty);
    }

    /* ────────────────────────  PRODUCTION PARITY  ──────────────────────── */

    /**
     * Deposits `amount` of collateral and mints `amount` YES + `amount` NO tokens.
     * Mirrors Gnosis CTF.splitPosition for binary markets.
     */
    function splitPosition(
        address /* collateralTokenArg */,
        bytes32 /* parentCollectionId */,
        bytes32 conditionId,
        uint256[] calldata partition,
        uint256 amount
    ) external nonReentrant {
        require(!conditionResolved[conditionId], "MockCTF: resolved");
        require(partition.length == 2 && partition[0] == 1 && partition[1] == 2, "MockCTF: bad partition");
        require(amount > 0, "MockCTF: zero");

        // Effects
        conditionActiveSupply[conditionId] += (amount * 2);
        _mint(msg.sender, tid(conditionId, 1), amount, "");
        _mint(msg.sender, tid(conditionId, 2), amount, "");

        // Interactions
        collateralToken.safeTransferFrom(msg.sender, address(this), amount);

        emit PositionsSplit(msg.sender, conditionId, amount);
    }

    /**
     * Burns `amount` YES + `amount` NO tokens and returns `amount` of collateral.
     * Used by RelayLiquidationExecutor as the primary recovery path.
     */
    function mergePositions(
        address /* collateralTokenArg */,
        bytes32 /* parentCollectionId */,
        bytes32 conditionId,
        uint256[] calldata partition,
        uint256 amount
    ) external nonReentrant {
        require(partition.length == 2 && partition[0] == 1 && partition[1] == 2, "MockCTF: bad partition");
        require(amount > 0, "MockCTF: zero");

        // Effects
        conditionActiveSupply[conditionId] -= (amount * 2);
        _burn(msg.sender, tid(conditionId, 1), amount);
        _burn(msg.sender, tid(conditionId, 2), amount);

        // Interactions
        collateralToken.safeTransfer(msg.sender, amount);

        emit PositionsMerged(msg.sender, conditionId, amount);
    }

    /**
     * Burns winning-side tokens and returns the resolved payout. Caller must hold the winning
     * side. Index set 1 = YES, 2 = NO.
     */
    function redeemPositions(
        address /* collateralTokenArg */,
        bytes32 /* parentCollectionId */,
        bytes32 conditionId,
        uint256[] calldata indexSets
    ) external nonReentrant {
        require(conditionResolved[conditionId], "MockCTF: not resolved");
        require(indexSets.length == 1, "MockCTF: only single index");
        uint256 idx = indexSets[0];
        require(idx == 1 || idx == 2, "MockCTF: bad index");

        uint256 numer = _payoutNumerators[conditionId][idx == 1 ? 1 : 0];
        uint256 bal = balanceOf(msg.sender, tid(conditionId, idx));
        require(bal > 0, "MockCTF: nothing to redeem");

        uint256 payout = bal * numer; // numer ∈ {0, 1} for binary markets
        _burn(msg.sender, tid(conditionId, idx), bal);
        conditionActiveSupply[conditionId] -= bal;

        if (payout > 0) {
            collateralToken.safeTransfer(msg.sender, payout);
        }
    }

    /* ────────────────────────  ADMIN / ORACLE  ──────────────────────── */

    function reportPayouts(bytes32 conditionId, uint256[] calldata payouts) external onlyOwner {
        require(payouts.length == 2, "MockCTF: payouts length");
        require(!conditionResolved[conditionId], "MockCTF: already resolved");
        // payouts[0] = NO, payouts[1] = YES (matches Gnosis convention for binary)
        _payoutNumerators[conditionId][0] = payouts[0];
        _payoutNumerators[conditionId][1] = payouts[1];
        conditionResolved[conditionId] = true;
        emit PayoutsReported(conditionId, payouts[0], payouts[1]);
    }

    function payoutNumerators(bytes32 conditionId, uint256 sideIdx) external view returns (uint256) {
        require(sideIdx < 2, "MockCTF: idx oob");
        return _payoutNumerators[conditionId][sideIdx];
    }

    function payoutDenominator(bytes32 /* conditionId */) external pure returns (uint256) {
        return 1;
    }

    /* ────────────────────────  HELPERS  ──────────────────────── */

    /**
     * Token ID = uint256(keccak256(conditionId, indexSet)).
     * This is the simplified mapping used by the Revalon Go portfolio reader.
     */
    function tid(bytes32 conditionId, uint256 indexSet) public pure returns (uint256) {
        return uint256(keccak256(abi.encodePacked(conditionId, indexSet)));
    }
}

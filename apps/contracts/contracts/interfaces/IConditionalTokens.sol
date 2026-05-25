// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * Subset of the Gnosis ConditionalTokens (CTF) ERC-1155 interface used by Revalon.
 * The MockCTF on Amoy mirrors this exactly so that mainnet uses an unchanged code path.
 */
interface IConditionalTokens {
  function balanceOf(address owner, uint256 tokenId) external view returns (uint256);

  function safeTransferFrom(
    address from,
    address to,
    uint256 id,
    uint256 amount,
    bytes calldata data
  ) external;

  function safeBatchTransferFrom(
    address from,
    address to,
    uint256[] calldata ids,
    uint256[] calldata amounts,
    bytes calldata data
  ) external;

  function isApprovedForAll(address owner, address operator) external view returns (bool);

  function setApprovalForAll(address operator, bool approved) external;

  function mergePositions(
    address collateralToken,
    bytes32 parentCollectionId,
    bytes32 conditionId,
    uint256[] calldata partition,
    uint256 amount
  ) external;

  function redeemPositions(
    address collateralToken,
    bytes32 parentCollectionId,
    bytes32 conditionId,
    uint256[] calldata indexSets
  ) external;

  function payoutDenominator(bytes32 conditionId) external view returns (uint256);

  /**
   * Per-outcome payout numerator. For the binary markets Revalon supports:
   *   sideIdx = 0 → NO leg
   *   sideIdx = 1 → YES leg
   * After resolution, exactly one returns a positive value (the winning side)
   * and the other returns 0. `payoutDenominator` = sum of all numerators.
   */
  function payoutNumerators(bytes32 conditionId, uint256 sideIdx) external view returns (uint256);
}

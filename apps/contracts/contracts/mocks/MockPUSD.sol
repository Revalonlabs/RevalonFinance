// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from '@openzeppelin/contracts/token/ERC20/ERC20.sol';
import {Ownable} from '@openzeppelin/contracts/access/Ownable.sol';

/**
 * Testnet stablecoin used as USDC / pUSD stand-in on Polygon Amoy.
 * 6 decimals to match real USDC. Public faucet for testers.
 */
contract MockPUSD is ERC20, Ownable {
  uint8 private constant _DECIMALS = 6;
  uint256 public constant FAUCET_AMOUNT = 1_000 * 10 ** _DECIMALS; // 1,000 pUSD per faucet drip
  uint256 public constant FAUCET_COOLDOWN = 1 hours;

  mapping(address => uint256) public lastFaucetAt;

  /// @notice Allowlist of contracts allowed to mint backing collateral. Set by
  /// the owner; production deployments grant this to the MockCTF so faucet
  /// positions land in the CTF with matching collateral (so merge/redeem can
  /// pay out on testnet without manually pre-funding the CTF).
  mapping(address => bool) public minters;

  event FaucetDrip(address indexed to, uint256 amount);
  event MinterUpdated(address indexed minter, bool allowed);

  constructor(address initialOwner) ERC20('Revalon Test pUSD', 'tpUSD') Ownable(initialOwner) {}

  function decimals() public pure override returns (uint8) {
    return _DECIMALS;
  }

  function mint(address to, uint256 amount) external onlyOwner {
    _mint(to, amount);
  }

  /**
   * Owner-grantable mint capability. Used to allow MockCTF to back its
   * faucet-issued test positions with real collateral so the merge / redeem
   * paths return funds correctly on testnet.
   */
  function setMinter(address minter, bool allowed) external onlyOwner {
    minters[minter] = allowed;
    emit MinterUpdated(minter, allowed);
  }

  function mintByAllowed(address to, uint256 amount) external {
    require(minters[msg.sender], 'MockPUSD: not minter');
    _mint(to, amount);
  }

  /**
   * Public faucet — gives 1,000 tpUSD to any caller every hour. Testnet only.
   */
  function faucet() external {
    require(block.timestamp >= lastFaucetAt[msg.sender] + FAUCET_COOLDOWN, 'MockPUSD: cooldown');
    lastFaucetAt[msg.sender] = block.timestamp;
    _mint(msg.sender, FAUCET_AMOUNT);
    emit FaucetDrip(msg.sender, FAUCET_AMOUNT);
  }
}

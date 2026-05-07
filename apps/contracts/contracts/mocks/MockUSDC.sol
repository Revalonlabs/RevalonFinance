// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

/**
 * MockUSDC — testnet stand-in for the USDC used as Kalshi 20% security
 * deposits and as the secondary stablecoin distributed by the Revalon faucet.
 *
 * 6 decimals to match real USDC. Owner-mint is the primary path (called by
 * the backend faucet service which gates on Redis rate-limits and Privy auth).
 * The on-contract `faucet()` function is a fallback for testers who want
 * to top-up directly without hitting our backend.
 *
 * Functionally identical to MockPUSD — kept as a separate contract so the two
 * tokens have distinct addresses and symbols on Polygonscan, which makes it
 * obvious in screenshots / tx history which token is being used where.
 */
contract MockUSDC is ERC20, Ownable {
    uint8 private constant _DECIMALS = 6;
    uint256 public constant FAUCET_AMOUNT = 1_000 * 10 ** _DECIMALS; // 1,000 tUSDC per drip
    uint256 public constant FAUCET_COOLDOWN = 1 hours;

    mapping(address => uint256) public lastFaucetAt;

    event FaucetDrip(address indexed to, uint256 amount);

    constructor(address initialOwner) ERC20("Revalon Test USDC", "tUSDC") Ownable(initialOwner) {}

    function decimals() public pure override returns (uint8) {
        return _DECIMALS;
    }

    function mint(address to, uint256 amount) external onlyOwner {
        _mint(to, amount);
    }

    /**
     * Public fallback faucet — gives 1,000 tUSDC to any caller every hour.
     * The primary flow goes through the backend (owner-mint) which adds
     * Privy-auth, IP rate limit, and POL drip. Testnet only.
     */
    function faucet() external {
        require(block.timestamp >= lastFaucetAt[msg.sender] + FAUCET_COOLDOWN, "MockUSDC: cooldown");
        lastFaucetAt[msg.sender] = block.timestamp;
        _mint(msg.sender, FAUCET_AMOUNT);
        emit FaucetDrip(msg.sender, FAUCET_AMOUNT);
    }
}

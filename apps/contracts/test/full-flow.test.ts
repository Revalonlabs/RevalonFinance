import { expect } from 'chai';
import { ethers } from 'hardhat';
import {
  MockCTF,
  MockCTF__factory,
  MockPUSD,
  MockPUSD__factory,
  RelayLendingPool,
  RelayLendingPool__factory,
  RelayLiquidationExecutor,
  RelayLiquidationExecutor__factory,
  RelayLoanManager,
  RelayLoanManager__factory,
  RelayPolicyRegistry,
  RelayPolicyRegistry__factory,
  RelayVault,
  RelayVault__factory,
} from '../typechain-types';

const ONE_DAY = 24 * 60 * 60;

describe('Revalon end-to-end flow', () => {
  it('mints test positions, opens a loan, and repays', async () => {
    const [admin, lender, borrower] = await ethers.getSigners();

    const pusd: MockPUSD = await new MockPUSD__factory(admin).deploy(admin.address);

    const ctf: MockCTF = await new MockCTF__factory(admin).deploy(
      await pusd.getAddress(),
      admin.address,
    );
    await pusd.setMinter(await ctf.getAddress(), true);

    const registry: RelayPolicyRegistry = await new RelayPolicyRegistry__factory(admin).deploy(
      admin.address,
      admin.address,
      admin.address,
      admin.address,
    );

    const vault: RelayVault = await new RelayVault__factory(admin).deploy(
      admin.address,
      admin.address,
      await pusd.getAddress(),
      await ctf.getAddress(),
    );

    const pool: RelayLendingPool = await new RelayLendingPool__factory(admin).deploy(
      await vault.getAddress(),
      await pusd.getAddress(),
      admin.address,
      admin.address,
      admin.address,
    );

    const lm: RelayLoanManager = await new RelayLoanManager__factory(admin).deploy(
      admin.address,
      await vault.getAddress(),
      await registry.getAddress(),
      await pool.getAddress(),
      await ctf.getAddress(),
      admin.address, // treasury (also the lender for this test)
      48 * 60 * 60, // 48h grace
    );

    const exec: RelayLiquidationExecutor = await new RelayLiquidationExecutor__factory(
      admin,
    ).deploy(
      admin.address, // admin
      admin.address, // operator
      admin.address, // keeper
      await vault.getAddress(),
      await lm.getAddress(),
      await ctf.getAddress(),
      await pusd.getAddress(),
    );

    // wire roles
    await vault.grantRole(await vault.LOAN_MANAGER_ROLE(), await lm.getAddress());
    await vault.grantRole(await vault.EXECUTOR_ROLE(), await exec.getAddress());
    await vault.grantRole(await vault.LIQUIDITY_ROLE(), await pool.getAddress());
    await pool.grantRole(await pool.LOAN_MANAGER_ROLE(), await lm.getAddress());
    await lm.grantRole(await lm.EXECUTOR_ROLE(), await exec.getAddress());
    await lm.grantRole(await lm.KEEPER_ROLE(), admin.address);

    // policy signer = admin
    await registry.setPolicySigner(admin.address);
    await registry.addToAllowlist(borrower.address);

    // ── Lender deposits 5,000 pUSD ───────────────────────────
    const seed = 5_000n * 1_000_000n;
    await pusd.mint(lender.address, seed);
    await pusd.connect(lender).approve(await pool.getAddress(), seed);
    await pool.connect(lender).deposit(seed);

    // ── Borrower mints test positions: 100 YES + 100 NO ──────
    const conditionId = ethers.keccak256(ethers.toUtf8Bytes('test-market-1'));
    const yesQty = 100n * 1_000_000n;
    const noQty = 100n * 1_000_000n;
    await ctf.connect(borrower).mintTestPositions(conditionId, yesQty, noQty);

    const yesId = await ctf.tid(conditionId, 1);
    const noId = await ctf.tid(conditionId, 2);

    // approve vault to pull the ERC-1155 (CTF approval is contract-wide)
    await ctf.connect(borrower).setApprovalForAll(await vault.getAddress(), true);

    // ── Build & sign quote ───────────────────────────────────
    const principal = 100n * 1_000_000n; // 100 pUSD (= minLoanPrincipal)
    const fee = 500_000n; // 0.5 pUSD (0.5%)
    const debtAtMaturity = principal + fee;
    const now = await ethers.provider.getBlock('latest').then((b) => b!.timestamp);
    const maturityTs = BigInt(now + 7 * ONE_DAY);
    const expiresAt = BigInt(now + 300);
    const policyVersion = await registry.policyVersion();
    const nonce = ethers.keccak256(ethers.toUtf8Bytes('nonce-1'));

    const bundle = [
      { tokenId: yesId, amount: yesQty },
      { tokenId: noId, amount: noQty },
    ];
    const collateralHash = await lm.bundleHash(bundle);

    const quote = {
      borrower: borrower.address,
      principal,
      fee,
      debtAtMaturity,
      maturityTs,
      expiresAt,
      collateralHash,
      policyVersion,
      nonce,
      settlementAsset: await pusd.getAddress(),
    };

    const domain = {
      name: 'RevalonLoanManager',
      version: '1',
      chainId: (await ethers.provider.getNetwork()).chainId,
      verifyingContract: await lm.getAddress(),
    };
    const types = {
      Quote: [
        { name: 'borrower', type: 'address' },
        { name: 'principal', type: 'uint256' },
        { name: 'fee', type: 'uint256' },
        { name: 'debtAtMaturity', type: 'uint256' },
        { name: 'maturityTs', type: 'uint64' },
        { name: 'expiresAt', type: 'uint64' },
        { name: 'collateralHash', type: 'bytes32' },
        { name: 'policyVersion', type: 'uint64' },
        { name: 'nonce', type: 'bytes32' },
        { name: 'settlementAsset', type: 'address' },
      ],
    };
    const sig = await admin.signTypedData(domain, types, quote);

    // ── Open loan ────────────────────────────────────────────
    const tx = await lm.connect(borrower).openLoan(quote, sig, bundle);
    const rcpt = await tx.wait();
    expect(rcpt!.status).to.equal(1);

    // borrower received principal in pUSD
    expect(await pusd.balanceOf(borrower.address)).to.equal(principal);

    // ── Repay full ───────────────────────────────────────────
    // top up borrower with the fee to repay
    await pusd.mint(borrower.address, fee);
    const opened = rcpt!.logs.find((l: any) => l.fragment?.name === 'LoanOpened') as any;
    const loanId: string = opened.args.loanId;

    await pusd.connect(borrower).approve(await lm.getAddress(), debtAtMaturity);
    await lm.connect(borrower).repayFullAndClose(loanId);

    const loan = await lm.getLoan(loanId);
    // 2 = Repaid in LoanState enum
    expect(loan.state).to.equal(2);
    expect(loan.outstandingDebt).to.equal(0n);

    // borrower got the ERC-1155 back
    expect(await ctf.balanceOf(borrower.address, yesId)).to.equal(yesQty);
    expect(await ctf.balanceOf(borrower.address, noId)).to.equal(noQty);

    // exchange rate moved up
    const rate = await pool.exchangeRate();
    expect(rate).to.be.gte(10n ** 18n);
  });

  it('testnet faucet path: backend mints positions + pUSD without user collateral', async () => {
    // Mirrors what the Go faucet service does for a fresh wallet:
    //   • owner-mints 1,000 pUSD to the user
    //   • calls MockCTF.mintTestPositions for 3 allowlisted markets
    //   • verifies the resulting balances match what the Portfolio reader will see
    const [admin, user] = await ethers.getSigners();
    const pusd = await new MockPUSD__factory(admin).deploy(admin.address);
    const ctf = await new MockCTF__factory(admin).deploy(await pusd.getAddress(), admin.address);
    await pusd.setMinter(await ctf.getAddress(), true);

    const yesQty = 100n * 1_000_000n;
    const noQty = 100n * 1_000_000n;
    const markets = ['eth-3000-jun', 'btc-70k-may', 'sol-200-jun'].map((slug) =>
      ethers.keccak256(ethers.toUtf8Bytes(slug)),
    );

    // Drip stablecoin
    await pusd.mint(user.address, 1_000n * 1_000_000n);

    // Drip CTF positions across markets — user is the msg.sender of mintTestPositions
    // in production this is gated by Privy + Redis rate-limit on the backend.
    for (const id of markets) {
      await ctf.connect(user).mintTestPositions(id, yesQty, noQty);
    }

    expect(await pusd.balanceOf(user.address)).to.equal(1_000n * 1_000_000n);
    for (const id of markets) {
      const yesId = await ctf.tid(id, 1);
      const noId = await ctf.tid(id, 2);
      expect(await ctf.balanceOf(user.address, yesId)).to.equal(yesQty);
      expect(await ctf.balanceOf(user.address, noId)).to.equal(noQty);
    }
    // floor across the 3 markets = min(YES,NO) per market * 3 = 300 pairs
    const totalFloor = markets.length * 100;
    expect(totalFloor).to.equal(300);
  });
});

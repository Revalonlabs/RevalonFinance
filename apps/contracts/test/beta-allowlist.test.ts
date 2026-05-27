import { expect } from 'chai';
import { ethers } from 'hardhat';
import {
  MockCTF__factory,
  MockPUSD__factory,
  RelayLoanManager__factory,
  RelayLendingPool__factory,
  RelayPolicyRegistry__factory,
  RelayVault__factory,
} from '../typechain-types';

const ONE_DAY = 24 * 60 * 60;

describe('beta borrower allowlist', () => {
  it('rejects openLoan when allowlistRequired and borrower not listed', async () => {
    const [admin, lender, borrower, treasury] = await ethers.getSigners();

    const pusd = await new MockPUSD__factory(admin).deploy(admin.address);
    const ctf = await new MockCTF__factory(admin).deploy(await pusd.getAddress(), admin.address);
    await pusd.setMinter(await ctf.getAddress(), true);

    const registry = await new RelayPolicyRegistry__factory(admin).deploy(
      admin.address,
      admin.address,
      admin.address,
      admin.address,
    );
    const vault = await new RelayVault__factory(admin).deploy(
      admin.address,
      admin.address,
      await pusd.getAddress(),
      await ctf.getAddress(),
    );
    const pool = await new RelayLendingPool__factory(admin).deploy(
      await vault.getAddress(),
      await pusd.getAddress(),
      admin.address,
      treasury.address,
      admin.address,
    );
    const lm = await new RelayLoanManager__factory(admin).deploy(
      admin.address,
      await vault.getAddress(),
      await registry.getAddress(),
      await pool.getAddress(),
      await ctf.getAddress(),
      treasury.address,
      48 * 60 * 60,
    );

    await vault.grantRole(await vault.LOAN_MANAGER_ROLE(), await lm.getAddress());
    await vault.grantRole(await vault.LIQUIDITY_ROLE(), await pool.getAddress());
    await pool.grantRole(await pool.LOAN_MANAGER_ROLE(), await lm.getAddress());
    await registry.setPolicySigner(admin.address);

    const seed = 5_000n * 1_000_000n;
    await pusd.mint(lender.address, seed);
    await pusd.connect(lender).approve(await pool.getAddress(), seed);
    await pool.connect(lender).deposit(seed);

    const conditionId = ethers.keccak256(ethers.toUtf8Bytes('beta-gate'));
    const qty = 100n * 1_000_000n;
    await ctf.connect(borrower).mintTestPositions(conditionId, qty, qty);
    await ctf.connect(borrower).setApprovalForAll(await vault.getAddress(), true);

    const yesId = await ctf.tid(conditionId, 1);
    const noId = await ctf.tid(conditionId, 2);
    const bundle = [
      { tokenId: yesId, amount: qty },
      { tokenId: noId, amount: qty },
    ];
    const collateralHash = await lm.bundleHash(bundle);

    const principal = 100n * 1_000_000n;
    const fee = 500_000n;
    const now = await ethers.provider.getBlock('latest').then((b) => b!.timestamp);
    const quote = {
      borrower: borrower.address,
      principal,
      fee,
      debtAtMaturity: principal + fee,
      maturityTs: BigInt(now + 7 * ONE_DAY),
      expiresAt: BigInt(now + 300),
      collateralHash,
      policyVersion: await registry.policyVersion(),
      nonce: ethers.keccak256(ethers.toUtf8Bytes('beta-nonce')),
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

    await expect(lm.connect(borrower).openLoan(quote, sig, bundle)).to.be.revertedWithCustomError(
      lm,
      'WrongBorrower',
    );

    await registry.addToAllowlist(borrower.address);
    await expect(lm.connect(borrower).openLoan(quote, sig, bundle)).to.emit(lm, 'LoanOpened');
  });
});

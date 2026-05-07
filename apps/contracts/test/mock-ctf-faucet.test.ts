import { expect } from 'chai';
import { ethers } from 'hardhat';
import {
  MockCTF,
  MockCTF__factory,
  MockPUSD,
  MockPUSD__factory,
} from '../typechain-types';

const ONE = 1_000_000n; // 6dp

describe('MockCTF — testnet faucet + production-parity flows', () => {
  let owner: Awaited<ReturnType<typeof ethers.getSigners>>[0];
  let alice: Awaited<ReturnType<typeof ethers.getSigners>>[1];
  let bob: Awaited<ReturnType<typeof ethers.getSigners>>[2];
  let pusd: MockPUSD;
  let ctf: MockCTF;
  const conditionId = ethers.keccak256(ethers.toUtf8Bytes('mock-condition-1'));
  const partition = [1, 2];

  beforeEach(async () => {
    [owner, alice, bob] = await ethers.getSigners();
    pusd = await new MockPUSD__factory(owner).deploy(owner.address);
    ctf = await new MockCTF__factory(owner).deploy(await pusd.getAddress(), owner.address);
  });

  describe('mintTestPositions (faucet path)', () => {
    it('mints YES + NO without requiring collateral', async () => {
      const yesQty = 100n * ONE;
      const noQty = 100n * ONE;
      await expect(ctf.connect(alice).mintTestPositions(conditionId, yesQty, noQty))
        .to.emit(ctf, 'TestPositionsMinted')
        .withArgs(alice.address, conditionId, yesQty, noQty);

      const yesId = await ctf.tid(conditionId, 1);
      const noId = await ctf.tid(conditionId, 2);
      expect(await ctf.balanceOf(alice.address, yesId)).to.equal(yesQty);
      expect(await ctf.balanceOf(alice.address, noId)).to.equal(noQty);
      expect(await ctf.conditionActiveSupply(conditionId)).to.equal(yesQty + noQty);
    });

    it('rejects zero-quantity mints', async () => {
      await expect(ctf.connect(alice).mintTestPositions(conditionId, 0n, 0n)).to.be.revertedWith(
        'MockCTF: zero qty',
      );
    });

    it('rejects mints after the condition resolves', async () => {
      await ctf.reportPayouts(conditionId, [0, 1]);
      await expect(
        ctf.connect(alice).mintTestPositions(conditionId, 1n, 1n),
      ).to.be.revertedWith('MockCTF: resolved');
    });

    it('produces deterministic, distinct token IDs per outcome', async () => {
      const yesId = await ctf.tid(conditionId, 1);
      const noId = await ctf.tid(conditionId, 2);
      expect(yesId).to.not.equal(noId);
      // Same args → same id (pure function).
      expect(await ctf.tid(conditionId, 1)).to.equal(yesId);
    });
  });

  describe('splitPosition (production parity)', () => {
    it('pulls collateral and mints matched YES + NO', async () => {
      const amount = 50n * ONE;
      await pusd.mint(alice.address, amount);
      await pusd.connect(alice).approve(await ctf.getAddress(), amount);

      await expect(
        ctf
          .connect(alice)
          .splitPosition(await pusd.getAddress(), ethers.ZeroHash, conditionId, partition, amount),
      ).to.emit(ctf, 'PositionsSplit');

      expect(await pusd.balanceOf(await ctf.getAddress())).to.equal(amount);
      const yesId = await ctf.tid(conditionId, 1);
      expect(await ctf.balanceOf(alice.address, yesId)).to.equal(amount);
    });

    it('rejects bad partitions (only [1,2] allowed for binary markets)', async () => {
      await pusd.mint(alice.address, ONE);
      await pusd.connect(alice).approve(await ctf.getAddress(), ONE);
      await expect(
        ctf
          .connect(alice)
          .splitPosition(await pusd.getAddress(), ethers.ZeroHash, conditionId, [1, 3], ONE),
      ).to.be.revertedWith('MockCTF: bad partition');
    });
  });

  describe('mergePositions (recovery path)', () => {
    it('burns YES+NO and returns collateral to caller', async () => {
      const amount = 30n * ONE;
      await pusd.mint(alice.address, amount);
      await pusd.connect(alice).approve(await ctf.getAddress(), amount);
      await ctf
        .connect(alice)
        .splitPosition(await pusd.getAddress(), ethers.ZeroHash, conditionId, partition, amount);

      await expect(
        ctf
          .connect(alice)
          .mergePositions(await pusd.getAddress(), ethers.ZeroHash, conditionId, partition, amount),
      ).to.emit(ctf, 'PositionsMerged');

      expect(await pusd.balanceOf(alice.address)).to.equal(amount);
      const yesId = await ctf.tid(conditionId, 1);
      expect(await ctf.balanceOf(alice.address, yesId)).to.equal(0n);
      expect(await ctf.conditionActiveSupply(conditionId)).to.equal(0n);
    });
  });

  describe('redeemPositions (after resolution)', () => {
    it('YES winner can redeem; LOSER receives 0', async () => {
      // alice splits, holds matched pair
      const amount = 40n * ONE;
      await pusd.mint(alice.address, amount);
      await pusd.connect(alice).approve(await ctf.getAddress(), amount);
      await ctf
        .connect(alice)
        .splitPosition(await pusd.getAddress(), ethers.ZeroHash, conditionId, partition, amount);

      // bob receives a NO from alice (so we can verify the loser path)
      const noId = await ctf.tid(conditionId, 2);
      await ctf
        .connect(alice)
        .safeTransferFrom(alice.address, bob.address, noId, amount, '0x');

      // YES wins
      await ctf.reportPayouts(conditionId, [0, 1]);

      await ctf
        .connect(alice)
        .redeemPositions(await pusd.getAddress(), ethers.ZeroHash, conditionId, [1]);
      // alice burned NO via transfer earlier, so split-collateral comes from her YES leg only
      expect(await pusd.balanceOf(alice.address)).to.equal(amount);

      // bob holds losing NO, redeems → balance unchanged
      const beforeBob = await pusd.balanceOf(bob.address);
      await ctf
        .connect(bob)
        .redeemPositions(await pusd.getAddress(), ethers.ZeroHash, conditionId, [2]);
      expect(await pusd.balanceOf(bob.address)).to.equal(beforeBob);
    });

    it('rejects redeem before resolution', async () => {
      await ctf.connect(alice).mintTestPositions(conditionId, ONE, ONE);
      await expect(
        ctf
          .connect(alice)
          .redeemPositions(await pusd.getAddress(), ethers.ZeroHash, conditionId, [1]),
      ).to.be.revertedWith('MockCTF: not resolved');
    });

    it('reportPayouts is owner-only and one-shot', async () => {
      await expect(
        ctf.connect(alice).reportPayouts(conditionId, [0, 1]),
      ).to.be.revertedWithCustomError(ctf, 'OwnableUnauthorizedAccount');
      await ctf.reportPayouts(conditionId, [0, 1]);
      await expect(ctf.reportPayouts(conditionId, [1, 0])).to.be.revertedWith(
        'MockCTF: already resolved',
      );
    });
  });
});

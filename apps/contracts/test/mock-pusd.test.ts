import { expect } from 'chai';
import { ethers, network } from 'hardhat';
import { MockPUSD, MockPUSD__factory } from '../typechain-types';

describe('MockPUSD', () => {
  let owner: Awaited<ReturnType<typeof ethers.getSigners>>[0];
  let alice: Awaited<ReturnType<typeof ethers.getSigners>>[1];
  let bob: Awaited<ReturnType<typeof ethers.getSigners>>[2];
  let token: MockPUSD;

  beforeEach(async () => {
    [owner, alice, bob] = await ethers.getSigners();
    token = await new MockPUSD__factory(owner).deploy(owner.address);
  });

  it('reports name, symbol and 6 decimals (USDC-compatible)', async () => {
    expect(await token.name()).to.equal('Revalon Test pUSD');
    expect(await token.symbol()).to.equal('tpUSD');
    expect(await token.decimals()).to.equal(6);
  });

  it('owner-only mint, transfers update balances correctly', async () => {
    await token.mint(alice.address, 5_000n * 1_000_000n);
    await token.connect(alice).transfer(bob.address, 1_000n * 1_000_000n);
    expect(await token.balanceOf(alice.address)).to.equal(4_000n * 1_000_000n);
    expect(await token.balanceOf(bob.address)).to.equal(1_000n * 1_000_000n);
  });

  it('non-owner mint reverts with OZ Ownable error', async () => {
    await expect(token.connect(alice).mint(alice.address, 1n)).to.be.revertedWithCustomError(
      token,
      'OwnableUnauthorizedAccount',
    );
  });

  it('public faucet emits FaucetDrip and respects cooldown', async () => {
    const amount = await token.FAUCET_AMOUNT();
    await expect(token.connect(alice).faucet())
      .to.emit(token, 'FaucetDrip')
      .withArgs(alice.address, amount);
    await expect(token.connect(alice).faucet()).to.be.revertedWith('MockPUSD: cooldown');

    await network.provider.send('evm_increaseTime', [60 * 60 + 1]);
    await network.provider.send('evm_mine', []);
    await expect(token.connect(alice).faucet()).to.not.be.reverted;
  });
});

import { expect } from 'chai';
import { ethers, network } from 'hardhat';
import { MockUSDC, MockUSDC__factory } from '../typechain-types';

describe('MockUSDC', () => {
  let owner: Awaited<ReturnType<typeof ethers.getSigners>>[0];
  let alice: Awaited<ReturnType<typeof ethers.getSigners>>[1];
  let bob: Awaited<ReturnType<typeof ethers.getSigners>>[2];
  let token: MockUSDC;

  beforeEach(async () => {
    [owner, alice, bob] = await ethers.getSigners();
    token = await new MockUSDC__factory(owner).deploy(owner.address);
  });

  it('reports name, symbol and 6 decimals matching real USDC', async () => {
    expect(await token.name()).to.equal('Revalon Test USDC');
    expect(await token.symbol()).to.equal('tUSDC');
    expect(await token.decimals()).to.equal(6);
  });

  it('owner can mint to any address', async () => {
    const amount = 1_000n * 1_000_000n; // 1,000 tUSDC
    await token.mint(alice.address, amount);
    expect(await token.balanceOf(alice.address)).to.equal(amount);
    expect(await token.totalSupply()).to.equal(amount);
  });

  it('non-owner cannot mint', async () => {
    await expect(
      token.connect(alice).mint(alice.address, 1_000_000n),
    ).to.be.revertedWithCustomError(token, 'OwnableUnauthorizedAccount');
  });

  it('public faucet drips FAUCET_AMOUNT and emits FaucetDrip', async () => {
    const expected = await token.FAUCET_AMOUNT();
    await expect(token.connect(alice).faucet())
      .to.emit(token, 'FaucetDrip')
      .withArgs(alice.address, expected);
    expect(await token.balanceOf(alice.address)).to.equal(expected);
  });

  it('faucet enforces 1h cooldown per caller', async () => {
    await token.connect(alice).faucet();
    await expect(token.connect(alice).faucet()).to.be.revertedWith('MockUSDC: cooldown');

    // Different caller is unaffected.
    await expect(token.connect(bob).faucet()).to.not.be.reverted;
  });

  it('faucet allows a second drip after the cooldown elapses', async () => {
    await token.connect(alice).faucet();
    await network.provider.send('evm_increaseTime', [60 * 60 + 1]);
    await network.provider.send('evm_mine', []);

    const expected = await token.FAUCET_AMOUNT();
    await expect(token.connect(alice).faucet()).to.not.be.reverted;
    expect(await token.balanceOf(alice.address)).to.equal(expected * 2n);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * isAdminWallet powers the /admin route guard. It must mirror the server's
 * ADMIN_WALLET_ADDRESSES allowlist and be case-insensitive, so a wallet that
 * the API would 403 is also hidden from the UI.
 */
describe('isAdminWallet', () => {
  beforeEach(() => {
    vi.resetModules();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  async function load(envValue?: string) {
    if (envValue === undefined) {
      vi.stubEnv('NEXT_PUBLIC_ADMIN_WALLET_ADDRESSES', '');
    } else {
      vi.stubEnv('NEXT_PUBLIC_ADMIN_WALLET_ADDRESSES', envValue);
    }
    return import('@/lib/network');
  }

  it('matches the configured admin wallet regardless of case', async () => {
    const { isAdminWallet } = await load('0x69b54db3f0e80ece0a73ca253da47a550054c497');
    expect(isAdminWallet('0x69b54db3f0e80ece0a73ca253da47a550054c497')).toBe(true);
    expect(isAdminWallet('0x69B54DB3F0E80ECE0A73CA253DA47A550054C497')).toBe(true);
  });

  it('rejects a non-admin wallet', async () => {
    const { isAdminWallet } = await load('0x69b54db3f0e80ece0a73ca253da47a550054c497');
    expect(isAdminWallet('0x0a199d426936f49050e14966582083453dee8ed5')).toBe(false);
  });

  it('rejects empty / undefined input', async () => {
    const { isAdminWallet } = await load('0x69b54db3f0e80ece0a73ca253da47a550054c497');
    expect(isAdminWallet(undefined)).toBe(false);
    expect(isAdminWallet(null)).toBe(false);
    expect(isAdminWallet('')).toBe(false);
  });

  it('supports a comma-separated allowlist with whitespace', async () => {
    const { isAdminWallet, adminWalletList } = await load(
      ' 0xAAAA000000000000000000000000000000000001 , 0xbbbb000000000000000000000000000000000002 ',
    );
    expect(adminWalletList()).toHaveLength(2);
    expect(isAdminWallet('0xaaaa000000000000000000000000000000000001')).toBe(true);
    expect(isAdminWallet('0xBBBB000000000000000000000000000000000002')).toBe(true);
  });

  it('denies everyone when no admin wallet is configured', async () => {
    const { isAdminWallet, adminWalletList } = await load('');
    expect(adminWalletList()).toHaveLength(0);
    expect(isAdminWallet('0x69b54db3f0e80ece0a73ca253da47a550054c497')).toBe(false);
  });
});

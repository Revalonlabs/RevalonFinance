import { describe, expect, it } from 'vitest';

import { chainIdHex, wrongNetworkMessage } from '@/lib/ensure-chain';

describe('ensure-chain', () => {
  it('formats chain id as hex', () => {
    expect(chainIdHex(80002)).toBe('0x13882');
    expect(chainIdHex(1)).toBe('0x1');
  });

  it('builds wrong-network copy', () => {
    expect(wrongNetworkMessage(1)).toContain('chain 1');
    expect(wrongNetworkMessage(1)).toContain('Polygon Amoy');
    expect(wrongNetworkMessage()).toContain('Polygon Amoy');
  });
});

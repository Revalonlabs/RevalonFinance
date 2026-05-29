import { describe, expect, it } from 'vitest';
import { formatTransactionError } from '@/lib/tx-errors';

describe('formatTransactionError', () => {
  it('explains Polygon-style minimum tip rejection', () => {
    const msg =
      'transaction gas price below minimum: gas tip cap 24250000000, minimum needed 25000000000';
    const out = formatTransactionError(new Error(msg));
    expect(out).toMatch(/fee too low/i);
    expect(out).toMatch(/24\.\d gwei/);
    expect(out).toMatch(/25 gwei/);
  });

  it('maps user rejection', () => {
    expect(formatTransactionError(new Error('User rejected the request.'))).toMatch(/cancelled/i);
  });

  it('maps the mobile Privy RPC dump to calm copy (no raw blob)', () => {
    const msg =
      'An unknown RPC error occurred. URL: https://polygon-amoy.rpc.privy.systems/?privyAppId=abc ' +
      'Request body: {"method":"eth_getTransactionCount","params":["0x0a19",  "pending"]} ' +
      'Contract Call: address: 0x22A4 function: mintTestPositions Docs: https://viem.sh Version: viem@2.48.4';
    const out = formatTransactionError(new Error(msg));
    expect(out).toMatch(/blockchain network is busy|temporarily unreachable/i);
    expect(out).not.toMatch(/eth_getTransactionCount|viem|Request body|rpc\.privy\.systems/i);
  });

  it('maps a bare "HTTP request failed" transport error', () => {
    expect(formatTransactionError(new Error('HTTP request failed.'))).toMatch(
      /busy|unreachable|connection/i,
    );
  });

  it('maps Safari "Load failed" fetch errors', () => {
    expect(formatTransactionError(new Error('Load failed'))).toMatch(
      /busy|unreachable|connection/i,
    );
  });

  it('maps insufficient native gas balance', () => {
    expect(formatTransactionError(new Error('insufficient funds for gas'))).toMatch(
      /not enough native token/i,
    );
  });

  it('explains a wrong-wallet signing error', () => {
    expect(
      formatTransactionError(new Error('The account 0xabc was not found on the connector')),
    ).toMatch(/different wallet|switch/i);
  });

  it('never leaks an over-long raw blob', () => {
    const blob = 'x'.repeat(400);
    const out = formatTransactionError(new Error(blob));
    expect(out).not.toContain(blob);
    expect(out).toMatch(/something went wrong/i);
  });

  it('passes through short curated messages unchanged', () => {
    expect(formatTransactionError(new Error('Loan is not repayable yet.'))).toBe(
      'Loan is not repayable yet.',
    );
  });
});

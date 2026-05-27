/**
 * Wallet facade — single import surface for Privy + wagmi signing concerns.
 *
 * Spec reference: §19 lib/wallet/facade.ts
 */
export { useWalletAddress } from '@/hooks/useWallet';
export { useEnsureSigner } from '@/hooks/useEnsureSigner';
export { eip1559GasOverrides } from '@/lib/eip1559-gas';

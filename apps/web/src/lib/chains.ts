import { polygon, polygonAmoy } from 'wagmi/chains';

export const SUPPORTED_CHAINS = [polygonAmoy, polygon] as const;

export const DEFAULT_CHAIN_ID = Number(process.env.NEXT_PUBLIC_CHAIN_ID || 80002);
export const PRIVY_APP_ID =
  process.env.NEXT_PUBLIC_PRIVY_APP_ID || 'cmnxblkbv024a0djjorqeybul';
export const WC_PROJECT_ID = process.env.NEXT_PUBLIC_WALLET_CONNECT_PROJECT_ID || '';

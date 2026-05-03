'use client';
import { createConfig } from '@privy-io/wagmi';
import { http } from 'wagmi';
import { polygon, polygonAmoy } from 'wagmi/chains';

export const wagmiConfig = createConfig({
  chains: [polygonAmoy, polygon],
  transports: {
    [polygonAmoy.id]: http(),
    [polygon.id]: http(),
  },
});

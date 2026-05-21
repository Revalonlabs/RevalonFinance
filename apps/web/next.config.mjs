/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  transpilePackages: ['@revalon/types', '@revalon/sdk', '@revalon/ui'],

  // Proxy API requests to the Go backend so the browser never talks to it directly.
  // Server-side rewrites run in the Node process; inside Docker that means resolving
  // the docker-compose service name (`api`) — `localhost` is the web container itself.
  // Use API_INTERNAL_URL for Docker / SSR; fall back to NEXT_PUBLIC_API_URL for bare-metal dev.
  async rewrites() {
    const apiUrl =
      process.env.API_INTERNAL_URL || process.env.NEXT_PUBLIC_API_URL || 'http://127.0.0.1:8080';
    return [
      {
        source: '/api/v1/:path*',
        destination: `${apiUrl}/api/v1/:path*`,
      },
    ];
  },

  // Wagmi/Privy ship optional connectors that reference React Native + Farcaster
  // modules we don't use. Stub them so webpack/turbopack don't trip.
  webpack: (config) => {
    config.resolve = config.resolve || {};
    config.resolve.fallback = {
      ...(config.resolve.fallback || {}),
      '@react-native-async-storage/async-storage': false,
      '@farcaster/mini-app-solana': false,
      pino: false,
      'pino-pretty': false,
    };
    return config;
  },

  // Next.js 16 defaults `next build` to Turbopack; this app relies on the
  // webpack `resolve.fallback` stubs above for Wagmi/Privy. Production builds
  // use `next build --webpack` (see package.json). Dev defaults to `next dev --webpack`; use `pnpm dev:turbo` for Turbopack.
  turbopack: {},
};

export default nextConfig;

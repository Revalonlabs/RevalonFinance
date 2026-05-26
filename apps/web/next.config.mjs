// Wrappers: bundle analyzer (opt-in via ANALYZE=true) + Sentry (opt-in via SENTRY_DSN).
// Both are dynamically imported so apps without these deps still build.
async function loadBundleAnalyzer() {
  if (process.env.ANALYZE !== 'true') return (cfg) => cfg;
  try {
    const mod = await import('@next/bundle-analyzer');
    return mod.default({ enabled: true });
  } catch {
    return (cfg) => cfg;
  }
}

async function loadSentry() {
  if (!process.env.SENTRY_DSN && !process.env.NEXT_PUBLIC_SENTRY_DSN) return null;
  try {
    const mod = await import('@sentry/nextjs');
    return mod.withSentryConfig;
  } catch {
    return null;
  }
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  transpilePackages: ['@revalon/types', '@revalon/sdk', '@revalon/ui'],

  // ── Security headers — spec §15 Frontend Security ───────────────────
  // We deliberately do NOT add a strict CSP yet because Privy + wagmi pull
  // in inline scripts at runtime; tightening CSP is its own follow-up task
  // (track with a Sentry CSP report endpoint first to enumerate violations).
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
    ];
  },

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

const withBundleAnalyzer = await loadBundleAnalyzer();
const withSentry = await loadSentry();

let exported = withBundleAnalyzer(nextConfig);
if (withSentry) {
  exported = withSentry(exported, {
    // Spec reference: §14 — surface only what we control. Keep silent in dev.
    silent: !process.env.CI,
    org: process.env.SENTRY_ORG,
    project: process.env.SENTRY_PROJECT,
    authToken: process.env.SENTRY_AUTH_TOKEN,
    // Reduce client payload by stripping the SDK from sourcemaps that ship.
    hideSourceMaps: true,
    disableLogger: true,
    widenClientFileUpload: true,
  });
}

export default exported;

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
  output: 'standalone',
  transpilePackages: ['@revalon/types', '@revalon/sdk', '@revalon/ui'],

  // ── Navigation perf ────────────────────────────────────────────────
  // experimental.staleTimes controls how long the App Router keeps
  // prefetched RSC payloads in the client cache. Without this, dynamic
  // segments (anything that calls cookies()/headers()/auth or has
  // `dynamic = 'force-dynamic'`) re-fetch on every navigation even if
  // the user just visited the route a second ago.
  //
  // dynamic: 30s — soft cache for dynamic segments; the cache is still
  //   invalidated by router.refresh() or revalidatePath(), so financial
  //   state will not go stale (SSE drives invalidations).
  // static: 180s — RSC bytes for static segments stay warm for 3 min,
  //   making the hero/skeleton portion of every nav ~free.
  experimental: {
    staleTimes: {
      dynamic: 30,
      static: 180,
    },
  },

  // Next.js 15+ blocks `/_next/*` requests when the Origin header doesn't
  // match the dev host. Local dev hits the server on both `localhost` and
  // `127.0.0.1` (depending on browser/proxy/IPv4 vs DNS) which trips this
  // and breaks HMR + RSC. Allow both loopback aliases explicitly.
  allowedDevOrigins: ['localhost', '127.0.0.1', '192.168.29.122'],

  // ── Security headers — DevSecOps plan Layer 5 ─────────────────────────
  async headers() {
    // SECURITY: the browser never talks to a third-party RPC. All chain calls
    // (wagmi reads AND the Privy embedded wallet's gas/nonce/broadcast) go to
    // same-origin `/api/v1/rpc`, which the Go API proxies server-side with the
    // Alchemy key kept off the client. So connect-src needs only 'self' for RPC
    // — no node origins, no API key exposure. The remaining hosts are Privy
    // auth/signing, WalletConnect relays (external wallets), and Sentry.
    const connectSrc = [
      "'self'",
      'https://auth.privy.io',
      'https://api.privy.io',
      'wss://relay.walletconnect.com',
      'wss://relay.walletconnect.org',
      'https://explorer-api.walletconnect.com',
      'https://*.sentry.io',
    ].join(' ');
    const csp = [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://auth.privy.io https://www.googletagmanager.com https://www.google-analytics.com https://t.contentsquare.net",
      `connect-src ${connectSrc}`,
      "img-src 'self' data: blob: https:",
      "style-src 'self' 'unsafe-inline'",
      "font-src 'self' data:",
      'frame-src https://auth.privy.io',
      "frame-ancestors 'none'",
      "base-uri 'self'",
    ].join('; ');
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'Content-Security-Policy', value: csp },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
          { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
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

  // Sentry's Node SDK pulls in @opentelemetry/instrumentation via @fastify/otel,
  // which uses `require(expression)` for dynamic instrumentation discovery.
  // Webpack can't statically analyze that and emits "Critical dependency"
  // warnings on every compile. Same with `ox/tempo` (chain-config loader used
  // by viem/wagmi). These are intentional in the upstream libraries and safe
  // at runtime — suppress to keep dev output readable.
  // Mark these third-party packages as external on the server bundle so Next/
  // webpack doesn't try to walk them. This also silences the OTel/Sentry
  // "Critical dependency" trace through @fastify/otel.
  serverExternalPackages: [
    '@sentry/nextjs',
    '@sentry/node',
    '@opentelemetry/instrumentation',
    '@fastify/otel',
    'require-in-the-middle',
    'import-in-the-middle',
  ],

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

    // Suppress benign "Critical dependency: the request of a dependency is an
    // expression" warnings from third-party libraries that use dynamic require
    // by design (OpenTelemetry, Sentry's OTel integrations, viem/wagmi's ox).
    config.ignoreWarnings = [
      ...(config.ignoreWarnings || []),
      { module: /@opentelemetry\/instrumentation/ },
      { module: /@fastify\/otel/ },
      { module: /@sentry\/node/ },
      { module: /@sentry\/nextjs/ },
      { module: /node_modules\/ox\// },
      { module: /node_modules\/require-in-the-middle/ },
      { module: /node_modules\/import-in-the-middle/ },
      // Catch-all for the message itself, since traces can come through
      // varied parent modules across builds.
      { message: /Critical dependency: the request of a dependency is an expression/ },
    ];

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

import type { Metadata, Viewport } from 'next';
import { DM_Mono, Epilogue, Syne } from 'next/font/google';
import { GeistMono } from 'geist/font/mono';
import { GeistSans } from 'geist/font/sans';
import Script from 'next/script';
import './globals.css';
import { Providers } from './providers';
import { Shell } from '@/components/Shell';
import { BetaGate } from '@/components/BetaGate';
import { Ga4RouteChangeTracker } from '@/components/Ga4RouteChangeTracker';
import { GoogleTagManager } from '@next/third-parties/google';

import { shouldLoadGa4, shouldLoadGtm, shouldLoadHotjar } from '@/lib/google-tags';
import { REVALON_BEFORE_INTERACTIVE_BOOT } from '@/lib/revalon-before-interactive-boot';

// `display: 'swap'` shows fallback text immediately (no invisible-text flash)
// while the web fonts stream in — a measurable first-paint win on mobile.
const epilogue = Epilogue({ subsets: ['latin'], variable: '--font-epilogue', display: 'swap' });
const dmMono = DM_Mono({
  subsets: ['latin'],
  variable: '--font-dm-mono',
  weight: ['400', '500'],
  display: 'swap',
});
const syne = Syne({
  subsets: ['latin'],
  variable: '--font-syne',
  weight: ['400', '700', '800'],
  display: 'swap',
});

const GA_ID_RAW = process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID ?? '';
const GTM_ID_RAW = process.env.NEXT_PUBLIC_GTM_ID ?? '';
const HOTJAR_ID_RAW = process.env.NEXT_PUBLIC_HOTJAR_ID ?? '';

const GA_ID = shouldLoadGa4(GA_ID_RAW) ? GA_ID_RAW.trim() : '';
const HOTJAR_ID = shouldLoadHotjar(HOTJAR_ID_RAW) ? HOTJAR_ID_RAW.trim() : '';
const HOTJAR_SV = '6'; // Hotjar snippet version — bumped by Hotjar's docs.

/** Warm browser connection to the Go API host when the app calls it directly (non-rewrite clients). */
const API_HINT_ORIGIN = (() => {
  const u = process.env.NEXT_PUBLIC_API_URL;
  if (!u || !/^https?:\/\//i.test(u)) return null;
  try {
    return new URL(u).origin;
  } catch {
    return null;
  }
})();

/**
 * GA4: gtag.js below when GA_ID validates. GTM: GoogleTagManager only if shouldLoadGtm (not GTM-XXXXXXX).
 * Do not fire the same GA4 property from GTM and gtag here — double counts page_view.
 * Contentsquare UXA: default tag unless NEXT_PUBLIC_CONTENTSQUARE_UXA_URL is cleared to ''.
 */
const rawCsUxUrl = process.env.NEXT_PUBLIC_CONTENTSQUARE_UXA_URL;
const CONTENTSQUARE_UXA_URL: string | null =
  rawCsUxUrl === ''
    ? null
    : rawCsUxUrl?.trim() || 'https://t.contentsquare.net/uxa/ba7a2783a1fe0.js';

export const metadata: Metadata = {
  metadataBase: new URL('https://app.revalonlabs.xyz'),
  title: {
    default: 'Revalon Finance — Floor-aware lending for event positions',
    template: '%s · Revalon Finance',
  },
  description:
    'Borrow USDC against your Polymarket and Kalshi positions without selling. Powered by floor-aware risk pricing on Polygon.',
  applicationName: 'Revalon Finance',
  authors: [{ name: 'Revalon Labs', url: 'https://revalonlabs.xyz' }],
  creator: 'Revalon Labs',
  publisher: 'Revalon Labs',
  category: 'finance',
  keywords: [
    'prediction market lending',
    'Polymarket borrowing',
    'Kalshi loans',
    'USDC lending Polygon',
    'crypto lending',
    'floor-aware lending',
    'CTF collateralised loan',
    'Revalon Finance',
    'event-market liquidity',
  ],
  alternates: {
    canonical: 'https://app.revalonlabs.xyz',
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      'max-image-preview': 'large',
      'max-snippet': -1,
      'max-video-preview': -1,
    },
  },
  icons: {
    icon: [{ url: '/RevalonLogo.jpg', type: 'image/jpeg' }],
    shortcut: '/RevalonLogo.jpg',
    apple: '/RevalonLogo.jpg',
  },
  openGraph: {
    title: 'Revalon Finance — Floor-aware lending for event positions',
    description: 'Borrow USDC against your Polymarket and Kalshi positions without selling.',
    url: 'https://app.revalonlabs.xyz',
    siteName: 'Revalon Finance',
    images: [{ url: '/RevalonLogo.jpg', width: 800, height: 800, alt: 'Revalon Finance' }],
    type: 'website',
    locale: 'en_US',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Revalon Finance — Floor-aware lending for event positions',
    description: 'Borrow USDC against your Polymarket and Kalshi positions without selling.',
    images: ['/RevalonLogo.jpg'],
    creator: '@revalonfinance',
  },
};

export const viewport: Viewport = {
  // Match the device status bar to the active theme so the browser chrome
  // blends into the app on mobile instead of flashing a light bar in dark mode.
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#faf6f0' },
    { media: '(prefers-color-scheme: dark)', color: '#141210' },
  ],
  width: 'device-width',
  initialScale: 1,
  // Extend under the notch / home indicator so env(safe-area-inset-*) is honored
  // by the mobile bottom tab bar and gate layout.
  viewportFit: 'cover',
};

/**
 * JSON-LD structured data — emitted on every page so Google understands what
 * Revalon is. The Organization block makes the brand panel work; the
 * WebApplication block tells Google we're a software product (drives App pack
 * eligibility on relevant SERPs).
 */
const structuredData = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'Organization',
      '@id': 'https://app.revalonlabs.xyz/#org',
      name: 'Revalon Finance',
      url: 'https://app.revalonlabs.xyz',
      logo: 'https://app.revalonlabs.xyz/RevalonLogo.jpg',
      sameAs: ['https://twitter.com/revalonfinance', 'https://github.com/revalonlabs'],
      description:
        'Floor-aware lending protocol for Polymarket and Kalshi event positions on Polygon.',
    },
    {
      '@type': 'WebApplication',
      name: 'Revalon Finance',
      url: 'https://app.revalonlabs.xyz',
      applicationCategory: 'FinanceApplication',
      operatingSystem: 'Web',
      offers: {
        '@type': 'Offer',
        price: '0',
        priceCurrency: 'USD',
      },
      publisher: { '@id': 'https://app.revalonlabs.xyz/#org' },
    },
  ],
};

const gtagInitScript = GA_ID
  ? `window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config',${JSON.stringify(GA_ID)});`
  : '';

const hotjarBootstrapScript = HOTJAR_ID
  ? `(function(h,o,t,j,a,r){h.hj=h.hj||function(){(h.hj.q=h.hj.q||[]).push(arguments)};h._hjSettings={hjid:${Number(HOTJAR_ID)},hjsv:${Number(HOTJAR_SV)}};a=o.getElementsByTagName('head')[0];r=o.createElement('script');r.async=1;r.src=t+h._hjSettings.hjid+j+h._hjSettings.hjsv;a.appendChild(r);})(window,document,'https://static.hotjar.com/c/hotjar-','.js?sv=');`
  : '';

/**
 * Root layout is intentionally a *sync* RSC. We no longer `await cookies()` for
 * the theme — that would force every navigation through dynamic rendering and
 * defeat Next.js's link-prefetch caching for the static shell. The inlined
 * `REVALON_BEFORE_INTERACTIVE_BOOT` script (see `<head>` below) sets
 * `document.documentElement.dataset.theme` from cookie + localStorage before
 * any pixel paints, so there is no FOUC. `suppressHydrationWarning` lets the
 * boot-script-set attribute diverge from the SSR markup without warnings.
 */
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      className={`${epilogue.variable} ${dmMono.variable} ${syne.variable} ${GeistSans.variable} ${GeistMono.variable}`}
      suppressHydrationWarning
    >
      <head>
        {API_HINT_ORIGIN ? (
          <>
            <link rel="dns-prefetch" href={API_HINT_ORIGIN} />
            <link rel="preconnect" href={API_HINT_ORIGIN} crossOrigin="anonymous" />
          </>
        ) : null}
        {/*
          Theme + portfolio prefetch runs before hydration.
          Use next/script to avoid React 19 client-rendered <script> warnings.
        */}
        <Script
          id="revalon-boot"
          strategy="beforeInteractive"
          dangerouslySetInnerHTML={{ __html: REVALON_BEFORE_INTERACTIVE_BOOT }}
        />
      </head>
      <body className="font-sans antialiased">
        {shouldLoadGtm(GTM_ID_RAW) ? <GoogleTagManager gtmId={GTM_ID_RAW.trim()} /> : null}
        {/*
          JSON-LD structured data. Keep as next/script to satisfy React 19's
          script handling in client-rendered trees.
        */}
        <Script
          id="revalon-structured-data"
          strategy="beforeInteractive"
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData) }}
        />
        {/* Google tag (gtag.js) — GA4 Web stream; NEXT_PUBLIC_GA_MEASUREMENT_ID */}
        {GA_ID ? (
          <>
            <Script
              async
              src={`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(GA_ID)}`}
              strategy="afterInteractive"
            />
            <Script
              id="google-gtag-init"
              strategy="afterInteractive"
              dangerouslySetInnerHTML={{ __html: gtagInitScript }}
            />
          </>
        ) : null}
        {CONTENTSQUARE_UXA_URL ? (
          <Script src={CONTENTSQUARE_UXA_URL} strategy="afterInteractive" />
        ) : null}
        {HOTJAR_ID && hotjarBootstrapScript ? (
          <Script
            id="hotjar-init"
            strategy="afterInteractive"
            dangerouslySetInnerHTML={{ __html: hotjarBootstrapScript }}
          />
        ) : null}
        <Providers>
          {GA_ID ? <Ga4RouteChangeTracker measurementId={GA_ID} /> : null}
          <Shell>
            <BetaGate>{children}</BetaGate>
          </Shell>
        </Providers>
      </body>
    </html>
  );
}

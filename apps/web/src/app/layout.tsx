import type { Metadata, Viewport } from 'next';
import { Inter, JetBrains_Mono } from 'next/font/google';
import Script from 'next/script';
import './globals.css';
import { Providers } from './providers';
import { Shell } from '@/components/Shell';
import { Ga4RouteChangeTracker } from '@/components/Ga4RouteChangeTracker';
import { GoogleTagManager } from '@next/third-parties/google';

import { shouldLoadGa4, shouldLoadGtm } from '@/lib/google-tags';

const inter = Inter({ subsets: ['latin'], variable: '--font-inter' });
const jetbrains = JetBrains_Mono({ subsets: ['latin'], variable: '--font-jetbrains' });

const GA_ID_RAW = process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID ?? '';
const GTM_ID_RAW = process.env.NEXT_PUBLIC_GTM_ID ?? '';

const GA_ID = shouldLoadGa4(GA_ID_RAW) ? GA_ID_RAW.trim() : '';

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
    default: 'Revalon Finance — Floor-aware lending for prediction markets',
    template: '%s · Revalon Finance',
  },
  description:
    'Borrow USDC against your Polymarket and Kalshi positions without selling. Powered by floor-aware risk pricing.',
  applicationName: 'Revalon Finance',
  icons: {
    icon: [{ url: '/RevalonLogo.jpg', type: 'image/jpeg' }],
    shortcut: '/RevalonLogo.jpg',
    apple: '/RevalonLogo.jpg',
  },
  openGraph: {
    title: 'Revalon Finance — Floor-aware lending for prediction markets',
    description:
      'Borrow USDC against your Polymarket and Kalshi positions without selling.',
    url: 'https://app.revalonlabs.xyz',
    siteName: 'Revalon Finance',
    images: [{ url: '/RevalonLogo.jpg', width: 800, height: 800, alt: 'Revalon Finance' }],
    type: 'website',
  },
  twitter: {
    card: 'summary',
    title: 'Revalon Finance — Floor-aware lending for prediction markets',
    description:
      'Borrow USDC against your Polymarket and Kalshi positions without selling.',
    images: ['/RevalonLogo.jpg'],
  },
};

export const viewport: Viewport = {
  themeColor: '#0a0712',
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${jetbrains.variable}`}>
      {/* Google Tag Manager — fires before <body> to avoid missing early events */}
      {shouldLoadGtm(GTM_ID_RAW) ? <GoogleTagManager gtmId={GTM_ID_RAW.trim()} /> : null}
      <body className="font-sans antialiased text-revalon-100">
        {/* Google tag (gtag.js) — GA4 Web stream; NEXT_PUBLIC_GA_MEASUREMENT_ID */}
        {GA_ID ? (
          <>
            <Script
              async
              src={`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(GA_ID)}`}
              strategy="afterInteractive"
            />
            <Script id="google-gtag-init" strategy="afterInteractive">
              {`
window.dataLayer = window.dataLayer || [];
function gtag(){dataLayer.push(arguments);}
gtag('js', new Date());
gtag('config', '${GA_ID}');
`}
            </Script>
          </>
        ) : null}
        {/* Contentsquare UXA — same tag as onboarding: <script src="https://t.contentsquare.net/uxa/ba7a2783a1fe0.js"> */}
        {CONTENTSQUARE_UXA_URL ? (
          <Script src={CONTENTSQUARE_UXA_URL} strategy="afterInteractive" />
        ) : null}
        <Providers>
          {GA_ID ? <Ga4RouteChangeTracker measurementId={GA_ID} /> : null}
          <Shell>{children}</Shell>
        </Providers>
      </body>
    </html>
  );
}

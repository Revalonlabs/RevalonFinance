import type { MetadataRoute } from 'next';

const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://app.revalonlabs.xyz';

/**
 * App Router sitemap. Vercel serves /sitemap.xml from this file at build time
 * and on-demand for ISR pages.
 *
 * /admin is intentionally NOT listed (it lives behind Privy auth + /admin role
 * guard — no value in indexing the gate, and the pages are private). Same for
 * dynamic /loans/:id pages, which require a wallet to render anything useful.
 */
export default function sitemap(): MetadataRoute.Sitemap {
  const now = new Date();
  const routes = [
    { path: '/', priority: 1.0, changeFrequency: 'weekly' as const },
    { path: '/faucet', priority: 0.9, changeFrequency: 'daily' as const },
    { path: '/portfolio', priority: 0.7, changeFrequency: 'hourly' as const },
    { path: '/borrow', priority: 0.9, changeFrequency: 'daily' as const },
    { path: '/loans', priority: 0.6, changeFrequency: 'hourly' as const },
    { path: '/earn', priority: 0.8, changeFrequency: 'daily' as const },
    { path: '/earn/positions', priority: 0.5, changeFrequency: 'daily' as const },
    { path: '/kalshi', priority: 0.7, changeFrequency: 'weekly' as const },
  ];
  return routes.map((r) => ({
    url: `${SITE}${r.path}`,
    lastModified: now,
    changeFrequency: r.changeFrequency,
    priority: r.priority,
  }));
}

import type { MetadataRoute } from 'next';

const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://app.revalonlabs.xyz';

/**
 * App Router robots.txt — Vercel serves /robots.txt from this file.
 *
 *   Allow:    everything by default
 *   Disallow: /admin (private), /api/* (fetched by frontend, not for crawlers)
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: '*',
        allow: '/',
        disallow: ['/admin', '/admin/*', '/api/'],
      },
    ],
    sitemap: `${SITE}/sitemap.xml`,
    host: SITE,
  };
}

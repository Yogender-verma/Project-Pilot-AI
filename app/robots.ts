import type { MetadataRoute } from 'next';
import { getSiteUrl } from '@/lib/siteUrl';

export default function robots(): MetadataRoute.Robots {
  const baseUrl = getSiteUrl();

  return {
    rules: {
      userAgent: '*',
      allow: ['/', '/login', '/signup', '/privacy', '/terms'],
      disallow: ['/dashboard/', '/api/', '/onboarding'],
    },
    sitemap: `${baseUrl}/sitemap.xml`,
  };
}

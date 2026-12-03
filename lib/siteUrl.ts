const PRODUCTION_FALLBACK_ORIGIN = 'https://projectpilotai-6i2j.vercel.app';

function normalizeOrigin(raw: string | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  try {
    const withProtocol =
      trimmed.startsWith('http://') || trimmed.startsWith('https://')
        ? trimmed
        : `https://${trimmed}`;
    return new URL(withProtocol).origin;
  } catch {
    return null;
  }
}

export function isLocalhostOrigin(origin: string): boolean {
  try {
    const { hostname } = new URL(origin);
    return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1';
  } catch {
    return false;
  }
}

/**
 * Resolves the canonical public origin for metadata, robots, sitemap, and server-side links.
 * Checks `NEXT_PUBLIC_APP_URL`, then Vercel platform URLs, falling back to the production domain
 * in production or `http://localhost:3000` in local development.
 */
export function getSiteUrl(): string {
  const explicit = normalizeOrigin(process.env.NEXT_PUBLIC_APP_URL);
  if (explicit && (process.env.NODE_ENV !== 'production' || !isLocalhostOrigin(explicit))) {
    return explicit;
  }

  const vercelProd = normalizeOrigin(process.env.VERCEL_PROJECT_PRODUCTION_URL);
  if (vercelProd) {
    return vercelProd;
  }

  const vercelPreview = normalizeOrigin(process.env.VERCEL_URL);
  if (vercelPreview) {
    return vercelPreview;
  }

  if (process.env.NODE_ENV === 'production') {
    return PRODUCTION_FALLBACK_ORIGIN;
  }

  return explicit || 'http://localhost:3000';
}

/**
 * Resolves a safe absolute redirect URL for browser-initiated OAuth flows.
 * Prefers the active non-localhost browser origin, then a non-localhost `NEXT_PUBLIC_APP_URL`,
 * and never falls back to localhost in production.
 */
export function getAuthRedirectUrl(path: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;

  if (typeof window !== 'undefined' && window.location?.origin) {
    const browserOrigin = window.location.origin;
    if (!isLocalhostOrigin(browserOrigin)) {
      return `${browserOrigin}${normalizedPath}`;
    }

    const configured = normalizeOrigin(process.env.NEXT_PUBLIC_APP_URL);
    if (configured && !isLocalhostOrigin(configured)) {
      return `${configured}${normalizedPath}`;
    }

    if (process.env.NODE_ENV === 'production') {
      return `${PRODUCTION_FALLBACK_ORIGIN}${normalizedPath}`;
    }

    return `${browserOrigin}${normalizedPath}`;
  }

  return `${getSiteUrl()}${normalizedPath}`;
}

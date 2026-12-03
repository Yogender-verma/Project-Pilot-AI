import { NextResponse } from 'next/server';

function normalizeOrigin(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    return new URL(raw).origin.toLowerCase();
  } catch {
    return null;
  }
}

function getAllowedOrigins(req: Request): Set<string> {
  const allowed = new Set<string>();

  const reqOrigin = normalizeOrigin(req.url);
  if (reqOrigin) allowed.add(reqOrigin);

  const appUrlOrigin = normalizeOrigin(process.env.NEXT_PUBLIC_APP_URL);
  if (appUrlOrigin) allowed.add(appUrlOrigin);

  const host = req.headers.get('x-forwarded-host') || req.headers.get('host');
  const proto = req.headers.get('x-forwarded-proto') || (req.url.startsWith('https://') ? 'https' : 'http');
  if (host) {
    const cleanHost = host.split(',')[0].trim();
    const derived = normalizeOrigin(`${proto}://${cleanHost}`);
    if (derived) allowed.add(derived);
  }

  return allowed;
}

/**
 * Guards cookie-authenticated mutating routes against cross-site request forgery.
 * Checks Sec-Fetch-Site, Origin, and Referer headers against the expected same-origin hosts.
 */
export function verifySameOriginRequest(req: Request): NextResponse | null {
  const headers = req?.headers;
  if (!headers || typeof headers.get !== 'function') {
    return null;
  }

  const fetchSite = headers.get('sec-fetch-site')?.toLowerCase().trim();
  if (fetchSite === 'cross-site') {
    return NextResponse.json({ error: 'Forbidden cross-site request' }, { status: 403 });
  }

  const allowed = getAllowedOrigins(req);
  const originHeader = headers.get('origin');
  if (originHeader) {
    const origin = normalizeOrigin(originHeader);
    if (!origin || !allowed.has(origin)) {
      return NextResponse.json({ error: 'Invalid request origin' }, { status: 403 });
    }
    return null;
  }

  const refererHeader = headers.get('referer');
  if (refererHeader) {
    const refererOrigin = normalizeOrigin(refererHeader);
    if (!refererOrigin || !allowed.has(refererOrigin)) {
      return NextResponse.json({ error: 'Invalid request referer' }, { status: 403 });
    }
  }

  return null;
}

/**
 * Resolves the canonical public origin for metadata, robots, and sitemap.
 * Reads `NEXT_PUBLIC_APP_URL` and falls back to `http://localhost:3000`.
 */
export function getSiteUrl(): string {
  const raw = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (!raw) {
    return 'http://localhost:3000';
  }

  try {
    const withProtocol =
      raw.startsWith('http://') || raw.startsWith('https://') ? raw : `https://${raw}`;
    return new URL(withProtocol).origin;
  } catch {
    return 'http://localhost:3000';
  }
}

import { z } from 'zod';

/**
 * Validates an optional URL that must use HTTPS when non-empty.
 * Stored purely as a user-provided reference link; never fetched or scraped.
 */
export const optionalHttpsUrlSchema = z
  .string()
  .trim()
  .max(300, 'URL must be 300 characters or fewer.')
  .refine(
    (val) => {
      if (val === '') return true;
      try {
        return new URL(val).protocol === 'https:';
      } catch {
        return false;
      }
    },
    'Please enter a valid https:// URL.',
  );

export const optionalHttpUrlSchema = z
  .string()
  .trim()
  .max(300, 'URL must be 300 characters or fewer.')
  .refine(
    (val) => val === '' || /^https?:\/\/.+/i.test(val),
    'Please enter a valid http:// or https:// URL.',
  );

const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/;
const ENCODED_SLASH_RE = /%2f|%5c/i;

/**
 * Validates that an internal redirect path is strictly a relative same-origin path.
 * Rejects protocol-relative URLs (//), backslashes (/\), control characters, and encoded slashes (%2f / %5c).
 */
export function getSafeNextPath(raw: unknown): string | null;
export function getSafeNextPath(raw: unknown, fallback: string): string;
export function getSafeNextPath(raw: unknown, fallback: string | null = null): string | null {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/')) return fallback;
  if (trimmed.startsWith('//') || trimmed.startsWith('/\\')) return fallback;
  if (trimmed.includes('\\') || CONTROL_CHARS_RE.test(trimmed)) return fallback;
  if (ENCODED_SLASH_RE.test(trimmed)) return fallback;

  let decoded = trimmed;
  try {
    decoded = decodeURIComponent(trimmed);
  } catch {
    return fallback;
  }

  if (
    !decoded.startsWith('/') ||
    decoded.startsWith('//') ||
    decoded.startsWith('/\\') ||
    decoded.includes('\\') ||
    CONTROL_CHARS_RE.test(decoded) ||
    ENCODED_SLASH_RE.test(decoded)
  ) {
    return fallback;
  }

  try {
    const parsed = new URL(trimmed, 'https://localhost.invalid');
    if (parsed.origin !== 'https://localhost.invalid') return fallback;
  } catch {
    return fallback;
  }

  return trimmed;
}

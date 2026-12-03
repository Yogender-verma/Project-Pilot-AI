/**
 * Validates whether a timezone string is a recognized IANA timezone identifier.
 */
export function isValidIanaTimeZone(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: trimmed });
    return true;
  } catch {
    return false;
  }
}

/**
 * Returns the trimmed valid IANA timezone or falls back to UTC.
 */
export function normalizeIanaTimeZone(value: unknown, fallback: string = 'UTC'): string {
  if (isValidIanaTimeZone(value)) {
    return value.trim();
  }
  return isValidIanaTimeZone(fallback) ? fallback.trim() : 'UTC';
}

const SECRET_ENV_KEYS = [
  'DATABASE_URL',
  'DIRECT_URL',
  'SUPABASE_SERVICE_ROLE_KEY',
  'GOOGLE_GENERATIVE_AI_API_KEY',
  'CRON_SECRET',
  'TOKEN_ENCRYPTION_KEY',
  'TOKEN_ENCRYPTION_KEYS_PREVIOUS',
  'GITHUB_CLIENT_SECRET',
  'GITHUB_WEBHOOK_SECRET',
  'INNGEST_EVENT_KEY',
  'INNGEST_SIGNING_KEY',
  'NEXT_PUBLIC_SUPABASE_ANON_KEY',
] as const;

const POSTGRES_URI_RE = /postgres(?:ql)?:\/\/[^\s"'`]+/gi;
const BEARER_RE = /(Bearer\s+)[A-Za-z0-9._~+/-]+=*/gi;
const JWT_RE = /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g;
const KNOWN_TOKEN_RE = /(?:ghp|gho|ghu|ghs|ghr|sk_live|sk_test|re|AIza|signkey-[a-z]+)-[A-Za-z0-9_-]{12,}|AIza[0-9A-Za-z_-]{20,}/g;
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const URL_CRED_RE = /((?:https?|wss?):\/\/[^:\s/]+:)[^@\s]+(@)/gi;

/**
 * Scrubs secret values, credentials, tokens, JWTs, connection strings,
 * and email addresses from arbitrary text before logging.
 */
export function redactSensitiveText(input: string): string {
  let out = input;

  for (const key of SECRET_ENV_KEYS) {
    const raw = process.env[key]?.trim();
    if (!raw || raw.length < 6) continue;
    if (key === 'TOKEN_ENCRYPTION_KEYS_PREVIOUS') {
      for (const part of raw.split(',').map((s) => s.trim()).filter((s) => s.length >= 6)) {
        out = out.split(part).join('[REDACTED_ENV_SECRET]');
      }
      continue;
    }
    out = out.split(raw).join('[REDACTED_ENV_SECRET]');
  }

  out = out
    .replace(POSTGRES_URI_RE, 'postgres://[REDACTED]')
    .replace(URL_CRED_RE, '$1[REDACTED]$2')
    .replace(JWT_RE, '[REDACTED_JWT]')
    .replace(BEARER_RE, '$1[REDACTED_TOKEN]')
    .replace(KNOWN_TOKEN_RE, '[REDACTED_KEY]')
    .replace(EMAIL_RE, '[REDACTED_EMAIL]');

  return out;
}

/**
 * Formats an unknown thrown error into a concise, redacted string safe for logs.
 * Deliberately strips multi-line stack traces to prevent leaking local source/paths or payload fragments.
 */
export function redactErrorForLog(error: unknown, fallback = 'Unknown error'): string {
  if (error instanceof Error) {
    const firstLine = (error.message || fallback).split(/\r?\n/)[0].trim();
    return redactSensitiveText(`${error.name}: ${firstLine}`);
  }
  if (typeof error === 'string') {
    const firstLine = error.split(/\r?\n/)[0].trim();
    return redactSensitiveText(firstLine || fallback);
  }
  if (error && typeof error === 'object') {
    const maybeMessage = (error as { message?: unknown }).message;
    if (typeof maybeMessage === 'string' && maybeMessage.trim()) {
      return redactSensitiveText(maybeMessage.split(/\r?\n/)[0].trim());
    }
    const maybeCode = (error as { code?: unknown }).code;
    if (typeof maybeCode === 'string' || typeof maybeCode === 'number') {
      return `ErrorCode(${String(maybeCode)})`;
    }
  }
  return fallback;
}

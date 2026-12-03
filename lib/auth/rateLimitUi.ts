const DEFAULT_RATE_LIMIT_WAIT_SECONDS = 60;

export interface ParsedRateLimitFeedback {
  isRateLimited: boolean;
  retryAfterSeconds: number;
  message: string;
}

export function parseRetrySecondsFromMessage(text: string): number | null {
  const match = text.match(/(\d+)\s*(?:second|sec|s\b)/i);
  if (match) {
    const parsed = Number(match[1]);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  const minMatch = text.match(/(\d+)\s*(?:minute|min)/i);
  if (minMatch) {
    const parsed = Number(minMatch[1]);
    if (Number.isFinite(parsed) && parsed > 0) return parsed * 60;
  }
  return null;
}

export function formatRetryCountdownMessage(seconds: number): string {
  if (seconds <= 0) {
    return 'You can try again now.';
  }
  return `Too many attempts. Please wait ${seconds} second${seconds === 1 ? '' : 's'} before trying again.`;
}

/**
 * Extracts rate-limit status and wait duration from either our /api/auth/rate-limit 429 response
 * or Supabase Auth 429 / quota errors. Never loops or retries automatically.
 */
export function parseAuthRateLimitError(input: {
  status?: number;
  code?: string;
  message?: string;
  retryAfterSeconds?: number;
  retryAfterHeader?: string | null;
}): ParsedRateLimitFeedback {
  const msg = (input.message || '').trim();
  const code = (input.code || '').toLowerCase();
  const isRateLimited =
    input.status === 429 ||
    code.includes('rate_limit') ||
    /too many|rate limit|over_request_rate_limit|over_email_send_rate_limit/i.test(msg);

  if (!isRateLimited) {
    return {
      isRateLimited: false,
      retryAfterSeconds: 0,
      message: msg,
    };
  }

  let waitSeconds =
    typeof input.retryAfterSeconds === 'number' && input.retryAfterSeconds > 0
      ? Math.ceil(input.retryAfterSeconds)
      : 0;

  if (!waitSeconds && input.retryAfterHeader) {
    const headerVal = Number(input.retryAfterHeader);
    if (Number.isFinite(headerVal) && headerVal > 0) {
      waitSeconds = Math.ceil(headerVal);
    }
  }

  if (!waitSeconds && msg) {
    waitSeconds = parseRetrySecondsFromMessage(msg) ?? 0;
  }

  if (!waitSeconds) {
    waitSeconds = DEFAULT_RATE_LIMIT_WAIT_SECONDS;
  }

  return {
    isRateLimited: true,
    retryAfterSeconds: waitSeconds,
    message: formatRetryCountdownMessage(waitSeconds),
  };
}

/**
 * Checks the server-side DB rate limiter before submitting credentials to Supabase Auth.
 * Returns null if allowed (or on transient non-429 network error so login isn't bricked),
 * or a parsed 429 feedback object when blocked.
 */
export async function checkClientAuthRateLimit(
  action: 'login' | 'signup' | 'forgot-password',
  email: string,
  mode?: 'consume' | 'check' | 'record_failure',
): Promise<ParsedRateLimitFeedback | null> {
  try {
    const res = await fetch('/api/auth/rate-limit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, email, ...(mode ? { mode } : {}) }),
    });

    if (res.status === 429) {
      const data = (await res.json().catch(() => null)) as
        | { retryAfterSeconds?: number; error?: string }
        | null;
      return parseAuthRateLimitError({
        status: 429,
        retryAfterSeconds: data?.retryAfterSeconds,
        retryAfterHeader: res.headers.get('retry-after'),
        message: data?.error,
      });
    }

    return null;
  } catch {
    return null;
  }
}

export async function recordClientAuthFailure(
  action: 'login',
  email: string,
): Promise<ParsedRateLimitFeedback | null> {
  return checkClientAuthRateLimit(action, email, 'record_failure');
}

import 'server-only';
import { createHash } from 'node:crypto';
import { getConfig } from '@/lib/config';
import { checkDbRateLimit, getDbRateLimitStatus } from '@/lib/rateLimit';

export type AuthRateLimitAction = 'login' | 'signup' | 'forgot-password';
export type AuthRateLimitMode = 'consume' | 'check' | 'record_failure';

export interface AuthRateLimitCheckResult {
  allowed: boolean;
  retryAfterSeconds: number;
  scope?: 'ip' | 'email';
  error?: string;
}

function hashRateLimitKey(raw: string): string {
  return createHash('sha256').update(raw).digest('hex').slice(0, 24);
}

export function extractClientIpFromHeaders(headers: Pick<Headers, 'get'>): string {
  const forwarded = headers.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  const realIp = headers.get('x-real-ip')?.trim();
  return realIp || 'unknown';
}

function buildBlockedResponse(
  scope: 'ip' | 'email',
  resetAt: number,
  now: Date,
): AuthRateLimitCheckResult {
  const retryAfterSeconds = Math.max(1, Math.ceil((resetAt - now.getTime()) / 1000));
  return {
    allowed: false,
    retryAfterSeconds,
    scope,
    error: `Too many authentication attempts. Please wait ${retryAfterSeconds} seconds before trying again.`,
  };
}

/**
 * Enforces DB-backed fixed-window rate limits per hashed client IP and normalized email.
 * - For `login`: `check` increments only the shared-NAT IP limit and checks existing failed-attempt
 *   count for the email without incrementing; `record_failure` increments the failed-login counter.
 * - For `signup` and `forgot-password`: `consume` increments both IP and email buckets on each submit.
 */
export async function checkAuthRateLimit(params: {
  action: AuthRateLimitAction;
  ip: string;
  email: string;
  mode?: AuthRateLimitMode;
  now?: Date;
}): Promise<AuthRateLimitCheckResult> {
  const now = params.now ?? new Date();
  const mode = params.mode ?? (params.action === 'login' ? 'check' : 'consume');
  const rateLimits = await getConfig('rateLimits');
  const normalizedIp = params.ip.trim().toLowerCase() || 'unknown';
  const normalizedEmail = params.email.trim().toLowerCase();

  const ipKey = `auth:${params.action}:ip:${hashRateLimitKey(normalizedIp)}`;
  const emailKey =
    params.action === 'login'
      ? `auth:login:fail:email:${hashRateLimitKey(normalizedEmail)}`
      : `auth:${params.action}:email:${hashRateLimitKey(normalizedEmail)}`;

  if (mode === 'record_failure') {
    const emailRes = await checkDbRateLimit({
      key: emailKey,
      limit: rateLimits.authEmailMax,
      windowMs: rateLimits.authEmailWindowMs,
      now,
    });
    if (!emailRes.allowed) {
      return buildBlockedResponse('email', emailRes.resetAt, now);
    }
    return { allowed: true, retryAfterSeconds: 0 };
  }

  const [ipRes, emailRes] = await Promise.all([
    checkDbRateLimit({
      key: ipKey,
      limit: rateLimits.authIpMax,
      windowMs: rateLimits.authIpWindowMs,
      now,
    }),
    mode === 'check'
      ? getDbRateLimitStatus({
          key: emailKey,
          limit: rateLimits.authEmailMax,
          windowMs: rateLimits.authEmailWindowMs,
          now,
        })
      : checkDbRateLimit({
          key: emailKey,
          limit: rateLimits.authEmailMax,
          windowMs: rateLimits.authEmailWindowMs,
          now,
        }),
  ]);

  if (!emailRes.allowed) {
    return buildBlockedResponse('email', emailRes.resetAt, now);
  }
  if (!ipRes.allowed) {
    return buildBlockedResponse('ip', ipRes.resetAt, now);
  }

  return {
    allowed: true,
    retryAfterSeconds: 0,
  };
}

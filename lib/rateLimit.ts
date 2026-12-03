import 'server-only';
import { prisma } from '@/lib/prisma';

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetAt: number;
}

export function getFixedWindowBounds(windowMs: number, now = new Date()) {
  const nowMs = now.getTime();
  const windowStartMs = Math.floor(nowMs / windowMs) * windowMs;
  return {
    windowStart: new Date(windowStartMs),
    resetAt: windowStartMs + windowMs,
  };
}

/**
 * Reads current PostgreSQL fixed-window count without incrementing it.
 */
export async function getDbRateLimitStatus(params: {
  key: string;
  limit: number;
  windowMs: number;
  now?: Date;
}): Promise<RateLimitResult> {
  const { key, limit, windowMs, now = new Date() } = params;
  const { windowStart, resetAt } = getFixedWindowBounds(windowMs, now);

  const rows = await prisma.$queryRaw<Array<{ count: number }>>`
    SELECT "count"::int
    FROM "RateLimit"
    WHERE "key" = ${key} AND "windowStart" = ${windowStart}
    LIMIT 1;
  `;

  const count = Number(rows[0]?.count ?? 0);
  return {
    allowed: count < limit,
    remaining: Math.max(0, limit - count),
    resetAt,
  };
}

/**
 * Atomic PostgreSQL fixed-window rate limiter backed by the RateLimit table.
 * Replaces the legacy in-memory Map limiter so limits hold across instances.
 */
export async function checkDbRateLimit(params: {
  key: string;
  limit: number;
  windowMs: number;
  now?: Date;
}): Promise<RateLimitResult> {
  const { key, limit, windowMs, now = new Date() } = params;
  const { windowStart, resetAt } = getFixedWindowBounds(windowMs, now);

  const rows = await prisma.$queryRaw<Array<{ count: number }>>`
    INSERT INTO "RateLimit" ("key", "windowStart", "count")
    VALUES (${key}, ${windowStart}, 1)
    ON CONFLICT ("key", "windowStart")
    DO UPDATE SET "count" = "RateLimit"."count" + 1
    RETURNING "count"::int;
  `;

  const count = Number(rows[0]?.count ?? 1);
  return {
    allowed: count <= limit,
    remaining: Math.max(0, limit - count),
    resetAt,
  };
}

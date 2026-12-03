export function getRetryAfterSeconds(resetAt: number, nowMs = Date.now()): number {
  return Math.max(1, Math.ceil((resetAt - nowMs) / 1000));
}

export function formatRateLimitMessage(
  actionLabel: string,
  resetAt: number,
  nowMs = Date.now(),
): { retryAfterSeconds: number; message: string } {
  const retryAfterSeconds = getRetryAfterSeconds(resetAt, nowMs);
  return {
    retryAfterSeconds,
    message: `Too many ${actionLabel}. Please try again in ${retryAfterSeconds} seconds.`,
  };
}

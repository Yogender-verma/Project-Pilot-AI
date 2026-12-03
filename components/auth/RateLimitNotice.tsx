'use client';

import React from 'react';
import { ShieldAlert } from 'lucide-react';
import {
  formatRetryCountdownMessage,
  type ParsedRateLimitFeedback,
} from '@/lib/auth/rateLimitUi';

export function useRateLimitCountdown() {
  const [retryAfterSeconds, setRetryAfterSeconds] = React.useState(0);

  React.useEffect(() => {
    if (retryAfterSeconds <= 0) return;
    const timer = setInterval(() => {
      setRetryAfterSeconds((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [retryAfterSeconds]);

  const applyFeedback = React.useCallback((feedback: ParsedRateLimitFeedback | null) => {
    if (!feedback?.isRateLimited) return false;
    setRetryAfterSeconds(Math.max(1, feedback.retryAfterSeconds));
    return true;
  }, []);

  const clearRateLimit = React.useCallback(() => {
    setRetryAfterSeconds(0);
  }, []);

  return {
    retryAfterSeconds,
    isBlocked: retryAfterSeconds > 0,
    rateLimitMessage:
      retryAfterSeconds > 0 ? formatRetryCountdownMessage(retryAfterSeconds) : null,
    applyFeedback,
    clearRateLimit,
  };
}

export function RateLimitNotice({ seconds }: { seconds: number }) {
  if (seconds <= 0) return null;

  return (
    <div
      role="alert"
      className="flex items-start gap-2.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs font-medium text-rose-200"
    >
      <ShieldAlert className="w-4 h-4 shrink-0 text-rose-400 mt-0.5" />
      <span>{formatRetryCountdownMessage(seconds)}</span>
    </div>
  );
}

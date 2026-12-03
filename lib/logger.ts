import 'server-only';
import { redactErrorForLog, redactSensitiveText } from '@/lib/security/redact';

export function redactPiiString(value: string): string {
  return redactSensitiveText(value);
}

export function redactMeta(meta?: Record<string, unknown>): Record<string, unknown> | undefined {
  if (!meta) return undefined;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(meta)) {
    if (/token|secret|password|authorization|cookie|email|resume|text/i.test(k)) {
      out[k] = '[REDACTED]';
      continue;
    }
    if (typeof v === 'string') {
      out[k] = redactPiiString(v);
    } else if (v instanceof Error) {
      out[k] = redactErrorForLog(v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

export const logger = {
  info(message: string, meta?: Record<string, unknown>) {
    console.info(
      JSON.stringify({
        level: 'info',
        message: redactPiiString(message),
        ...(meta ? { meta: redactMeta(meta) } : {}),
        ts: new Date().toISOString(),
      }),
    );
  },
  warn(message: string, meta?: Record<string, unknown>) {
    console.warn(
      JSON.stringify({
        level: 'warn',
        message: redactPiiString(message),
        ...(meta ? { meta: redactMeta(meta) } : {}),
        ts: new Date().toISOString(),
      }),
    );
  },
  error(message: string, meta?: Record<string, unknown>) {
    console.error(
      JSON.stringify({
        level: 'error',
        message: redactPiiString(message),
        ...(meta ? { meta: redactMeta(meta) } : {}),
        ts: new Date().toISOString(),
      }),
    );
  },
};

import { describe, expect, it, afterEach } from 'vitest';
import { redactErrorForLog, redactSensitiveText } from '@/lib/security/redact';

describe('log redaction', () => {
  const savedCron = process.env.CRON_SECRET;

  afterEach(() => {
    if (savedCron === undefined) {
      delete process.env.CRON_SECRET;
    } else {
      process.env.CRON_SECRET = savedCron;
    }
  });

  it('redacts postgres URIs, JWTs, bearer headers, API keys, and emails', () => {
    const raw =
      'Failed connecting to postgresql://postgres:dummysecret@db.example:5432/postgres with Bearer abc.def.ghi token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.sig123456 key AIzaSyD1234567890abcdef123456 and user@example.com';

    const scrubbed = redactSensitiveText(raw);
    expect(scrubbed).not.toContain('dummysecret');
    expect(scrubbed).not.toContain('eyJhbGci');
    expect(scrubbed).not.toContain('AIzaSyD');
    expect(scrubbed).not.toContain('user@example.com');
    expect(scrubbed).toContain('postgres://[REDACTED]');
    expect(scrubbed).toContain('[REDACTED_JWT]');
    expect(scrubbed).toContain('[REDACTED_EMAIL]');
  });

  it('redacts active environment secret values even without prefix patterns', () => {
    process.env.CRON_SECRET = 'custom-dummy-value-987654';
    const scrubbed = redactSensitiveText('Mismatch near custom-dummy-value-987654 during check');
    expect(scrubbed).not.toContain('custom-dummy-value-987654');
    expect(scrubbed).toContain('[REDACTED_ENV_SECRET]');
  });

  it('strips stack lines and formats Errors concisely', () => {
    const err = new Error('Connection failed for postgres://admin:pw@db.example:5432/db\n    at secretFn (file.ts:10)');
    const formatted = redactErrorForLog(err);
    expect(formatted).toBe('Error: Connection failed for postgres://[REDACTED]');
    expect(formatted).not.toContain('secretFn');
    expect(formatted).not.toContain(':pw@');
  });
});

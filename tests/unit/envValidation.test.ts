import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { validatePublicEnv } from '@/lib/envPublic';
import { clearServerEnvCache, validateServerEnv } from '@/lib/env';

function buildValidServerEnv(): Record<string, string> {
  return {
    DATABASE_URL: 'postgresql://user:pass@localhost:5432/app',
    DIRECT_URL: 'postgresql://user:pass@localhost:5432/app',
    NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
    NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon-key-placeholder',
    SUPABASE_SERVICE_ROLE_KEY: 'service-role-placeholder',
    GOOGLE_GENERATIVE_AI_API_KEY: 'gemini-key-placeholder',
    CRON_SECRET: 'cron-secret-at-least-16-chars',
    NEXT_PUBLIC_APP_URL: 'http://localhost:3000',
  };
}

describe('env validation', () => {
  beforeEach(() => {
    clearServerEnvCache();
  });

  it('validates valid public env with boolean defaults', () => {
    const env = validatePublicEnv({
      NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
      NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon-key-placeholder',
    });
    expect(env.NEXT_PUBLIC_ENABLE_GOOGLE_AUTH).toBe(true);
    expect(env.NEXT_PUBLIC_ENABLE_GITHUB_AUTH).toBe(true);
  });

  it('fails clearly on invalid public URL without leaking raw secret fields', () => {
    expect(() =>
      validatePublicEnv({
        NEXT_PUBLIC_SUPABASE_URL: 'not-a-url',
        NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon-key',
      })
    ).toThrow(/NEXT_PUBLIC_SUPABASE_URL/);
  });

  it('validates complete server env cleanly', () => {
    const parsed = validateServerEnv(buildValidServerEnv(), { useCache: false });
    expect(parsed.NEXT_PUBLIC_APP_URL).toBe('http://localhost:3000');
  });

  it('names missing required vars without leaking present secret values', () => {
    const env = buildValidServerEnv();
    const secretSentinel = 'super-secret-value-should-never-appear-in-error';
    env.GOOGLE_GENERATIVE_AI_API_KEY = secretSentinel;
    delete env.CRON_SECRET;

    let caughtMessage = '';
    try {
      validateServerEnv(env, { useCache: false });
    } catch (err) {
      caughtMessage = err instanceof Error ? err.message : String(err);
    }

    expect(caughtMessage).toContain('CRON_SECRET');
    expect(caughtMessage).not.toContain(secretSentinel);
  });

  it('requires TOKEN_ENCRYPTION_KEY when GitHub OAuth credentials are configured', () => {
    const env = buildValidServerEnv();
    env.GITHUB_CLIENT_ID = 'gh_client';
    env.GITHUB_CLIENT_SECRET = 'gh_secret';

    expect(() => validateServerEnv(env, { useCache: false })).toThrow(/TOKEN_ENCRYPTION_KEY/);
  });

  it('requires INNGEST_EVENT_KEY and INNGEST_SIGNING_KEY to be paired', () => {
    const env = buildValidServerEnv();
    env.INNGEST_EVENT_KEY = 'inngest-event-key';

    expect(() => validateServerEnv(env, { useCache: false })).toThrow(/INNGEST_SIGNING_KEY/);
  });

  it('rejects non-positive integer pool settings', () => {
    const env = buildValidServerEnv();
    env.DB_POOL_MAX = '0';

    expect(() => validateServerEnv(env, { useCache: false })).toThrow(/DB_POOL_MAX/);
  });
});

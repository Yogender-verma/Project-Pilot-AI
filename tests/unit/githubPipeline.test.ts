import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Webhooks } from '@octokit/webhooks';
import { Prisma } from '@prisma/client';
import {
  decryptToken,
  encryptToken,
  parseEncryptionKey,
  rotateEncryptedToken,
} from '@/lib/crypto/tokens';
import { evaluateDetectionHint, parseDetectionHintClauses } from '@/lib/github/milestones';
import { scanUserGithubRepos } from '@/lib/github/scan';
import { POST as githubWebhookPost } from '@/app/api/webhooks/github/route';
import { prisma } from '@/lib/prisma';
import { invalidateConfigCache } from '@/lib/config';

vi.mock('@/lib/prisma', () => ({
  prisma: {
    appConfig: { findMany: vi.fn() },
    connectedAccount: { findUnique: vi.fn(), findMany: vi.fn().mockResolvedValue([]) },
    userProject: { findMany: vi.fn().mockResolvedValue([]) },
    webhookEvent: { create: vi.fn(), update: vi.fn().mockResolvedValue({}) },
  },
}));

vi.mock('@/lib/inngest/client', () => ({
  inngest: { send: vi.fn(() => Promise.resolve()) },
}));

function getAppConfigRows() {
  const raw = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), 'data', 'config', 'app-config.json'), 'utf8'),
  ) as Array<{ key: string; value: unknown }>;
  return raw.map((item) => ({ key: item.key, value: item.value }));
}

describe('Phase 6: GitHub encryption, webhooks, milestone hints, graceful degradation', () => {
  const origSecret = process.env.GITHUB_WEBHOOK_SECRET;
  const origEncKey = process.env.TOKEN_ENCRYPTION_KEY;

  beforeEach(() => {
    vi.clearAllMocks();
    invalidateConfigCache();
  });

  afterEach(() => {
    process.env.GITHUB_WEBHOOK_SECRET = origSecret;
    process.env.TOKEN_ENCRYPTION_KEY = origEncKey;
  });

  it('encrypts and decrypts tokens with AES-256-GCM using random IVs and validates key length', () => {
    const keyHex = crypto.randomBytes(32).toString('hex');
    expect(() => parseEncryptionKey('too-short')).toThrow(/32 bytes/);

    const c1 = encryptToken('ghp_secret_token_123', keyHex);
    const c2 = encryptToken('ghp_secret_token_123', keyHex);

    expect(c1).not.toBe(c2); // random IV per token
    expect(decryptToken(c1, keyHex)).toBe('ghp_secret_token_123');
    expect(decryptToken(c2, keyHex)).toBe('ghp_secret_token_123');
  });

  it('degrades gracefully when GitHub is not connected', async () => {
    vi.mocked(prisma.connectedAccount.findUnique).mockResolvedValue(null);
    const res = await scanUserGithubRepos('u-no-gh');
    expect(res).toEqual({
      connected: false,
      scannedRepos: 0,
      cacheHits: 0,
      rateLimited: false,
    });
  });

  it('evaluates deterministic milestone detection hints cleanly', () => {
    const files = [
      'package.json',
      'tsconfig.json',
      'src/routes/bookmarks.ts',
      'src/middleware/validateNote.ts',
      'prisma/migrations/001_init/migration.sql',
      '.github/workflows/ci.yml',
      'README.md',
    ];
    const deps = new Set(['express', 'zod']);
    const contents = new Map<string, string>([
      ['src/orders/checkout.ts', 'await prisma.$transaction(async (tx) => { /* SELECT ... FOR UPDATE */ });'],
    ]);

    const fileHit = evaluateDetectionHint('file:package.json,tsconfig.json', files, deps);
    expect(fileHit.matched).toBe(true);
    expect(fileHit.evidencePaths).toEqual(['package.json', 'tsconfig.json']);

    const pathHit = evaluateDetectionHint('path:routes|controllers', files, deps);
    expect(pathHit.matched).toBe(true);
    expect(pathHit.evidencePaths).toContain('src/routes/bookmarks.ts');

    const depHit = evaluateDetectionHint('dep:express', files, deps);
    expect(depHit.matched).toBe(true);

    // Space-separated clauses
    const spaceHit = evaluateDetectionHint('dependency:express path:package.json', files, deps);
    expect(spaceHit.matched).toBe(true);
    expect(spaceHit.evidencePaths).toContain('dependency:express');

    // OR-combined dependency + glob path
    const orGlobHit = evaluateDetectionHint('dependency:joi OR path:**/validate*', files, deps);
    expect(orGlobHit.matched).toBe(true);
    expect(orGlobHit.evidencePaths).toContain('src/middleware/validateNote.ts');

    const migrationHit = evaluateDetectionHint(
      'path:**/migrations/** OR path:schema.sql',
      files,
      deps,
    );
    expect(migrationHit.matched).toBe(true);
    expect(migrationHit.evidencePaths).toContain('prisma/migrations/001_init/migration.sql');

    const workflowHit = evaluateDetectionHint('path:.github/workflows/**', files, deps);
    expect(workflowHit.matched).toBe(true);

    // Content clauses (including escaped \$ and internal spaces like FOR UPDATE)
    const contentDollarHit = evaluateDetectionHint(
      'content:BEGIN OR content:\\$transaction',
      files,
      deps,
      contents,
    );
    expect(contentDollarHit.matched).toBe(true);
    expect(contentDollarHit.evidencePaths).toContain('src/orders/checkout.ts');

    const contentSpaceHit = evaluateDetectionHint(
      'content:FOR UPDATE OR content:isolation',
      files,
      deps,
      contents,
    );
    expect(contentSpaceHit.matched).toBe(true);

    // Content miss marks ambiguous only when file contents weren't supplied
    const contentPending = evaluateDetectionHint('content:presence', files, deps);
    expect(contentPending.matched).toBe(false);
    expect(contentPending.ambiguous).toBe(true);

    const contentMissWithBody = evaluateDetectionHint('content:presence', files, deps, contents);
    expect(contentMissWithBody.matched).toBe(false);
    expect(contentMissWithBody.ambiguous).toBe(false);

    const miss = evaluateDetectionHint('path:**/Dockerfile', files, deps);
    expect(miss.matched).toBe(false);

    // Frontend hint formats: @media, <main, nested colons ("display: flex"), and literal [slug]
    expect(
      parseDetectionHintClauses('content:display: flex OR content:display: grid'),
    ).toEqual({
      clauses: [
        { kind: 'content', value: 'display: flex' },
        { kind: 'content', value: 'display: grid' },
      ],
      hasUnrecognized: false,
    });

    const feContents = new Map<string, string>([
      ['index.html', '<main><section>Hello</section></main>'],
      ['styles.css', '.grid { display: grid; } @media (min-width: 768px) { .grid { display: flex; } }'],
    ]);
    expect(evaluateDetectionHint('content:@media', files, deps, feContents).matched).toBe(true);
    expect(evaluateDetectionHint('content:<main', files, deps, feContents).matched).toBe(true);
    expect(
      evaluateDetectionHint('content:display: flex OR content:display: grid', files, deps, feContents)
        .matched,
    ).toBe(true);

    // Square brackets in path globs must match literally, not as regex character classes
    const slugHit = evaluateDetectionHint(
      'path:**/[slug]/**',
      ['app/blog/[slug]/page.tsx'],
      deps,
    );
    expect(slugHit.matched).toBe(true);
    expect(slugHit.evidencePaths).toEqual(['app/blog/[slug]/page.tsx']);

    const slugClassNonMatch = evaluateDetectionHint(
      'path:**/[slug]/**',
      ['app/blog/s/page.tsx', 'app/blog/u/page.tsx'],
      deps,
    );
    expect(slugClassNonMatch.matched).toBe(false);

    // Data Analyst hint formats: parentheses, spaced SQL keywords, and literal dots in extensions
    const daContents = new Map<string, string>([
      ['sql/retention.sql', 'SELECT user_id, ROW_NUMBER() OVER(PARTITION BY user_id) FROM orders;'],
      ['etl/load.sql', 'INSERT INTO fact_orders VALUES (1) ON CONFLICT (id) DO NOTHING;'],
    ]);
    expect(
      evaluateDetectionHint(
        'content:OVER( OR content:ROW_NUMBER OR content:LAG(',
        files,
        deps,
        daContents,
      ).matched,
    ).toBe(true);
    expect(
      evaluateDetectionHint('content:ON CONFLICT OR content:MERGE', files, deps, daContents)
        .matched,
    ).toBe(true);

    expect(
      evaluateDetectionHint(
        'path:**/*.pbix OR path:**/*.twbx',
        ['dashboards/revenue.pbix'],
        deps,
      ).matched,
    ).toBe(true);
    expect(
      evaluateDetectionHint(
        'path:**/*.pbix OR path:**/*.twbx',
        ['dashboards/revenueXpbix'],
        deps,
      ).matched,
    ).toBe(false);
  });

  it('verifies webhook HMAC signature and enforces deliveryId idempotency', async () => {
    process.env.GITHUB_WEBHOOK_SECRET = 'test-webhook-secret';
    vi.mocked(prisma.appConfig.findMany).mockResolvedValue(getAppConfigRows() as never);

    const payload = JSON.stringify({
      after: 'abc1234',
      commits: [{ id: 'abc1234' }],
      repository: { full_name: 'user/repo' },
      sender: { id: 42 },
    });

    const webhooks = new Webhooks({ secret: 'test-webhook-secret' });
    const sig = await webhooks.sign(payload);

    // Invalid signature -> 401
    const badReq = new Request('http://localhost/api/webhooks/github', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-hub-signature-256': 'sha256=deadbeef',
        'x-github-delivery': 'deliv-1',
        'x-github-event': 'push',
      },
      body: payload,
    });
    expect((await githubWebhookPost(badReq)).status).toBe(401);

    // Valid signature -> inserts WebhookEvent -> 200
    vi.mocked(prisma.webhookEvent.create).mockResolvedValueOnce({} as never);
    const goodReq = new Request('http://localhost/api/webhooks/github', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-hub-signature-256': sig,
        'x-github-delivery': 'deliv-1',
        'x-github-event': 'push',
      },
      body: payload,
    });
    const res1 = await githubWebhookPost(goodReq);
    expect(res1.status).toBe(200);

    // Duplicate deliveryId (P2002) -> 200 deduplicated: true
    vi.mocked(prisma.webhookEvent.create).mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('Unique constraint', {
        code: 'P2002',
        clientVersion: '7.10.1',
      }),
    );
    const dupReq = new Request('http://localhost/api/webhooks/github', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-hub-signature-256': sig,
        'x-github-delivery': 'deliv-1',
        'x-github-event': 'push',
      },
      body: payload,
    });
    const res2 = await githubWebhookPost(dupReq);
    expect(res2.status).toBe(200);
    expect(await res2.json()).toEqual({ ok: true, deduplicated: true });
    expect(prisma.webhookEvent.update).toHaveBeenCalledTimes(1);
  });

  it('supports key rotation via TOKEN_ENCRYPTION_KEYS_PREVIOUS fallback and rotateEncryptedToken', () => {
    const oldKey = crypto.randomBytes(32).toString('hex');
    const newKey = crypto.randomBytes(32).toString('hex');

    const ciphertextOld = encryptToken('gho_legacy_token_xyz', oldKey);

    // Fails when only newKey is provided without previous keys
    expect(() => decryptToken(ciphertextOld, newKey)).toThrow();

    // Succeeds via env TOKEN_ENCRYPTION_KEYS_PREVIOUS fallback
    process.env.TOKEN_ENCRYPTION_KEY = newKey;
    process.env.TOKEN_ENCRYPTION_KEYS_PREVIOUS = oldKey;
    expect(decryptToken(ciphertextOld)).toBe('gho_legacy_token_xyz');

    // Re-encrypts under primary key so old key is no longer needed
    const rotated = rotateEncryptedToken(ciphertextOld);
    delete process.env.TOKEN_ENCRYPTION_KEYS_PREVIOUS;
    expect(decryptToken(rotated, newKey)).toBe('gho_legacy_token_xyz');
    expect(() => decryptToken(rotated, oldKey)).toThrow();
  });
});

import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { scanDirectoryForSecrets } from '@/scripts/checks/check-secrets.mjs';

describe('Part B.4: scripts/check-secrets.mjs secret scanner', () => {
  it('passes cleanly on the repository working tree', () => {
    const findings = scanDirectoryForSecrets(process.cwd(), { useGit: true });
    expect(findings).toEqual([]);
  });

  it('fails with exit code 1 when fake secrets or .env files exist in a scanned folder', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-secret-scan-'));
    try {
      // Safe placeholder file passes
      fs.writeFileSync(
        path.join(tmp, 'config.ts'),
        'const sampleDb = "postgresql://user:pass@localhost:5432/demo";\n',
      );
      expect(scanDirectoryForSecrets(tmp, { useGit: false })).toEqual([]);

      // Synthetic AWS key / GitHub PAT / private key fails
      const fakeAws = 'AKIA' + 'IOSFODNN7EXAMPLE';
      const fakeGh = 'ghp_' + '1234567890abcdefghijklmnop';
      fs.writeFileSync(
        path.join(tmp, 'leak.ts'),
        `export const a = "${fakeAws}";\nexport const b = "${fakeGh}";\n`,
      );
      fs.writeFileSync(path.join(tmp, '.env.production'), 'SECRET_VALUE=real_secret_token_12345\n');

      let failed = false;
      try {
        execFileSync(process.execPath, [
          path.join(process.cwd(), 'scripts', 'checks', 'check-secrets.mjs'),
          '--dir',
          tmp,
        ]);
      } catch (err) {
        failed = true;
        const e = err as { status?: number; stderr?: Buffer };
        expect(e.status).toBe(1);
        const stderr = e.stderr?.toString('utf8') || '';
        expect(stderr).toContain('leak.ts');
        expect(stderr).toContain('.env.production');
        expect(stderr).not.toContain(fakeAws);
        expect(stderr).not.toContain(fakeGh);
      }
      expect(failed).toBe(true);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

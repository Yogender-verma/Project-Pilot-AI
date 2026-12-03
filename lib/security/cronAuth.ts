import crypto from 'node:crypto';
import { NextResponse } from 'next/server';

function sha256Buffer(value: string): Buffer {
  return crypto.createHash('sha256').update(value, 'utf8').digest();
}

/**
 * Verifies Authorization: Bearer <CRON_SECRET> using constant-time digest comparison
 * so secret length and prefix mismatches cannot be inferred via timing side channels.
 */
export function verifyCronSecretHeader(authHeader: string | null): NextResponse | null {
  const cronSecret = process.env.CRON_SECRET?.trim();
  if (!cronSecret || !authHeader) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const expected = `Bearer ${cronSecret}`;
  const actualBuf = sha256Buffer(authHeader);
  const expectedBuf = sha256Buffer(expected);

  if (!crypto.timingSafeEqual(actualBuf, expectedBuf)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  return null;
}

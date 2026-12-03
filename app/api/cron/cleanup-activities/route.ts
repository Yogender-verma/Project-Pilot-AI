import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { redactErrorForLog } from '@/lib/security/redact';
import { verifyCronSecretHeader } from '@/lib/security/cronAuth';
import {
  InvalidRetentionConfigError,
  pruneOldActivityDays,
} from '@/lib/maintenance/activityCleanup';

export async function GET(req: Request) {
  // Only Vercel Cron (or another trusted caller holding CRON_SECRET) may run this.
  const unauthorized = verifyCronSecretHeader(req.headers.get('authorization'));
  if (unauthorized) {
    return unauthorized;
  }

  try {
    const { deleted, retentionDays, cutoff } = await pruneOldActivityDays();

    await prisma.rateLimit
      .deleteMany({
        where: {
          windowStart: {
            lt: cutoff,
          },
        },
      })
      .catch(() => {});

    return NextResponse.json({ deleted, retentionDays });
  } catch (error) {
    if (error instanceof InvalidRetentionConfigError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    console.error('[CRON_CLEANUP_ACTIVITIES]', redactErrorForLog(error));
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}

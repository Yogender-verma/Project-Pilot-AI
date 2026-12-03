import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { createAdminClient } from '@/lib/supabase/server';
import { redactErrorForLog } from '@/lib/security/redact';
import { verifyCronSecretHeader } from '@/lib/security/cronAuth';

// Accounts are permanently purged this many days after they are soft-deleted.
const RECOVERY_WINDOW_DAYS = 30;
const RESUMES_BUCKET = process.env.SUPABASE_RESUMES_BUCKET || 'resumes';

export async function GET(req: Request) {
  // Only Vercel Cron (or another trusted caller holding CRON_SECRET) may run this.
  const unauthorized = verifyCronSecretHeader(req.headers.get('authorization'));
  if (unauthorized) {
    return unauthorized;
  }

  try {
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - RECOVERY_WINDOW_DAYS);

    const victims = await prisma.user.findMany({
      where: {
        deletedAt: {
          not: null,
          lt: cutoff,
        },
      },
      select: {
        id: true,
        authId: true,
        resumePath: true,
        portfolioPdfPath: true,
      },
    });

    if (victims.length > 0) {
      const storagePaths = victims
        .flatMap((u) => [u.resumePath, u.portfolioPdfPath])
        .filter((p): p is string => Boolean(p && p.trim()));

      if (storagePaths.length > 0 && process.env.SUPABASE_SERVICE_ROLE_KEY) {
        try {
          const admin = createAdminClient();
          await admin.storage.from(RESUMES_BUCKET).remove(storagePaths);
        } catch {
          // Do not block DB purge if storage cleanup fails
        }
      }
    }

    // Cascade deletes clean UserRoadmap, UserProject, UserMilestone, UserSkill,
    // ActivityDay, ReadinessSnapshot, ResumeProfile, PortfolioProfile, ConnectedAccount, Notification, and AiMessage.
    const result = await prisma.user.deleteMany({
      where: {
        deletedAt: {
          not: null,
          lt: cutoff,
        },
      },
    });

    return NextResponse.json({ purged: result.count });
  } catch (error) {
    console.error('[CRON_PURGE_DELETED_ACCOUNTS]', redactErrorForLog(error));
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}

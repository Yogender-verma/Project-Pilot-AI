import { NextResponse } from 'next/server';
import { getAuthenticatedDbUser, parseAuthUserError } from '@/lib/auth/serverUser';

/**
 * Exports all authenticated user-owned data from the v2 tables, scrubbing auth/internal ids and secrets.
 */
export async function GET() {
  try {
    let dbUser;
    try {
      dbUser = await getAuthenticatedDbUser({
        extraSelect: {
          fullName: true,
          username: true,
          email: true,
          imageUrl: true,
          dreamRole: true,
          weeklyHours: true,
          timezone: true,
          githubUrl: true,
          linkedinUrl: true,
          linkedinText: true,
          portfolioUrl: true,
          portfolioPublic: true,
          onboardingCompleted: true,
          createdAt: true,
          targetRoleId: true,
          resumeProfile: {
            select: {
              status: true,
              parsedJson: true,
              updatedAt: true,
            },
          },
          portfolioProfile: {
            select: {
              status: true,
              parsedJson: true,
              updatedAt: true,
            },
          },
          userSkills: {
            select: {
              source: true,
              confidence: true,
              evidence: true,
              addedAt: true,
              skill: { select: { slug: true, name: true, category: true } },
            },
          },
          userRoadmaps: {
            select: {
              status: true,
              createdAt: true,
              role: { select: { slug: true, name: true } },
              projects: {
                orderBy: { rank: 'asc' },
                select: {
                  status: true,
                  progressPct: true,
                  rank: true,
                  whyForYou: true,
                  repoFullName: true,
                  startedAt: true,
                  completedAt: true,
                  template: { select: { title: true, level: true, estimatedHours: true } },
                  milestones: {
                    select: {
                      status: true,
                      source: true,
                      suggested: true,
                      completedAt: true,
                      milestoneTemplate: { select: { title: true, orderIndex: true } },
                    },
                  },
                },
              },
            },
          },
          activityDays: {
            orderBy: { date: 'desc' },
            select: { date: true, commits: true, milestones: true },
          },
          readinessSnapshots: {
            orderBy: { createdAt: 'desc' },
            take: 90,
            select: {
              total: true,
              skillsScore: true,
              projectsScore: true,
              consistencyScore: true,
              createdAt: true,
            },
          },
          aiSessions: {
            orderBy: { updatedAt: 'desc' },
            select: {
              id: true,
              title: true,
              createdAt: true,
              updatedAt: true,
              messages: {
                orderBy: { createdAt: 'asc' },
                select: { role: true, content: true, createdAt: true },
              },
            },
          },
          aiMessages: {
            orderBy: { createdAt: 'asc' },
            select: { sessionId: true, role: true, content: true, createdAt: true },
          },
        },
      });
    } catch (authErr) {
      const mapped = parseAuthUserError(authErr);
      return NextResponse.json(
        { error: mapped?.error ?? 'Unauthorized' },
        { status: mapped?.status ?? 401 },
      );
    }

    const {
      id: _scrubId,
      authId: _scrubAuthId,
      deletedAt: _scrubDeletedAt,
      ...safeUser
    } = dbUser;
    void _scrubId;
    void _scrubAuthId;
    void _scrubDeletedAt;

    const exportPayload = {
      ...safeUser,
      exportedAt: new Date().toISOString(),
    };

    return new NextResponse(JSON.stringify(exportPayload, null, 2), {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Content-Disposition': `attachment; filename="project-pilot-export-${new Date().toISOString().split('T')[0]}.json"`,
      },
    });
  } catch (error) {
    console.error('Export error:', error instanceof Error ? error.name : 'UnknownError');
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}

import { NextResponse } from 'next/server';
import { AccountDeletedError, requireAuthenticatedDbUserId } from '@/lib/auth/serverUser';
import { listFormattedUserSkills } from '@/lib/skills/userSkills';

export async function GET() {
  try {
    let userId: string;
    try {
      userId = await requireAuthenticatedDbUserId();
    } catch (authErr) {
      if (authErr instanceof AccountDeletedError) {
        return NextResponse.json({ error: authErr.message }, { status: 403 });
      }
      if (authErr instanceof Error && authErr.message === 'User record not found') {
        return NextResponse.json({ skills: [] });
      }
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const skills = await listFormattedUserSkills(userId);

    return NextResponse.json({ skills });
  } catch (error) {
    console.error('GET /api/skills error:', error instanceof Error ? error.name : 'UnknownError');
    return NextResponse.json({ error: 'Failed to load user skills' }, { status: 500 });
  }
}

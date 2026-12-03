import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSupabaseUser } from '@/lib/supabase/server';
import { getAllConfig } from '@/lib/config';
import { renameChatSessionSchema } from '@/lib/ai/schemas';
import { formatMentorSessionTitle } from '@/lib/ai/chatUtils';
import { verifySameOriginRequest } from '@/lib/security/csrf';

async function resolveAuthDbUser() {
  const authUser = await getSupabaseUser();
  if (!authUser) return null;

  const dbUser = await prisma.user.findUnique({
    where: { authId: authUser.id },
    select: { id: true, deletedAt: true },
  });
  return dbUser && !dbUser.deletedAt ? { authUser, userId: dbUser.id } : null;
}

// GET /api/chat/[sessionId] -> load messages for a single owned session
export async function GET(
  _req: Request,
  context: { params: Promise<{ sessionId: string }> },
) {
  try {
    const resolved = await resolveAuthDbUser();
    if (!resolved) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { sessionId } = await context.params;
    const session = await prisma.aiSession.findFirst({
      where: { id: sessionId, userId: resolved.userId },
      select: {
        id: true,
        title: true,
        createdAt: true,
        updatedAt: true,
        messages: {
          orderBy: { createdAt: 'asc' },
          select: {
            id: true,
            role: true,
            content: true,
            createdAt: true,
          },
        },
      },
    });

    if (!session) {
      return NextResponse.json({ error: 'Chat session not found.' }, { status: 404 });
    }

    return NextResponse.json({ session });
  } catch (error) {
    console.error('Error loading chat session:', error instanceof Error ? error.name : 'UnknownError');
    return NextResponse.json({ error: 'Failed to load chat session.' }, { status: 500 });
  }
}

// PATCH /api/chat/[sessionId] -> rename owned chat session
export async function PATCH(
  req: Request,
  context: { params: Promise<{ sessionId: string }> },
) {
  const csrfDenied = verifySameOriginRequest(req);
  if (csrfDenied) return csrfDenied;

  try {
    const resolved = await resolveAuthDbUser();
    if (!resolved) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await req.json().catch(() => null);
    const parsed = renameChatSessionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid chat title.' }, { status: 400 });
    }

    const { sessionId } = await context.params;
    const config = await getAllConfig();
    const cleanTitle = formatMentorSessionTitle(
      parsed.data.title,
      config.aiLimits.mentorTitleMaxChars,
    );

    const updated = await prisma.aiSession.updateMany({
      where: { id: sessionId, userId: resolved.userId },
      data: { title: cleanTitle },
    });

    if (updated.count === 0) {
      return NextResponse.json({ error: 'Chat session not found.' }, { status: 404 });
    }

    return NextResponse.json({ success: true, id: sessionId, title: cleanTitle });
  } catch (error) {
    console.error('Error renaming chat session:', error instanceof Error ? error.name : 'UnknownError');
    return NextResponse.json({ error: 'Failed to rename chat session.' }, { status: 500 });
  }
}

// DELETE /api/chat/[sessionId] -> remove owned chat session and all its messages
export async function DELETE(
  req: Request,
  context: { params: Promise<{ sessionId: string }> },
) {
  const csrfDenied = verifySameOriginRequest(req);
  if (csrfDenied) return csrfDenied;

  try {
    const resolved = await resolveAuthDbUser();
    if (!resolved) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { sessionId } = await context.params;

    const existing = await prisma.aiSession.findFirst({
      where: { id: sessionId, userId: resolved.userId },
      select: { id: true },
    });
    if (!existing) {
      return NextResponse.json({ error: 'Chat session not found.' }, { status: 404 });
    }

    await prisma.$transaction(async (tx) => {
      await tx.aiMessage.deleteMany({
        where: { sessionId, userId: resolved.userId },
      });
      await tx.aiSession.deleteMany({
        where: { id: sessionId, userId: resolved.userId },
      });
    });

    return NextResponse.json({ success: true, id: sessionId });
  } catch (error) {
    console.error('Error deleting chat session:', error instanceof Error ? error.name : 'UnknownError');
    return NextResponse.json({ error: 'Failed to delete chat session.' }, { status: 500 });
  }
}

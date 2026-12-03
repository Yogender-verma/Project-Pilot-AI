import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';
import { streamMentorChat } from '@/lib/ai/client';
import { buildMentorSystemPrompt } from '@/lib/ai/prompts';
import { chatRequestSchema } from '@/lib/ai/schemas';
import { formatMentorSessionTitle } from '@/lib/ai/chatUtils';
import {
  buildDbMentorContext,
  buildGroundedMentorPrompt,
  truncateChatHistory,
} from '@/lib/ai/chat';
import { getAllConfig } from '@/lib/config';
import { checkDbRateLimit } from '@/lib/rateLimit';
import { getSupabaseUser } from '@/lib/supabase/server';
import { prisma } from '@/lib/prisma';
import { verifySameOriginRequest } from '@/lib/security/csrf';
import { sanitizeTranslateLanguage } from '@/lib/ai/sanitizePrompt';

export const maxDuration = 30;

function buildLoginEpoch(authUser: { id: string; last_sign_in_at?: string | null }): string {
  const stamp = authUser.last_sign_in_at ?? 'static';
  return createHash('sha256').update(`${authUser.id}:${stamp}`).digest('hex').slice(0, 16);
}

// GET: Load sidebar chat list (titles & dates only, one lightweight query)
export async function GET() {
  try {
    const authUser = await getSupabaseUser();
    if (!authUser) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const loginEpoch = buildLoginEpoch(authUser as { id: string; last_sign_in_at?: string | null });

    const [config, user] = await Promise.all([
      getAllConfig(),
      prisma.user.findUnique({
        where: { authId: authUser.id },
        select: { id: true, deletedAt: true },
      }),
    ]);

    if (user?.deletedAt) {
      return NextResponse.json({ error: 'Account has been deleted or disabled.' }, { status: 403 });
    }

    if (!user) {
      return NextResponse.json({ sessions: [], loginEpoch });
    }

    const sessions = await prisma.aiSession.findMany({
      where: { userId: user.id },
      orderBy: { updatedAt: 'desc' },
      take: config.aiLimits.maxChatSessionsListed,
      select: {
        id: true,
        title: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    return NextResponse.json({ sessions, loginEpoch });
  } catch (error) {
    console.error('Error fetching chat sessions:', error instanceof Error ? error.name : 'UnknownError');
    return NextResponse.json({ error: 'Failed to fetch history' }, { status: 500 });
  }
}

// POST: Handle authenticated, DB rate-limited chat streaming & session persistence
export async function POST(req: Request) {
  const csrfDenied = verifySameOriginRequest(req);
  if (csrfDenied) return csrfDenied;

  try {
    const authUser = await getSupabaseUser();
    if (!authUser) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const config = await getAllConfig();
    const rate = await checkDbRateLimit({
      key: `chat:${authUser.id}`,
      limit: config.rateLimits.chatMax,
      windowMs: config.rateLimits.chatWindowMs,
    });
    if (!rate.allowed) {
      return NextResponse.json(
        { error: 'Rate limit exceeded. Please try again in a minute.' },
        {
          status: 429,
          headers: {
            'Retry-After': String(Math.ceil((rate.resetAt - Date.now()) / 1000)),
          },
        },
      );
    }

    const body = await req.json().catch(() => null);
    const parsed = chatRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid chat request payload.' },
        { status: 400 },
      );
    }

    const { messages, translateLanguage, sessionId, regenerate, retryLastUserMessage } = parsed.data;

    const user = await prisma.user.findUnique({
      where: { authId: authUser.id },
      select: {
        id: true,
        deletedAt: true,
        fullName: true,
        dreamRole: true,
        skills: true,
      },
    });

    if (user?.deletedAt) {
      return NextResponse.json({ error: 'Account has been deleted or disabled.' }, { status: 403 });
    }

    const dbUserId = user?.id;

    // Enforce strict session ownership if continuing an existing chat.
    let activeSessionId: string | null = null;
    let activeSessionTitle: string | null = null;

    if (sessionId && dbUserId) {
      const ownedSession = await prisma.aiSession.findFirst({
        where: { id: sessionId, userId: dbUserId },
        select: { id: true, title: true },
      });
      if (!ownedSession) {
        return NextResponse.json({ error: 'Chat session not found.' }, { status: 404 });
      }
      activeSessionId = ownedSession.id;
      activeSessionTitle = ownedSession.title;
    }

    const dbCtx = dbUserId ? await buildDbMentorContext(dbUserId) : null;

    const safeLanguage = sanitizeTranslateLanguage(translateLanguage);
    let systemPrompt: string;
    if (dbCtx) {
      systemPrompt = buildGroundedMentorPrompt(dbCtx);
      if (safeLanguage) {
        systemPrompt += `\n\nRespond conversationally in ${safeLanguage}, keeping code blocks and identifiers in standard English.`;
      }
    } else {
      systemPrompt = buildMentorSystemPrompt({
        userContext: {
          name: 'Student',
          careerGoal: 'Developer',
          skills: [],
        },
        translateLanguage: safeLanguage,
      });
    }

    const boundedMessages = truncateChatHistory(
      messages,
      config.aiLimits.maxChatHistoryMessages,
      config.aiLimits.maxChatHistoryTokens,
    );

    const latestUserMessage = boundedMessages[boundedMessages.length - 1];

    // Lazily create AiSession ONLY when first message is sent (never on page open or "New chat").
    if (!activeSessionId && dbUserId && latestUserMessage?.role === 'user' && prisma.aiSession?.create) {
      const initialTitle = formatMentorSessionTitle(
        latestUserMessage.content,
        config.aiLimits.mentorTitleMaxChars,
      );
      try {
        const createdSession = await prisma.aiSession.create({
          data: {
            userId: dbUserId,
            title: initialTitle,
          },
          select: { id: true, title: true },
        });
        activeSessionId = createdSession.id;
        activeSessionTitle = createdSession.title;
      } catch {
        console.error('Failed to create mentor session.');
      }
    }

    if (dbUserId && regenerate && activeSessionId) {
      // Remove only the latest assistant message if regenerating inside this owned session.
      try {
        const latestSaved = await prisma.aiMessage.findFirst({
          where: { sessionId: activeSessionId, userId: dbUserId },
          orderBy: { createdAt: 'desc' },
          select: { id: true, role: true },
        });
        if (latestSaved?.role === 'assistant') {
          await prisma.aiMessage.deleteMany({
            where: { id: latestSaved.id, sessionId: activeSessionId, userId: dbUserId },
          });
        }
      } catch {
        console.error('Failed to remove previous assistant turn before regeneration.');
      }
    } else if (dbUserId && !retryLastUserMessage && latestUserMessage?.role === 'user') {
      try {
        await prisma.aiMessage.create({
          data: {
            userId: dbUserId,
            ...(activeSessionId ? { sessionId: activeSessionId } : {}),
            role: 'user',
            content: latestUserMessage.content,
          },
        });
        if (activeSessionId && prisma.aiSession?.updateMany) {
          await prisma.aiSession.updateMany({
            where: { id: activeSessionId, userId: dbUserId },
            data: { updatedAt: new Date() },
          });
        }
      } catch {
        console.error('Failed to persist user message.');
      }
    }

    const sessionHeaders: Record<string, string> = {};
    if (activeSessionId) {
      sessionHeaders['X-Mentor-Session-Id'] = activeSessionId;
    }
    if (activeSessionTitle) {
      sessionHeaders['X-Mentor-Session-Title'] = encodeURIComponent(activeSessionTitle);
    }

    const streamResult = await streamMentorChat({
      systemPrompt,
      messages: boundedMessages,
      timeoutMs: config.aiLimits.streamTimeoutMs,
      onFinish: async (text) => {
        if (dbUserId && text) {
          try {
            await prisma.aiMessage.create({
              data: {
                userId: dbUserId,
                ...(activeSessionId ? { sessionId: activeSessionId } : {}),
                role: 'assistant',
                content: text,
              },
            });
            if (activeSessionId && prisma.aiSession?.updateMany) {
              await prisma.aiSession.updateMany({
                where: { id: activeSessionId, userId: dbUserId },
                data: { updatedAt: new Date() },
              });
            }
          } catch {
            console.error('Failed to persist assistant message.');
          }
        }
      },
    });

    if (!streamResult.ok) {
      if (streamResult.status === 429) {
        return NextResponse.json(
          {
            error: streamResult.message,
            sessionId: activeSessionId,
            sessionTitle: activeSessionTitle,
          },
          { status: 429, headers: sessionHeaders },
        );
      }

      return NextResponse.json(
        {
          error: streamResult.message,
          sessionId: activeSessionId,
          sessionTitle: activeSessionTitle,
        },
        { status: streamResult.status >= 400 ? streamResult.status : 502, headers: sessionHeaders },
      );
    }

    const responseHeaders = new Headers(streamResult.response.headers);
    for (const [k, v] of Object.entries(sessionHeaders)) {
      responseHeaders.set(k, v);
    }

    return new Response(streamResult.response.body, {
      status: streamResult.response.status,
      headers: responseHeaders,
    });
  } catch (error) {
    console.error('Error in /api/chat:', error instanceof Error ? error.name : 'UnknownError');
    return NextResponse.json(
      { error: 'Failed to generate response. Please try again in a minute.' },
      { status: 500 },
    );
  }
}

// DELETE: Clear all mentor sessions and messages owned by the authenticated user
export async function DELETE(req?: Request) {
  if (req) {
    const csrfDenied = verifySameOriginRequest(req);
    if (csrfDenied) return csrfDenied;
  }

  try {
    const authUser = await getSupabaseUser();
    if (!authUser) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const user = await prisma.user.findUnique({
      where: { authId: authUser.id },
      select: { id: true, deletedAt: true },
    });

    if (user?.deletedAt) {
      return NextResponse.json({ error: 'Account has been deleted or disabled.' }, { status: 403 });
    }

    if (!user) {
      return NextResponse.json({ success: true });
    }

    await prisma.$transaction(async (tx) => {
      await tx.aiMessage.deleteMany({ where: { userId: user.id } });
      await tx.aiSession.deleteMany({ where: { userId: user.id } });
    });

    return NextResponse.json({ success: true, message: 'Chat history cleared' });
  } catch (error) {
    console.error('Error clearing chat history:', error instanceof Error ? error.name : 'UnknownError');
    return NextResponse.json({ error: 'Failed to clear history' }, { status: 500 });
  }
}

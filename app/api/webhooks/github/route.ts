import { NextResponse } from 'next/server';
import { Webhooks } from '@octokit/webhooks';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { getConfig } from '@/lib/config';
import { inngest } from '@/lib/inngest/client';
import { processGithubPushEvent } from '@/lib/github/push';

export async function POST(req: Request) {
  try {
    const secret = process.env.GITHUB_WEBHOOK_SECRET?.trim();
    if (!secret) {
      return NextResponse.json(
        { error: 'Webhook secret not configured.' },
        { status: 500 },
      );
    }

    const githubLimits = await getConfig('githubLimits');
    const contentLengthHeader = req.headers.get('content-length');
    if (contentLengthHeader && Number(contentLengthHeader) > githubLimits.maxWebhookBodyBytes) {
      return NextResponse.json({ error: 'Payload too large.' }, { status: 413 });
    }

    const rawBody = await req.text();
    if (Buffer.byteLength(rawBody, 'utf8') > githubLimits.maxWebhookBodyBytes) {
      return NextResponse.json({ error: 'Payload too large.' }, { status: 413 });
    }

    const signature = req.headers.get('x-hub-signature-256') || '';
    const deliveryId = req.headers.get('x-github-delivery') || '';
    const eventName = req.headers.get('x-github-event') || '';

    if (!signature || !deliveryId || !eventName) {
      return NextResponse.json({ error: 'Missing GitHub webhook headers.' }, { status: 400 });
    }

    const webhooks = new Webhooks({ secret });
    const isValid = await webhooks.verify(rawBody, signature);
    if (!isValid) {
      return NextResponse.json({ error: 'Invalid signature.' }, { status: 401 });
    }

    // Idempotent insert by deliveryId
    try {
      await prisma.webhookEvent.create({
        data: {
          deliveryId,
          event: eventName,
        },
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        return NextResponse.json({ ok: true, deduplicated: true });
      }
      throw err;
    }

    if (eventName === 'push') {
      const payload = JSON.parse(rawBody) as {
        after?: string;
        commits?: Array<{ id?: string; message?: string; timestamp?: string }>;
        repository?: { full_name?: string };
        sender?: { id?: number };
      };
      const repoFullName = payload.repository?.full_name;
      if (repoFullName) {
        const parsedCommits = Array.isArray(payload.commits)
          ? payload.commits
              .filter((c): c is { id: string; message: string; timestamp?: string } =>
                Boolean(c?.id && typeof c?.message === 'string'),
              )
              .map((c) => ({
                sha: c.id,
                message: c.message,
                timestamp: c.timestamp,
              }))
          : [];
        const eventData = {
          deliveryId,
          repoFullName,
          commitSha: payload.after || '',
          commitCount: Array.isArray(payload.commits) ? payload.commits.length : 0,
          senderId: payload.sender?.id ? String(payload.sender.id) : undefined,
          ...(parsedCommits.length > 0 ? { commits: parsedCommits } : {}),
        };

        let dispatchedToInngest = false;
        if (process.env.INNGEST_EVENT_KEY?.trim()) {
          try {
            await inngest.send({
              name: 'github/push.received',
              data: eventData,
            });
            dispatchedToInngest = true;
          } catch (err) {
            console.error(
              'Failed to enqueue GitHub push event:',
              err instanceof Error ? err.name : 'UnknownError',
            );
          }
        }

        if (!dispatchedToInngest) {
          await processGithubPushEvent(eventData).catch((err) => {
            console.error(
              'Inline GitHub push processing failed:',
              err instanceof Error ? err.name : 'UnknownError',
            );
          });
        }
      }
    }

    return NextResponse.json({ ok: true, received: eventName });
  } catch (error) {
    console.error('GitHub webhook error:', error instanceof Error ? error.name : 'UnknownError');
    return NextResponse.json({ error: 'Webhook processing error.' }, { status: 500 });
  }
}

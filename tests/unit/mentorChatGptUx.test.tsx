import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import MarkdownContent from '@/components/ai/MarkdownContent';
import { sanitizeExternalUrl, sanitizeStreamingMarkdown } from '@/lib/ai/markdown';
import {
  formatMentorSessionTitle,
  groupSessionsByRecency,
  MENTOR_SESSION_STORAGE_KEY,
} from '@/lib/ai/chatUtils';
import AiMentorChatPage from '@/app/dashboard/mentor/page';
import { useAppStore } from '@/store/useAppStore';

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock('@/lib/toast', () => ({
  notify: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock('@/hooks/useSpeechRecognition', () => ({
  useSpeechRecognition: () => ({
    isListening: false,
    isSupported: false,
    start: vi.fn(),
    stop: vi.fn(),
  }),
}));

vi.mock('framer-motion', () => ({
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  motion: new Proxy(
    {},
    {
      get: (_target, prop: string) => {
        const MotionTag = ({ children, ...props }: Record<string, unknown>) =>
          React.createElement(prop, props, children as React.ReactNode);
        return MotionTag;
      },
    },
  ),
}));

function makeTextStream(chunks: string[], headers?: Record<string, string>) {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const ch of chunks) {
        controller.enqueue(encoder.encode(ch));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      ...(headers ?? {}),
    },
  });
}

describe('Part 2-6: ChatGPT-style AI Mentor UX, Markdown, Sessions & Title Rules', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.sessionStorage.clear();
    useAppStore.getState().resetMentorSessionState();
    Element.prototype.scrollIntoView = vi.fn();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('renders bold, lists, tables, safe external links, and CodeBlock with Copy button without literal ** or HTML execution', () => {
    const sample = [
      '## Next Step Plan',
      '',
      'Focus on **connection pooling** first.',
      '',
      '- Use [PostgreSQL Docs](https://www.postgresql.org/docs/) for reference',
      '- Ignore [bad link](javascript:alert(1))',
      '',
      '| Step | Focus |',
      '| --- | --- |',
      '| 1 | Schema |',
      '',
      '```ts',
      'const limit = 10;',
      '```',
      '',
      '<script>window.__xss = true;</script>',
      '<img src="x" onerror="window.__xss=true" />',
    ].join('\n');

    const { container } = render(<MarkdownContent content={sample} />);

    // Headings, bold, lists, tables rendered properly
    expect(screen.getByText('Next Step Plan').tagName).toBe('H4');
    const boldEl = screen.getByText('connection pooling');
    expect(boldEl.tagName).toBe('STRONG');
    expect(container.textContent).not.toContain('**');

    const table = container.querySelector('table');
    expect(table).not.toBeNull();
    expect(screen.getByText('Schema').tagName).toBe('TD');

    // Code block via CodeBlock.tsx has language badge + Copy button
    expect(screen.getByText('TypeScript')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Copy code to clipboard/i })).toBeInTheDocument();

    // Valid https link opens cleanly in new tab with rel="noopener noreferrer"
    const goodLink = screen.getByRole('link', { name: 'PostgreSQL Docs' });
    expect(goodLink).toHaveAttribute('href', 'https://www.postgresql.org/docs/');
    expect(goodLink).toHaveAttribute('target', '_blank');
    expect(goodLink).toHaveAttribute('rel', 'noopener noreferrer');

    // Dangerous javascript: URL is rejected and raw <script>/<img> tags never render
    expect(sanitizeExternalUrl('javascript:alert(1)')).toBeNull();
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('img')).toBeNull();
    expect((window as unknown as { __xss?: boolean }).__xss).toBeUndefined();
  });

  it('closes unclosed streaming markdown tokens cleanly so raw ** never flashes mid-stream', () => {
    const partial = sanitizeStreamingMarkdown('Start with **database ind');
    const { container } = render(<MarkdownContent content={partial} isStreaming />);
    expect(container.textContent).not.toContain('**');
    expect(screen.getByText('database ind').tagName).toBe('STRONG');
  });

  it('formats chat title from first question, strips markdown, cuts long titles at limit, and groups sessions by recency', () => {
    expect(formatMentorSessionTitle('  **How** do I optimize `SQL` [joins](https://a.com)?  ', 50)).toBe(
      'How do I optimize SQL joins?',
    );
    const longQ = 'How should I architect a scalable multi-tenant PostgreSQL database with partitioning?';
    const cut = formatMentorSessionTitle(longQ, 50);
    expect(cut.length).toBeLessThanOrEqual(50);
    expect(cut.endsWith('...')).toBe(true);

    const now = new Date('2026-12-02T12:00:00');
    const grouped = groupSessionsByRecency(
      [
        { id: 'old', title: 'Old Q', createdAt: '2026-11-01T10:00:00', updatedAt: '2026-11-01T10:00:00' },
        { id: 'week', title: 'Week Q', createdAt: '2026-11-28T10:00:00', updatedAt: '2026-11-28T10:00:00' },
        { id: 'yest', title: 'Yest Q', createdAt: '2026-12-01T10:00:00', updatedAt: '2026-12-01T10:00:00' },
        { id: 'today', title: 'Today Q', createdAt: '2026-12-02T11:00:00', updatedAt: '2026-12-02T11:00:00' },
      ],
      now,
    );
    expect(grouped.map((g) => g.label)).toEqual([
      'Today',
      'Yesterday',
      'Previous 7 days',
      'Older',
    ]);
    expect(grouped[0].sessions[0].id).toBe('today');
  });

  it('starts fresh empty chat on new login with no placeholders or DB session creation, then creates session on first send, and preserves across navigation', async () => {
    const dbSessions = [
      {
        id: 'old-1',
        title: 'Previous topic',
        createdAt: '2026-12-01T10:00:00Z',
        updatedAt: '2026-12-01T10:00:00Z',
      },
    ];
    let currentLoginEpoch = 'login-epoch-1';

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/chat' && (!init || !init.method || init.method === 'GET')) {
        return new Response(
          JSON.stringify({
            loginEpoch: currentLoginEpoch,
            sessions: [...dbSessions],
          }),
          { status: 200 },
        );
      }
      if (url === '/api/chat' && init?.method === 'POST') {
        const now = new Date().toISOString();
        if (!dbSessions.some((s) => s.id === 'sess-new-1')) {
          dbSessions.unshift({
            id: 'sess-new-1',
            title: 'How do I speed up SQL queries?',
            createdAt: now,
            updatedAt: now,
          });
        }
        return makeTextStream(['Use **indexed foreign keys** for speed.'], {
          'X-Mentor-Session-Id': 'sess-new-1',
          'X-Mentor-Session-Title': encodeURIComponent('How do I speed up SQL queries?'),
        });
      }
      if (url === '/api/chat/sess-new-1' && init?.method === 'PATCH') {
        const s = dbSessions.find((item) => item.id === 'sess-new-1');
        if (s) s.title = 'Renamed SQL chat';
        return new Response(
          JSON.stringify({ success: true, title: 'Renamed SQL chat' }),
          { status: 200 },
        );
      }
      if (url === '/api/chat/sess-new-1' && init?.method === 'DELETE') {
        const idx = dbSessions.findIndex((item) => item.id === 'sess-new-1');
        if (idx >= 0) dbSessions.splice(idx, 1);
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      }
      if (url === '/api/chat/old-1') {
        return new Response(
          JSON.stringify({
            session: {
              id: 'old-1',
              title: 'Previous topic',
              messages: [{ id: 'm1', role: 'user', content: 'Old q', createdAt: '2026-12-01T10:00:00Z' }],
            },
          }),
          { status: 200 },
        );
      }
      return new Response('{}', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const { unmount } = render(<AiMentorChatPage />);

    await waitFor(() => {
      expect(screen.getByText('What are we working on today?')).toBeInTheDocument();
    });

    // Placeholder entries removed
    expect(screen.queryByText('Mentor Guidance')).not.toBeInTheDocument();
    expect(screen.queryByText('New Mentor Session')).not.toBeInTheDocument();

    // Suggestion chips visible, no POST or session message load yet
    expect(screen.getByText('Review my skill gaps')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1); // Only GET /api/chat

    // Send first question -> creates session titled from first question & streams formatted reply
    const textarea = screen.getByPlaceholderText('Ask your AI Mentor...');
    fireEvent.change(textarea, { target: { value: 'How do I speed up SQL queries?' } });
    fireEvent.keyDown(textarea, { key: 'Enter', shiftKey: false });

    await waitFor(() => {
      expect(screen.getByText('indexed foreign keys')).toBeInTheDocument();
    });
    expect(screen.getAllByText('How do I speed up SQL queries?').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole('button', { name: 'Regenerate' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy assistant response' })).toBeInTheDocument();

    // Simulate navigating away and returning during the SAME login -> preserves active chat
    unmount();
    render(<AiMentorChatPage />);
    await waitFor(() => {
      expect(screen.getByText('indexed foreign keys')).toBeInTheDocument();
    });

    // Rename & Delete from sidebar menu with confirmation
    fireEvent.click(screen.getByRole('button', { name: 'Chat options for How do I speed up SQL queries?' }));
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    const renameInput = screen.getByLabelText('Rename chat title');
    fireEvent.change(renameInput, { target: { value: 'Renamed SQL chat' } });
    fireEvent.submit(renameInput.closest('form')!);

    await waitFor(() => {
      expect(screen.getAllByText('Renamed SQL chat').length).toBeGreaterThanOrEqual(1);
    });

    fireEvent.click(screen.getByRole('button', { name: 'Chat options for Renamed SQL chat' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Delete' }));

    await waitFor(() => {
      expect(screen.getByText('What are we working on today?')).toBeInTheDocument();
      expect(screen.queryByText('Renamed SQL chat')).not.toBeInTheDocument();
    });

    // Simulate a NEW login epoch -> forces fresh empty chat even if previous activeSessionId was saved
    cleanup();
    currentLoginEpoch = 'login-epoch-2';
    window.sessionStorage.setItem(
      MENTOR_SESSION_STORAGE_KEY,
      JSON.stringify({ loginEpoch: 'login-epoch-1', activeSessionId: 'old-1' }),
    );
    render(<AiMentorChatPage />);
    await waitFor(() => {
      expect(screen.getByText('What are we working on today?')).toBeInTheDocument();
    });
  });

  it('shows friendly error with Retry button on 429 rate-limit response and renders user messages as plain escaped text', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input, init?: RequestInit) => {
        if (!init?.method || init.method === 'GET') {
          return new Response(JSON.stringify({ loginEpoch: 'ep-err', sessions: [] }), { status: 200 });
        }
        return new Response(JSON.stringify({ error: 'Rate limit exceeded. Please try again in a minute.' }), {
          status: 429,
        });
      }),
    );

    const { container } = render(<AiMentorChatPage />);
    await waitFor(() => {
      expect(screen.getByText('What are we working on today?')).toBeInTheDocument();
    });

    const textarea = screen.getByPlaceholderText('Ask your AI Mentor...');
    fireEvent.change(textarea, { target: { value: '<script>alert(1)</script> **raw**' } });
    fireEvent.keyDown(textarea, { key: 'Enter', shiftKey: false });

    await waitFor(() => {
      expect(screen.getByText('Rate limit exceeded. Please try again in a minute.')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
    });

    // User message stays escaped plain text (never executed or formatted as bold HTML)
    expect(container.querySelector('script')).toBeNull();
    expect(screen.getByText('<script>alert(1)</script> **raw**')).toBeInTheDocument();
  });
});

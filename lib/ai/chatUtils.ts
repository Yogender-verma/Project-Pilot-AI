export const MENTOR_SESSION_STORAGE_KEY = 'pp:mentor:active-session';

export interface MentorSessionSummary {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export interface MentorMessageItem {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
}

export type SessionRecencyGroup = 'Today' | 'Yesterday' | 'Previous 7 days' | 'Older';

export interface GroupedMentorSessions {
  label: SessionRecencyGroup;
  sessions: MentorSessionSummary[];
}

/**
 * Formats the first user question into a clean chat title:
 * strips markdown formatting, collapses whitespace, trims, and truncates to
 * maxChars (adding "..." ONLY when cut).
 */
export function formatMentorSessionTitle(rawQuestion: string, maxChars = 50): string {
  const safeMax = Math.max(4, Math.floor(maxChars));

  let cleaned = (rawQuestion || '')
    // Code blocks -> keep inner words
    .replace(/```[^\n]*\n([\s\S]*?)```/g, ' $1 ')
    // Inline code backticks
    .replace(/`([^`]*)`/g, '$1')
    // Markdown images & links -> keep alt/label text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    // Headings, blockquotes, list bullets
    .replace(/^\s{0,3}(?:#{1,6}|>|[-*+]|\d+\.)\s+/gm, '')
    // Bold/italic/strikethrough markers
    .replace(/[*_~]+/g, '')
    // Collapse whitespace/newlines into single spaces
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) {
    cleaned = 'Mentor question';
  }

  if (cleaned.length <= safeMax) {
    return cleaned;
  }

  const cutBudget = Math.max(1, safeMax - 3);
  const sliced = cleaned.slice(0, cutBudget).trimEnd();
  return `${sliced || cleaned.slice(0, cutBudget)}...`;
}

/**
 * Groups sessions newest-first into Today, Yesterday, Previous 7 days, and Older
 * using local calendar day boundaries.
 */
export function groupSessionsByRecency(
  sessions: MentorSessionSummary[],
  now = new Date(),
): GroupedMentorSessions[] {
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const msPerDay = 86_400_000;

  const buckets: Record<SessionRecencyGroup, MentorSessionSummary[]> = {
    Today: [],
    Yesterday: [],
    'Previous 7 days': [],
    Older: [],
  };

  const sorted = [...sessions].sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
  );

  for (const s of sorted) {
    const dt = new Date(s.updatedAt);
    const startOfItemDay = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate()).getTime();
    const daysAgo = Math.floor((startOfToday - startOfItemDay) / msPerDay);

    if (daysAgo <= 0) {
      buckets.Today.push(s);
    } else if (daysAgo === 1) {
      buckets.Yesterday.push(s);
    } else if (daysAgo <= 7) {
      buckets['Previous 7 days'].push(s);
    } else {
      buckets.Older.push(s);
    }
  }

  const order: SessionRecencyGroup[] = ['Today', 'Yesterday', 'Previous 7 days', 'Older'];
  return order
    .filter((label) => buckets[label].length > 0)
    .map((label) => ({ label, sessions: buckets[label] }));
}

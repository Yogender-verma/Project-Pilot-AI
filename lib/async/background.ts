import 'server-only';
import { after } from 'next/server';

/**
 * Schedules non-blocking background work after the current Next.js response streams,
 * with a fire-and-forget fallback outside request scope (e.g. unit tests / scripts).
 */
export function runInBackground(task: () => Promise<unknown>): void {
  try {
    after(async () => {
      await task().catch(() => {});
    });
  } catch {
    void task().catch(() => {});
  }
}

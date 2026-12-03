// @vitest-environment node
import React from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import {
  clearPilotDataCache,
  seedPilotDataCache,
  usePilotData,
  useSeedPilotCache,
} from '@/hooks/usePilotData';

vi.mock('@/app/actions/notificationActions', () => ({
  getNotifications: vi.fn(),
  markNotificationRead: vi.fn(),
  markAllNotificationsRead: vi.fn(),
}));

import { NotificationCenter } from '@/components/notifications/NotificationCenter';

function DashboardSeedProbe({ total }: { total: number }) {
  useSeedPilotCache('readiness', {
    roleId: 'r-1',
    roleSlug: 'backend',
    roleName: 'Backend Developer',
    readiness: { total, skillsScore: 20, projectsScore: 0, consistencyScore: 0 },
    gap: { have: [], weak: [], missing: [] },
    currentStreak: 0,
    longestStreak: 0,
  });
  return <div>seeded</div>;
}

function CareerConsumerProbe() {
  const { loading, data } = usePilotData('readiness', async () => ({
    roleId: 'r-1',
    roleSlug: 'backend',
    roleName: 'Backend Developer',
    readiness: { total: 50, skillsScore: 50, projectsScore: 0, consistencyScore: 0 },
    gap: { have: [], weak: [], missing: [] },
    currentStreak: 0,
    longestStreak: 0,
  }));
  return loading ? <div>skeleton-loading</div> : <div>ready:{data?.readiness.total}</div>;
}

describe('Item 3: SSR hydration safety for usePilotData cache', () => {
  beforeEach(() => {
    clearPilotDataCache();
  });

  it('does not retain or share dataCache across SSR renders so fresh client hydration matches server HTML', () => {
    expect(typeof window).toBe('undefined');

    // Simulate an earlier SSR render (e.g. /dashboard) seeding readiness
    seedPilotDataCache('readiness', {
      roleId: 'r-1',
      roleSlug: 'backend',
      roleName: 'Backend Developer',
      readiness: { total: 88, skillsScore: 80, projectsScore: 0, consistencyScore: 0 },
      gap: { have: [], weak: [], missing: [] },
      currentStreak: 2,
      longestStreak: 4,
    });
    renderToString(<DashboardSeedProbe total={88} />);

    // Subsequent SSR render of /dashboard/career without initialData MUST render skeleton-loading,
    // matching a fresh browser page load's initial hydration instead of causing React #418.
    const ssrHtml = renderToString(<CareerConsumerProbe />);
    expect(ssrHtml).toContain('skeleton-loading');
    expect(ssrHtml).not.toContain('ready:88');
  });

  it('renders NotificationCenter unread badge on SSR when initialNotifications is passed (preventing #418)', () => {
    const ssrHtml = renderToString(
      <NotificationCenter
        initialNotifications={{
          success: true,
          notifications: [
            {
              id: 'n1',
              userId: 'u1',
              title: 'Sync complete',
              message: 'Your commits synced.',
              type: 'milestone_suggested',
              link: '/dashboard/github',
              dedupeKey: null,
              isRead: false,
              read: false,
              dueAt: null,
              createdAt: '2026-12-03T00:00:00.000Z',
              updatedAt: '2026-12-03T00:00:00.000Z',
            },
          ],
        }}
      />,
    );

    expect(ssrHtml).toContain('Notifications, 1 unread');
    expect(ssrHtml).toContain('>1<');
  });
});

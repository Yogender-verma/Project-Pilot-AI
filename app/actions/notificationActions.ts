'use server';

import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { AccountDeletedError, getAuthenticatedDbUser } from '@/lib/auth/serverUser';
import { redactErrorForLog } from '@/lib/security/redact';
import { runInBackground } from '@/lib/async/background';
import { syncPlatformNotificationsForUser } from '@/lib/notifications/emit';
import type { NotificationType } from '@/types';

const notificationIdSchema = z.string().trim().min(1).max(128);

async function requireNotificationUser() {
  return getAuthenticatedDbUser({ syncIfMissing: true });
}

export async function getNotifications(options?: { sync?: boolean }) {
  try {
    const user = await requireNotificationUser();
    const shouldSync = options?.sync !== false;

    if (shouldSync) {
      await syncPlatformNotificationsForUser(user.id);
    }

    const notifications = await prisma.notification.findMany({
      where: { userId: user.id },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });

    if (!shouldSync) {
      runInBackground(() => syncPlatformNotificationsForUser(user.id));
    }

    return {
      success: true as const,
      notifications: notifications.map((item) => ({
        ...item,
        type: item.type as NotificationType,
        createdAt: item.createdAt.toISOString(),
        updatedAt: item.updatedAt.toISOString(),
      })),
    };
  } catch (error) {
    if (error instanceof AccountDeletedError) {
      throw error;
    }
    console.error('Failed to load notifications:', redactErrorForLog(error));

    return {
      success: false as const,
      error: 'Unable to load notifications.',
      notifications: [],
    };
  }
}

export async function markNotificationRead(notificationId: string) {
  const parsedId = notificationIdSchema.safeParse(notificationId);
  if (!parsedId.success) {
    return { success: false, error: 'Invalid notification ID.' };
  }
  try {
    const user = await requireNotificationUser();
    const result = await prisma.notification.updateMany({
      where: { id: parsedId.data, userId: user.id },
      data: { isRead: true },
    });
    return { success: result.count === 1 };
  } catch (error) {
    console.error('Failed to mark notification read:', redactErrorForLog(error));
    return { success: false, error: 'Unable to update notification.' };
  }
}

export async function markAllNotificationsRead() {
  try {
    const user = await requireNotificationUser();
    await prisma.notification.updateMany({
      where: { userId: user.id, isRead: false },
      data: { isRead: true },
    });
    return { success: true as const };
  } catch (error) {
    console.error('Failed to mark all notifications read:', redactErrorForLog(error));
    return { success: false, error: 'Unable to mark notifications as read.' };
  }
}

export async function deleteNotification(notificationId: string) {
  const parsedId = notificationIdSchema.safeParse(notificationId);
  if (!parsedId.success) {
    return { success: false, error: 'Invalid notification ID.' };
  }
  try {
    const user = await requireNotificationUser();
    const result = await prisma.notification.deleteMany({
      where: { id: parsedId.data, userId: user.id },
    });
    return { success: result.count === 1 };
  } catch (error) {
    console.error('Failed to delete notification:', redactErrorForLog(error));
    return { success: false, error: 'Unable to delete notification.' };
  }
}


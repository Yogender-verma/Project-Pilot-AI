'use server';

import { requireAuthenticatedDbUserId } from '@/lib/auth/serverUser';
import { getLearningPathForUser } from '@/lib/learning';

export async function getMyLearningPathAction() {
  const userId = await requireAuthenticatedDbUserId();
  return getLearningPathForUser(userId);
}

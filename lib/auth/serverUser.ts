import 'server-only';
import { cache } from 'react';
import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { getSupabaseUser } from '@/lib/supabase/server';
import { syncSupabaseUser } from '@/lib/supabase/syncUser';

export class AccountDeletedError extends Error {
  constructor(message = 'Account has been deleted or disabled.') {
    super(message);
    this.name = 'AccountDeletedError';
  }
}

export interface AuthenticatedDbUserSummary {
  id: string;
  authId: string;
  targetRoleId: string | null;
  timezone: string;
  onboardingCompleted: boolean;
  deletedAt: Date | null;
}

const BASE_AUTH_USER_SELECT = {
  id: true,
  authId: true,
  targetRoleId: true,
  timezone: true,
  onboardingCompleted: true,
  deletedAt: true,
} satisfies Prisma.UserSelect;

const loadCachedAuthUser = cache(async (strict: boolean) =>
  getSupabaseUser(strict ? { strict: true } : undefined),
);

const loadCachedBaseDbUserByAuthId = cache(async (authId: string) =>
  prisma.user.findUnique({
    where: { authId },
    select: BASE_AUTH_USER_SELECT,
  }),
);

async function fetchActiveDbUser<T extends Prisma.UserSelect>(
  syncIfMissing: boolean,
  strict: boolean,
  allowDeleted: boolean,
  extraSelect?: T,
): Promise<AuthenticatedDbUserSummary & Prisma.UserGetPayload<{ select: T }>> {
  const authUser = await loadCachedAuthUser(strict);
  if (!authUser) {
    throw new Error('Unauthorized');
  }

  const existing = (
    extraSelect
      ? await prisma.user.findUnique({
          where: { authId: authUser.id },
          select: { ...BASE_AUTH_USER_SELECT, ...extraSelect } as Prisma.UserSelect,
        })
      : await loadCachedBaseDbUserByAuthId(authUser.id)
  ) as (AuthenticatedDbUserSummary & Prisma.UserGetPayload<{ select: T }>) | null;

  if (existing) {
    if (existing.deletedAt && !allowDeleted) {
      throw new AccountDeletedError();
    }
    return {
      ...existing,
      authId: existing.authId ?? authUser.id,
      deletedAt: existing.deletedAt ?? null,
    } as AuthenticatedDbUserSummary & Prisma.UserGetPayload<{ select: T }>;
  }

  if (!syncIfMissing) {
    throw new Error('User record not found');
  }

  const synced = await syncSupabaseUser(authUser);
  if (synced.deletedAt && !allowDeleted) {
    throw new AccountDeletedError();
  }

  if (extraSelect) {
    const refetched = (await prisma.user.findUnique({
      where: { id: synced.id },
      select: { ...BASE_AUTH_USER_SELECT, ...extraSelect } as Prisma.UserSelect,
    })) as (AuthenticatedDbUserSummary & Prisma.UserGetPayload<{ select: T }>) | null;
    if (!refetched) {
      throw new Error('User record not found');
    }
    return {
      ...refetched,
      authId: refetched.authId ?? authUser.id,
      deletedAt: refetched.deletedAt ?? null,
    } as AuthenticatedDbUserSummary & Prisma.UserGetPayload<{ select: T }>;
  }

  return {
    id: synced.id,
    authId: synced.authId,
    targetRoleId: synced.targetRoleId,
    timezone: synced.timezone,
    onboardingCompleted: synced.onboardingCompleted,
    deletedAt: synced.deletedAt ?? null,
  } as AuthenticatedDbUserSummary & Prisma.UserGetPayload<{ select: T }>;
}

const loadCachedDbUser = cache(
  async (
    syncIfMissing: boolean,
    strict: boolean,
    allowDeleted: boolean,
  ): Promise<AuthenticatedDbUserSummary> => {
    return fetchActiveDbUser(syncIfMissing, strict, allowDeleted);
  },
);

/**
 * Shared request-scoped helper returning the verified authenticated user's DB record.
 * Cached per request via React `cache()` when using default fields and always enforces `deletedAt`.
 */
export async function getAuthenticatedDbUser(options?: {
  syncIfMissing?: boolean;
  strict?: boolean;
  allowDeleted?: boolean;
}): Promise<AuthenticatedDbUserSummary>;
export async function getAuthenticatedDbUser<T extends Prisma.UserSelect>(options: {
  syncIfMissing?: boolean;
  strict?: boolean;
  allowDeleted?: boolean;
  extraSelect: T;
}): Promise<AuthenticatedDbUserSummary & Prisma.UserGetPayload<{ select: T }>>;
export async function getAuthenticatedDbUser<T extends Prisma.UserSelect>(options?: {
  syncIfMissing?: boolean;
  strict?: boolean;
  allowDeleted?: boolean;
  extraSelect?: T;
}) {
  if (options?.extraSelect) {
    return fetchActiveDbUser(
      Boolean(options.syncIfMissing),
      Boolean(options.strict),
      Boolean(options.allowDeleted),
      options.extraSelect,
    );
  }
  return loadCachedDbUser(
    Boolean(options?.syncIfMissing),
    Boolean(options?.strict),
    Boolean(options?.allowDeleted),
  );
}

/**
 * Shared request-scoped helper returning the verified DB userId.
 */
export async function requireAuthenticatedDbUserId(options?: {
  syncIfMissing?: boolean;
  strict?: boolean;
  allowDeleted?: boolean;
}): Promise<string> {
  const user = await getAuthenticatedDbUser(options);
  return user.id;
}

/**
 * Maps errors thrown by getAuthenticatedDbUser into HTTP status codes & safe messages for Route Handlers.
 */
export function parseAuthUserError(
  err: unknown,
): { status: 401 | 403 | 404; error: string } | null {
  if (err instanceof AccountDeletedError) {
    return { status: 403, error: err.message };
  }
  if (err instanceof Error && err.message === 'Unauthorized') {
    return { status: 401, error: 'Unauthorized' };
  }
  if (err instanceof Error && err.message === 'User record not found') {
    return { status: 404, error: 'User record not found' };
  }
  return null;
}

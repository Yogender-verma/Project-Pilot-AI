import 'server-only';
import type { User as SupabaseUser } from '@supabase/supabase-js';
import { prisma } from '@/lib/prisma';

/**
 * Syncs an authenticated Supabase Auth user into PostgreSQL via Prisma.
 *
 * Account-linking rule:
 * - First looks up the user by their Supabase Auth UID stored in `User.authId`.
 * - If not found, checks by normalized email (only when the email is verified in Supabase)
 *   so Google, GitHub, and email+password logins sharing an email link to ONE account
 *   instead of creating duplicate rows.
 */
export async function syncSupabaseUser(authUser: SupabaseUser) {
  const email = authUser.email?.trim().toLowerCase();
  if (!email) {
    throw new Error('Authenticated user has no email address.');
  }

  const isEmailVerified = Boolean(
    authUser.email_confirmed_at ||
      authUser.app_metadata?.provider === 'google' ||
      authUser.identities?.some(
        (identity) =>
          (identity.provider === 'google' && identity.identity_data?.email_verified !== false) ||
          (identity.provider !== 'email' && Boolean(identity.identity_data?.email_verified)),
      ),
  );

  const metadata = authUser.user_metadata || {};
  const fullName =
    (typeof metadata.full_name === 'string' && metadata.full_name.trim()) ||
    (typeof metadata.name === 'string' && metadata.name.trim()) ||
    (typeof metadata.user_name === 'string' && metadata.user_name.trim()) ||
    email.split('@')[0];

  const imageUrl =
    (typeof metadata.avatar_url === 'string' && metadata.avatar_url) ||
    (typeof metadata.picture === 'string' && metadata.picture) ||
    null;

  // 1. Existing user matched by auth UID — skip unnecessary write if profile fields match
  const existingByAuthId = await prisma.user.findUnique({
    where: { authId: authUser.id },
  });

  if (existingByAuthId) {
    const nextFullName = existingByAuthId.fullName || fullName;
    const nextImageUrl = existingByAuthId.imageUrl || imageUrl;
    if (
      existingByAuthId.email === email &&
      existingByAuthId.fullName === nextFullName &&
      existingByAuthId.imageUrl === nextImageUrl
    ) {
      return existingByAuthId;
    }

    return prisma.user.update({
      where: { id: existingByAuthId.id },
      data: {
        email,
        fullName: nextFullName,
        imageUrl: nextImageUrl,
      },
    });
  }

  // 2. Link existing account with the same verified email (prevents duplicates)
  if (isEmailVerified) {
    const existingByEmail = await prisma.user.findUnique({
      where: { email },
    });

    if (existingByEmail) {
      return prisma.user.update({
        where: { id: existingByEmail.id },
        data: {
          authId: authUser.id,
          fullName: existingByEmail.fullName || fullName,
          imageUrl: existingByEmail.imageUrl || imageUrl,
        },
      });
    }
  }

  // 3. Create new user record
  return prisma.user.create({
    data: {
      authId: authUser.id,
      email,
      fullName,
      imageUrl,
      skills: [],
    },
  });
}

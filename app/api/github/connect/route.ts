import crypto from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getConfig } from '@/lib/config';
import { checkDbRateLimit } from '@/lib/rateLimit';
import { formatRateLimitMessage } from '@/lib/rateLimitUtils';
import { signOAuthState } from '@/lib/crypto/tokens';
import { getSupabaseUser } from '@/lib/supabase/server';
import { syncSupabaseUser } from '@/lib/supabase/syncUser';
import { getSafeNextPath } from '@/lib/validation/urls';

const GITHUB_OAUTH_SCOPES = 'read:user public_repo';
const STATE_TTL_MS = 10 * 60 * 1000;

function appendQuery(origin: string, nextPath: string, key: string, value: string): string {
  const target = new URL(nextPath, origin);
  target.searchParams.set(key, value);
  return target.toString();
}

/**
 * Initiates dedicated server-side GitHub OAuth with an HMAC-signed state parameter
 * and minimal scopes (`read:user public_repo`).
 */
export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);
  const nextPath = getSafeNextPath(searchParams.get('next'), '/dashboard/github');

  const authUser = await getSupabaseUser();
  if (!authUser) {
    const loginUrl = new URL('/login', origin);
    loginUrl.searchParams.set('next', nextPath);
    return NextResponse.redirect(loginUrl);
  }

  let dbUser = await prisma.user.findUnique({
    where: { authId: authUser.id },
    select: { id: true, deletedAt: true },
  });
  if (!dbUser) {
    const synced = await syncSupabaseUser(authUser);
    dbUser = { id: synced.id, deletedAt: synced.deletedAt ?? null };
  }
  if (dbUser.deletedAt) {
    return NextResponse.redirect(new URL('/restore-account', origin));
  }

  const rateLimits = await getConfig('rateLimits');
  const rate = await checkDbRateLimit({
    key: `github-connect:${dbUser.id}`,
    limit: rateLimits.githubSyncMax,
    windowMs: rateLimits.githubSyncWindowMs,
  });
  if (!rate.allowed) {
    const { message } = formatRateLimitMessage('GitHub connection attempts', rate.resetAt);
    return NextResponse.redirect(appendQuery(origin, nextPath, 'github_error', message));
  }

  const clientId = process.env.GITHUB_CLIENT_ID?.trim();
  const clientSecret = process.env.GITHUB_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret || !process.env.TOKEN_ENCRYPTION_KEY?.trim()) {
    return NextResponse.redirect(
      appendQuery(
        origin,
        nextPath,
        'github_error',
        'GitHub OAuth is not configured on the server yet.',
      ),
    );
  }

  const nonce = crypto.randomBytes(16).toString('hex');
  const state = signOAuthState({
    userId: dbUser.id,
    authId: authUser.id,
    next: nextPath,
    nonce,
    exp: Date.now() + STATE_TTL_MS,
  });

  const redirectUri = `${origin}/api/github/callback`;
  const authorizeUrl = new URL('https://github.com/login/oauth/authorize');
  authorizeUrl.searchParams.set('client_id', clientId);
  authorizeUrl.searchParams.set('redirect_uri', redirectUri);
  authorizeUrl.searchParams.set('scope', GITHUB_OAUTH_SCOPES);
  authorizeUrl.searchParams.set('state', state);

  const response = NextResponse.redirect(authorizeUrl);
  response.cookies.set('gh_oauth_nonce', nonce, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 600,
    secure: process.env.NODE_ENV === 'production',
  });
  return response;
}

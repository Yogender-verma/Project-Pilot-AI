import crypto from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { Octokit } from '@octokit/rest';
import { prisma } from '@/lib/prisma';
import { verifyOAuthState } from '@/lib/crypto/tokens';
import { saveGithubConnection, scanUserGithubRepos } from '@/lib/github';
import { checkDbRateLimit } from '@/lib/rateLimit';
import { getSupabaseUser } from '@/lib/supabase/server';
import { getSafeNextPath } from '@/lib/validation/urls';

const NONCE_TTL_MS = 10 * 60 * 1000;

function timingSafeNonceMatch(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) return false;
  const hashA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

interface GithubOAuthState {
  userId: string;
  authId: string;
  next: string;
  nonce: string;
  exp: number;
}

function redirectWithParam(
  origin: string,
  nextPath: string,
  key: string,
  value: string,
) {
  const url = new URL(nextPath, origin);
  url.searchParams.set(key, value);
  const res = NextResponse.redirect(url);
  res.cookies.delete('gh_oauth_nonce');
  return res;
}

/**
 * Verifies signed state + authenticated session, exchanges code for GitHub OAuth token,
 * encrypts and persists it via TOKEN_ENCRYPTION_KEY into ConnectedAccount, and runs an initial scan.
 */
export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get('code');
  const stateParam = searchParams.get('state');
  const oauthError = searchParams.get('error');

  if (oauthError) {
    return redirectWithParam(
      origin,
      '/dashboard/github',
      'github_error',
      'GitHub authorization was cancelled or denied.',
    );
  }

  if (!code || !stateParam) {
    return redirectWithParam(
      origin,
      '/dashboard/github',
      'github_error',
      'Missing GitHub OAuth code or state.',
    );
  }

  let state: GithubOAuthState;
  try {
    state = verifyOAuthState<GithubOAuthState>(stateParam);
  } catch {
    return redirectWithParam(
      origin,
      '/dashboard/github',
      'github_error',
      'Invalid or expired GitHub OAuth state. Please try again.',
    );
  }

  const nextPath = getSafeNextPath(state.next, '/dashboard/github');
  const nonceCookie = request.cookies.get('gh_oauth_nonce')?.value;
  if (!timingSafeNonceMatch(nonceCookie, state.nonce)) {
    return redirectWithParam(
      origin,
      nextPath,
      'github_error',
      'GitHub OAuth session verification failed. Please retry.',
    );
  }

  const nonceUse = await checkDbRateLimit({
    key: `gh-oauth-nonce:${state.nonce}`,
    limit: 1,
    windowMs: NONCE_TTL_MS,
  });
  if (!nonceUse.allowed) {
    return redirectWithParam(
      origin,
      nextPath,
      'github_error',
      'GitHub OAuth session has already been used. Please try again.',
    );
  }

  const authUser = await getSupabaseUser();
  if (!authUser || authUser.id !== state.authId) {
    return redirectWithParam(origin, '/login', 'error', 'Please sign in to link GitHub.');
  }

  const dbUser = await prisma.user.findUnique({
    where: { authId: authUser.id },
    select: { id: true, deletedAt: true },
  });
  if (!dbUser || dbUser.deletedAt || dbUser.id !== state.userId) {
    return redirectWithParam(origin, nextPath, 'github_error', 'Authenticated user mismatch.');
  }

  const clientId = process.env.GITHUB_CLIENT_ID?.trim();
  const clientSecret = process.env.GITHUB_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    return redirectWithParam(
      origin,
      nextPath,
      'github_error',
      'GitHub OAuth credentials are missing on the server.',
    );
  }

  try {
    const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        client_id: clientId,
        client_secret: clientSecret,
        code,
        redirect_uri: `${origin}/api/github/callback`,
      }),
    });

    const tokenJson = (await tokenRes.json().catch(() => null)) as {
      access_token?: string;
      scope?: string;
      error_description?: string;
      error?: string;
    } | null;

    if (!tokenRes.ok || !tokenJson?.access_token) {
      return redirectWithParam(
        origin,
        nextPath,
        'github_error',
        'Failed to obtain GitHub access token. Please try again.',
      );
    }

    const octokit = new Octokit({ auth: tokenJson.access_token });
    const ghUser = await octokit.users.getAuthenticated();

    await saveGithubConnection({
      userId: dbUser.id,
      providerAccountId: String(ghUser.data.id),
      username: ghUser.data.login,
      accessToken: tokenJson.access_token,
      scopes: tokenJson.scope || 'read:user public_repo',
    });

    await scanUserGithubRepos(dbUser.id).catch(() => {});

    return redirectWithParam(origin, nextPath, 'github', 'connected');
  } catch (err) {
    console.error(
      'GET /api/github/callback error:',
      err instanceof Error ? err.name : 'UnknownError',
    );
    return redirectWithParam(
      origin,
      nextPath,
      'github_error',
      'Could not complete GitHub connection. Please try again.',
    );
  }
}

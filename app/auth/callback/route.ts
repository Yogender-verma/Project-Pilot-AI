import { NextResponse, type NextRequest } from 'next/server';
import { getSiteUrl, isLocalhostOrigin } from '@/lib/siteUrl';
import { createClient } from '@/lib/supabase/server';
import { syncSupabaseUser } from '@/lib/supabase/syncUser';
import { getSafeNextPath } from '@/lib/validation/urls';

function resolveCallbackOrigin(request: NextRequest): string {
  const reqOrigin = new URL(request.url).origin;
  if (process.env.NODE_ENV !== 'production' || !isLocalhostOrigin(reqOrigin)) {
    return reqOrigin;
  }

  const forwardedHost = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim();
  const forwardedProto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim() || 'https';
  if (forwardedHost && !forwardedHost.startsWith('localhost') && !forwardedHost.startsWith('127.0.0.1')) {
    return `${forwardedProto}://${forwardedHost}`;
  }

  return getSiteUrl();
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const origin = resolveCallbackOrigin(request);
  const code = searchParams.get('code');
  const oauthError = searchParams.get('error');
  const next = getSafeNextPath(searchParams.get('next'));

  if (oauthError) {
    const message =
      oauthError === 'access_denied'
        ? 'Google sign-in was cancelled. Please try again.'
        : 'Unable to complete Google sign-in. Please try again.';
    return NextResponse.redirect(`${origin}/login?error=${encodeURIComponent(message)}`);
  }

  if (!code) {
    return NextResponse.redirect(
      `${origin}/login?error=${encodeURIComponent('Missing authentication code. Please try signing in with Google again.')}`,
    );
  }

  const supabase = await createClient();

  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) {
    console.error('Supabase auth callback exchangeCodeForSession failed:', error.message);
    return NextResponse.redirect(
      `${origin}/login?error=${encodeURIComponent('Unable to complete Google sign-in. Please try again.')}`,
    );
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.redirect(
      `${origin}/login?error=${encodeURIComponent('Your sign-in session could not be verified. Please try again.')}`,
    );
  }

  try {
    const dbUser = await syncSupabaseUser(user);

    if (dbUser.deletedAt) {
      return NextResponse.redirect(`${origin}/restore-account`);
    }

    if (next) {
      return NextResponse.redirect(`${origin}${next}`);
    }

    return NextResponse.redirect(
      `${origin}${dbUser.onboardingCompleted ? '/dashboard' : '/onboarding'}`,
    );
  } catch (error) {
    console.error('Error syncing Supabase user in /auth/callback:', error);
    return NextResponse.redirect(
      `${origin}/login?error=${encodeURIComponent('Unable to finish setting up your account. Please try again.')}`,
    );
  }
}

import { NextResponse, type NextRequest } from 'next/server';
import type { EmailOtpType } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/server';
import { syncSupabaseUser } from '@/lib/supabase/syncUser';
import { getSafeNextPath } from '@/lib/validation/urls';

export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get('code');
  const tokenHash = searchParams.get('token_hash');
  const type = searchParams.get('type') as EmailOtpType | null;
  const next = getSafeNextPath(searchParams.get('next'));

  const supabase = await createClient();

  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) {
      console.error('Supabase auth callback exchangeCodeForSession failed:', error.message);
      return NextResponse.redirect(
        `${origin}/login?error=${encodeURIComponent('Unable to complete sign-in. Please request a new link and try again.')}`,
      );
    }
  } else if (tokenHash && type) {
    const { error } = await supabase.auth.verifyOtp({
      type,
      token_hash: tokenHash,
    });
    if (error) {
      console.error('Supabase auth callback verifyOtp failed:', error.message);
      return NextResponse.redirect(
        `${origin}/login?error=${encodeURIComponent('Invalid or expired verification link. Please try again.')}`,
      );
    }
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.redirect(`${origin}/login`);
  }

  if (next === '/reset-password') {
    return NextResponse.redirect(`${origin}/reset-password`);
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
    return NextResponse.redirect(`${origin}/onboarding`);
  }
}

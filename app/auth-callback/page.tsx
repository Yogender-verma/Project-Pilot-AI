import { redirect } from 'next/navigation';
import { getSupabaseUser } from '@/lib/supabase/server';
import { syncSupabaseUser } from '@/lib/supabase/syncUser';

export const dynamic = 'force-dynamic';

export default async function AuthCallbackPage() {
  const authUser = await getSupabaseUser({ strict: true });

  if (!authUser) {
    redirect('/login');
  }

  let syncedDbUser = null;

  try {
    syncedDbUser = await syncSupabaseUser(authUser);
  } catch (error) {
    console.error('Error during auth callback synchronization:', error);
  }

  if (syncedDbUser && 'deletedAt' in syncedDbUser && syncedDbUser.deletedAt) {
    redirect('/restore-account');
  }

  if (syncedDbUser && syncedDbUser.onboardingCompleted) {
    redirect('/dashboard');
  }

  redirect('/onboarding');
}

import { redirect } from 'next/navigation';
import { prisma } from '@/lib/prisma';
import { getSupabaseUser } from '@/lib/supabase/server';
import { RestoreAccountPrompt } from '@/components/account/RestoreAccountPrompt';

export const dynamic = 'force-dynamic';

export default async function RestoreAccountPage() {
  const authUser = await getSupabaseUser();

  if (!authUser) {
    redirect('/login');
  }

  const user = await prisma.user.findUnique({
    where: { authId: authUser.id },
    select: { deletedAt: true },
  });

  if (!user?.deletedAt) {
    redirect('/dashboard');
  }

  return <RestoreAccountPrompt />;
}

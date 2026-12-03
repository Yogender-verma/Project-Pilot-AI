import { redirect } from 'next/navigation';
import { AccountDeletedError } from '@/lib/auth/serverUser';
import { getCurrentUserShellAction } from '@/app/actions/userActions';
import { getNotifications } from '@/app/actions/notificationActions';
import DashboardLayoutClient from '@/components/dashboard/DashboardLayoutClient';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  let initialShell;
  let initialNotifications;
  let accountDeleted = false;

  try {
    [initialShell, initialNotifications] = await Promise.all([
      getCurrentUserShellAction(),
      getNotifications({ sync: false }),
    ]);
  } catch (err) {
    if (err instanceof AccountDeletedError) {
      accountDeleted = true;
    } else if (!(err instanceof Error && /unauthorized/i.test(err.message))) {
      console.error(
        'Failed to preload dashboard layout:',
        err instanceof Error ? err.name : 'UnknownError',
      );
    }
  }

  if (accountDeleted) {
    redirect('/restore-account');
  }

  if (!initialShell) {
    redirect('/login');
  }

  return (
    <DashboardLayoutClient
      initialShell={initialShell}
      initialNotifications={initialNotifications}
    >
      {children}
    </DashboardLayoutClient>
  );
}

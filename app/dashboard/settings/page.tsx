import type { Metadata } from 'next';
import { Suspense } from 'react';
import SettingsSkeleton from '@/components/skeletons/SettingsSkeleton';
import { getSettingsBootstrapAction } from '@/app/actions/userActions';
import SettingsPageClient from '@/components/dashboard/SettingsPageClient';

export const metadata: Metadata = {
  title: 'Settings',
  description: 'Manage your profile, dream role, resume PDF, GitHub integration, theme, and data export.',
};

export const dynamic = 'force-dynamic';

async function SettingsContent() {
  const initialBootstrap = await getSettingsBootstrapAction().catch(() => undefined);
  return <SettingsPageClient initialBootstrap={initialBootstrap} />;
}

export default function SettingsPage() {
  return (
    <Suspense fallback={<SettingsSkeleton />}>
      <SettingsContent />
    </Suspense>
  );
}

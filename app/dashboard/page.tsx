import type { Metadata } from 'next';
import { Suspense } from 'react';
import DashboardLoading from './loading';
import { getDashboardOverviewAction } from '@/app/actions/dashboardActions';
import MainDashboardClient from '@/components/dashboard/MainDashboardClient';

export const metadata: Metadata = {
  title: 'Dashboard',
  description: 'Overview of your career readiness score, active project, missing skills, and activity.',
};

export const dynamic = 'force-dynamic';

async function MainDashboardContent() {
  const initialOverview = await getDashboardOverviewAction().catch(() => undefined);
  return <MainDashboardClient initialOverview={initialOverview} />;
}

export default function MainDashboardPage() {
  return (
    <Suspense fallback={<DashboardLoading />}>
      <MainDashboardContent />
    </Suspense>
  );
}

import type { Metadata } from 'next';
import { Suspense } from 'react';
import RecommendedProjectsSkeleton from '@/components/skeletons/RecommendedProjectsSkeleton';
import { getRoadmap } from '@/app/actions/roadmapActions';
import RecommendedProjectsClient from '@/components/dashboard/RecommendedProjectsClient';

export const metadata: Metadata = {
  title: 'Projects',
  description: 'Browse your recommended role projects, status filters, and commit milestone progress.',
};

export const dynamic = 'force-dynamic';

async function RecommendedProjectsContent() {
  const initialRoadmap = await getRoadmap().catch(() => undefined);
  return <RecommendedProjectsClient initialRoadmap={initialRoadmap} />;
}

export default function RecommendedProjectsPage() {
  return (
    <Suspense fallback={<RecommendedProjectsSkeleton />}>
      <RecommendedProjectsContent />
    </Suspense>
  );
}

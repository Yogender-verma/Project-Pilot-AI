import type { Metadata } from 'next';
import { Suspense } from 'react';
import RoadmapsSkeleton from '@/components/skeletons/RoadmapSkeleton';
import { getRoadmap } from '@/app/actions/roadmapActions';
import { getCurrentUserShellAction } from '@/app/actions/userActions';
import VisualRoadmapsClient from '@/components/dashboard/VisualRoadmapsClient';

export const metadata: Metadata = {
  title: 'Roadmaps',
  description: 'Explore your 9-project Easy, Medium, and Hard career roadmap tailored to your dream role.',
};

export const dynamic = 'force-dynamic';

async function VisualRoadmapsContent() {
  const [initialRoadmap, initialShell] = await Promise.all([
    getRoadmap().catch(() => undefined),
    getCurrentUserShellAction().catch(() => undefined),
  ]);
  return (
    <VisualRoadmapsClient
      initialRoadmap={initialRoadmap}
      initialShell={initialShell}
    />
  );
}

export default function VisualRoadmapsPage() {
  return (
    <Suspense fallback={<RoadmapsSkeleton />}>
      <VisualRoadmapsContent />
    </Suspense>
  );
}

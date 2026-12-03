import { ProjectCardSkeleton } from '@/components/skeletons/ProjectCardSkeleton';

export default function ProjectDetailsLoading() {
  return (
    <div className="mx-auto w-full max-w-5xl space-y-6 py-4">
      <ProjectCardSkeleton />
    </div>
  );
}

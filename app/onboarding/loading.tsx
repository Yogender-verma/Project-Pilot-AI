import { Skeleton } from '@/components/ui/Skeleton';

export default function OnboardingLoading() {
  return (
    <div className="mx-auto min-h-screen w-full max-w-4xl space-y-6 px-4 py-12">
      <Skeleton className="h-8 w-56 rounded-xl" />
      <Skeleton className="h-3 w-full rounded-full" />
      <Skeleton className="h-96 w-full rounded-3xl" />
    </div>
  );
}

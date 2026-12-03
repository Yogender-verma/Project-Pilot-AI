export default function DashboardLoading() {
  return (
    <div className="w-full space-y-6 py-4">
      <div className="h-32 rounded-3xl bg-white/[0.03] animate-pulse border border-white/5" />
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 h-80 rounded-2xl bg-white/[0.03] animate-pulse border border-white/5" />
        <div className="h-80 rounded-2xl bg-white/[0.03] animate-pulse border border-white/5" />
      </div>
    </div>
  );
}

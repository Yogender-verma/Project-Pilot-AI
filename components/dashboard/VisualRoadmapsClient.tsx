'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  CheckCircle,
  ChevronDown,
  ChevronUp,
  Clock,
  History,
  Loader2,
  Map as MapIcon,
  RefreshCw,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import {
  getRoadmap,
  setMilestone,
  triggerRoadmapGeneration,
} from '@/app/actions/roadmapActions';
import { getTemplateImpactAction, selectTargetRoleAction } from '@/app/actions/roleActions';
import { getCurrentUserShellAction, type UserShellData } from '@/app/actions/userActions';
import { revalidatePilotData, usePilotData } from '@/hooks/usePilotData';
import RoadmapsSkeleton from '@/components/skeletons/RoadmapSkeleton';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { Progress } from '@/components/ui/Progress';

const LEVEL_GROUPS: Array<{ level: 'EASY' | 'MEDIUM' | 'HARD'; label: string }> = [
  { level: 'EASY', label: 'Easy' },
  { level: 'MEDIUM', label: 'Medium' },
  { level: 'HARD', label: 'Hard' },
];

export default function VisualRoadmapsPage({
  initialRoadmap,
  initialShell,
}: {
  initialRoadmap?: Awaited<ReturnType<typeof getRoadmap>>;
  initialShell?: UserShellData;
} = {}) {
  const { data: userShell, loading: shellLoading } = usePilotData(
    'user-shell',
    getCurrentUserShellAction,
    { initialData: initialShell },
  );
  const { data, loading, error, refetch } = usePilotData('roadmap', getRoadmap, {
    initialData: initialRoadmap,
  });
  const [generating, setGenerating] = useState(false);
  const [regenNote, setRegenNote] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [impactsByTemplate, setImpactsByTemplate] = useState<Record<string, number>>({});
  const [expandedArchivedId, setExpandedArchivedId] = useState<string | null>(null);
  const [restoringRoleId, setRestoringRoleId] = useState<string | null>(null);

  const roadmap = data?.roadmap ?? null;
  const archivedRoadmaps =
    (data as {
      archivedRoadmaps?: Array<{
        id: string;
        roleId: string;
        roleName: string;
        status: string;
        projectCount: number;
        completedProjects: number;
        completedMilestones: number;
        totalMilestones: number;
        projects: Array<{
          id: string;
          level: string;
          title: string;
          progressPct: number;
          completedMilestones: number;
          totalMilestones: number;
        }>;
      }>;
    })?.archivedRoadmaps ?? [];
  const projects = useMemo(() => roadmap?.projects ?? [], [roadmap?.projects]);

  useEffect(() => {
    if (roadmap?.status !== 'PENDING' && roadmap?.status !== 'GENERATING') return;
    const timer = setInterval(() => {
      void refetch();
    }, 2500);
    return () => clearInterval(timer);
  }, [roadmap?.status, refetch]);

  useEffect(() => {
    if (projects.length === 0) return;
    const missingIds = Array.from(
      new Set(
        projects
          .filter((p) => typeof (p as { projectedImpact?: unknown }).projectedImpact !== 'number')
          .map((p) => p.template.id),
      ),
    );
    if (missingIds.length === 0) {
      const precomputed: Record<string, number> = {};
      for (const p of projects) {
        const val = (p as { projectedImpact?: number }).projectedImpact;
        if (typeof val === 'number') precomputed[p.template.id] = val;
      }
      setImpactsByTemplate(precomputed);
      return;
    }

    let active = true;
    Promise.all(
      missingIds.map(async (tid) => {
        try {
          const delta = await getTemplateImpactAction(tid);
          return [tid, delta] as const;
        } catch {
          return [tid, 0] as const;
        }
      }),
    ).then((pairs) => {
      if (!active) return;
      const next: Record<string, number> = {};
      for (const [tid, delta] of pairs) next[tid] = delta;
      setImpactsByTemplate(next);
    });
    return () => {
      active = false;
    };
  }, [projects]);

  if (loading || shellLoading) {
    return <RoadmapsSkeleton />;
  }

  if (error) {
    return (
      <Card className="bg-[var(--surface-card)] p-6 border-white/5">
        <p className="text-sm font-semibold text-rose-300">{error}</p>
        <Button variant="outline" size="sm" className="mt-3" onClick={() => void refetch()}>
          Try again
        </Button>
      </Card>
    );
  }

  const handleGenerate = async () => {
    setGenerating(true);
    setRegenNote(null);
    try {
      const res = await triggerRoadmapGeneration();
      if (res && typeof res === 'object' && 'rateLimited' in res && res.rateLimited) {
        setRegenNote(
          'error' in res && typeof res.error === 'string'
            ? res.error
            : 'Too many roadmap generation requests. Please try again shortly.',
        );
        return;
      }
      if (res && typeof res === 'object' && 'skipped' in res && res.skipped) {
        setRegenNote('Roadmap is already up to date with your current skills and progress.');
      }
      revalidatePilotData('roadmap');
      revalidatePilotData('readiness');
      revalidatePilotData('dashboard-overview');
      await refetch();
    } finally {
      setGenerating(false);
    }
  };

  const handleToggleMilestone = async (userMilestoneId: string, currentlyCompleted: boolean) => {
    setTogglingId(userMilestoneId);
    try {
      await setMilestone({ userMilestoneId, completed: !currentlyCompleted });
      revalidatePilotData('roadmap');
      revalidatePilotData('readiness');
      revalidatePilotData('project:');
      revalidatePilotData('dashboard-overview');
    } finally {
      setTogglingId(null);
    }
  };

  const handleRestoreArchivedRole = async (roleId: string) => {
    setRestoringRoleId(roleId);
    setRegenNote(null);
    try {
      const res = await selectTargetRoleAction({ role: roleId });
      if (!res.success) {
        setRegenNote(res.error);
        return;
      }
      revalidatePilotData('roadmap');
      revalidatePilotData('readiness');
      revalidatePilotData('user-shell');
      revalidatePilotData('settings-bootstrap');
      revalidatePilotData('learning-path');
      revalidatePilotData('dashboard-overview');
      await refetch();
    } finally {
      setRestoringRoleId(null);
    }
  };

  if (!userShell?.targetRoleId && !roadmap) {
    return (
      <div className="min-h-[70vh] py-4 sm:py-8">
        <EmptyState
          title="No Target Role Selected"
          description="Pick your target role in Career Score or complete onboarding to generate your 9-project roadmap."
          icon={<MapIcon className="h-10 w-10 sm:h-12 sm:w-12" />}
          ctaLabel="Choose Target Role"
          ctaHref="/dashboard/career"
          secondaryLabel="Complete Onboarding"
          secondaryHref="/onboarding"
        />
      </div>
    );
  }

  if (roadmap?.status === 'PENDING' || roadmap?.status === 'GENERATING') {
    return (
      <div className="space-y-6 py-8">
        <Card hoverEffect={false} className="bg-[var(--surface-card)] border-indigo-500/30 p-8 text-center space-y-4">
          <Loader2 className="w-8 h-8 animate-spin text-indigo-400 mx-auto" />
          <h2 className="text-xl font-bold text-white">Generating Your {roadmap.role.name} Roadmap</h2>
          <p className="text-xs text-slate-400 max-w-md mx-auto">
            Selecting 3 Easy, 3 Medium, and 3 Hard projects aligned to your skill gaps...
          </p>
          <div className="flex items-center justify-center gap-2">
            <Button variant="outline" size="sm" onClick={() => void refetch()} leftIcon={<RefreshCw className="w-3.5 h-3.5" />}>
              Check Status
            </Button>
            <Button variant="glow" size="sm" isLoading={generating} onClick={() => void handleGenerate()}>
              Generate Now
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  if (roadmap?.status === 'FAILED') {
    return (
      <div className="space-y-6 py-8">
        <Card hoverEffect={false} className="bg-[var(--surface-card)] border-rose-500/30 p-6 space-y-4">
          <div className="flex items-center gap-2 text-rose-400">
            <AlertCircle className="w-5 h-5" />
            <h2 className="text-lg font-bold">Roadmap Generation Failed</h2>
          </div>
          <p className="text-xs text-slate-300">
            {roadmap.error || 'Could not generate roadmap for the selected role.'}
          </p>
          <Button
            variant="glow"
            size="sm"
            isLoading={generating}
            onClick={() => void handleGenerate()}
            leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
          >
            Retry Generation
          </Button>
        </Card>
      </div>
    );
  }

  if (!roadmap || projects.length === 0) {
    return (
      <div className="min-h-[70vh] py-4 sm:py-8">
        <EmptyState
          title="No Roadmaps Available"
          description="Generate your personalized 9-project roadmap tailored to your role skill gaps."
          icon={<MapIcon className="h-10 w-10 sm:h-12 sm:w-12" />}
          ctaLabel={generating ? 'Generating...' : 'Generate Roadmap'}
          onClick={() => void handleGenerate()}
          secondaryLabel="Ask AI Mentor"
          secondaryHref="/dashboard/mentor"
        />
      </div>
    );
  }

  const allMilestones = projects.flatMap((p) => p.milestones ?? []);
  const completedCount = allMilestones.filter((m) => m.status === 'COMPLETED').length;
  const totalCount = allMilestones.length || 1;
  const progressRate = Math.round((completedCount / totalCount) * 100);

  return (
    <div className="space-y-8 pb-12">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold flex items-center space-x-2" style={{ color: 'var(--text-primary)' }}>
            <MapIcon className="w-6 h-6 text-indigo-400 animate-pulse" />
            <span>{roadmap.role.name} Roadmap</span>
          </h2>
          <p className="text-xs sm:text-sm mt-1" style={{ color: 'var(--text-secondary)' }}>
            9 role-aligned projects grouped by Easy, Medium, and Hard difficulty.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            isLoading={generating}
            onClick={() => void handleGenerate()}
            leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
          >
            Regenerate
          </Button>
          <Link href="/dashboard/mentor">
            <Button variant="glow" className="h-10" leftIcon={<Sparkles className="w-4 h-4" />}>
              Ask AI Mentor
            </Button>
          </Link>
        </div>
      </div>

      {regenNote && (
        <div className="rounded-xl border border-indigo-500/25 bg-indigo-500/10 px-4 py-2.5 text-xs text-indigo-200">
          {regenNote}
        </div>
      )}

      <Card hoverEffect={false} className="bg-[var(--surface-card)] p-4 sm:p-6">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 items-center">
          <div className="space-y-1">
            <span className="text-xs font-mono uppercase tracking-widest" style={{ color: 'var(--text-muted)' }}>
              Roadmap Completion
            </span>
            <h3 className="text-xl font-bold" style={{ color: 'var(--text-primary)' }}>
              {completedCount} / {allMilestones.length} Milestones Complete
            </h3>
          </div>

          <div className="md:col-span-2 space-y-2.5">
            <div className="flex justify-between items-center text-xs font-mono">
              <span style={{ color: 'var(--text-muted)' }}>PROGRESS RATING</span>
              <span className="text-indigo-300 font-bold">{progressRate}%</span>
            </div>
            <Progress value={progressRate} className="h-2.5" />
          </div>
        </div>
      </Card>

      <div className="space-y-10">
        {LEVEL_GROUPS.map(({ level, label }) => {
          const groupProjects = projects.filter((p) => p.template.level === level);
          if (groupProjects.length === 0) return null;

          return (
            <section key={level} className="space-y-4">
              <div className="flex items-center justify-between border-b border-white/5 pb-2">
                <h3 className="text-lg font-bold text-white flex items-center gap-2">
                  <span>{label} Projects</span>
                  <Badge variant="default">{groupProjects.length}</Badge>
                </h3>
              </div>

              <div className="space-y-5">
                {groupProjects.map((proj) => {
                  const readinessDelta =
                    impactsByTemplate[proj.template.id] ?? proj.template.readinessImpact;
                  return (
                    <Card key={proj.id} hoverEffect={false} className="bg-[var(--surface-card)] border-white/5 p-5 space-y-4">
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 border-b border-white/5 pb-3">
                        <div className="space-y-1.5 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge variant={level === 'EASY' ? 'success' : level === 'MEDIUM' ? 'warning' : 'danger'}>
                              {label}
                            </Badge>
                            <Badge variant="default">{proj.progressPct}%</Badge>
                            {proj.template.estimatedHours && (
                              <Badge variant="default" className="gap-1">
                                <Clock className="w-3 h-3" />
                                {proj.template.estimatedHours}h
                              </Badge>
                            )}
                            <Badge variant="glow" className="gap-1">
                              <TrendingUp className="w-3 h-3" />
                              +{readinessDelta}% readiness
                            </Badge>
                          </div>
                          <Link href={`/dashboard/projects/${proj.id}`} className="block text-base font-bold text-white hover:text-indigo-300">
                            {proj.template.title}
                          </Link>
                          {proj.whyForYou && (
                            <p className="text-xs text-indigo-200/80">{proj.whyForYou}</p>
                          )}
                        </div>
                        <Link href={`/dashboard/projects/${proj.id}`} className="shrink-0">
                          <Button variant="outline" size="sm">Open Details</Button>
                        </Link>
                      </div>

                      <div className="space-y-2">
                        {(proj.milestones ?? []).map((m) => {
                          const isDone = m.status === 'COMPLETED';
                          return (
                            <div
                              key={m.id}
                              className="flex items-center justify-between gap-3 p-3 rounded-xl border border-white/5 bg-white/[0.02]"
                            >
                              <div className="flex items-center gap-3 min-w-0">
                                <CheckCircle className={`w-4 h-4 shrink-0 ${isDone ? 'text-emerald-400' : 'text-slate-500'}`} />
                                <div className="min-w-0">
                                  <p className="text-xs font-semibold text-slate-200 truncate">
                                    {m.milestoneTemplate.title}
                                  </p>
                                  {m.milestoneTemplate.description && (
                                    <p className="text-[11px] text-slate-400 truncate">
                                      {m.milestoneTemplate.description}
                                    </p>
                                  )}
                                </div>
                              </div>
                              <Button
                                variant={isDone ? 'outline' : 'glow'}
                                size="sm"
                                isLoading={togglingId === m.id}
                                onClick={() => void handleToggleMilestone(m.id, isDone)}
                              >
                                {isDone ? 'Completed' : 'Mark Done'}
                              </Button>
                            </div>
                          );
                        })}
                      </div>
                    </Card>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>

      {archivedRoadmaps.length > 0 && (
        <section className="space-y-4 pt-6 border-t border-white/10">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold text-white flex items-center gap-2">
              <History className="w-4 h-4 text-indigo-400" />
              <span>Archived Role Roadmaps ({archivedRoadmaps.length})</span>
            </h3>
            <span className="text-xs text-slate-400">All prior role progress is preserved</span>
          </div>

          <div className="space-y-3">
            {archivedRoadmaps.map((archived) => {
              const expanded = expandedArchivedId === archived.id;
              return (
                <Card key={archived.id} hoverEffect={false} className="bg-[var(--surface-card)] border-white/5 p-4 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-bold text-white">{archived.roleName}</span>
                        <Badge variant={archived.status === 'READY' ? 'success' : 'default'}>
                          {archived.status}
                        </Badge>
                      </div>
                      <p className="text-xs text-slate-400 mt-0.5">
                        {archived.completedProjects}/{archived.projectCount} projects •{' '}
                        {archived.completedMilestones}/{archived.totalMilestones} milestones complete
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {archived.projects.length > 0 && (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setExpandedArchivedId(expanded ? null : archived.id)}
                          rightIcon={
                            expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />
                          }
                        >
                          {expanded ? 'Hide Projects' : 'View Archived'}
                        </Button>
                      )}
                      <Button
                        variant="outline"
                        size="sm"
                        isLoading={restoringRoleId === archived.roleId}
                        onClick={() => void handleRestoreArchivedRole(archived.roleId)}
                      >
                        Switch Back
                      </Button>
                    </div>
                  </div>

                  {expanded && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 pt-2 border-t border-white/5">
                      {archived.projects.map((p) => (
                        <Link
                          key={p.id}
                          href={`/dashboard/projects/${p.id}`}
                          className="rounded-xl border border-white/5 bg-white/[0.02] p-3 hover:border-indigo-400/30 transition block"
                        >
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-semibold text-white truncate">{p.title}</span>
                            <span className="text-indigo-300 font-mono shrink-0">
                              {p.completedMilestones}/{p.totalMilestones}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-400 mt-1">
                            {p.level} • {p.progressPct}% complete
                          </p>
                        </Link>
                      ))}
                    </div>
                  )}
                </Card>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}

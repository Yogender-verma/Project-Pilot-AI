'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowUpRight, Check, Clock, FolderGit2, Info, Search, TrendingUp } from 'lucide-react';
import { getRoadmap, startProject } from '@/app/actions/roadmapActions';
import { getTemplateImpactAction } from '@/app/actions/roleActions';
import { revalidatePilotData, usePilotData } from '@/hooks/usePilotData';
import { useAppStore } from '@/store/useAppStore';
import RecommendedProjectsSkeleton from '@/components/skeletons/RecommendedProjectsSkeleton';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardFooter } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { TiltWrapper } from '@/components/ui/TiltWrapper';
import Tooltip from '@/components/ui/Tooltip';

const LEVEL_DIFFICULTY_MAP: Record<string, string> = {
  EASY: 'Easy',
  MEDIUM: 'Medium',
  HARD: 'Hard',
};

export default function RecommendedProjectsPage({
  initialRoadmap,
}: {
  initialRoadmap?: Awaited<ReturnType<typeof getRoadmap>>;
} = {}) {
  const router = useRouter();
  const { selectedProjectId, selectProject } = useAppStore();
  const { data, loading, error, refetch } = usePilotData('roadmap', getRoadmap, {
    initialData: initialRoadmap,
  });
  const [searchQuery, setSearchQuery] = useState('');
  const [activeTab, setActiveTab] = useState<'All' | 'EASY' | 'MEDIUM' | 'HARD'>('All');
  const [statusFilter, setStatusFilter] = useState<'All' | 'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETED'>('All');
  const [sortBy, setSortBy] = useState<'rank' | 'impact' | 'hours'>('rank');
  const [startingId, setStartingId] = useState<string | null>(null);
  const [impactsByTemplate, setImpactsByTemplate] = useState<Record<string, number>>({});

  const projects = useMemo(() => data?.roadmap?.projects ?? [], [data?.roadmap?.projects]);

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
          const val = await getTemplateImpactAction(tid);
          return [tid, val] as const;
        } catch {
          return [tid, 0] as const;
        }
      }),
    ).then((pairs) => {
      if (!active) return;
      const map: Record<string, number> = {};
      for (const [k, v] of pairs) map[k] = v;
      setImpactsByTemplate(map);
    });
    return () => {
      active = false;
    };
  }, [projects]);

  if (loading) {
    return <RecommendedProjectsSkeleton />;
  }

  if (error) {
    return (
      <Card className="bg-[var(--surface-card)] p-6 border-[var(--card-border)]">
        <p className="text-sm font-semibold text-rose-300">{error}</p>
        <Button variant="outline" size="sm" className="mt-3" onClick={() => void refetch()}>
          Try again
        </Button>
      </Card>
    );
  }

  const filteredProjects = projects
    .filter((p) => {
      const q = searchQuery.toLowerCase();
      const matchesSearch =
        !q ||
        p.template.title.toLowerCase().includes(q) ||
        p.template.summary.toLowerCase().includes(q);
      const matchesTab = activeTab === 'All' || p.template.level === activeTab;
      const matchesStatus = statusFilter === 'All' || p.status === statusFilter;
      return matchesSearch && matchesTab && matchesStatus;
    })
    .sort((a, b) => {
      if (sortBy === 'impact') {
        const aImp = impactsByTemplate[a.template.id] ?? a.template.readinessImpact;
        const bImp = impactsByTemplate[b.template.id] ?? b.template.readinessImpact;
        return bImp - aImp;
      }
      if (sortBy === 'hours') return (a.template.estimatedHours ?? 0) - (b.template.estimatedHours ?? 0);
      return a.rank - b.rank;
    });

  const handleBuildProject = async (userProjectId: string) => {
    setStartingId(userProjectId);
    try {
      selectProject(userProjectId);
      await startProject({ userProjectId });
      revalidatePilotData('roadmap');
      revalidatePilotData(`project:${userProjectId}`);
      revalidatePilotData('dashboard-overview');
      router.push(`/dashboard/projects/${userProjectId}`);
    } finally {
      setStartingId(null);
    }
  };

  return (
    <div className="w-full space-y-6 sm:space-y-8 overflow-x-hidden">
      <div className="flex flex-col px-6 gap-4 sm:flex-row sm:items-start sm:justify-between md:flex-row min-w-0">
        <div className="py-6 min-w-0 sm:items-start">
          <h2 className="text-xl sm:text-2xl font-extrabold text-white flex items-start space-x-2 min-w-0">
            <FolderGit2 className="w-6 h-6 sm:w-5 sm:h-5 shrink-0 text-indigo-400" />
            <span>Recommended Project Blueprints</span>
          </h2>
          <p className="text-xs lg:pr-2 sm:text-sm text-slate-400 mt-1">
            Role-aligned projects selected from the database to close your skill gaps.
          </p>
        </div>

        <Badge variant="glow" className="w-fit self-center px-2 py-1 font-mono font-bold">
          ACTIVE TARGET: {projects.length} OPTIONS LOADED
        </Badge>
      </div>

      <div className="glass-panel p-4 sm:p-3 rounded-2xl flex flex-col lg:flex-row items-center justify-between gap-4 w-full min-w-0 bg-[var(--surface-card)]">
        <div className="relative w-full lg:w-72 lg:shrink-0">
          <label htmlFor="project-search" className="sr-only">Search projects</label>
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" aria-hidden="true" />
          <input
            id="project-search"
            type="search"
            placeholder="Search projects..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full min-w-0 bg-[var(--input-bg)] text-xs rounded-xl border border-[var(--input-border)] px-4 py-3 pl-11 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 text-slate-200 placeholder-slate-500"
          />
        </div>

        <div className="flex flex-wrap min-w-0 items-center gap-1.5 w-full lg:w-auto" role="group" aria-label="Filter projects by difficulty">
          {(['All', 'EASY', 'MEDIUM', 'HARD'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setActiveTab(tab)}
              aria-pressed={activeTab === tab}
              className={`min-h-10 px-4 sm:px-3 py-2.5 rounded-xl text-xs font-semibold border transition-all cursor-pointer ${
                activeTab === tab
                  ? 'bg-indigo-600/15 border-indigo-500/30 text-indigo-300'
                  : 'bg-transparent border-white/5 text-slate-400 hover:text-white hover:bg-white/2'
              }`}
            >
              {tab === 'All' ? 'All Levels' : LEVEL_DIFFICULTY_MAP[tab]}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-3 w-full lg:w-auto border-t lg:border-t-0 border-white/5 pt-3 lg:pt-0 justify-between">
          <div className="flex items-center space-x-2">
            <label htmlFor="project-status-filter" className="text-xs text-slate-500 font-mono uppercase tracking-wider shrink-0">
              Status:
            </label>
            <select
              id="project-status-filter"
              value={statusFilter}
              onChange={(e) =>
                setStatusFilter(e.target.value as 'All' | 'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETED')
              }
              className="text-xs font-semibold rounded-xl border px-3 py-2.5 cursor-pointer"
              style={{ backgroundColor: 'var(--surface-secondary)', borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
            >
              <option value="All">All</option>
              <option value="NOT_STARTED">Not Started</option>
              <option value="IN_PROGRESS">In Progress</option>
              <option value="COMPLETED">Completed</option>
            </select>
          </div>

          <div className="flex items-center space-x-2">
            <label htmlFor="project-sort" className="text-xs text-slate-500 font-mono uppercase tracking-wider shrink-0">Sort:</label>
            <select
              id="project-sort"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as 'rank' | 'impact' | 'hours')}
              className="text-xs font-semibold rounded-xl border px-3 py-2.5 cursor-pointer"
              style={{ backgroundColor: 'var(--surface-secondary)', borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
            >
              <option value="rank">Recommended Rank</option>
              <option value="impact">Readiness Impact</option>
              <option value="hours">Estimated Hours</option>
            </select>
          </div>
        </div>
      </div>

      <AnimatePresence mode="popLayout">
        {projects.length === 0 ? (
          <EmptyState
            title="No Projects Yet"
            description="Complete onboarding or generate your role roadmap to unlock personalized projects."
            icon={<FolderGit2 className="h-10 w-10 sm:h-12 sm:w-12" />}
            ctaLabel="Go to Roadmaps"
            ctaHref="/dashboard/roadmaps"
            secondaryLabel="Complete Onboarding"
            secondaryHref="/onboarding"
          />
        ) : filteredProjects.length === 0 ? (
          <EmptyState
            title="No matching projects found"
            description="Clear filters to see all available projects."
            icon={<Search className="h-10 w-10 sm:h-12 sm:w-12 text-slate-400" />}
            ctaLabel="Clear Filters"
            onClick={() => {
              setSearchQuery('');
              setActiveTab('All');
              setStatusFilter('All');
              setSortBy('rank');
            }}
          />
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-6 w-full min-w-0">
            {filteredProjects.map((project) => {
              const isSelected = selectedProjectId === project.id;
              const diffLabel = LEVEL_DIFFICULTY_MAP[project.template.level] ?? project.template.level;
              const readinessDelta =
                impactsByTemplate[project.template.id] ?? project.template.readinessImpact;
              const themeColor =
                project.template.level === 'EASY'
                  ? '#10b981'
                  : project.template.level === 'MEDIUM'
                    ? '#8b5cf6'
                    : '#ec4899';

              return (
                <motion.div
                  key={project.id}
                  layoutId={project.id}
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 10 }}
                >
                  <TiltWrapper className="h-full min-w-0">
                    <Card
                      hoverEffect={false}
                      className="relative flex flex-col min-w-0 justify-between overflow-hidden border bg-[var(--surface-card)] rounded-2xl h-full border-[var(--card-border)]"
                      style={{
                        backgroundImage: `radial-gradient(at 0% 64%, ${themeColor}12 0px, transparent 80%)`,
                      }}
                    >
                      <div className="space-y-4 min-w-0 w-full">
                        <div className="flex min-w-0 items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge variant={project.template.level === 'EASY' ? 'success' : project.template.level === 'MEDIUM' ? 'warning' : 'danger'}>
                              {diffLabel}
                            </Badge>
                            <Badge variant="default">{project.status.replace('_', ' ')}</Badge>
                          </div>
                          {project.template.estimatedHours && (
                            <div className="flex items-center space-x-1 font-mono text-[10px] font-bold text-slate-400 shrink-0">
                              <Clock className="h-3.5 w-3.5" />
                              <span>{project.template.estimatedHours}h</span>
                            </div>
                          )}
                        </div>

                        <div className="min-w-0">
                          <h3 className="text-lg font-bold text-white">{project.template.title}</h3>
                          <p className="mt-1 text-xs text-slate-400 line-clamp-2">{project.template.summary}</p>
                        </div>

                        <div className="rounded-xl border border-white/5 bg-white/2 p-2.5">
                          <div className="mb-2 flex items-center justify-between text-[10px] font-semibold">
                            <span className="text-indigo-300">Project progress</span>
                            <span className="text-white">{project.progressPct}%</span>
                          </div>
                          <div className="h-1.5 overflow-hidden rounded-full bg-white/5">
                            <div
                              className="h-full rounded-full transition-all"
                              style={{ width: `${project.progressPct}%`, backgroundColor: themeColor }}
                            />
                          </div>
                        </div>

                        <div className="flex min-w-0 items-center justify-between rounded-xl border border-white/5 bg-white/2 p-2.5 text-xs">
                          <span className="font-semibold text-slate-300 flex items-center gap-1.5">
                            <TrendingUp className="h-4 w-4 text-indigo-400" />
                            +{readinessDelta}% readiness
                          </span>
                          <Tooltip content="Estimated readiness score boost on completion.">
                            <Info className="h-3 w-3 cursor-help text-slate-500" />
                          </Tooltip>
                        </div>

                        {project.whyForYou && (
                          <p className="text-xs leading-relaxed text-slate-400 line-clamp-3">
                            {project.whyForYou}
                          </p>
                        )}
                      </div>

                      <CardFooter className="mt-6 border-t pt-2 w-full" style={{ borderColor: 'var(--border-subtle)' }}>
                        <Button
                          variant={isSelected ? 'glow' : 'outline'}
                          isLoading={startingId === project.id}
                          className="h-11 w-full text-xs font-bold rounded-xl"
                          onClick={() => void handleBuildProject(project.id)}
                          rightIcon={isSelected ? <Check className="h-4 w-4" /> : <ArrowUpRight className="h-4 w-4" />}
                        >
                          {project.status === 'NOT_STARTED' ? 'Start Blueprint' : 'Open Blueprint'}
                        </Button>
                      </CardFooter>
                    </Card>
                  </TiltWrapper>
                </motion.div>
              );
            })}
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}

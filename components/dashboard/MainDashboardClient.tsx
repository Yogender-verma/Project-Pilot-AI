'use client';

import React from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { motion } from 'framer-motion';
import {
  AlertTriangle,
  ArrowUpRight,
  Calendar,
  ChevronRight,
  Cpu,
  FileText,
  GitMerge,
  Info,
  Sparkles,
} from 'lucide-react';
import { getDashboardOverviewAction } from '@/app/actions/dashboardActions';
import { seedPilotDataCache, usePilotData, useSeedPilotCache } from '@/hooks/usePilotData';
import { useAppStore } from '@/store/useAppStore';
import { BarChartSkeleton, RadarChartSkeleton } from '@/components/charts/ChartSkeleton';
import { Badge } from '@/components/ui/Badge';
import { Github } from '@/components/ui/BrandIcons';
import { Button } from '@/components/ui/Button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/Card';
import { Progress } from '@/components/ui/Progress';
import { TiltWrapper } from '@/components/ui/TiltWrapper';
import Tooltip from '@/components/ui/Tooltip';

const SkillRadarChart = dynamic(
  () => import('@/components/charts/SkillRadarChart'),
  {
    ssr: false,
    loading: () => <RadarChartSkeleton />,
  },
);

const CommitBarChart = dynamic(
  () => import('@/components/charts/CommitBarChart'),
  {
    ssr: false,
    loading: () => <BarChartSkeleton />,
  },
);

export default function MainDashboardPage({
  initialOverview,
}: {
  initialOverview?: Awaited<ReturnType<typeof getDashboardOverviewAction>>;
} = {}) {
  const router = useRouter();
  const { user, selectProject } = useAppStore();

  useSeedPilotCache('user-shell', initialOverview?.shell);
  useSeedPilotCache('readiness', initialOverview?.assessment ?? undefined);
  useSeedPilotCache('heatmap', initialOverview?.heatmap);
  useSeedPilotCache('github-overview', initialOverview?.githubDetail);
  useSeedPilotCache('learning-path', initialOverview?.learningPath);

  const {
    data: overview,
    loading,
    error: loadError,
    refetch: refetchOverview,
  } = usePilotData('dashboard-overview', getDashboardOverviewAction, {
    initialData: initialOverview,
  });

  React.useEffect(() => {
    if (!overview) return;
    seedPilotDataCache('user-shell', overview.shell);
    if (overview.assessment) {
      seedPilotDataCache('readiness', overview.assessment);
    }
    seedPilotDataCache('heatmap', overview.heatmap);
    seedPilotDataCache('github-overview', overview.githubDetail);
    seedPilotDataCache('learning-path', overview.learningPath);
  }, [overview]);

  const shell = overview?.shell;
  const assessment = overview?.assessment;
  const roadmapData = overview ? { roadmap: overview.roadmap } : undefined;
  const heatmapData = overview?.heatmap;
  const githubDetail = overview?.githubDetail;
  const learningPath = overview?.learningPath;

  const readiness = React.useMemo(
    () =>
      assessment?.readiness ?? {
        total: 0,
        skillsScore: 0,
        projectsScore: 0,
        consistencyScore: 0,
      },
    [assessment?.readiness],
  );
  const missingSkills = React.useMemo(
    () => assessment?.gap?.missing ?? [],
    [assessment?.gap?.missing],
  );
  const weakSkills = assessment?.gap?.weak ?? [];
  const haveCount = assessment?.gap?.have?.length ?? 0;
  const totalRoleSkills = haveCount + missingSkills.length + weakSkills.length;

  const radarData = React.useMemo(
    () => [
      { subject: 'Overall', A: readiness.total, fullMark: 100 },
      { subject: 'Skills', A: readiness.skillsScore, fullMark: 100 },
      { subject: 'Projects', A: readiness.projectsScore, fullMark: 100 },
      { subject: 'Consistency', A: readiness.consistencyScore, fullMark: 100 },
      {
        subject: 'Core Match',
        A:
          totalRoleSkills > 0
            ? Math.round((haveCount / totalRoleSkills) * 100)
            : 0,
        fullMark: 100,
      },
    ],
    [readiness, haveCount, totalRoleSkills],
  );

  const commitData = React.useMemo(
    () =>
      (heatmapData?.days ?? []).slice(-14).map((d) => ({
        day: d.date.slice(5),
        commits: d.commits,
      })),
    [heatmapData],
  );

  const projects = roadmapData?.roadmap?.projects ?? [];
  const activeProject =
    projects.find((p) => p.status === 'IN_PROGRESS') ?? projects[0] ?? null;

  const highPriorityGaps = React.useMemo(
    () => [...missingSkills.filter((s) => s.isCore), ...missingSkills.filter((s) => !s.isCore)],
    [missingSkills],
  );

  if (loading) {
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

  if (loadError) {
    return (
      <Card className="bg-[var(--surface-card)] p-6 border-[var(--card-border)]">
        <div className="space-y-3">
          <p className="text-sm font-semibold text-rose-300">{loadError}</p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              void refetchOverview();
            }}
          >
            Try again
          </Button>
        </div>
      </Card>
    );
  }

  const displayName = shell?.fullName || user?.name || 'Developer';
  const noValidDreamRole = Boolean(overview?.noValidDreamRole || (overview && !overview.assessment));
  const roleName = noValidDreamRole
    ? 'No valid dream role'
    : assessment?.roleName || shell?.targetRoleName || shell?.dreamRole || 'Not selected yet';
  const resumeStatusLabel = shell?.resumeStatus || 'NOT_UPLOADED';
  const githubReposCount = (githubDetail?.repos ?? []).length;
  const totalCommits = (heatmapData?.days ?? []).reduce((sum, d) => sum + d.commits, 0);

  return (
    <div className="w-full min-w-0 space-y-6 sm:space-y-8 lg:px-0 overflow-x-hidden">
      {/* Welcome Banner */}
      <motion.div
        initial={{ opacity: 0, y: 15 }}
        animate={{ opacity: 1, y: 0 }}
        className="glass-panel rounded-3xl border-indigo-500/25 flex flex-col md:flex-row px-6 sm:px-4 items-start md:items-center justify-between gap-6"
        style={{ backgroundColor: 'var(--surface-card)' }}
      >
        <div className="space-y-2 py-6 sm:px-6 overflow-x-hidden">
          <div className="flex items-center space-x-2 text-indigo-400">
            <Sparkles className="w-4 h-4 animate-spin" style={{ animationDuration: '3s' }} />
            <span className="text-xs font-bold uppercase tracking-wider font-mono">
              Welcome back to Pilot Terminal
            </span>
          </div>
          <h2 className="text-2xl sm:text-3xl font-extrabold" style={{ color: 'var(--text-primary)' }}>
            Hello, {displayName}
          </h2>
          <p className="text-xs sm:text-sm max-w-xl leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
            Target role:{' '}
            <span className="text-indigo-400 font-bold">{roleName}</span>.{' '}
            {projects.length > 0
              ? 'Complete milestones and close your remaining skill gaps.'
              : 'Complete onboarding or generate your role roadmap to begin.'}
          </p>
        </div>

        <Button
          variant="glow"
          className="shrink-0 w-full md:w-auto h-12 px-5"
          rightIcon={<ArrowUpRight className="w-4.5 h-4.5" />}
          onClick={() => router.push(shell?.onboardingCompleted ? '/dashboard/projects' : '/onboarding')}
        >
          {shell?.onboardingCompleted ? 'View Blueprints' : 'Finish Onboarding'}
        </Button>
      </motion.div>

      {noValidDreamRole && (
        <div
          role="status"
          className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-200 flex flex-wrap items-center justify-between gap-3"
        >
          <div className="flex items-start gap-2.5 min-w-0">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <span>
              No valid dream role selected. Your saved dream role is missing or no longer active — please choose your dream role again to calculate readiness and skill gaps.
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button variant="outline" size="sm" onClick={() => router.push('/dashboard/career')}>
              Choose Dream Role
            </Button>
            <Button variant="ghost" size="sm" onClick={() => router.push('/dashboard/settings')}>
              Open Settings
            </Button>
          </div>
        </div>
      )}

      {/* Main Core Widgets Grid */}
      <div className="grid grid-cols-1 gap-5 sm:gap-6 lg:grid-cols-3 lg:gap-8">
        {/* WIDGET 1: CAREER READINESS RADAR */}
        <Card
          hoverEffect
          glowColor="#6366f1"
          className="w-full min-w-0 bg-[var(--surface-card)] lg:col-span-2 flex flex-col justify-between"
        >
          <CardHeader className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-white/5">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <CardTitle className="text-base font-bold">
                  Career Readiness Breakdown
                </CardTitle>
                <Tooltip content="Weighted readiness computed from role skills, project progress, and activity consistency.">
                  <Info className="h-4 w-4 cursor-help text-slate-400 hover:text-indigo-400 transition-colors" />
                </Tooltip>
              </div>
              <CardDescription className="text-xs">
                Live breakdown for {roleName}.
              </CardDescription>
            </div>

            <div className="flex flex-wrap gap-2 items-center shrink-0">
              <Badge variant="glow">Score: {readiness.total}%</Badge>
              <Badge variant="default">Streak: {assessment?.currentStreak ?? 0}d</Badge>
            </div>
          </CardHeader>
          <CardContent className="w-full min-w-0 h-[300px] sm:h-[320px] flex items-center justify-center p-2 sm:p-4 overflow-x-hidden">
            <SkillRadarChart data={radarData} userName={displayName} />
          </CardContent>
          <CardFooter className="pt-2 flex items-center justify-between text-xs text-slate-400">
            <span>
              Skills: {readiness.skillsScore}% • Projects: {readiness.projectsScore}% • Consistency: {readiness.consistencyScore}%
            </span>
            <Link href="/dashboard/career" className="text-indigo-400 font-semibold hover:underline flex items-center">
              Detailed breakdown <ChevronRight className="w-3.5 h-3.5 ml-0.5" />
            </Link>
          </CardFooter>
        </Card>

        {/* WIDGET 2: RESUME & GITHUB SUMMARY */}
        <div className="flex flex-col space-y-6">
          <Card hoverEffect className="bg-[var(--surface-card)]">
            <CardContent className="pt-6">
              <div className="flex items-center justify-between mb-4">
                <div className="flex items-center space-x-2 text-indigo-300">
                  <FileText className="w-4 h-4" />
                  <span className="text-xs font-semibold uppercase tracking-wider">
                    Skill Coverage
                  </span>
                </div>
                <Badge variant={resumeStatusLabel === 'READY' ? 'success' : 'default'}>
                  Resume: {resumeStatusLabel}
                </Badge>
              </div>
              <div className="flex items-baseline space-x-2">
                <span className="text-4xl font-extrabold" style={{ color: 'var(--text-primary)' }}>
                  {readiness.skillsScore}%
                </span>
                <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  Role Match
                </span>
              </div>
              <Progress value={readiness.skillsScore} className="h-1.5 mt-4" />
              <p className="text-[11px] mt-3" style={{ color: 'var(--text-muted)' }}>
                {haveCount} matched skills • {missingSkills.length} missing • {weakSkills.length} weak
              </p>
            </CardContent>
          </Card>

          <Card hoverEffect className="bg-[var(--surface-card)]">
            <CardContent className="pt-6">
              <div className="flex items-center justify-between mb-4">
                <div className="flex items-center space-x-2 text-purple-300">
                  <Github className="w-4 h-4" />
                  <span className="text-xs font-semibold uppercase tracking-wider">
                    GitHub Sync
                  </span>
                </div>
                <Badge variant={githubDetail?.connected ? 'glow' : 'default'}>
                  {githubDetail?.connected ? 'Connected' : 'Not Connected'}
                </Badge>
              </div>
              <div className="flex items-baseline space-x-2">
                <span className="text-4xl font-extrabold" style={{ color: 'var(--text-primary)' }}>
                  {readiness.consistencyScore}%
                </span>
                <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  Consistency Score
                </span>
              </div>
              <Progress
                value={readiness.consistencyScore}
                barClassName="bg-gradient-to-r from-purple-500 to-pink-500"
                className="h-1.5 mt-4"
              />
              <p className="text-[11px] mt-3" style={{ color: 'var(--text-muted)' }}>
                {githubDetail?.connected
                  ? `${githubReposCount} cached repos • ${totalCommits} commits in window`
                  : 'Optional: connect GitHub in Settings or Onboarding.'}
              </p>
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Recommended Project & Gaps Row */}
      <div className="grid grid-cols-1 gap-5 sm:gap-6 lg:grid-cols-3 lg:gap-8">
        <TiltWrapper className="lg:col-span-2">
          <Card
            hoverEffect={false}
            className="relative border bg-[var(--surface-card)] rounded-2xl h-full flex flex-col justify-between transition-all duration-300 border-indigo-500/20 hover:border-indigo-500/40"
          >
            {activeProject ? (
              <>
                <CardHeader className="pb-3 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div>
                    <div className="flex items-center space-x-2 text-indigo-400 mb-1">
                      <Cpu className="w-4 h-4" />
                      <span className="text-[10px] font-bold uppercase tracking-wider font-mono">
                        Active Roadmap Blueprint ({activeProject.template.level})
                      </span>
                    </div>
                    <CardTitle className="text-lg font-bold">{activeProject.template.title}</CardTitle>
                    <CardDescription className="text-xs">{activeProject.template.summary}</CardDescription>
                  </div>
                  <Badge variant="glow" className="self-start shrink-0">
                    Impact: +{activeProject.template.readinessImpact} pts
                  </Badge>
                </CardHeader>
                <CardContent className="text-xs sm:text-sm space-y-4 pt-1 flex-1" style={{ color: 'var(--text-secondary)' }}>
                  <div className="space-y-1.5">
                    <div className="flex justify-between text-xs">
                      <span>Milestone Progress</span>
                      <span className="font-bold text-white">{activeProject.progressPct}%</span>
                    </div>
                    <Progress value={activeProject.progressPct} className="h-1.5" />
                  </div>
                  {activeProject.whyForYou && (
                    <div className="p-3.5 bg-indigo-500/5 rounded-xl border border-indigo-500/10 text-xs flex items-start space-x-2">
                      <Sparkles className="w-4.5 h-4.5 text-indigo-400 shrink-0 mt-0.5" />
                      <div>
                        <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                          Why this project:
                        </span>{' '}
                        {activeProject.whyForYou}
                      </div>
                    </div>
                  )}
                </CardContent>
                <CardFooter className="pt-2 border-t border-white/5">
                  <Button
                    variant="glow"
                    className="w-full sm:px-2 text-xs h-11"
                    rightIcon={<ChevronRight className="w-4 h-4" />}
                    onClick={() => {
                      selectProject(activeProject.id);
                      router.push(`/dashboard/projects/${activeProject.id}`);
                    }}
                  >
                    Open Project &amp; Milestones
                  </Button>
                </CardFooter>
              </>
            ) : (
              <CardContent className="py-10 text-center space-y-3">
                <p className="text-sm font-semibold text-white">No roadmap projects generated yet</p>
                <p className="text-xs text-slate-400">
                  Complete onboarding or generate your roadmap to get personalized projects.
                </p>
                <Button variant="glow" size="sm" onClick={() => router.push('/dashboard/roadmaps')}>
                  Open Roadmaps
                </Button>
              </CardContent>
            )}
          </Card>
        </TiltWrapper>

        {/* Priority Gaps Card */}
        <Card hoverEffect className="bg-[var(--surface-card)] flex flex-col justify-between">
          <CardHeader className="pb-3">
            <div className="flex items-center space-x-2 text-rose-400 mb-1">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span className="text-[10px] font-bold uppercase tracking-wider font-mono">
                Detected Skill Gaps
              </span>
            </div>
            <CardTitle className="text-base font-bold">Priority Gaps</CardTitle>
            <CardDescription className="text-xs">
              Top missing skills for {roleName}.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 flex-1 pt-1">
            {highPriorityGaps.length === 0 ? (
              <p className="text-xs text-slate-500 italic">
                {assessment ? 'No missing skills detected for this role.' : 'Select a role to view skill gaps.'}
              </p>
            ) : (
              highPriorityGaps.slice(0, 4).map((gap) => (
                <div
                  key={gap.skillId}
                  className="p-2.5 bg-white/2 rounded-xl border border-white/5 flex items-center justify-between text-xs"
                >
                  <div className="space-y-0.5 truncate pr-2">
                    <h4 className="font-bold text-slate-200 truncate">{gap.name}</h4>
                    <p className="text-[10px] text-slate-400">Weight {gap.weight}</p>
                  </div>
                  <Badge
                    variant="glow"
                    className={
                      gap.isCore
                        ? 'shrink-0 bg-rose-500/10 border-rose-500/20 text-rose-300'
                        : 'shrink-0 bg-amber-500/10 border-amber-500/20 text-amber-300'
                    }
                  >
                    {gap.isCore ? 'Core Gap' : 'Recommended'}
                  </Badge>
                </div>
              ))
            )}
          </CardContent>
          <CardFooter className="pt-2">
            <Button variant="outline" className="w-full text-xs h-11" onClick={() => router.push('/dashboard/career')}>
              View All Skill Gaps
            </Button>
          </CardFooter>
        </Card>
      </div>

      {/* Commit Activity & Learning Path Row */}
      <div className="grid grid-cols-1 gap-5 sm:gap-6 lg:grid-cols-3 lg:gap-8">
        <Card hoverEffect className="w-full min-w-0 bg-[var(--surface-card)] lg:col-span-2 flex flex-col justify-between">
          <CardHeader className="pb-2">
            <div className="flex items-center space-x-2 text-indigo-400 mb-1">
              <GitMerge className="w-4 h-4 shrink-0" />
              <span className="text-[10px] font-bold uppercase tracking-wider font-mono">
                Activity Heatmap
              </span>
            </div>
            <CardTitle className="text-base font-bold">Recent Daily Commits</CardTitle>
            <CardDescription className="text-xs">
              Tracked in ActivityDay across linked pushes.
            </CardDescription>
          </CardHeader>
          <CardContent className="w-full min-w-0 h-[200px] pt-4">
            {commitData.length > 0 ? (
              <CommitBarChart data={commitData} />
            ) : (
              <div className="flex h-full items-center justify-center text-xs text-slate-500">
                No commit activity recorded yet.
              </div>
            )}
          </CardContent>
          <CardFooter className="pt-2 flex items-center justify-between text-xs" style={{ color: 'var(--text-muted)' }}>
            <span>Total commits: {totalCommits}</span>
            <Link href="/dashboard/github" className="text-indigo-400 font-semibold hover:underline flex items-center">
              GitHub analytics <ChevronRight className="w-3.5 h-3.5 ml-0.5" />
            </Link>
          </CardFooter>
        </Card>

        <Card hoverEffect className="bg-[var(--surface-card)] flex flex-col justify-between">
          <CardHeader className="pb-3">
            <div className="flex items-center space-x-2 text-indigo-300 mb-1">
              <Calendar className="w-4.5 h-4.5" />
              <span className="text-[10px] font-bold uppercase tracking-wider font-mono">
                Learning Path
              </span>
            </div>
            <CardTitle className="text-base font-bold">Next Skills to Learn</CardTitle>
            <CardDescription className="text-xs">
              Curated resources for your top missing skills ({shell?.weeklyHours ?? 0} hrs/wk target).
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 flex-1 pt-1 text-xs">
            {(learningPath?.items ?? []).length === 0 ? (
              <p className="text-slate-500">No missing skills queued for learning.</p>
            ) : (
              (learningPath?.items ?? []).slice(0, 4).map((item) => (
                <div key={item.skillId} className="rounded-xl border border-white/5 bg-white/[0.02] p-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-slate-200">{item.name}</span>
                    <Badge variant="default" className="text-[10px]">{item.gapStatus}</Badge>
                  </div>
                  <p className="text-[11px] text-slate-400 mt-1">
                    {item.videos?.[0] ? item.videos[0].title : item.statusMessage || 'no videos yet'}
                  </p>
                </div>
              ))
            )}
          </CardContent>
          <CardFooter className="pt-2">
            <Button variant="outline" className="w-full text-xs h-11" onClick={() => router.push('/dashboard/roadmaps')}>
              Open Project Roadmap
            </Button>
          </CardFooter>
        </Card>
      </div>
    </div>
  );
}

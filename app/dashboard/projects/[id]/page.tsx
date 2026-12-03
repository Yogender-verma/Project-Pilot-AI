'use client';

import React, { useState, useEffect, useRef } from 'react';
import dynamic from 'next/dynamic';
import { useRouter, useParams } from 'next/navigation';
import Link from 'next/link';
import { motion, AnimatePresence } from 'framer-motion';
import {
  ArrowLeft,
  BookOpen,
  Check,
  CheckCircle,
  CheckSquare,
  Clock,
  Copy,
  ExternalLink,
  FileText,
  GitBranch,
  GitCommit,
  Info,
  Layers,
  Link2,
  Play,
  RefreshCw,
  Sparkles,
  TrendingUp,
  Unlink,
} from 'lucide-react';
import { toast } from 'sonner';
import { copyTextToClipboard } from '@/lib/clipboard';
import {
  getProjectMissingSkillsAction,
  getProjectTheoryAction,
  getUserProjectDetailsAction,
  setMilestone,
  startProject,
} from '@/app/actions/roadmapActions';
import {
  confirmSuggestedMilestoneAction,
  dismissSuggestedMilestoneAction,
  linkGithubRepoToProject,
  syncGithubReposAction,
  unlinkGithubRepoFromProjectAction,
} from '@/app/actions/githubActions';
import { revalidatePilotData, usePilotData } from '@/hooks/usePilotData';
import { useAppStore } from '@/store/useAppStore';
import type {
  ProjectMilestoneEvidence,
  ProjectMissingSkillItem,
  ProjectTheoryData,
} from '@/lib/projects/types';
import { Card, CardContent } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Progress } from '@/components/ui/Progress';
import { Button } from '@/components/ui/Button';
import { Github } from '@/components/ui/BrandIcons';

type ProjectTabId = 'Resources' | 'Milestones' | 'Missing Skills';

const ProjectResourcesTab = dynamic(
  () => import('@/components/projects/ProjectResourcesTab'),
  { ssr: false },
);

const ProjectMissingSkillsTab = dynamic(
  () => import('@/components/projects/ProjectMissingSkillsTab'),
  { ssr: false },
);

function CopyCommitButton({ commitMessage }: { commitMessage: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await copyTextToClipboard(commitMessage);
      setCopied(true);
      toast.success('Copied commit message');
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error('Unable to copy commit message');
    }
  };

  return (
    <button
      type="button"
      onClick={() => void handleCopy()}
      aria-label={`Copy commit message ${commitMessage}`}
      className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] font-semibold text-slate-200 hover:bg-white/10 transition-colors shrink-0 cursor-pointer"
    >
      {copied ? (
        <>
          <Check className="w-3.5 h-3.5 text-emerald-400" />
          <span className="text-emerald-300">Copied</span>
        </>
      ) : (
        <>
          <Copy className="w-3.5 h-3.5 text-slate-400" />
          <span>Copy</span>
        </>
      )}
    </button>
  );
}

export default function ProjectDetailsPage() {
  const router = useRouter();
  const params = useParams();
  const projectId = params.id as string;
  const { selectProject } = useAppStore();

  const { data, loading, error, refetch } = usePilotData(
    projectId ? `project:${projectId}` : null,
    () => getUserProjectDetailsAction(projectId),
  );

  // Default to Milestones so Theory and Missing Skills load strictly on tab open.
  const [activeTab, setActiveTab] = useState<ProjectTabId>('Milestones');
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [startingProject, setStartingProject] = useState(false);
  const [repoInput, setRepoInput] = useState('');
  const [linkingRepo, setLinkingRepo] = useState(false);
  const [syncingCommits, setSyncingCommits] = useState(false);
  const [repoError, setRepoError] = useState<string | null>(null);
  const [liveScore, setLiveScore] = useState<number | null>(null);
  const [liveStreak, setLiveStreak] = useState<number | null>(null);
  const previousStatusRef = useRef<string | null>(null);

  // Lazy Resources -> Theory tab state
  const [theoryLoaded, setTheoryLoaded] = useState(false);
  const [theoryLoading, setTheoryLoading] = useState(false);
  const [theoryError, setTheoryError] = useState<string | null>(null);
  const [theoryData, setTheoryData] = useState<{
    guide: string;
    whyForYou: string | null;
    theory: ProjectTheoryData | null;
  } | null>(null);
  const [expandedTheorySteps, setExpandedTheorySteps] = useState<Record<number, boolean>>({
    1: true,
  });

  // Lazy Missing Skills tab state
  const [missingLoaded, setMissingLoaded] = useState(false);
  const [missingLoading, setMissingLoading] = useState(false);
  const [missingError, setMissingError] = useState<string | null>(null);
  const [missingData, setMissingData] = useState<{
    totalProjectSkills: number;
    missingSkills: ProjectMissingSkillItem[];
  } | null>(null);
  const [expandedSkillIds, setExpandedSkillIds] = useState<Record<string, boolean>>({});

  const project = data?.success ? data.project : null;

  useEffect(() => {
    if (project?.id) {
      selectProject(project.id);
      if (project.repoFullName && !repoInput) {
        setRepoInput(project.repoFullName);
      }
    }
  }, [project?.id, project?.repoFullName, repoInput, selectProject]);

  useEffect(() => {
    if (!project) return;
    const previousStatus = previousStatusRef.current;
    if (previousStatus && previousStatus !== 'COMPLETED' && project.status === 'COMPLETED') {
      void import('canvas-confetti')
        .then((mod) => mod.default({ particleCount: 150, spread: 90, origin: { y: 0.6 } }))
        .catch(() => { });
    }
    previousStatusRef.current = project.status;
  }, [project]);

  const loadTheoryTab = async (force = false) => {
    if (!projectId || (theoryLoaded && !force)) return;
    setTheoryLoading(true);
    setTheoryError(null);
    try {
      const res = await getProjectTheoryAction(projectId);
      if (!res.success) {
        setTheoryError(res.error);
      } else {
        setTheoryData({
          guide: res.guide,
          whyForYou: res.whyForYou,
          theory: res.theory,
        });
        setTheoryLoaded(true);
      }
    } catch {
      setTheoryError('Failed to load project theory.');
    } finally {
      setTheoryLoading(false);
    }
  };

  const loadMissingSkillsTab = async (force = false) => {
    if (!projectId || (missingLoaded && !force)) return;
    setMissingLoading(true);
    setMissingError(null);
    try {
      const res = await getProjectMissingSkillsAction(projectId);
      if (!res.success) {
        setMissingError(res.error);
      } else {
        setMissingData({
          totalProjectSkills: res.totalProjectSkills,
          missingSkills: res.missingSkills,
        });
        setMissingLoaded(true);
      }
    } catch {
      setMissingError('Failed to load missing skills.');
    } finally {
      setMissingLoading(false);
    }
  };

  const handleTabChange = (nextTab: ProjectTabId) => {
    setActiveTab(nextTab);
    if (nextTab === 'Resources') {
      void loadTheoryTab();
    } else if (nextTab === 'Missing Skills') {
      void loadMissingSkillsTab();
    }
  };

  if (loading) {
    return (
      <div className="mx-auto flex min-h-[50vh] items-center justify-center text-sm text-slate-400">
        Loading project blueprint...
      </div>
    );
  }

  if (error || !project) {
    return (
      <div className="mx-auto flex min-h-[60vh] max-w-xl flex-col items-center justify-center text-center">
        <div className="mb-4 rounded-2xl border border-white/10 bg-white/5 p-4">
          <FileText className="h-7 w-7 text-slate-400" />
        </div>
        <h2 className="text-xl font-bold text-white">Project unavailable</h2>
        <p className="mt-2 text-sm text-slate-400">
          {error || (data && !data.success ? data.error : 'This project could not be found.')}
        </p>
        <div className="mt-6 flex gap-2">
          <Button variant="outline" onClick={() => void refetch()}>
            Retry
          </Button>
          <Button onClick={() => router.push('/dashboard/projects')}>
            Return to projects
          </Button>
        </div>
      </div>
    );
  }

  const milestones = Array.isArray(project?.milestones) ? project.milestones : [];
  const completedSteps = milestones.filter((m) => m.status === 'COMPLETED').length;
  const totalSteps = milestones.length || 5;
  const roadmapProgress = project.progressPct;
  const readinessScoreDisplay = liveScore ?? project.readinessTotal;
  const streakDisplay = liveStreak ?? project.currentStreak;

  const refreshAfterMutation = async (assessment?: {
    readiness?: { total: number };
    currentStreak?: number;
  }) => {
    if (assessment?.readiness) {
      setLiveScore(assessment.readiness.total);
    }
    if (typeof assessment?.currentStreak === 'number') {
      setLiveStreak(assessment.currentStreak);
    }
    revalidatePilotData(`project:${project.id}`);
    revalidatePilotData('roadmap');
    revalidatePilotData('readiness');
    revalidatePilotData('user-shell');
    revalidatePilotData('dashboard-overview');
    await refetch();
  };

  const handleStartProject = async () => {
    setStartingProject(true);
    try {
      await startProject({ userProjectId: project.id });
      await refreshAfterMutation();
    } finally {
      setStartingProject(false);
    }
  };

  const handleToggleMilestone = async (milestoneId: string, currentlyCompleted: boolean) => {
    setTogglingId(milestoneId);
    try {
      const res = await setMilestone({ userMilestoneId: milestoneId, completed: !currentlyCompleted });
      if (res.success && 'assessment' in res) {
        await refreshAfterMutation(res.assessment);
      } else {
        await refreshAfterMutation();
      }
    } finally {
      setTogglingId(null);
    }
  };

  const handleConfirmSuggested = async (milestoneId: string) => {
    setTogglingId(milestoneId);
    try {
      const res = await confirmSuggestedMilestoneAction({ userMilestoneId: milestoneId });
      if (res.success && 'assessment' in res) {
        await refreshAfterMutation(res.assessment);
      } else {
        await refreshAfterMutation();
      }
    } finally {
      setTogglingId(null);
    }
  };

  const handleDismissSuggested = async (milestoneId: string) => {
    setTogglingId(milestoneId);
    try {
      await dismissSuggestedMilestoneAction({ userMilestoneId: milestoneId });
      await refreshAfterMutation();
    } finally {
      setTogglingId(null);
    }
  };

  const handleLinkRepo = async (e: React.FormEvent) => {
    e.preventDefault();
    setRepoError(null);
    setLinkingRepo(true);
    try {
      const res = await linkGithubRepoToProject({
        userProjectId: project.id,
        repoFullName: repoInput.trim(),
      });
      if (!res.success) {
        setRepoError(res.error);
      } else {
        toast.success(`Linked ${repoInput.trim()}`);
        await refreshAfterMutation();
      }
    } finally {
      setLinkingRepo(false);
    }
  };

  const handleUnlinkRepo = async () => {
    setLinkingRepo(true);
    try {
      await unlinkGithubRepoFromProjectAction({ userProjectId: project.id });
      setRepoInput('');
      await refreshAfterMutation();
    } finally {
      setLinkingRepo(false);
    }
  };

  const handleSyncCommits = async () => {
    setSyncingCommits(true);
    try {
      const res = await syncGithubReposAction();
      toast.success(
        `Synced ${res.newCommits} commit${res.newCommits === 1 ? '' : 's'} (${res.milestonesDetected} milestone update${res.milestonesDetected === 1 ? '' : 's'})`,
      );
      await refreshAfterMutation();
    } catch {
      toast.error('Failed to sync commits from GitHub');
    } finally {
      setSyncingCommits(false);
    }
  };

  const toggleTheoryStep = (stepNumber: number) => {
    setExpandedTheorySteps((prev) => ({
      ...prev,
      [stepNumber]: !prev[stepNumber],
    }));
  };

  const toggleMissingSkill = (skillId: string) => {
    setExpandedSkillIds((prev) => ({
      ...prev,
      [skillId]: !prev[skillId],
    }));
  };

  const tabs: Array<{ id: ProjectTabId; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'Resources', label: 'Resources', icon: BookOpen },
    { id: 'Milestones', label: 'Milestones', icon: CheckSquare },
    { id: 'Missing Skills', label: 'Missing Skills', icon: Layers },
  ];

  return (
    <div className="max-w-6xl mx-auto space-y-6 pb-20 animate-fade-in">
      <div className="flex items-center justify-between">
        <button
          onClick={() => router.push('/dashboard/projects')}
          className="inline-flex items-center space-x-2 text-xs font-semibold text-slate-400 hover:text-white transition-colors group cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4 group-hover:-translate-x-1 transition-transform" />
          <span>Back to Projects</span>
        </button>
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-300">
          {project.role && <Badge variant="default">{project.role.name}</Badge>}
          <Badge variant="glow">{project.template.level}</Badge>
        </div>
      </div>

      {/* Header card */}
      <div className="flex flex-col md:flex-row justify-between items-start gap-6 bg-[var(--surface-card)] p-6 sm:p-8 rounded-3xl border border-[var(--card-border)] shadow-2xl">
          <div className="space-y-4 min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center px-3 py-1 rounded-full bg-indigo-500/10 text-indigo-300 text-xs font-bold border border-indigo-500/20">
                <TrendingUp className="w-3.5 h-3.5 mr-1.5" />
                +{project.template.readinessImpact}% Readiness Impact
              </span>
              <span className="text-xs text-slate-400 font-semibold flex items-center">
                <Clock className="w-3.5 h-3.5 mr-1" />
                {project.template.estimatedHours ?? 'Flexible'}h
              </span>
              <Badge variant={project.status === 'COMPLETED' ? 'success' : 'default'}>
                {project.status.replace('_', ' ')}
              </Badge>
            </div>

            <h1 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
              {project.template.title}
            </h1>

            <p className="text-sm text-slate-400 max-w-2xl leading-relaxed">
              {project.template.summary}
            </p>

            {project.whyForYou && (
              <div className="p-3.5 bg-indigo-500/5 rounded-2xl border border-indigo-500/15 flex items-start gap-2.5 max-w-2xl">
                <Sparkles className="w-4 h-4 text-indigo-400 shrink-0 mt-0.5" />
                <p className="text-xs text-slate-300 leading-relaxed">{project.whyForYou}</p>
              </div>
            )}

            <div className="flex flex-wrap gap-1.5 pt-1">
              {(project.template?.skills ?? []).map((skill) => (
                <span
                  key={skill.id}
                  className="px-2.5 py-0.5 bg-white/2 border border-white/5 text-xs rounded-md text-slate-300 font-mono"
                >
                  {skill.name}
                </span>
              ))}
            </div>
          </div>

          <div className="flex flex-col items-stretch gap-3 w-full md:w-64 shrink-0 border-t md:border-t-0 border-white/5 pt-4 md:pt-0">
            <div className="rounded-2xl border border-white/5 bg-white/2 p-4 space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-slate-400 font-semibold">Readiness Score</span>
                <span className="text-indigo-300 font-extrabold">{readinessScoreDisplay}%</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400 font-semibold">Project Progress</span>
                <span className="text-emerald-400 font-extrabold">{project.progressPct}%</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400 font-semibold">Current Streak</span>
                <span className="text-white font-bold">{streakDisplay}d</span>
              </div>
            </div>

            {project.status === 'NOT_STARTED' && (
              <Button
                variant="premium"
                isLoading={startingProject}
                className="w-full text-xs h-11"
                leftIcon={<Play className="w-4 h-4" />}
                onClick={() => void handleStartProject()}
              >
                Start Project
              </Button>
            )}
            <Link href="/dashboard/mentor" className="w-full">
              <Button variant="glow" className="w-full text-xs h-11" leftIcon={<Sparkles className="w-4 h-4" />}>
                Discuss with AI Mentor
              </Button>
            </Link>
          </div>
        </div>

      {/* Repo link banner / status */}
      <Card hoverEffect={false} className="bg-[var(--surface-card)] border-[var(--card-border)]">
            <CardContent className="p-4 sm:p-5">
              {project.repoFullName ? (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 text-xs text-emerald-300 font-mono">
                    <GitBranch className="w-4 h-4 shrink-0" />
                    <span>Linked repository:</span>
                    <a
                      href={`https://github.com/${project.repoFullName}`}
                      target="_blank"
                      rel="noreferrer"
                      className="underline hover:text-white inline-flex items-center gap-1"
                    >
                      {project.repoFullName}
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                  <div className="flex items-center gap-2">
                    {project.hasGithub && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        isLoading={syncingCommits}
                        leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
                        onClick={() => void handleSyncCommits()}
                      >
                        Sync commits
                      </Button>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      isLoading={linkingRepo}
                      leftIcon={<Unlink className="w-3.5 h-3.5" />}
                      onClick={() => void handleUnlinkRepo()}
                    >
                      Unlink
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs text-amber-200">
                      <Github className="w-4 h-4 shrink-0" />
                      <span className="font-semibold">
                        Link a repo to this project to get milestone suggestions
                      </span>
                    </div>
                    {!project.hasGithub && (
                      <a
                        href={`/api/github/connect?next=${encodeURIComponent(`/dashboard/projects/${project.id}`)}`}
                        className="inline-flex items-center rounded-xl border border-amber-400/40 bg-amber-500/20 px-3 py-1.5 text-xs font-bold text-amber-100 hover:bg-amber-500/30 w-fit"
                      >
                        Connect GitHub
                      </a>
                    )}
                  </div>

                  {project.hasGithub ? (
                    <form onSubmit={handleLinkRepo} className="flex flex-col sm:flex-row gap-2">
                      <input
                        value={repoInput}
                        onChange={(e) => setRepoInput(e.target.value)}
                        placeholder="owner/repository"
                        list="connected-repos-list"
                        aria-label="Repository name"
                      className="flex-1 rounded-xl border border-[var(--input-border)] bg-[var(--input-bg)] px-3 py-2 text-xs font-mono text-white placeholder:text-slate-500"
                      />
                      <datalist id="connected-repos-list">
                        {(project.connectedRepos ?? []).map((repo) => (
                          <option key={repo} value={repo} />
                        ))}
                      </datalist>
                      <Button
                        type="submit"
                        size="sm"
                        variant="premium"
                        isLoading={linkingRepo}
                        leftIcon={<Link2 className="w-3.5 h-3.5" />}
                      >
                        Link Repo
                      </Button>
                    </form>
                  ) : (
                    <p className="text-[11px] text-slate-400">
                      Manual milestones still work without GitHub.
                    </p>
                  )}
                  {repoError && <p className="text-xs text-rose-400">{repoError}</p>}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Tabs: Resources | Milestones | Missing Skills */}
          <div className="border-b border-white/5 flex flex-wrap gap-1" role="tablist">
            {tabs.map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => handleTabChange(tab.id)}
                  className={`flex items-center space-x-2 px-5 py-3.5 border-b-2 text-xs sm:text-sm font-semibold transition-all cursor-pointer ${isActive
                    ? 'border-indigo-500 text-indigo-300 bg-indigo-500/5'
                    : 'border-transparent text-slate-400 hover:text-slate-200 hover:bg-white/2'
                    }`}
                >
                  <Icon className="w-4.5 h-4.5 shrink-0" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          <div className="min-h-96 min-w-0">
            <AnimatePresence mode="wait">
              {activeTab === 'Resources' && (
                <ProjectResourcesTab
                  theoryLoading={theoryLoading}
                  theoryError={theoryError}
                  theoryData={theoryData}
                  primaryVideo={project.youtubeLinks?.[0] ?? null}
                  fallbackGuide={project.template.guide}
                  expandedTheorySteps={expandedTheorySteps}
                  onToggleTheoryStep={toggleTheoryStep}
                  onRetryTheory={() => void loadTheoryTab(true)}
                />
              )}

              {activeTab === 'Milestones' && (
                <motion.div
                  key="milestones"
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -10 }}
                  className="space-y-5"
                >
                  <Card hoverEffect={false} className="bg-[var(--surface-card)] p-4">
                      <div className="flex flex-col sm:flex-row items-center justify-between gap-4 font-mono text-xs">
                        <div className="space-y-1 text-center sm:text-left">
                          <span className="text-slate-400 uppercase tracking-widest">Build Progress</span>
                          <h3 className="text-lg font-bold text-indigo-300">
                            {completedSteps} of {totalSteps} Complete ({roadmapProgress}%)
                          </h3>
                          <p className="text-[11px] text-slate-400">
                            Readiness: {readinessScoreDisplay}% &bull; Streak: {streakDisplay}d
                          </p>
                        </div>
                        <Progress value={roadmapProgress} className="h-2.5 w-full sm:w-64" />
                      </div>
                    </Card>

                    {project.outOfOrderHint && (
                      <div className="rounded-2xl border border-indigo-500/20 bg-indigo-500/10 p-3.5 flex items-start gap-2.5 text-xs text-indigo-200">
                        <Info className="w-4 h-4 text-indigo-300 shrink-0 mt-0.5" />
                        <span>
                          Tip: Step {project.outOfOrderHint.completedHigherOrder} is done while Step{' '}
                          {project.outOfOrderHint.earliestIncompleteOrder} (
                          {project.outOfOrderHint.earliestIncompleteTitle}) is still open. Any order is
                          allowed, though following steps 1&ndash;5 keeps your codebase clean.
                        </span>
                      </div>
                    )}

                    <div className="space-y-4">
                      {milestones.map((m) => {
                        const isCompleted = m.status === 'COMPLETED';
                        const ev =
                          m.evidence && typeof m.evidence === 'object'
                            ? (m.evidence as ProjectMilestoneEvidence)
                            : null;
                        const doneByCommit = isCompleted && m.source === 'GITHUB';
                        const statusLabel = isCompleted
                          ? doneByCommit
                            ? 'done by commit'
                            : 'marked manually'
                          : 'not started';

                        const commitHref =
                          ev?.url ||
                          (ev?.repoFullName && ev?.commitSha
                            ? `https://github.com/${ev.repoFullName}/commit/${ev.commitSha}`
                            : null);

                        return (
                          <Card
                            key={m.id}
                            hoverEffect
                            className={`bg-[var(--surface-card)] border ${isCompleted ? 'border-emerald-500/25' : 'border-[var(--card-border)]'}`}
                          >
                            <CardContent className="p-5 space-y-4">
                              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                                <div className="space-y-1.5 min-w-0 flex-1">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-white/5 border border-white/10 text-xs font-bold text-indigo-300">
                                      {m.orderIndex}
                                    </span>
                                    <CheckCircle
                                      className={`w-4 h-4 shrink-0 ${isCompleted ? 'text-emerald-400' : 'text-slate-500'}`}
                                    />
                                    <h4 className="text-base font-bold text-white">{m.title}</h4>
                                    <Badge
                                      variant={
                                        doneByCommit ? 'success' : isCompleted ? 'glow' : 'default'
                                      }
                                      className="text-[10px]"
                                    >
                                      {statusLabel}
                                    </Badge>
                                    {m.suggested && !isCompleted && (
                                      <Badge variant="warning">suggested</Badge>
                                    )}
                                  </div>

                                  {m.description && (
                                    <p className="text-xs text-slate-300 leading-relaxed pl-8">
                                      {m.description}
                                    </p>
                                  )}

                                  {m.expectedOutcome && (
                                    <p className="text-xs text-slate-400 pl-8">
                                      <span className="font-semibold text-slate-300">
                                        Expected outcome:
                                      </span>{' '}
                                      {m.expectedOutcome}
                                    </p>
                                  )}
                                </div>

                                <div className="flex flex-wrap items-center gap-2 shrink-0">
                                  {m.suggested && !isCompleted && (
                                    <>
                                      <Button
                                        variant="glow"
                                        size="sm"
                                        isLoading={togglingId === m.id}
                                        onClick={() => void handleConfirmSuggested(m.id)}
                                      >
                                        Confirm
                                      </Button>
                                      <Button
                                        variant="outline"
                                        size="sm"
                                        isLoading={togglingId === m.id}
                                        onClick={() => void handleDismissSuggested(m.id)}
                                      >
                                        Dismiss
                                      </Button>
                                    </>
                                  )}
                                  <Button
                                    variant={isCompleted ? 'ghost' : 'outline'}
                                    size="sm"
                                    isLoading={togglingId === m.id}
                                    onClick={() => void handleToggleMilestone(m.id, isCompleted)}
                                  >
                                    {isCompleted ? 'Undo' : 'Mark as done'}
                                  </Button>
                                </div>
                              </div>

                              {m.commitMessage && (
                                <div className="ml-0 sm:ml-8 rounded-xl border border-[var(--code-border)] bg-[var(--code-bg)] px-3.5 py-2.5 flex items-center justify-between gap-3">
                                    <div className="flex items-center gap-2 min-w-0">
                                      <GitCommit className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                                      <code className="text-xs font-mono text-indigo-200 truncate">
                                        {m.commitMessage}
                                      </code>
                                    </div>
                                    <CopyCommitButton commitMessage={m.commitMessage} />
                                  </div>
                        )}

                                  {isCompleted && (ev?.commitSha || ev?.paths?.length) && (
                                    <div className="ml-0 sm:ml-8 rounded-xl border border-emerald-500/20 bg-emerald-500/5 px-3.5 py-2 text-[11px] font-mono text-emerald-200 flex flex-wrap items-center justify-between gap-2">
                                      <div className="space-x-2">
                                        {ev.message && <span>&ldquo;{ev.message}&rdquo;</span>}
                                        {ev.commitSha && (
                                          <span className="text-slate-400">
                                            ({ev.commitSha.slice(0, 7)})
                                          </span>
                                        )}
                                        {ev.date && (
                                          <span className="text-slate-400">
                                            &bull; {new Date(ev.date).toLocaleDateString()}
                                          </span>
                                        )}
                                        {!ev.commitSha && ev.paths && ev.paths.length > 0 && (
                                          <span>Files: {ev.paths.join(', ')}</span>
                                        )}
                                      </div>
                                      {commitHref && (
                                        <a
                                          href={commitHref}
                                          target="_blank"
                                          rel="noreferrer"
                                          className="inline-flex items-center gap-1 text-emerald-300 underline hover:text-white"
                                        >
                                          <span>View commit</span>
                                          <ExternalLink className="w-3 h-3" />
                                        </a>
                                      )}
                                    </div>
                                  )}
                                </CardContent>
                    </Card>
                        );
                      })}
                    </div>
                </motion.div>
              )}

              {activeTab === 'Missing Skills' && (
                <ProjectMissingSkillsTab
                  missingLoading={missingLoading}
                  missingError={missingError}
                  missingData={missingData}
                  expandedSkillIds={expandedSkillIds}
                  onToggleMissingSkill={toggleMissingSkill}
                  onRetryMissingSkills={() => void loadMissingSkillsTab(true)}
                  onBackToMilestones={() => setActiveTab('Milestones')}
                />
              )}
            </AnimatePresence>
          </div>
      </div>
      );
}

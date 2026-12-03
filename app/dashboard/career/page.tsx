'use client';

import React, { useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import {
  Activity,
  AlertTriangle,
  Award,
  CheckCircle,
  ChevronRight,
  ExternalLink,
  Info,
  Loader2,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import { getMyLearningPathAction } from '@/app/actions/learningActions';
import {
  getCareerBootstrapAction,
  getMyReadinessAction,
  selectTargetRoleAction,
} from '@/app/actions/roleActions';
import {
  addManualUserSkill,
  confirmUserSkill,
  dismissUserSkill,
  triggerSkillRebuild,
} from '@/app/actions/skillActions';
import { revalidatePilotData, usePilotData } from '@/hooks/usePilotData';
import { useAppStore } from '@/store/useAppStore';
import { CareerSkillsManager } from '@/components/career/CareerSkillsManager';
import { RadarChartSkeleton } from '@/components/charts/ChartSkeleton';
import CareerSkeleton from '@/components/skeletons/CarrerSkeleton';
import { Badge } from '@/components/ui/Badge';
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
import Tooltip from '@/components/ui/Tooltip';

const SkillRadarChart = dynamic(
  () => import('@/components/charts/SkillRadarChart'),
  {
    ssr: false,
    loading: () => <RadarChartSkeleton />,
  },
);

export default function CareerScorePage() {
  const { user } = useAppStore();
  const {
    data: bootstrap,
    loading,
    error,
    refetch,
  } = usePilotData('career-bootstrap', getCareerBootstrapAction);

  const roles = bootstrap?.roles;
  const roadmapStatus = bootstrap?.roadmap?.status ?? null;
  const userSkills = useMemo(() => bootstrap?.userSkills ?? [], [bootstrap?.userSkills]);
  const sectionErrors = bootstrap?.sectionErrors;

  const [assessmentOverride, setAssessmentOverride] = useState<
    NonNullable<typeof bootstrap>['assessment']
  >(null);
  const [assessmentRetryError, setAssessmentRetryError] = useState<string | null>(null);
  const [retryingAssessment, setRetryingAssessment] = useState(false);

  const [learningPathOverride, setLearningPathOverride] = useState<
    NonNullable<typeof bootstrap>['learningPath']
  >(null);
  const [learningPathRetryError, setLearningPathRetryError] = useState<string | null>(null);
  const [retryingLearningPath, setRetryingLearningPath] = useState(false);

  const assessment = assessmentOverride ?? bootstrap?.assessment ?? null;
  const noValidDreamRole = Boolean(bootstrap?.noValidDreamRole && !assessmentOverride);
  const assessmentError = noValidDreamRole
    ? null
    : assessmentRetryError ?? (assessmentOverride ? null : sectionErrors?.assessment ?? null);
  const learningPath = learningPathOverride ?? bootstrap?.learningPath ?? null;
  const learningPathError = noValidDreamRole
    ? null
    : learningPathRetryError ?? (learningPathOverride ? null : sectionErrors?.learningPath ?? null);

  const [selectedRoleId, setSelectedRoleId] = useState('');
  const [switchingRole, setSwitchingRole] = useState(false);
  const [roleSwitchMessage, setRoleSwitchMessage] = useState<string | null>(null);
  const [isRecalculating, setIsRecalculating] = useState(false);

  // User skills & evidence management state
  const [skillsError, setSkillsError] = useState<string | null>(null);
  const [retryingSkills, setRetryingSkills] = useState(false);
  const [busySkillId, setBusySkillId] = useState<string | null>(null);
  const [rebuildingSkills, setRebuildingSkills] = useState(false);
  const [addSkillId, setAddSkillId] = useState('');

  useEffect(() => {
    const initialRoleId = assessment?.roleId ?? roles?.[0]?.id;
    if (initialRoleId && !selectedRoleId) {
      setSelectedRoleId(initialRoleId);
    }
  }, [assessment?.roleId, roles, selectedRoleId]);

  // Poll roadmap regeneration status if PENDING/GENERATING
  useEffect(() => {
    if (roadmapStatus !== 'PENDING' && roadmapStatus !== 'GENERATING') return;
    const timer = setInterval(() => {
      void refetch();
    }, 2500);
    return () => clearInterval(timer);
  }, [roadmapStatus, refetch]);

  const roleSkillEntries = useMemo(() => {
    const have = assessment?.gap?.have ?? [];
    const weak = assessment?.gap?.weak ?? [];
    const missing = assessment?.gap?.missing ?? [];
    return [
      ...have.map((s) => ({ ...s, bucket: 'HAVE' as const })),
      ...weak.map((s) => ({ ...s, bucket: 'WEAK' as const })),
      ...missing.map((s) => ({ ...s, bucket: 'MISSING' as const })),
    ].sort((a, b) => b.weight - a.weight);
  }, [assessment?.gap]);

  const maxRoleWeight = useMemo(
    () => Math.max(1, ...roleSkillEntries.map((s) => s.weight)),
    [roleSkillEntries],
  );

  const catalogOptions = useMemo(() => {
    const all = bootstrap?.catalogSkills ?? [];
    const activeIds = new Set(userSkills.filter((s) => !s.dismissed).map((s) => s.skillId));
    return all.filter((s) => !activeIds.has(s.id));
  }, [bootstrap?.catalogSkills, userSkills]);

  if (loading) {
    return <CareerSkeleton />;
  }

  if (error) {
    return (
      <Card className="bg-[var(--surface-card)] p-6">
        <div className="flex flex-col items-start gap-3">
          <p className="text-sm font-semibold text-rose-300">{error}</p>
          <Button variant="outline" size="sm" onClick={() => void refetch()}>
            Try again
          </Button>
        </div>
      </Card>
    );
  }

  const readiness = assessment?.readiness ?? {
    total: 0,
    skillsScore: 0,
    projectsScore: 0,
    consistencyScore: 0,
  };
  const roleName = noValidDreamRole
    ? 'No valid dream role'
    : assessment?.roleName || user?.careerGoal || 'Target Role';
  const have = assessment?.gap?.have ?? [];
  const weak = assessment?.gap?.weak ?? [];
  const missing = assessment?.gap?.missing ?? [];

  const radarData = [
    { subject: 'Overall', A: readiness.total, fullMark: 100 },
    { subject: 'Skills', A: readiness.skillsScore, fullMark: 100 },
    { subject: 'Projects', A: readiness.projectsScore, fullMark: 100 },
    { subject: 'Consistency', A: readiness.consistencyScore, fullMark: 100 },
    {
      subject: 'Core Match',
      A:
        missing.length + have.length > 0
          ? Math.round((have.length / (missing.length + have.length)) * 100)
          : 0,
      fullMark: 100,
    },
  ];

  const clearSectionOverrides = () => {
    setAssessmentOverride(null);
    setAssessmentRetryError(null);
    setLearningPathOverride(null);
    setLearningPathRetryError(null);
    setSkillsError(null);
  };

  const handleRecalculate = async () => {
    setIsRecalculating(true);
    clearSectionOverrides();
    try {
      await refetch();
      revalidatePilotData('career-bootstrap');
      revalidatePilotData('readiness');
      revalidatePilotData('learning-path');
      revalidatePilotData('user-shell');
    } finally {
      setIsRecalculating(false);
    }
  };

  const handleRetryAssessment = async () => {
    setRetryingAssessment(true);
    setAssessmentRetryError(null);
    try {
      const next = await getMyReadinessAction();
      setAssessmentOverride(next);
      revalidatePilotData('readiness');
      revalidatePilotData('career-bootstrap');
    } catch (err) {
      setAssessmentRetryError(
        err instanceof Error ? err.message : 'Unable to calculate readiness right now.',
      );
    } finally {
      setRetryingAssessment(false);
    }
  };

  const handleRetryLearningPath = async () => {
    setRetryingLearningPath(true);
    setLearningPathRetryError(null);
    try {
      const next = await getMyLearningPathAction();
      setLearningPathOverride(next);
      revalidatePilotData('learning-path');
      revalidatePilotData('career-bootstrap');
    } catch (err) {
      setLearningPathRetryError(
        err instanceof Error ? err.message : 'Unable to load learning path right now.',
      );
    } finally {
      setRetryingLearningPath(false);
    }
  };

  const handleRetrySkills = async () => {
    setRetryingSkills(true);
    setSkillsError(null);
    try {
      revalidatePilotData('career-bootstrap');
      await refetch();
    } finally {
      setRetryingSkills(false);
    }
  };

  const handleSwitchRole = async () => {
    if (!selectedRoleId) return;
    setSwitchingRole(true);
    setRoleSwitchMessage(null);
    clearSectionOverrides();
    try {
      const res = await selectTargetRoleAction({ role: selectedRoleId });
      if (!res.success) {
        setRoleSwitchMessage(res.error);
        return;
      }
      setRoleSwitchMessage('Target role updated — roadmap regeneration queued.');
      revalidatePilotData('career-bootstrap');
      revalidatePilotData('readiness');
      revalidatePilotData('roadmap');
      revalidatePilotData('learning-path');
      revalidatePilotData('user-shell');
      revalidatePilotData('dashboard-overview');
      await refetch();
    } finally {
      setSwitchingRole(false);
    }
  };

  const refreshSkillsAndScore = async () => {
    clearSectionOverrides();
    revalidatePilotData('career-bootstrap');
    revalidatePilotData('readiness');
    revalidatePilotData('learning-path');
    revalidatePilotData('user-shell');
    await refetch();
  };

  const handleConfirmSkill = async (skillId: string) => {
    setBusySkillId(skillId);
    setSkillsError(null);
    try {
      await confirmUserSkill({ skillId });
      await refreshSkillsAndScore();
    } catch (err) {
      setSkillsError(err instanceof Error ? err.message : 'Failed to confirm skill.');
    } finally {
      setBusySkillId(null);
    }
  };

  const handleDismissSkill = async (skillId: string) => {
    setBusySkillId(skillId);
    setSkillsError(null);
    try {
      await dismissUserSkill({ skillId });
      await refreshSkillsAndScore();
    } catch (err) {
      setSkillsError(err instanceof Error ? err.message : 'Failed to dismiss skill.');
    } finally {
      setBusySkillId(null);
    }
  };

  const handleAddSkill = async () => {
    if (!addSkillId) return;
    setBusySkillId(addSkillId);
    setSkillsError(null);
    try {
      await addManualUserSkill({ skillId: addSkillId });
      setAddSkillId('');
      await refreshSkillsAndScore();
    } catch (err) {
      setSkillsError(err instanceof Error ? err.message : 'Failed to add skill.');
    } finally {
      setBusySkillId(null);
    }
  };

  const handleRebuildSkills = async () => {
    setRebuildingSkills(true);
    setSkillsError(null);
    try {
      await triggerSkillRebuild();
      await refreshSkillsAndScore();
    } catch (err) {
      setSkillsError(err instanceof Error ? err.message : 'Rebuild failed.');
    } finally {
      setRebuildingSkills(false);
    }
  };

  return (
    <div className="w-full space-y-6 sm:space-y-8 pb-12 min-w-0 overflow-x-hidden">
      {/* Header + Role Switcher */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="min-w-0">
          <h2 className="text-xl sm:text-2xl font-bold text-white flex items-center space-x-2 leading-tight">
            <Award className="w-5 h-5 sm:w-6 sm:h-6 text-indigo-400 shrink-0" />
            <span className="truncate">AI Career Readiness Cockpit</span>
          </h2>
          <p className="text-xs sm:text-sm text-slate-400 mt-1">
            Role benchmark analysis for{' '}
            <span className="text-indigo-300 font-bold">{roleName}</span>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {roles && roles.length > 0 && (
            <div className="flex items-center gap-2">
              <label htmlFor="career-role-select" className="sr-only">
                Target Career Role
              </label>
              <select
                id="career-role-select"
                value={selectedRoleId}
                onChange={(e) => setSelectedRoleId(e.target.value)}
                className="h-10 rounded-xl border border-[var(--input-border)] bg-[var(--input-bg)] px-3 text-xs font-semibold text-slate-200 focus:outline-none focus:border-indigo-500"
              >
                {roles.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
              <Button
                variant="outline"
                size="sm"
                isLoading={switchingRole}
                onClick={() => void handleSwitchRole()}
              >
                Switch Role
              </Button>
            </div>
          )}

          <Button
            variant="glow"
            size="sm"
            isLoading={isRecalculating}
            onClick={() => void handleRecalculate()}
            leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
          >
            Recalculate
          </Button>
        </div>
      </div>

      {(roleSwitchMessage || roadmapStatus === 'PENDING' || roadmapStatus === 'GENERATING') && (
        <div className="rounded-xl border border-indigo-500/30 bg-indigo-500/10 px-4 py-3 text-xs text-indigo-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            {(roadmapStatus === 'PENDING' || roadmapStatus === 'GENERATING') && (
              <Loader2 className="w-4 h-4 animate-spin text-indigo-400 shrink-0" />
            )}
            <span>
              {roleSwitchMessage || 'Roadmap regeneration in progress...'}{' '}
              {roadmapStatus && <strong className="font-mono">[{roadmapStatus}]</strong>}
            </span>
          </div>
          <Link href="/dashboard/roadmaps" className="text-indigo-300 underline shrink-0">
            View Roadmap
          </Link>
        </div>
      )}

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
          {roles && roles.length > 0 && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => document.getElementById('career-role-select')?.focus()}
            >
              Choose Role
            </Button>
          )}
        </div>
      )}

      {/* Overall Score & Component Gauges */}
      {assessmentError && !assessment && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200 flex flex-wrap items-center justify-between gap-3">
          <span>{assessmentError}</span>
          <Button
            variant="outline"
            size="sm"
            isLoading={retryingAssessment}
            onClick={() => void handleRetryAssessment()}
          >
            Retry
          </Button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 sm:gap-8">
        <Card hoverEffect glowColor="var(--color-primary)" className="bg-[var(--surface-card)] lg:col-span-2 flex flex-col justify-between overflow-hidden">
          <CardHeader className="pb-2">
            <div className="flex items-center space-x-2 text-indigo-400">
              <Activity className="w-4 h-4 shrink-0" />
              <span className="text-[10px] font-bold uppercase tracking-wider font-mono">
                Readiness Radar
              </span>
            </div>
            <CardTitle className="text-base sm:text-lg font-bold flex items-center gap-2 flex-wrap">
              <span>Overall Career Readiness Score</span>
              <Tooltip content="Calculated from weighted role skill confidence, roadmap project progress, and activity consistency.">
                <Info className="h-3.5 w-3.5 cursor-help text-slate-500 hover:text-indigo-400" />
              </Tooltip>
            </CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-1 sm:grid-cols-3 gap-6 pt-2 items-center flex-1">
            <div className="sm:col-span-1 flex flex-col items-center justify-center text-center p-5 bg-white/2 rounded-2xl border border-white/5">
              <span className="text-4xl sm:text-5xl font-black text-white">{readiness.total}%</span>
              <span className="text-[10px] text-slate-400 font-mono mt-1 uppercase tracking-widest">
                Match rate
              </span>
            </div>
            <div className="sm:col-span-2 h-[220px] sm:h-[240px] w-full flex items-center justify-center min-w-0">
              <SkillRadarChart data={radarData} />
            </div>
          </CardContent>
          <CardFooter className="p-4 sm:p-6 pt-3 border-t border-white/5 text-xs text-slate-500 flex justify-between">
            <span>Target: <strong className="text-slate-300">{roleName}</strong></span>
            <span>Streak: {assessment?.currentStreak ?? 0}d (best {assessment?.longestStreak ?? 0}d)</span>
          </CardFooter>
        </Card>

        <Card hoverEffect className="bg-[var(--surface-card)] flex flex-col justify-between overflow-hidden">
          <CardHeader className="pb-3">
            <CardTitle className="text-base sm:text-lg font-bold">Readiness Components</CardTitle>
            <CardDescription className="text-xs text-slate-400">
              Live database breakdown for your target role.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 pt-1 flex-1 text-xs">
            <div className="space-y-2">
              <div className="flex justify-between font-mono">
                <span className="text-slate-400">Skills Coverage</span>
                <span className="text-indigo-300 font-bold">{readiness.skillsScore}%</span>
              </div>
              <Progress value={readiness.skillsScore} className="h-1.5" />
            </div>
            <div className="space-y-2">
              <div className="flex justify-between font-mono">
                <span className="text-slate-400">Projects Progress</span>
                <span className="text-purple-300 font-bold">{readiness.projectsScore}%</span>
              </div>
              <Progress value={readiness.projectsScore} barClassName="bg-gradient-to-r from-purple-500 to-indigo-500" className="h-1.5" />
            </div>
            <div className="space-y-2">
              <div className="flex justify-between font-mono">
                <span className="text-slate-400">Consistency</span>
                <span className="text-pink-300 font-bold">{readiness.consistencyScore}%</span>
              </div>
              <Progress value={readiness.consistencyScore} barClassName="bg-gradient-to-r from-pink-500 to-purple-500" className="h-1.5" />
            </div>
            <div className="h-px bg-white/5 my-3" />
            <div className="grid grid-cols-3 gap-2 text-center font-mono text-[11px]">
              <div className="rounded-lg bg-emerald-500/10 p-2 text-emerald-300">
                <div className="font-bold text-sm">{have.length}</div>
                Have
              </div>
              <div className="rounded-lg bg-amber-500/10 p-2 text-amber-300">
                <div className="font-bold text-sm">{weak.length}</div>
                Weak
              </div>
              <div className="rounded-lg bg-rose-500/10 p-2 text-rose-300">
                <div className="font-bold text-sm">{missing.length}</div>
                Missing
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Role Skill Map (Weights vs User Confidence) */}
      <Card hoverEffect={false} className="bg-[var(--surface-card)] border-[var(--card-border)]">
        <CardHeader>
          <CardTitle className="text-base sm:text-lg font-bold">Role Skill Map</CardTitle>
          <CardDescription className="text-xs text-slate-400">
            Comparing {roleName} benchmark weights against your verified confidence across Have, Weak, and Missing skills.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {roleSkillEntries.length === 0 ? (
            <p className="text-xs text-slate-400">No role benchmark skills configured.</p>
          ) : (
            roleSkillEntries.map((entry) => {
              const userPct = Math.round(entry.confidence * 100);
              const weightPct = Math.round((entry.weight / maxRoleWeight) * 100);
              return (
                <div key={entry.skillId} className="rounded-xl border border-white/5 bg-white/[0.02] p-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-white">{entry.name}</span>
                      {entry.isCore && <Badge variant="glow" className="text-[10px]">Core</Badge>}
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[11px] text-slate-400">
                        Role weight {entry.weight} &bull; You {userPct}%
                      </span>
                      <Badge
                        variant={
                          entry.bucket === 'HAVE'
                            ? 'success'
                            : entry.bucket === 'WEAK'
                              ? 'warning'
                              : 'danger'
                        }
                        className="text-[10px]"
                      >
                        {entry.bucket}
                      </Badge>
                    </div>
                  </div>
                  <div className="space-y-1">
                    <div className="h-1.5 rounded-full bg-white/5 overflow-hidden">
                      <div className="h-full bg-indigo-500/60" style={{ width: `${weightPct}%` }} />
                    </div>
                    <div className="h-1.5 rounded-full bg-white/5 overflow-hidden">
                      <div
                        className={`h-full ${
                          entry.bucket === 'HAVE'
                            ? 'bg-emerald-400'
                            : entry.bucket === 'WEAK'
                              ? 'bg-amber-400'
                              : 'bg-rose-500/40'
                        }`}
                        style={{ width: `${userPct}%` }}
                      />
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </CardContent>
      </Card>

      {/* Have / Weak / Missing + Learning Path Row */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 sm:gap-8">
        <Card hoverEffect={false} className="bg-[var(--surface-card)] lg:col-span-2">
          <CardHeader>
            <div className="flex items-center space-x-2 text-indigo-400 mb-1">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span className="text-[10px] font-bold uppercase tracking-wider font-mono">
                Skill Coverage Lists
              </span>
            </div>
            <CardTitle className="text-base sm:text-lg font-bold">
              Have, Weak &amp; Missing Skills
            </CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
            <div className="space-y-2">
              <h4 className="font-bold text-emerald-400 uppercase tracking-wider text-[11px]">
                Have ({have.length})
              </h4>
              {have.length === 0 ? (
                <p className="text-slate-500 italic">None verified yet.</p>
              ) : (
                have.map((s) => (
                  <div key={s.skillId} className="p-2 rounded-lg border border-emerald-500/20 bg-emerald-500/5 flex justify-between">
                    <span className="text-slate-200 truncate">{s.name}</span>
                    <span className="font-mono text-emerald-300">{Math.round(s.confidence * 100)}%</span>
                  </div>
                ))
              )}
            </div>

            <div className="space-y-2">
              <h4 className="font-bold text-amber-400 uppercase tracking-wider text-[11px]">
                Weak ({weak.length})
              </h4>
              {weak.length === 0 ? (
                <p className="text-slate-500 italic">None weak.</p>
              ) : (
                weak.map((s) => (
                  <div key={s.skillId} className="p-2 rounded-lg border border-amber-500/20 bg-amber-500/5 flex justify-between">
                    <span className="text-slate-200 truncate">{s.name}</span>
                    <span className="font-mono text-amber-300">{Math.round(s.confidence * 100)}%</span>
                  </div>
                ))
              )}
            </div>

            <div className="space-y-2">
              <h4 className="font-bold text-rose-400 uppercase tracking-wider text-[11px]">
                Missing ({missing.length})
              </h4>
              {missing.length === 0 ? (
                <p className="text-slate-500 italic">No missing skills!</p>
              ) : (
                missing.map((s) => (
                  <div key={s.skillId} className="p-2 rounded-lg border border-rose-500/20 bg-rose-500/5 flex justify-between">
                    <span className="text-slate-200 truncate">{s.name}</span>
                    <span className="font-mono text-rose-300">w:{s.weight}</span>
                  </div>
                ))
              )}
            </div>
          </CardContent>
        </Card>

        <Card hoverEffect={false} className="bg-[var(--surface-card)] flex flex-col justify-between">
          <CardHeader className="pb-3">
            <div className="flex items-center space-x-2 text-indigo-400 mb-1">
              <Sparkles className="w-4 h-4 shrink-0" />
              <span className="text-[10px] font-bold uppercase tracking-wider font-mono">
                Learning Path
              </span>
            </div>
            <CardTitle className="text-base sm:text-lg font-bold">Priority Learning Path</CardTitle>
            <CardDescription className="text-xs text-slate-400">
              Curated videos from DB for your gap skills.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 flex-1 pt-1 text-xs text-slate-400">
            {learningPathError && !learningPath ? (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 space-y-2.5">
                <p className="text-xs text-rose-300">{learningPathError}</p>
                <Button
                  variant="outline"
                  size="sm"
                  isLoading={retryingLearningPath}
                  onClick={() => void handleRetryLearningPath()}
                >
                  Retry
                </Button>
              </div>
            ) : (learningPath?.items ?? []).length === 0 ? (
              <p>No gap learning items right now.</p>
            ) : (
              (learningPath?.items ?? []).map((item) => (
                <div key={item.skillId} className="space-y-1.5 rounded-xl border border-white/5 bg-white/[0.02] p-3">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-200 flex items-center gap-1.5">
                      <CheckCircle className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                      {item.name}
                    </span>
                    <Badge variant="default" className="text-[10px]">{item.gapStatus}</Badge>
                  </div>
                  {(item.videos ?? []).length === 0 ? (
                    <span className="block text-[11px] text-slate-500">no videos yet</span>
                  ) : (
                    <div className="space-y-1 pl-5">
                      {(item.videos ?? []).map((v, idx) => (
                        <a
                          key={`${item.skillId}-${idx}`}
                          href={v.url}
                          target="_blank"
                          rel="noreferrer"
                          className="flex items-center gap-1 text-[11px] text-indigo-300 hover:underline truncate"
                        >
                          <span className="truncate">{v.title}</span>
                          <ExternalLink className="w-3 h-3 shrink-0" />
                        </a>
                      ))}
                    </div>
                  )}
                </div>
              ))
            )}
          </CardContent>
          <CardFooter className="pt-2">
            <Link href="/dashboard/projects" className="w-full">
              <Button variant="premium" className="w-full text-xs h-11" rightIcon={<ChevronRight className="w-4 h-4" />}>
                Build Project Recommended Gaps
              </Button>
            </Link>
          </CardFooter>
        </Card>
      </div>

      {/* Skills Management (Evidence, Confirm, Dismiss, Add, Rebuild) */}
      <CareerSkillsManager
        userSkills={userSkills}
        catalogOptions={catalogOptions}
        skillsError={skillsError ?? sectionErrors?.userSkills ?? null}
        retryingSkills={retryingSkills}
        onRetrySkills={() => void handleRetrySkills()}
        addSkillId={addSkillId}
        busySkillId={busySkillId}
        rebuildingSkills={rebuildingSkills}
        onAddSkillChange={setAddSkillId}
        onAddSkill={() => void handleAddSkill()}
        onConfirmSkill={(skillId) => void handleConfirmSkill(skillId)}
        onDismissSkill={(skillId) => void handleDismissSkill(skillId)}
        onRebuildSkills={() => void handleRebuildSkills()}
      />
    </div>
  );
}

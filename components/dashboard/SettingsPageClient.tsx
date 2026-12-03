'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import {
  AlertCircle,
  ArrowRight,
  Camera,
  ChevronDown,
  ChevronUp,
  Compass,
  Download,
  FileText,
  History,
  Info,
  Loader2,
  Plus,
  RefreshCw,
  Settings,
  ShieldCheck,
  Trash2,
  User as UserIcon,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useAppStore } from '@/store/useAppStore';
import {
  clearPilotDataCache,
  revalidatePilotData,
  seedPilotDataCache,
  usePilotData,
} from '@/hooks/usePilotData';
import {
  getSettingsBootstrapAction,
  softDeleteAccountAction,
  updateAccountSettingsAction,
  updateProfileAvatarAction,
} from '@/app/actions/userActions';
import { disconnectGithubAction, syncGithubReposAction } from '@/app/actions/githubActions';
import { selectTargetRoleAction } from '@/app/actions/roleActions';
import { getRoadmap } from '@/app/actions/roadmapActions';
import {
  addManualUserSkill,
  confirmUserSkill,
  dismissUserSkill,
  triggerSkillRebuild,
} from '@/app/actions/skillActions';
import SettingsSkeleton from '@/components/skeletons/SettingsSkeleton';
import { Badge } from '@/components/ui/Badge';
import { Github, Linkedin } from '@/components/ui/BrandIcons';
import { Button } from '@/components/ui/Button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { ResumeCard } from '@/components/profile/ResumeCard';

interface SettingsSkillRow {
  skillId: string;
  name: string;
  confidence: number;
  needsConfirmation: boolean;
  dismissed: boolean;
  evidenceSummary: string;
}

interface ParsedResumeForm {
  contact: { name: string; email: string; phone: string; location: string };
  skills: string[];
  education: Array<{ institution: string; degree: string; field: string; period: string }>;
  experience: Array<{ company: string; role: string; period: string; highlights: string[] }>;
  projects: Array<{ name: string; description: string; tech: string[] }>;
  links: string[];
}

export default function SettingsPage({
  initialBootstrap,
}: {
  initialBootstrap?: Awaited<ReturnType<typeof getSettingsBootstrapAction>>;
} = {}) {
  const {
    user,
    updateAvatar,
    resetOnboarding,
  } = useAppStore();
  const router = useRouter();

  const {
    data: settingsBootstrap,
    loading: shellLoading,
    refetch: refetchShell,
  } = usePilotData('settings-bootstrap', getSettingsBootstrapAction, {
    initialData: initialBootstrap,
  });
  const userShell = settingsBootstrap?.shell;
  const catalogData = settingsBootstrap?.catalog;

  // Profile & Preferences
  const [profileName, setProfileName] = useState('');
  const [weeklyHours, setWeeklyHours] = useState<number>(10);
  const [githubUrl, setGithubUrl] = useState('');
  const [linkedinUrl, setLinkedinUrl] = useState('');

  // Resume state
  const [resumeStatus, setResumeStatus] = useState<string | null>(null);
  const [resumeError, setResumeError] = useState<string | null>(null);
  const [resumeStoragePath, setResumeStoragePath] = useState<string | null>(null);
  const [resumeFileName, setResumeFileName] = useState<string | null>(null);
  const [resumeSizeBytes, setResumeSizeBytes] = useState<number | null>(null);
  const [resumeUploadedAt, setResumeUploadedAt] = useState<string | null>(null);
  const [parsedResume, setParsedResume] = useState<ParsedResumeForm | null>(null);
  const [parsedSkillsInput, setParsedSkillsInput] = useState('');
  const [resumeText, setResumeText] = useState('');
  const [isParsingText, setIsParsingText] = useState(false);
  const [isSavingResumeEdits, setIsSavingResumeEdits] = useState(false);

  // Skills management
  const [skills, setSkills] = useState<SettingsSkillRow[]>([]);
  const [addSkillId, setAddSkillId] = useState('');
  const [skillBusy, setSkillBusy] = useState(false);

  // Avatar state
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(user?.avatarUrl || null);
  const [isUploadingAvatar, setIsUploadingAvatar] = useState(false);

  // GitHub, Export, Delete
  const [gitLoading, setGitLoading] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [isDeletingAccount, setIsDeletingAccount] = useState(false);

  // Dream role switching state
  const [selectedDreamRoleId, setSelectedDreamRoleId] = useState('');
  const [confirmRoleTargetId, setConfirmRoleTargetId] = useState<string | null>(null);
  const [isSwitchingRole, setIsSwitchingRole] = useState(false);
  const [roleRoadmapStatus, setRoleRoadmapStatus] = useState<string | null>(null);
  const [roleSwitchOutcome, setRoleSwitchOutcome] = useState<{
    fromRoleName: string;
    toRoleName: string;
    beforeReadiness: number | null;
    afterReadiness: number;
    cached: boolean;
  } | null>(null);
  const [expandedArchivedRoleId, setExpandedArchivedRoleId] = useState<string | null>(null);

  const hydratedRef = useRef(false);

  const loadSkills = useCallback(async () => {
    try {
      const res = await fetch('/api/skills', { cache: 'no-store' });
      if (!res.ok) return;
      const json = await res.json();
      setSkills(Array.isArray(json?.skills) ? json.skills : []);
    } catch {
      // ignore
    }
  }, []);

  const loadResume = useCallback(async () => {
    try {
      const res = await fetch('/api/resumes', { cache: 'no-store' });
      if (!res.ok) return;
      const json = await res.json();
      if (json.path) {
        setResumeStoragePath(String(json.path));
        setResumeFileName(String(json.fileName || json.path));
      } else {
        setResumeStoragePath(null);
        setResumeFileName(null);
      }
      setResumeSizeBytes(typeof json.sizeBytes === 'number' ? json.sizeBytes : null);
      setResumeUploadedAt(typeof json.uploadedAt === 'string' ? json.uploadedAt : null);
      if (json.resumeProfile) {
        setResumeStatus(json.resumeProfile.status || null);
        setResumeError(json.resumeProfile.error || null);
        if (json.resumeProfile.parsedJson) {
          const pj = json.resumeProfile.parsedJson as Partial<ParsedResumeForm>;
          const normalized: ParsedResumeForm = {
            contact: {
              name: pj.contact?.name || '',
              email: pj.contact?.email || '',
              phone: pj.contact?.phone || '',
              location: pj.contact?.location || '',
            },
            skills: Array.isArray(pj.skills) ? pj.skills : [],
            education: Array.isArray(pj.education) ? pj.education : [],
            experience: Array.isArray(pj.experience) ? pj.experience : [],
            projects: Array.isArray(pj.projects) ? pj.projects : [],
            links: Array.isArray(pj.links) ? pj.links : [],
          };
          setParsedResume(normalized);
          setParsedSkillsInput(normalized.skills.join(', '));
        }
      }
    } catch {
      // ignore
    }
  }, []);

  const resumeMetaFetchedRef = useRef(false);

  useEffect(() => {
    if (resumeStatus !== 'PENDING' && resumeStatus !== 'PARSING') return;
    const timer = setInterval(() => {
      void loadResume();
    }, 2500);
    return () => clearInterval(timer);
  }, [resumeStatus, loadResume]);

  useEffect(() => {
    if (!settingsBootstrap?.resumePath || resumeMetaFetchedRef.current) return;
    resumeMetaFetchedRef.current = true;
    void loadResume();
  }, [settingsBootstrap?.resumePath, loadResume]);

  useEffect(() => {
    if (!settingsBootstrap) return;
    seedPilotDataCache('user-shell', settingsBootstrap.shell);
    seedPilotDataCache('skills-catalog', settingsBootstrap.catalog);
    setSkills(
      (settingsBootstrap.skills ?? []).map((s) => ({
        skillId: s.skillId,
        name: s.name,
        confidence: s.confidence,
        needsConfirmation: s.needsConfirmation,
        dismissed: s.dismissed,
        evidenceSummary: s.evidenceSummary,
      })),
    );
    if (settingsBootstrap.resumePath) {
      setResumeStoragePath(String(settingsBootstrap.resumePath));
      setResumeFileName(String(settingsBootstrap.resumePath));
    }
    if (settingsBootstrap.resumeProfile) {
      setResumeStatus(settingsBootstrap.resumeProfile.status || null);
      setResumeError(settingsBootstrap.resumeProfile.error || null);
      if (settingsBootstrap.resumeProfile.parsedJson) {
        const pj = settingsBootstrap.resumeProfile.parsedJson as Partial<ParsedResumeForm>;
        const normalized: ParsedResumeForm = {
          contact: {
            name: pj.contact?.name || '',
            email: pj.contact?.email || '',
            phone: pj.contact?.phone || '',
            location: pj.contact?.location || '',
          },
          skills: Array.isArray(pj.skills) ? pj.skills : [],
          education: Array.isArray(pj.education) ? pj.education : [],
          experience: Array.isArray(pj.experience) ? pj.experience : [],
          projects: Array.isArray(pj.projects) ? pj.projects : [],
          links: Array.isArray(pj.links) ? pj.links : [],
        };
        setParsedResume(normalized);
        setParsedSkillsInput(normalized.skills.join(', '));
      }
    }
  }, [settingsBootstrap]);

  useEffect(() => {
    if (!userShell || hydratedRef.current) return;
    hydratedRef.current = true;
    setProfileName(userShell.fullName || '');
    setWeeklyHours(userShell.weeklyHours ?? 10);
    setGithubUrl(userShell.githubUrl || '');
    setLinkedinUrl(userShell.linkedinUrl || '');
    setSelectedDreamRoleId(userShell.targetRoleId || '');
    setRoleRoadmapStatus(userShell.roadmapStatus ?? null);
    if (userShell.imageUrl) setPreviewUrl(userShell.imageUrl);
  }, [userShell]);

  useEffect(() => {
    if (roleRoadmapStatus !== 'PENDING' && roleRoadmapStatus !== 'GENERATING') return;
    let active = true;
    const poll = async () => {
      try {
        const res = await getRoadmap();
        if (!active || !res?.roadmap) return;
        const nextStatus = res.roadmap.status;
        setRoleRoadmapStatus(nextStatus);
        if (nextStatus === 'READY' || nextStatus === 'FAILED') {
          revalidatePilotData('settings-bootstrap');
          revalidatePilotData('roadmap');
          revalidatePilotData('readiness');
          revalidatePilotData('learning-path');
          revalidatePilotData('user-shell');
          await refetchShell();
          if (nextStatus === 'READY') {
            toast.success(`${res.roadmap.role.name} roadmap is ready!`);
          } else if (res.roadmap.error) {
            toast.error(res.roadmap.error);
          }
        }
      } catch {
        // retry cleanly on next interval
      }
    };
    const timer = setInterval(() => void poll(), 2500);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [roleRoadmapStatus, refetchShell]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await updateAccountSettingsAction({
      fullName: profileName,
      weeklyHours,
      githubUrl,
      linkedinUrl,
    });
    if (res.success) {
      await refetchShell();
      revalidatePilotData('user-shell');
      revalidatePilotData('readiness');
      await loadSkills();
      toast.success('Profile and preferences saved.');
    } else {
      toast.error(res.error);
    }
  };

  const handleAvatarChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      toast.error('Avatar image must be 5MB or smaller.');
      return;
    }
    const reader = new FileReader();
    reader.onloadend = () => {
      setPreviewUrl(reader.result as string);
    };
    reader.readAsDataURL(file);
  };

  const handleSaveAvatar = async () => {
    if (!previewUrl) return;
    setIsUploadingAvatar(true);
    try {
      const res = await updateProfileAvatarAction(previewUrl);
      if (res.success) {
        updateAvatar(previewUrl);
        await refetchShell();
        toast.success('Avatar updated.');
      } else {
        toast.error(res.error);
      }
    } finally {
      setIsUploadingAvatar(false);
    }
  };

  const handleParsePastedResume = async () => {
    if (!resumeText.trim()) {
      toast.error('Please paste some resume text first.');
      return;
    }
    setIsParsingText(true);
    try {
      const res = await fetch('/api/resumes/parse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rawText: resumeText }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        toast.error(err?.error || 'Failed to parse resume text.');
        return;
      }
      setResumeText('');
      await Promise.all([loadResume(), loadSkills()]);
      revalidatePilotData('readiness');
      toast.success('Resume text parsed and skills updated.');
    } finally {
      setIsParsingText(false);
    }
  };

  const handleSaveParsedResumeEdits = async () => {
    if (!parsedResume) return;
    setIsSavingResumeEdits(true);
    try {
      const cleanedSkills = parsedSkillsInput
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await fetch('/api/resumes/parse', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          parsedJson: {
            ...parsedResume,
            skills: cleanedSkills,
          },
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        toast.error(err?.error || 'Failed to save parsed resume edits.');
        return;
      }
      await Promise.all([loadResume(), loadSkills()]);
      revalidatePilotData('readiness');
      toast.success('Parsed resume edits saved.');
    } finally {
      setIsSavingResumeEdits(false);
    }
  };

  const handleAddCatalogSkill = async () => {
    if (!addSkillId) return;
    setSkillBusy(true);
    try {
      await addManualUserSkill({ skillId: addSkillId });
      setAddSkillId('');
      await loadSkills();
      revalidatePilotData('readiness');
      toast.success('Skill added.');
    } finally {
      setSkillBusy(false);
    }
  };

  const handleConfirmSkill = async (skillId: string) => {
    setSkillBusy(true);
    try {
      await confirmUserSkill({ skillId });
      await loadSkills();
      revalidatePilotData('readiness');
    } finally {
      setSkillBusy(false);
    }
  };

  const handleDismissSkill = async (skillId: string) => {
    setSkillBusy(true);
    try {
      await dismissUserSkill({ skillId });
      await loadSkills();
      revalidatePilotData('readiness');
    } finally {
      setSkillBusy(false);
    }
  };

  const handleRebuildSkills = async () => {
    setSkillBusy(true);
    try {
      await triggerSkillRebuild();
      await loadSkills();
      revalidatePilotData('readiness');
      toast.success('Skills rebuilt cleanly.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Rebuild rate-limited.');
    } finally {
      setSkillBusy(false);
    }
  };

  const handleSyncGithub = async () => {
    setGitLoading(true);
    try {
      await syncGithubReposAction();
      await refetchShell();
      revalidatePilotData('github');
      revalidatePilotData('readiness');
      await loadSkills();
      toast.success('GitHub repositories synced.');
    } catch {
      toast.error('Failed to sync GitHub.');
    } finally {
      setGitLoading(false);
    }
  };

  const handleDisconnectGithub = async () => {
    setGitLoading(true);
    try {
      await disconnectGithubAction();
      clearPilotDataCache();
      await refetchShell();
      await loadSkills();
      toast.success('GitHub disconnected and cache cleared.');
    } catch {
      toast.error('Failed to disconnect GitHub.');
    } finally {
      setGitLoading(false);
    }
  };

  const handleExportData = async () => {
    setIsExporting(true);
    try {
      const response = await fetch('/api/settings/export');
      if (!response.ok) {
        const err = await response.json().catch(() => ({}));
        throw new Error(err?.error || 'Export failed');
      }
      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `project-pilot-export-${new Date().toISOString().split('T')[0]}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.URL.revokeObjectURL(url);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Export failed.');
    } finally {
      setIsExporting(false);
    }
  };

  const handleDeleteAccount = async () => {
    const confirmed = window.confirm(
      'Are you sure you want to delete your account? You will have 30 days to recover it by logging back in, after which it will be permanently erased.',
    );
    if (!confirmed) return;

    setIsDeletingAccount(true);
    try {
      await softDeleteAccountAction();
      toast.success('Your account has been scheduled for deletion.');
      const supabase = createClient();
      await supabase.auth.signOut();
      router.push('/');
      router.refresh();
    } catch {
      toast.error('Failed to delete account. Please try again.');
    } finally {
      setIsDeletingAccount(false);
    }
  };

  const rolesList = settingsBootstrap?.roles ?? [];
  const roadmapSummaries = settingsBootstrap?.roadmapSummaries ?? [];
  const currentRoleName =
    userShell?.targetRoleName || userShell?.dreamRole || 'Not selected';
  const currentRoleId = userShell?.targetRoleId || '';
  const pendingTargetRole = rolesList.find((r) => r.id === confirmRoleTargetId) || null;
  const pendingArchivedSummary = roadmapSummaries.find(
    (s) => s.roleId === confirmRoleTargetId && s.status === 'READY' && s.projectCount > 0,
  );
  const archivedRoadmaps = roadmapSummaries.filter((s) => !s.isCurrent);

  const handleConfirmDreamRoleSwitch = async () => {
    if (!confirmRoleTargetId) return;
    const targetRole = rolesList.find((r) => r.id === confirmRoleTargetId);
    const prevName = currentRoleName;
    setIsSwitchingRole(true);
    try {
      const res = await selectTargetRoleAction({ role: confirmRoleTargetId });
      if (!res.success) {
        toast.error(res.error);
        setConfirmRoleTargetId(null);
        return;
      }

      setSelectedDreamRoleId(confirmRoleTargetId);
      setRoleRoadmapStatus(res.roadmapStatus ?? (res.cached ? 'READY' : 'GENERATING'));
      setRoleSwitchOutcome({
        fromRoleName: prevName,
        toRoleName: targetRole?.name || res.assessment.roleName,
        beforeReadiness: res.beforeReadiness,
        afterReadiness: res.afterReadiness,
        cached: Boolean(res.cached),
      });
      setConfirmRoleTargetId(null);

      revalidatePilotData('settings-bootstrap');
      revalidatePilotData('user-shell');
      revalidatePilotData('readiness');
      revalidatePilotData('roadmap');
      revalidatePilotData('learning-path');
      await refetchShell();

      if (res.cached) {
        toast.success(
          `Switched to ${targetRole?.name || res.assessment.roleName} instantly using your saved roadmap.`,
        );
      } else {
        toast.success(
          `Dream role changed to ${targetRole?.name || res.assessment.roleName}. Generating your 9-project roadmap...`,
        );
      }
    } finally {
      setIsSwitchingRole(false);
    }
  };

  if (shellLoading && !userShell) {
    return <SettingsSkeleton />;
  }

  const availableAddSkills = (catalogData?.skills ?? []).filter(
    (c) => !skills.some((s) => s.skillId === c.id && !s.dismissed),
  );

  return (
    <div className="space-y-8 pb-12 overflow-x-hidden">
      <div>
        <h2
          className="text-2xl font-bold flex items-center space-x-2"
          style={{ color: 'var(--text-primary)' }}
        >
          <Settings className="w-6 h-6 text-indigo-400" />
          <span>System Settings</span>
        </h2>
        <p className="text-xs sm:text-sm mt-1" style={{ color: 'var(--text-muted)' }}>
          Configure dream role, profile details, resume, LinkedIn, GitHub OAuth, skills, and data exports.
        </p>
      </div>

      {pendingTargetRole && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="dream-role-confirm-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
        >
          <Card hoverEffect={false} className="w-full max-w-lg border border-indigo-500/30 bg-[var(--panel-bg)] p-6 space-y-4">
            <div className="space-y-1">
              <h3 id="dream-role-confirm-title" className="text-lg font-bold text-white flex items-center gap-2">
                <Compass className="w-5 h-5 text-indigo-400" />
                <span>Confirm Dream Role Change</span>
              </h3>
              <p className="text-xs text-slate-400">
                Switching from <span className="text-slate-200 font-semibold">{currentRoleName}</span> to{' '}
                <span className="text-indigo-300 font-semibold">{pendingTargetRole.name}</span>.
              </p>
            </div>

            <div className="rounded-xl border border-white/10 bg-white/5 p-3.5 space-y-2 text-xs text-slate-300">
              <p className="font-semibold text-white">What will happen:</p>
              <ul className="list-disc pl-4 space-y-1.5 text-slate-300">
                <li>Your skill gap and readiness score will recalculate immediately for {pendingTargetRole.name}.</li>
                <li>
                  Your current {currentRoleName} roadmap, projects, and milestone progress remain safely archived and will not be deleted.
                </li>
                <li>
                  {pendingArchivedSummary
                    ? `You already have a saved ${pendingTargetRole.name} roadmap (${pendingArchivedSummary.completedMilestones}/${pendingArchivedSummary.totalMilestones} milestones complete) — switching back is instant without regenerating.`
                    : `A new personalized 9-project roadmap (3 Easy, 3 Medium, 3 Hard) for ${pendingTargetRole.name} will generate in the background.`}
                </li>
              </ul>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isSwitchingRole}
                onClick={() => setConfirmRoleTargetId(null)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="glow"
                size="sm"
                isLoading={isSwitchingRole}
                onClick={() => void handleConfirmDreamRoleSwitch()}
              >
                {pendingArchivedSummary ? 'Switch Role Instantly' : 'Confirm Role Switch'}
              </Button>
            </div>
          </Card>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        <div className="lg:col-span-2 space-y-8">
          {/* DREAM ROLE SWITCHER & ARCHIVED ROADMAPS */}
          <Card hoverEffect={false}>
            <CardHeader>
              <CardTitle className="text-base font-bold flex items-center gap-2">
                <Compass className="w-4 h-4 text-indigo-400" />
                <span>Dream role</span>
              </CardTitle>
              <CardDescription className="text-xs">
                Switch your target career role safely. Previous roadmaps and milestone progress stay archived so you can switch back anytime.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="rounded-xl border border-indigo-500/20 bg-indigo-500/5 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <p className="text-[11px] uppercase tracking-wider text-slate-400">Current dream role</p>
                  <p className="text-sm font-bold text-white mt-0.5">{currentRoleName}</p>
                </div>
                <div className="flex items-center gap-3">
                  <Badge variant="glow">Readiness {userShell?.readinessTotal ?? 0}%</Badge>
                  <Link href="/dashboard/roadmaps">
                    <Button type="button" variant="outline" size="sm">
                      View Roadmap
                    </Button>
                  </Link>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-end">
                <div className="flex-1 space-y-1.5">
                  <label htmlFor="settings-dream-role" className="text-xs font-medium text-slate-300">
                    Choose target role
                  </label>
                  <select
                    id="settings-dream-role"
                    aria-label="Dream role"
                    value={selectedDreamRoleId}
                    onChange={(e) => setSelectedDreamRoleId(e.target.value)}
                    className="w-full h-11 rounded-xl border border-[var(--input-border)] bg-[var(--input-bg)] px-3 text-xs text-white focus:outline-none focus:border-indigo-400"
                  >
                    <option value="">Select a role...</option>
                    {rolesList.map((role) => {
                      const cached = roadmapSummaries.some(
                        (s) => s.roleId === role.id && s.status === 'READY' && s.projectCount > 0,
                      );
                      return (
                        <option key={role.id} value={role.id}>
                          {role.name}
                          {role.id === currentRoleId
                            ? ' (Current)'
                            : cached
                              ? ' (Saved roadmap — instant switch)'
                              : ''}
                        </option>
                      );
                    })}
                  </select>
                </div>
                <Button
                  type="button"
                  variant="glow"
                  size="sm"
                  className="h-11 shrink-0"
                  disabled={!selectedDreamRoleId || selectedDreamRoleId === currentRoleId || isSwitchingRole}
                  isLoading={isSwitchingRole}
                  onClick={() => setConfirmRoleTargetId(selectedDreamRoleId)}
                >
                  Change Dream Role
                </Button>
              </div>

              {(roleRoadmapStatus === 'GENERATING' || roleRoadmapStatus === 'PENDING') && (
                <div
                  role="status"
                  className="rounded-xl border border-indigo-500/30 bg-indigo-500/10 p-3.5 flex items-center gap-3 text-xs text-indigo-200"
                >
                  <Loader2 className="w-4 h-4 animate-spin text-indigo-400 shrink-0" />
                  <div>
                    <p className="font-semibold text-white">
                      Generating your {currentRoleName} roadmap...
                    </p>
                    <p className="text-indigo-200/80">
                      Building 3 Easy, 3 Medium, and 3 Hard projects aligned to your updated skill gap.
                    </p>
                  </div>
                </div>
              )}

              {roleSwitchOutcome && (
                <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/10 p-3.5 space-y-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-white">
                      Role switched: {roleSwitchOutcome.fromRoleName} → {roleSwitchOutcome.toRoleName}
                    </span>
                    <Badge variant={roleSwitchOutcome.cached ? 'success' : 'glow'}>
                      {roleSwitchOutcome.cached ? 'Saved roadmap restored' : 'New roadmap queued'}
                    </Badge>
                  </div>
                  <div className="flex items-center gap-2 text-slate-200">
                    <span>Readiness score:</span>
                    <span className="font-mono font-semibold">
                      Before: {roleSwitchOutcome.beforeReadiness ?? '—'}%
                    </span>
                    <ArrowRight className="w-3.5 h-3.5 text-emerald-400" />
                    <span className="font-mono font-semibold text-emerald-300">
                      After: {roleSwitchOutcome.afterReadiness}%
                    </span>
                  </div>
                </div>
              )}

              {archivedRoadmaps.length > 0 && (
                <div className="pt-2 space-y-2.5 border-t border-white/10">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-bold text-slate-200 flex items-center gap-1.5">
                      <History className="w-3.5 h-3.5 text-indigo-400" />
                      <span>Archived &amp; Saved Roadmaps ({archivedRoadmaps.length})</span>
                    </h4>
                    <span className="text-[11px] text-slate-400">Progress preserved</span>
                  </div>

                  <div className="space-y-2">
                    {archivedRoadmaps.map((summary) => {
                      const isExpanded = expandedArchivedRoleId === summary.id;
                      const isReady = summary.status === 'READY' && summary.projectCount > 0;
                      return (
                        <div
                          key={summary.id}
                          className="rounded-xl border border-white/10 bg-white/[0.02] p-3 space-y-2"
                        >
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <div>
                              <div className="flex items-center gap-2">
                                <span className="text-xs font-semibold text-white">{summary.roleName}</span>
                                <Badge variant={isReady ? 'success' : 'default'}>{summary.status}</Badge>
                              </div>
                              <p className="text-[11px] text-slate-400 mt-0.5">
                                {summary.completedProjects}/{summary.projectCount} projects •{' '}
                                {summary.completedMilestones}/{summary.totalMilestones} milestones complete
                              </p>
                            </div>
                            <div className="flex items-center gap-2">
                              {summary.projectCount > 0 && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  onClick={() =>
                                    setExpandedArchivedRoleId(isExpanded ? null : summary.id)
                                  }
                                  rightIcon={
                                    isExpanded ? (
                                      <ChevronUp className="w-3.5 h-3.5" />
                                    ) : (
                                      <ChevronDown className="w-3.5 h-3.5" />
                                    )
                                  }
                                >
                                  {isExpanded ? 'Hide' : 'View Archived'}
                                </Button>
                              )}
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => {
                                  setSelectedDreamRoleId(summary.roleId);
                                  setConfirmRoleTargetId(summary.roleId);
                                }}
                              >
                                {isReady ? 'Switch Back (Instant)' : 'Switch Back'}
                              </Button>
                            </div>
                          </div>

                          {isExpanded && (
                            <div className="pt-2 border-t border-white/10 grid grid-cols-1 sm:grid-cols-2 gap-2">
                              {summary.projects.map((proj) => (
                                <Link
                                  key={proj.id}
                                  href={`/dashboard/projects/${proj.id}`}
                                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-card)] px-3 py-2 text-[11px] hover:border-indigo-400/40 transition block"
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="font-semibold text-slate-200 truncate">
                                      {proj.title}
                                    </span>
                                    <span className="text-indigo-300 font-mono shrink-0">
                                      {proj.completedMilestones}/{proj.totalMilestones}
                                    </span>
                                  </div>
                                  <span className="text-slate-500">
                                    {proj.level} • {proj.progressPct}% complete
                                  </span>
                                </Link>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
          {/* PROFILE DETAILS */}
          <Card hoverEffect={false}>
            <CardHeader>
              <CardTitle className="text-base font-bold">Profile &amp; Preferences</CardTitle>
              <CardDescription className="text-xs">
                Manage your full name, weekly study budget, and LinkedIn profile reference.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="p-4 bg-white/5 rounded-xl border border-white/5 flex flex-col sm:flex-row items-center gap-6 mb-6 text-xs sm:text-sm">
                <div className="relative w-20 h-20 rounded-full border border-white/10 bg-white/5 flex items-center justify-center overflow-hidden shrink-0 group">
                  {previewUrl ? (
                    <Image
                      src={previewUrl}
                      alt="Profile Avatar Preview"
                      width={80}
                      height={80}
                      className="w-full h-full object-cover"
                      unoptimized={previewUrl.startsWith('data:') || previewUrl.startsWith('blob:')}
                    />
                  ) : (
                    <UserIcon className="w-8 h-8 text-slate-500" />
                  )}
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="absolute inset-0 bg-black/40 flex items-center justify-center opacity-0 group-hover:opacity-100 transition cursor-pointer"
                  >
                    <Camera className="w-5 h-5 text-white" />
                  </button>
                </div>

                <div className="space-y-2 w-full flex-1">
                  <h4 className="font-bold text-slate-200">Profile Image</h4>
                  <input
                    type="file"
                    ref={fileInputRef}
                    className="hidden"
                    accept=".jpg,.jpeg,.png,.webp"
                    onChange={handleAvatarChange}
                  />
                  <div className="flex gap-2">
                    <Button type="button" variant="outline" size="sm" onClick={() => fileInputRef.current?.click()}>
                      Choose Image
                    </Button>
                    <Button
                      type="button"
                      variant="glow"
                      size="sm"
                      isLoading={isUploadingAvatar}
                      onClick={() => void handleSaveAvatar()}
                    >
                      Save Avatar
                    </Button>
                  </div>
                </div>
              </div>

              <form onSubmit={handleSaveProfile} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <Input
                    label="Full Name"
                    value={profileName}
                    onChange={(e) => setProfileName(e.target.value)}
                  />
                  <Input
                    label="Weekly Study Hours (1–168)"
                    type="number"
                    min={1}
                    max={168}
                    value={String(weeklyHours)}
                    onChange={(e) => setWeeklyHours(Math.max(1, Math.min(168, Number(e.target.value) || 1)))}
                  />
                </div>

                <Input
                  label="LinkedIn Profile URL (Reference Only)"
                  value={linkedinUrl}
                  onChange={(e) => setLinkedinUrl(e.target.value)}
                  leftIcon={<Linkedin className="w-4 h-4" />}
                />

                <Button type="submit" variant="premium" className="h-11 w-full text-xs font-semibold">
                  Save Profile Changes
                </Button>
              </form>
            </CardContent>
          </Card>

          {/* RESUME MANAGEMENT */}
          <Card hoverEffect={false}>
            <CardHeader>
              <CardTitle className="text-base font-bold flex items-center gap-2">
                <FileText className="w-4 h-4 text-indigo-400" />
                <span>Resume &amp; Parsed Profile</span>
                {resumeStatus && <Badge variant={resumeStatus === 'READY' ? 'success' : 'default'}>{resumeStatus}</Badge>}
              </CardTitle>
              <CardDescription className="text-xs">
                Re-upload a resume PDF, paste text to re-parse, or edit parsed sections.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              <ResumeCard
                storagePath={resumeStoragePath}
                fileName={resumeFileName}
                sizeBytes={resumeSizeBytes}
                uploadedAt={resumeUploadedAt}
                parseStatus={resumeStatus}
                parseError={resumeError}
                detectedSkills={skills}
                onUploaded={async (payload) => {
                  setResumeStoragePath(payload.path);
                  setResumeFileName(payload.fileName);
                  if (typeof payload.sizeBytes === 'number') {
                    setResumeSizeBytes(payload.sizeBytes);
                  }
                  if (payload.uploadedAt) {
                    setResumeUploadedAt(payload.uploadedAt);
                  }
                  const status = payload.parseStatus ?? 'PENDING';
                  setResumeStatus(status);
                  setResumeError(payload.error ?? null);
                  if (status === 'FAILED') {
                    toast.error(payload.error || 'no text found, please paste your resume text');
                  } else if (status === 'READY') {
                    await Promise.all([loadResume(), loadSkills()]);
                    revalidatePilotData('readiness');
                    revalidatePilotData('user-shell');
                  }
                }}
                onRemoved={async () => {
                  setResumeStoragePath(null);
                  setResumeFileName(null);
                  setResumeSizeBytes(null);
                  setResumeUploadedAt(null);
                  setResumeStatus(null);
                  setResumeError(null);
                  setParsedResume(null);
                  setParsedSkillsInput('');
                  await loadSkills();
                  revalidatePilotData('readiness');
                  revalidatePilotData('user-shell');
                }}
                onSkillsChanged={async () => {
                  await loadSkills();
                  revalidatePilotData('readiness');
                }}
              />

              <div className="space-y-2">
                <label className="text-xs font-semibold text-slate-300 block">
                  Re-parse from Pasted Text
                </label>
                <textarea
                  rows={3}
                  placeholder="Paste updated resume text..."
                  value={resumeText}
                  onChange={(e) => setResumeText(e.target.value)}
                  className="w-full bg-[var(--input-bg)] text-xs text-white placeholder-slate-500 p-3 rounded-xl border border-indigo-500/20 focus:outline-none focus:border-indigo-400 resize-none"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="premium"
                  isLoading={isParsingText}
                  onClick={() => void handleParsePastedResume()}
                >
                  Re-parse Resume Text
                </Button>
              </div>

              {parsedResume && (
                <div className="rounded-xl border border-white/10 bg-white/[0.02] p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-white">Edit Parsed Data</span>
                    <Button
                      type="button"
                      size="sm"
                      variant="glow"
                      isLoading={isSavingResumeEdits}
                      onClick={() => void handleSaveParsedResumeEdits()}
                    >
                      Save Parsed Edits
                    </Button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <Input
                      label="Parsed Name"
                      value={parsedResume.contact.name}
                      onChange={(e) =>
                        setParsedResume({
                          ...parsedResume,
                          contact: { ...parsedResume.contact, name: e.target.value },
                        })
                      }
                    />
                    <Input
                      label="Parsed Email"
                      value={parsedResume.contact.email}
                      onChange={(e) =>
                        setParsedResume({
                          ...parsedResume,
                          contact: { ...parsedResume.contact, email: e.target.value },
                        })
                      }
                    />
                  </div>
                  <div>
                    <label className="text-xs font-medium text-slate-300 block mb-1">
                      Parsed Skills (comma-separated)
                    </label>
                    <input
                      type="text"
                      value={parsedSkillsInput}
                      onChange={(e) => setParsedSkillsInput(e.target.value)}
                      className="w-full bg-[var(--input-bg)] text-slate-100 text-xs rounded-xl border border-[var(--input-border)] px-3 py-2.5 focus:outline-none"
                    />
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          {/* SKILLS PORTFOLIO */}
          <Card hoverEffect={false}>
            <CardHeader className="flex flex-row items-center justify-between gap-2">
              <div>
                <CardTitle className="text-base font-bold">Verified Skills</CardTitle>
                <CardDescription className="text-xs">
                  Add catalog skills, confirm inferred ones, dismiss unwanted skills, or rebuild.
                </CardDescription>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={skillBusy}
                onClick={() => void handleRebuildSkills()}
                leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
              >
                Rebuild
              </Button>
            </CardHeader>
            <CardContent className="space-y-4">
              {availableAddSkills.length > 0 && (
                <div className="flex items-center gap-2">
                  <select
                    aria-label="Select skill to add"
                    value={addSkillId}
                    onChange={(e) => setAddSkillId(e.target.value)}
                    className="flex-1 bg-[var(--input-bg)] text-xs text-slate-200 rounded-xl border border-[var(--input-border)] px-3 py-2 focus:outline-none"
                  >
                    <option value="">Select skill from catalog...</option>
                    {availableAddSkills.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.category})
                      </option>
                    ))}
                  </select>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={!addSkillId || skillBusy}
                    onClick={() => void handleAddCatalogSkill()}
                    leftIcon={<Plus className="w-3.5 h-3.5" />}
                  >
                    Add
                  </Button>
                </div>
              )}

              <div className="space-y-2">
                {skills.length === 0 ? (
                  <p className="text-xs text-slate-500 italic">No verified skills recorded yet.</p>
                ) : (
                  skills.map((skill) => (
                    <div
                      key={skill.skillId}
                      className="rounded-xl border border-white/10 bg-white/[0.02] p-2.5 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-white truncate">{skill.name}</span>
                          <Badge variant="default" className="text-[10px]">
                            {Math.round(skill.confidence * 100)}%
                          </Badge>
                        </div>
                        <p className="text-[11px] text-slate-400 truncate">{skill.evidenceSummary}</p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {skill.needsConfirmation && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={skillBusy}
                            onClick={() => void handleConfirmSkill(skill.skillId)}
                          >
                            Confirm
                          </Button>
                        )}
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={skillBusy}
                          onClick={() => void handleDismissSkill(skill.skillId)}
                        >
                          Dismiss
                        </Button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Right Column */}
        <div className="space-y-8">
          {/* GITHUB OAUTH INTEGRATION */}
          <Card hoverEffect={false}>
            <CardHeader>
              <CardTitle className="text-base font-bold flex items-center gap-2">
                <Github className="w-4 h-4 text-indigo-400" />
                <span>GitHub Connection</span>
              </CardTitle>
              <CardDescription className="text-xs">
                Server-side GitHub OAuth with AES-256-GCM encrypted token storage.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 text-xs">
              <div className="p-3.5 rounded-xl border border-white/10 bg-white/5 flex items-center justify-between gap-2">
                <div>
                  <p className="font-bold text-white">
                    {userShell?.hasGithub ? `Connected: @${userShell.githubUsername}` : 'Not Connected'}
                  </p>
                  <p className="text-[11px] text-slate-400">
                    {userShell?.hasGithub
                      ? 'Repository scan and webhook suggestions active.'
                      : 'Optional: connect OAuth to scan repos.'}
                  </p>
                </div>
                {userShell?.hasGithub ? (
                  <Badge variant="success">Active</Badge>
                ) : (
                  <a
                    href="/api/github/connect?next=%2Fdashboard%2Fsettings"
                    className="inline-flex items-center rounded-xl bg-indigo-600 hover:bg-indigo-500 px-3 py-1.5 text-xs font-semibold text-white shrink-0"
                  >
                    Connect GitHub
                  </a>
                )}
              </div>

              {userShell?.hasGithub && (
                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    isLoading={gitLoading}
                    className="flex-1"
                    onClick={() => void handleSyncGithub()}
                  >
                    Sync now
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    isLoading={gitLoading}
                    className="flex-1 text-rose-300"
                    onClick={() => void handleDisconnectGithub()}
                  >
                    Disconnect
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>

          {/* DATA EXPORT & PRIVACY */}
          <Card hoverEffect={false}>
            <CardHeader>
              <CardTitle className="text-base font-bold text-indigo-300 flex items-center gap-2">
                <ShieldCheck className="w-4 h-4" />
                <span>Data Export &amp; Privacy</span>
              </CardTitle>
              <CardDescription className="text-xs">
                Download your data or review privacy protections.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4 text-xs text-slate-400">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void handleExportData()}
                disabled={isExporting}
                leftIcon={isExporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                className="h-10 w-full"
              >
                {isExporting ? 'Exporting...' : 'Export My Data (JSON)'}
              </Button>

              <div className="p-3 rounded-xl border border-white/10 bg-white/[0.02] space-y-1.5">
                <p className="font-semibold text-slate-200 flex items-center gap-1.5">
                  <Info className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                  Privacy Notice
                </p>
                <p className="text-[11px] leading-relaxed text-slate-400">
                  We never scrape LinkedIn URLs (stored only as a profile reference link), never store raw GitHub tokens unencrypted (AES-256-GCM at rest), and only parse resume PDFs or pasted resume text you explicitly submit. Deleting your account schedules permanent erasure after a 30-day recovery window.
                </p>
                <div className="flex items-center gap-4 pt-1 text-[11px]">
                  <Link href="/privacy" className="text-indigo-400 hover:underline">
                    Privacy Policy
                  </Link>
                  <Link href="/terms" className="text-indigo-400 hover:underline">
                    Terms of Service
                  </Link>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* DANGER OPERATIONS */}
          <Card hoverEffect={false} className="border-rose-500/20">
            <CardHeader>
              <CardTitle className="text-base font-bold text-rose-300 flex items-center gap-2">
                <AlertCircle className="w-4 h-4" />
                <span>Account Operations</span>
              </CardTitle>
              <CardDescription className="text-xs">Reset onboarding draft or schedule account deletion.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  resetOnboarding();
                  toast.success('Onboarding draft reset.');
                }}
                className="h-10 w-full text-xs"
                leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
              >
                Reset Onboarding Draft
              </Button>

              <Button
                type="button"
                variant="outline"
                className="w-full h-11 border-rose-500/25 hover:bg-rose-500/10 text-rose-400 hover:text-white text-xs font-semibold"
                leftIcon={<Trash2 className="w-4 h-4 shrink-0" />}
                onClick={() => void handleDeleteAccount()}
                disabled={isDeletingAccount}
              >
                {isDeletingAccount ? 'Deleting...' : 'Delete Account (30-day Recovery)'}
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}

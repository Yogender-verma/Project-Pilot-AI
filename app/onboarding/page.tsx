'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { motion, AnimatePresence } from 'framer-motion';
import {
  User,
  Code,
  Target,
  FileText,
  Clock,
  Eye,
  ArrowLeft,
  ArrowRight,
  Sparkles,
  CheckCircle,
  Search,
  Plus,
  X,
  Loader2,
  AlertCircle,
  RefreshCw,
  Check,
  Trash2,
} from 'lucide-react';
import { Github, Linkedin } from '@/components/ui/BrandIcons';
import { useAppStore } from '@/store/useAppStore';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Card, CardContent, CardFooter } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Progress } from '@/components/ui/Progress';
import { ResumeCard } from '@/components/profile/ResumeCard';
import { ThemeToggle } from '@/components/ui/ThemeToggle';
import { normalizeIanaTimeZone } from '@/lib/validation/timezone';
import {
  addManualUserSkill,
  confirmUserSkill,
  dismissUserSkill,
} from '@/app/actions/skillActions';
import {
  getOnboardingBootstrapAction,
  saveOnboardingProfileAction,
} from '@/app/actions/onboardingActions';
import { clearPilotDataCache } from '@/hooks/usePilotData';
import { validateOnboardingStep } from '@/lib/onboarding/schemas';

interface CatalogSkill {
  id: string;
  slug: string;
  name: string;
  category: string;
}

interface SkillGroup {
  category: string;
  skills: CatalogSkill[];
}

interface RoleOption {
  id: string;
  slug: string;
  name: string;
  description: string | null;
}

interface EditableParsedResume {
  contact: {
    name: string;
    email: string;
    phone: string;
    location: string;
  };
  education: Array<{
    institution: string;
    degree: string;
    field: string;
    period: string;
  }>;
  experience: Array<{
    company: string;
    role: string;
    period: string;
    highlights: string[];
  }>;
  projects: Array<{
    name: string;
    description: string;
    tech: string[];
  }>;
  skills: string[];
  links: string[];
}

interface UnifiedUserSkill {
  skillId: string;
  slug: string;
  name: string;
  category: string;
  source: string;
  confidence: number;
  needsConfirmation: boolean;
  dismissed: boolean;
  evidenceSummary: string;
}

function normalizeParsedResume(raw: unknown): EditableParsedResume {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const contactRaw =
    obj.contact && typeof obj.contact === 'object' ? (obj.contact as Record<string, unknown>) : {};

  return {
    contact: {
      name: typeof contactRaw.name === 'string' ? contactRaw.name : '',
      email: typeof contactRaw.email === 'string' ? contactRaw.email : '',
      phone: typeof contactRaw.phone === 'string' ? contactRaw.phone : '',
      location: typeof contactRaw.location === 'string' ? contactRaw.location : '',
    },
    education: Array.isArray(obj.education)
      ? obj.education.map((e) => {
          const item = (e && typeof e === 'object' ? e : {}) as Record<string, unknown>;
          return {
            institution: typeof item.institution === 'string' ? item.institution : '',
            degree: typeof item.degree === 'string' ? item.degree : '',
            field: typeof item.field === 'string' ? item.field : '',
            period: typeof item.period === 'string' ? item.period : '',
          };
        })
      : [],
    experience: Array.isArray(obj.experience)
      ? obj.experience.map((e) => {
          const item = (e && typeof e === 'object' ? e : {}) as Record<string, unknown>;
          return {
            company: typeof item.company === 'string' ? item.company : '',
            role: typeof item.role === 'string' ? item.role : '',
            period: typeof item.period === 'string' ? item.period : '',
            highlights: Array.isArray(item.highlights)
              ? item.highlights.filter((h): h is string => typeof h === 'string')
              : [],
          };
        })
      : [],
    projects: Array.isArray(obj.projects)
      ? obj.projects.map((p) => {
          const item = (p && typeof p === 'object' ? p : {}) as Record<string, unknown>;
          return {
            name: typeof item.name === 'string' ? item.name : '',
            description: typeof item.description === 'string' ? item.description : '',
            tech: Array.isArray(item.tech)
              ? item.tech.filter((t): t is string => typeof t === 'string')
              : [],
          };
        })
      : [],
    skills: Array.isArray(obj.skills)
      ? obj.skills.filter((s): s is string => typeof s === 'string')
      : [],
    links: Array.isArray(obj.links)
      ? obj.links.filter((l): l is string => typeof l === 'string')
      : [],
  };
}

export default function OnboardingPage() {
  const router = useRouter();
  const {
    onboardingData,
    onboardingStep,
    setOnboardingField,
    setOnboardingStep,
    resetOnboarding,
  } = useAppStore();

  const [isInitialLoading, setIsInitialLoading] = useState(true);
  const [initError, setInitError] = useState<string | null>(null);
  const [stepError, setStepError] = useState<string | null>(null);

  // Catalog state (Step 2 & 3)
  const [skillCatalog, setSkillCatalog] = useState<CatalogSkill[]>([]);
  const [skillGroups, setSkillGroups] = useState<SkillGroup[]>([]);
  const [skillSearch, setSkillSearch] = useState('');
  const [roles, setRoles] = useState<RoleOption[]>([]);

  // Resume state (Step 4)
  const [resumeStatus, setResumeStatus] = useState<string | null>(null);
  const [resumeError, setResumeError] = useState<string | null>(null);
  const [resumeSizeBytes, setResumeSizeBytes] = useState<number | null>(null);
  const [resumeUploadedAt, setResumeUploadedAt] = useState<string | null>(null);
  const [parsedResume, setParsedResume] = useState<EditableParsedResume | null>(null);
  const [parsedSkillsInput, setParsedSkillsInput] = useState('');
  const [isSavingResumeEdits, setIsSavingResumeEdits] = useState(false);
  const [resumeEditMessage, setResumeEditMessage] = useState<string | null>(null);
  const [showPasteFallback, setShowPasteFallback] = useState(false);
  const [pastedResumeText, setPastedResumeText] = useState('');
  const [isParsingText, setIsParsingText] = useState(false);

  // GitHub state (Step 5)
  const [hasGithub, setHasGithub] = useState(false);
  const [githubUsername, setGithubUsername] = useState<string | null>(null);
  const [githubError, setGithubError] = useState<string | null>(null);

  // Final Review unified skills & submit (Step 8)
  const [reviewSkills, setReviewSkills] = useState<UnifiedUserSkill[]>([]);
  const [isLoadingReviewSkills, setIsLoadingReviewSkills] = useState(false);
  const [reviewSkillsError, setReviewSkillsError] = useState<string | null>(null);
  const [reviewSkillBusyId, setReviewSkillBusyId] = useState<string | null>(null);
  const [quickAddSkillId, setQuickAddSkillId] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const hydratedRef = useRef(false);

  const fetchResumeStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/resumes', { method: 'GET', cache: 'no-store' });
      if (res.status === 404) {
        setResumeStatus(null);
        setParsedResume(null);
        return null;
      }
      if (!res.ok) return null;
      const json = await res.json();
      if (json.path && !useAppStore.getState().onboardingData.resumeName) {
        const cleanName = String(json.fileName || json.path);
        setOnboardingField('resumeName', cleanName);
        setOnboardingField('resumeFile', String(json.path));
      }
      if (typeof json.sizeBytes === 'number') {
        setResumeSizeBytes(json.sizeBytes);
      }
      if (typeof json.uploadedAt === 'string') {
        setResumeUploadedAt(json.uploadedAt);
      }
      const profile = json.resumeProfile;
      if (profile) {
        setResumeStatus(profile.status || null);
        setResumeError(profile.error || null);
        if (profile.status === 'FAILED') {
          setShowPasteFallback(true);
        }
        if (profile.parsedJson) {
          const normalized = normalizeParsedResume(profile.parsedJson);
          setParsedResume(normalized);
          setParsedSkillsInput(normalized.skills.join(', '));
        }
        return profile.status as string;
      }
      return null;
    } catch {
      return null;
    }
  }, [setOnboardingField]);

  const loadInitialData = useCallback(async () => {
    setIsInitialLoading(true);
    setInitError(null);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const bootstrap = await Promise.race([
        getOnboardingBootstrapAction(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error('Onboarding took too long to load. Please retry.')),
            15_000,
          );
        }),
      ]);

      const {
        shell: shellRes,
        roles: rolesRes,
        skills,
        skillGroups: groups,
        resumePath,
        resumeProfile,
      } = bootstrap;

      setRoles(rolesRes);
      setSkillCatalog(skills);
      setSkillGroups(groups);
      setHasGithub(shellRes.hasGithub);
      setGithubUsername(shellRes.githubUsername);

      if (!hydratedRef.current) {
        hydratedRef.current = true;
        const draft = useAppStore.getState().onboardingData;
        if (!draft.fullName && shellRes.fullName) {
          setOnboardingField('fullName', shellRes.fullName);
        }
        if (!draft.email && shellRes.email) {
          setOnboardingField('email', shellRes.email);
        }
        if (!draft.targetRoleId && shellRes.targetRoleId) {
          setOnboardingField('targetRoleId', shellRes.targetRoleId);
          setOnboardingField('dreamRole', shellRes.targetRoleName || shellRes.dreamRole || '');
        }
        if (!draft.githubUrl && shellRes.githubUrl) {
          setOnboardingField('githubUrl', shellRes.githubUrl);
        }
        if (!draft.linkedinUrl && shellRes.linkedinUrl) {
          setOnboardingField('linkedinUrl', shellRes.linkedinUrl);
        }
        if (shellRes.weeklyHours && draft.weeklyHours === 10) {
          setOnboardingField('weeklyHours', shellRes.weeklyHours);
        }
        if (resumePath && !draft.resumeName) {
          const cleanName = String(resumePath).split('/').pop() || 'resume.pdf';
          setOnboardingField('resumeName', cleanName);
          setOnboardingField('resumeFile', String(resumePath));
        }
      }

      if (resumeProfile) {
        setResumeStatus(resumeProfile.status || null);
        setResumeError(resumeProfile.error || null);
        if (resumeProfile.status === 'FAILED') {
          setShowPasteFallback(true);
        }
        if (resumeProfile.parsedJson) {
          const normalized = normalizeParsedResume(resumeProfile.parsedJson);
          setParsedResume(normalized);
          setParsedSkillsInput(normalized.skills.join(', '));
        }
      } else {
        setResumeStatus(null);
        setParsedResume(null);
      }

      if (resumePath) {
        void fetchResumeStatus();
      }

      if (typeof window !== 'undefined') {
        const params = new URLSearchParams(window.location.search);
        const stepParam = Number(params.get('step'));
        if (Number.isInteger(stepParam) && stepParam >= 1 && stepParam <= 9) {
          setOnboardingStep(stepParam);
        }
        const ghErr = params.get('github_error');
        if (ghErr) {
          setGithubError(ghErr);
        }
      }
    } catch (err) {
      setInitError(err instanceof Error ? err.message : 'Failed to load onboarding data.');
    } finally {
      if (timer) clearTimeout(timer);
      setIsInitialLoading(false);
    }
  }, [fetchResumeStatus, setOnboardingField, setOnboardingStep]);

  useEffect(() => {
    void loadInitialData();
  }, [loadInitialData]);

  // Poll GET /api/resumes while status is PENDING or PARSING
  useEffect(() => {
    if (resumeStatus !== 'PENDING' && resumeStatus !== 'PARSING') return;
    const timer = setInterval(() => {
      void fetchResumeStatus();
    }, 2500);
    return () => clearInterval(timer);
  }, [resumeStatus, fetchResumeStatus]);

  const loadReviewSkills = useCallback(async () => {
    setIsLoadingReviewSkills(true);
    setReviewSkillsError(null);
    try {
      const res = await fetch('/api/skills', { method: 'GET', cache: 'no-store' });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody?.error || 'Failed to load skill profile.');
      }
      const data = await res.json();
      setReviewSkills(Array.isArray(data?.skills) ? data.skills : []);
    } catch (err) {
      setReviewSkillsError(err instanceof Error ? err.message : 'Failed to load skills.');
    } finally {
      setIsLoadingReviewSkills(false);
    }
  }, []);

  useEffect(() => {
    if (onboardingStep === 8) {
      void loadReviewSkills();
    }
  }, [onboardingStep, loadReviewSkills]);

  const steps = [
    { id: 1, title: 'Personal Info', icon: User },
    { id: 2, title: 'Skills Selection', icon: Code },
    { id: 3, title: 'Dream Role', icon: Target },
    { id: 4, title: 'Resume Upload', icon: FileText },
    { id: 5, title: 'GitHub Link', icon: Github },
    { id: 6, title: 'LinkedIn', icon: Linkedin },
    { id: 7, title: 'Weekly Time', icon: Clock },
    { id: 8, title: 'Final Review', icon: Eye },
  ];

  const selectedCatalogSkills = useMemo(() => {
    const idSet = new Set(onboardingData.manualSkillIds);
    return skillCatalog.filter((s) => idSet.has(s.id));
  }, [skillCatalog, onboardingData.manualSkillIds]);

  const filteredSkillGroups = useMemo(() => {
    const q = skillSearch.trim().toLowerCase();
    const idSet = new Set(onboardingData.manualSkillIds);
    return skillGroups
      .map((group) => ({
        category: group.category,
        skills: group.skills.filter(
          (s) =>
            !idSet.has(s.id) &&
            (q === '' ||
              s.name.toLowerCase().includes(q) ||
              s.slug.toLowerCase().includes(q) ||
              group.category.toLowerCase().includes(q)),
        ),
      }))
      .filter((g) => g.skills.length > 0);
  }, [skillGroups, skillSearch, onboardingData.manualSkillIds]);

  const toggleManualSkill = (skillId: string) => {
    setStepError(null);
    const current = onboardingData.manualSkillIds;
    if (current.includes(skillId)) {
      setOnboardingField(
        'manualSkillIds',
        current.filter((id) => id !== skillId),
      );
    } else {
      setOnboardingField('manualSkillIds', [...current, skillId]);
    }
  };

  const handleParsePastedResume = async () => {
    if (!pastedResumeText.trim()) {
      setResumeError('no text found, please paste your resume text');
      return;
    }
    setIsParsingText(true);
    setResumeError(null);
    setResumeEditMessage(null);
    try {
      const res = await fetch('/api/resumes/parse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rawText: pastedResumeText }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json?.error || 'Failed to parse resume text.');
      }
      setResumeStatus('READY');
      if (json.parsedJson) {
        const normalized = normalizeParsedResume(json.parsedJson);
        setParsedResume(normalized);
        setParsedSkillsInput(normalized.skills.join(', '));
      }
      setResumeEditMessage(
        json.rateLimited
          ? 'Saved structured resume details using fast local extraction (AI quota limited).'
          : 'Parsed resume text and updated your skill evidence.',
      );
      setShowPasteFallback(false);
    } catch (err) {
      setResumeError(err instanceof Error ? err.message : 'Failed to parse resume text.');
    } finally {
      setIsParsingText(false);
    }
  };

  const handleSaveParsedResumeEdits = async () => {
    if (!parsedResume) return;
    setIsSavingResumeEdits(true);
    setResumeError(null);
    setResumeEditMessage(null);
    try {
      const cleanedSkills = parsedSkillsInput
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const payload: EditableParsedResume = {
        ...parsedResume,
        skills: cleanedSkills,
        education: parsedResume.education.filter((e) => e.institution.trim().length > 0),
        experience: parsedResume.experience.filter((e) => e.company.trim().length > 0),
        projects: parsedResume.projects.filter((p) => p.name.trim().length > 0),
      };

      const res = await fetch('/api/resumes/parse', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ parsedJson: payload }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json?.error || 'Failed to save resume edits.');
      }
      if (json.parsedJson) {
        const normalized = normalizeParsedResume(json.parsedJson);
        setParsedResume(normalized);
        setParsedSkillsInput(normalized.skills.join(', '));
      }
      setResumeEditMessage('Saved edits and updated detected skills.');
    } catch (err) {
      setResumeError(err instanceof Error ? err.message : 'Failed to save resume edits.');
    } finally {
      setIsSavingResumeEdits(false);
    }
  };

  const handleConfirmSkill = async (skillId: string) => {
    setReviewSkillBusyId(skillId);
    setReviewSkillsError(null);
    try {
      await confirmUserSkill({ skillId });
      await loadReviewSkills();
    } catch (err) {
      setReviewSkillsError(err instanceof Error ? err.message : 'Failed to confirm skill.');
    } finally {
      setReviewSkillBusyId(null);
    }
  };

  const handleDismissSkill = async (skillId: string) => {
    setReviewSkillBusyId(skillId);
    setReviewSkillsError(null);
    try {
      await dismissUserSkill({ skillId });
      await loadReviewSkills();
    } catch (err) {
      setReviewSkillsError(err instanceof Error ? err.message : 'Failed to dismiss skill.');
    } finally {
      setReviewSkillBusyId(null);
    }
  };

  const handleQuickAddReviewSkill = async (skillId: string) => {
    if (!skillId) return;
    setReviewSkillBusyId(skillId);
    setReviewSkillsError(null);
    try {
      await addManualUserSkill({ skillId });
      setQuickAddSkillId('');
      await loadReviewSkills();
    } catch (err) {
      setReviewSkillsError(err instanceof Error ? err.message : 'Failed to add skill.');
    } finally {
      setReviewSkillBusyId(null);
    }
  };

  const handleFinalSubmit = async () => {
    setSubmitError(null);
    const check = validateOnboardingStep(8, onboardingData);
    if (!check.valid) {
      setSubmitError(check.error);
      return;
    }

    setIsSubmitting(true);
    try {
      let browserTz = 'UTC';
      try {
        browserTz = normalizeIanaTimeZone(
          Intl.DateTimeFormat().resolvedOptions().timeZone,
          'UTC',
        );
      } catch {
        browserTz = 'UTC';
      }

      const res = await saveOnboardingProfileAction({
        fullName: onboardingData.fullName,
        targetRoleId: onboardingData.targetRoleId,
        manualSkillIds: onboardingData.manualSkillIds,
        githubUrl: onboardingData.githubUrl || undefined,
        linkedinUrl: onboardingData.linkedinUrl || undefined,
        weeklyHours: onboardingData.weeklyHours,
        timezone: browserTz,
        completeOnboarding: true,
      });

      if (!res.success) {
        setSubmitError(res.error || 'Could not save onboarding profile.');
        setIsSubmitting(false);
        return;
      }

      clearPilotDataCache();
      resetOnboarding();
      router.push('/dashboard/roadmaps');
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Failed to generate roadmap.');
      setIsSubmitting(false);
    }
  };

  const handleNext = () => {
    setStepError(null);
    const check = validateOnboardingStep(onboardingStep, onboardingData);
    if (!check.valid) {
      setStepError(check.error);
      return;
    }
    if (onboardingStep < 8) {
      setOnboardingStep(onboardingStep + 1);
    } else {
      void handleFinalSubmit();
    }
  };

  const handleBack = () => {
    setStepError(null);
    if (onboardingStep > 1) {
      setOnboardingStep(onboardingStep - 1);
    }
  };

  if (isInitialLoading) {
    return (
      <div
        className="min-h-screen flex flex-col items-center justify-center p-6 transition-colors duration-300"
        style={{ backgroundColor: 'var(--background)', color: 'var(--foreground)' }}
      >
        <Loader2 className="w-8 h-8 animate-spin text-indigo-400 mb-3" />
        <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>Loading your onboarding cockpit...</p>
      </div>
    );
  }

  if (initError) {
    return (
      <div
        className="min-h-screen flex flex-col items-center justify-center p-6 transition-colors duration-300"
        style={{ backgroundColor: 'var(--background)', color: 'var(--foreground)' }}
      >
        <Card className="border-rose-500/30 max-w-md w-full p-6 text-center space-y-4">
          <AlertCircle className="w-8 h-8 text-rose-400 mx-auto" />
          <h2 className="text-lg font-bold" style={{ color: 'var(--text-primary)' }}>Unable to Load Onboarding</h2>
          <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>{initError}</p>
          <Button onClick={() => void loadInitialData()} leftIcon={<RefreshCw className="w-4 h-4" />}>
            Retry
          </Button>
        </Card>
      </div>
    );
  }

  const availableQuickAddSkills = skillCatalog.filter(
    (s) => !reviewSkills.some((rs) => rs.skillId === s.id && !rs.dismissed),
  );

  return (
    <div
      className="min-h-screen py-12 px-4 relative overflow-hidden flex flex-col justify-between transition-colors duration-300"
      style={{ backgroundColor: 'var(--background)', color: 'var(--foreground)' }}
    >
      <div className="dark:hidden absolute top-[-10%] right-[-10%] w-[45%] h-[45%] bg-indigo-500/5 rounded-full blur-[100px] pointer-events-none" />
      <div className="dark:hidden absolute bottom-[-10%] left-[-10%] w-[45%] h-[45%] bg-purple-500/5 rounded-full blur-[100px] pointer-events-none" />

      {/* Stepper Progress bar header */}
      <div className="max-w-4xl w-full mx-auto mb-8 z-10">
        <div
          className="flex items-center justify-between text-xs font-mono uppercase tracking-widest mb-4 px-2"
          style={{ color: 'var(--text-secondary)' }}
        >
          <span>Onboarding Progress</span>
          <div className="flex items-center gap-3">
            <span>Step {onboardingStep} of 8</span>
            <ThemeToggle size="sm" />
          </div>
        </div>
        <Progress value={(onboardingStep / 8) * 100} className="h-1.5" />

        {/* Horizontal step indicator */}
        <div className="hidden sm:flex items-center justify-between mt-6">
          {steps.map((s) => {
            const Icon = s.icon;
            const isCurrent = onboardingStep === s.id;
            const isCompleted = onboardingStep > s.id;

            return (
              <div
                key={s.id}
                className="flex flex-col items-center space-y-1.5 cursor-pointer"
                onClick={() => {
                  if (s.id <= onboardingStep) {
                    setStepError(null);
                    setOnboardingStep(s.id);
                  }
                }}
              >
                <div
                  className={`p-2.5 rounded-xl border transition-all ${
                    isCurrent
                      ? 'bg-indigo-600/20 border-indigo-400 text-indigo-300 shadow-[0_0_12px_rgba(99,102,241,0.15)]'
                      : isCompleted
                        ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400'
                        : 'bg-white/2 border-white/5 text-slate-500'
                  }`}
                >
                  <Icon className="w-4.5 h-4.5" />
                </div>
                <span
                  className={`text-[10px] font-bold ${
                    isCurrent
                      ? 'text-indigo-300'
                      : isCompleted
                        ? 'text-emerald-400'
                        : 'text-slate-500'
                  }`}
                >
                  {s.title}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Wizard Form Container */}
      <main className="max-w-xl w-full mx-auto flex-1 flex items-center justify-center z-10 py-6">
        <AnimatePresence mode="wait">
          <motion.div
            key={onboardingStep}
            initial={{ opacity: 0, x: 20 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -20 }}
            transition={{ duration: 0.25 }}
            className="w-full"
          >
            <Card className="p-2 sm:p-4">
              <CardContent className="pt-6 space-y-5">
                {/* STEP 1: PERSONAL INFORMATION */}
                {onboardingStep === 1 && (
                  <div className="space-y-5">
                    <div>
                      <h2 className="text-xl font-bold text-white mb-1.5">Personal Information</h2>
                      <p className="text-xs text-slate-400">
                        Confirm your display name before building your roadmap.
                      </p>
                    </div>
                    <Input
                      label="Full Name"
                      placeholder="Your full name"
                      value={onboardingData.fullName}
                      onChange={(e) => {
                        setStepError(null);
                        setOnboardingField('fullName', e.target.value);
                      }}
                      leftIcon={<User className="w-4.5 h-4.5" />}
                    />
                    <div className="rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-xs text-slate-300 flex items-center justify-between">
                      <span className="text-slate-400">Signed-in Email</span>
                      <span className="font-mono text-white">{onboardingData.email || '—'}</span>
                    </div>
                  </div>
                )}

                {/* STEP 2: SKILLS SELECTION */}
                {onboardingStep === 2 && (
                  <div className="space-y-5">
                    <div>
                      <h2 className="text-xl font-bold text-white mb-1.5">
                        Select Your Current Skills
                      </h2>
                      <p className="text-xs text-slate-400">
                        Pick skills from the verified catalog below. You can also extract more from your resume in Step 4.
                      </p>
                    </div>

                    {/* Selected tags */}
                    <div className="flex flex-wrap gap-1.5 border border-white/5 bg-white/2 rounded-xl p-3 min-h-12">
                      {selectedCatalogSkills.length === 0 ? (
                        <span className="text-xs text-slate-500 italic flex items-center">
                          No catalog skills selected yet. Search or click skills below...
                        </span>
                      ) : (
                        selectedCatalogSkills.map((skill) => (
                          <Badge
                            key={skill.id}
                            variant="glow"
                            className="pr-1.5 flex items-center space-x-1.5"
                          >
                            <span>{skill.name}</span>
                            <button
                              type="button"
                              onClick={() => toggleManualSkill(skill.id)}
                              aria-label={`Remove ${skill.name}`}
                              className="hover:text-rose-400 shrink-0 cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </Badge>
                        ))
                      )}
                    </div>

                    {/* Search box */}
                    <div className="relative">
                      <label htmlFor="onboarding-skill-search" className="sr-only">
                        Search skills catalog
                      </label>
                      <Search
                        className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400"
                        aria-hidden="true"
                      />
                      <input
                        id="onboarding-skill-search"
                        type="text"
                        placeholder="Search skills by name or category..."
                        value={skillSearch}
                        onChange={(e) => setSkillSearch(e.target.value)}
                        style={{
                          backgroundColor: 'var(--input-bg)',
                          color: 'var(--text-primary)',
                          borderColor: 'var(--input-border)',
                        }}
                        className="w-full text-sm rounded-xl border px-4 py-3 pl-11 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                      />
                    </div>

                    {/* Grouped catalog skills */}
                    <div className="space-y-3 max-h-60 overflow-y-auto pr-1">
                      {filteredSkillGroups.length === 0 ? (
                        <p className="text-xs text-slate-500 italic">
                          {skillCatalog.length === 0
                            ? 'No active skills configured in database.'
                            : 'No matching unselected skills found.'}
                        </p>
                      ) : (
                        filteredSkillGroups.map((group) => (
                          <div key={group.category} className="space-y-1.5">
                            <span className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider">
                              {group.category}
                            </span>
                            <div className="flex flex-wrap gap-1.5">
                              {group.skills.map((skill) => (
                                <button
                                  key={skill.id}
                                  type="button"
                                  onClick={() => toggleManualSkill(skill.id)}
                                  className="px-2.5 py-1 bg-white/5 border border-white/10 hover:border-indigo-500/40 text-xs text-slate-300 hover:text-white rounded-lg transition-colors cursor-pointer flex items-center space-x-1"
                                >
                                  <Plus className="w-3 h-3 text-indigo-400" />
                                  <span>{skill.name}</span>
                                </button>
                              ))}
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )}

                {/* STEP 3: DREAM ROLE */}
                {onboardingStep === 3 && (
                  <div className="space-y-5">
                    <div>
                      <h2 className="text-xl font-bold text-white mb-1.5">
                        Select Your Target Role
                      </h2>
                      <p className="text-xs text-slate-400">
                        We evaluate your skill readiness and build your project roadmap from the selected role benchmarks.
                      </p>
                    </div>

                    {roles.length === 0 ? (
                      <div className="p-4 rounded-xl border border-amber-500/30 bg-amber-500/10 text-xs text-amber-200">
                        No active career roles found in the database.
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        {roles.map((role) => {
                          const isSelected = onboardingData.targetRoleId === role.id;
                          return (
                            <button
                              key={role.id}
                              type="button"
                              onClick={() => {
                                setStepError(null);
                                setOnboardingField('targetRoleId', role.id);
                                setOnboardingField('dreamRole', role.name);
                              }}
                              className={`w-full px-4 py-3 text-left rounded-xl border transition-all cursor-pointer ${
                                isSelected
                                  ? 'bg-indigo-500/15 border-indigo-400 text-indigo-200 shadow-[0_0_12px_rgba(99,102,241,0.18)]'
                                  : 'bg-white/2 border-white/10 text-slate-300 hover:bg-white/5'
                              }`}
                            >
                              <div className="flex items-center justify-between">
                                <span className="text-sm font-semibold text-white">{role.name}</span>
                                {isSelected && <CheckCircle className="w-4 h-4 text-indigo-400" />}
                              </div>
                              {role.description && (
                                <p className="text-xs text-slate-400 mt-1">{role.description}</p>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {/* STEP 4: RESUME UPLOAD & PARSE */}
                {onboardingStep === 4 && (
                  <div className="space-y-5">
                    <div>
                      <h2 className="text-xl font-bold text-white mb-1.5">
                        Upload Your Resume <span className="text-xs font-normal text-slate-400">(Optional)</span>
                      </h2>
                      <p className="text-xs text-slate-400">
                        Upload a PDF resume to parse experience, projects, and skills automatically, or paste text directly.
                      </p>
                    </div>

                    <ResumeCard
                      storagePath={onboardingData.resumeFile}
                      fileName={onboardingData.resumeName}
                      sizeBytes={resumeSizeBytes}
                      uploadedAt={resumeUploadedAt}
                      parseStatus={resumeStatus}
                      parseError={resumeError}
                      onUploaded={(response) => {
                        setOnboardingField('resumeName', response.fileName);
                        setOnboardingField('resumeFile', response.path);
                        if (typeof response.sizeBytes === 'number') {
                          setResumeSizeBytes(response.sizeBytes);
                        }
                        if (response.uploadedAt) {
                          setResumeUploadedAt(response.uploadedAt);
                        }
                        const status = response.parseStatus ?? 'PENDING';
                        setResumeStatus(status);
                        setResumeError(response.error ?? null);
                        setResumeEditMessage(null);
                        if (status === 'FAILED') {
                          setShowPasteFallback(true);
                          setParsedResume(null);
                        } else if (status === 'READY') {
                          setShowPasteFallback(false);
                          if (response.parsedJson) {
                            const normalized = normalizeParsedResume(response.parsedJson);
                            setParsedResume(normalized);
                            setParsedSkillsInput(normalized.skills.join(', '));
                          } else {
                            void fetchResumeStatus();
                          }
                          setResumeEditMessage('Resume PDF parsed and your skills were updated.');
                        }
                      }}
                      onRemoved={() => {
                        setOnboardingField('resumeName', null);
                        setOnboardingField('resumeFile', null);
                        setResumeSizeBytes(null);
                        setResumeUploadedAt(null);
                        setResumeStatus(null);
                        setParsedResume(null);
                        setResumeError(null);
                        setResumeEditMessage(null);
                      }}
                    />

                    {/* Status indicator */}
                    {(resumeStatus === 'PENDING' || resumeStatus === 'PARSING') && (
                      <div className="rounded-xl border border-indigo-500/30 bg-indigo-500/10 p-3 flex items-center justify-between text-xs text-indigo-200">
                        <div className="flex items-center space-x-2">
                          <Loader2 className="w-4 h-4 animate-spin text-indigo-400" />
                          <span>Status: {resumeStatus} — extracting structured profile...</span>
                        </div>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => void fetchResumeStatus()}
                          leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
                        >
                          Refresh
                        </Button>
                      </div>
                    )}

                    {resumeError && (
                      <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300 flex items-start space-x-2">
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                        <span>{resumeError}</span>
                      </div>
                    )}

                    {resumeEditMessage && (
                      <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-300">
                        {resumeEditMessage}
                      </div>
                    )}

                    {/* Editable parsed resume form when READY */}
                    {resumeStatus === 'READY' && parsedResume && (
                      <div className="rounded-xl border border-white/10 bg-white/5 p-4 space-y-4">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-semibold text-emerald-400 uppercase tracking-wider flex items-center space-x-1.5">
                            <CheckCircle className="w-4 h-4" />
                            <span>Parsed Resume (Editable)</span>
                          </span>
                          <Button
                            type="button"
                            size="sm"
                            variant="premium"
                            isLoading={isSavingResumeEdits}
                            onClick={() => void handleSaveParsedResumeEdits()}
                          >
                            Save Edits
                          </Button>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <Input
                            label="Contact Name"
                            value={parsedResume.contact.name}
                            onChange={(e) =>
                              setParsedResume({
                                ...parsedResume,
                                contact: { ...parsedResume.contact, name: e.target.value },
                              })
                            }
                          />
                          <Input
                            label="Contact Email"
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
                          <label className="block text-xs font-medium text-slate-300 mb-1.5">
                            Extracted Skills (comma-separated)
                          </label>
                          <input
                            type="text"
                            value={parsedSkillsInput}
                            onChange={(e) => setParsedSkillsInput(e.target.value)}
                            style={{
                              backgroundColor: 'var(--input-bg)',
                              color: 'var(--text-primary)',
                              borderColor: 'var(--input-border)',
                            }}
                            className="w-full text-xs rounded-xl border px-3 py-2.5 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                          />
                        </div>

                        {parsedResume.experience.length > 0 && (
                          <div className="space-y-2">
                            <span className="text-xs font-medium text-slate-300 block">
                              Experience ({parsedResume.experience.length})
                            </span>
                            {parsedResume.experience.map((exp, idx) => (
                              <div
                                key={idx}
                                className="grid grid-cols-2 gap-2 p-2.5 rounded-lg bg-[var(--input-bg)] border border-[var(--border-subtle)]"
                              >
                                <input
                                  type="text"
                                  placeholder="Company"
                                  value={exp.company}
                                  onChange={(e) => {
                                    const next = [...parsedResume.experience];
                                    next[idx] = { ...exp, company: e.target.value };
                                    setParsedResume({ ...parsedResume, experience: next });
                                  }}
                                  className="bg-transparent text-xs text-white border-b border-white/10 pb-1 focus:outline-none"
                                />
                                <input
                                  type="text"
                                  placeholder="Role"
                                  value={exp.role}
                                  onChange={(e) => {
                                    const next = [...parsedResume.experience];
                                    next[idx] = { ...exp, role: e.target.value };
                                    setParsedResume({ ...parsedResume, experience: next });
                                  }}
                                  className="bg-transparent text-xs text-slate-300 border-b border-white/10 pb-1 focus:outline-none"
                                />
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Paste fallback */}
                    <div className="space-y-2">
                      <button
                        type="button"
                        onClick={() => setShowPasteFallback((prev) => !prev)}
                        className="text-xs text-indigo-400 hover:text-indigo-300 underline cursor-pointer"
                      >
                        {showPasteFallback ? 'Hide pasted text form' : 'No PDF or scanned file? Paste resume text instead'}
                      </button>

                      {showPasteFallback && (
                        <div className="rounded-xl border border-indigo-500/20 bg-indigo-500/5 p-3 space-y-3">
                          <textarea
                            rows={4}
                            placeholder="Paste raw resume text here..."
                            value={pastedResumeText}
                            onChange={(e) => setPastedResumeText(e.target.value)}
                            className="w-full text-xs p-3 rounded-xl border border-indigo-500/20 focus:outline-none focus:border-indigo-400 resize-none"
                            style={{ backgroundColor: 'var(--input-bg)', color: 'var(--text-primary)' }}
                          />
                          <div className="flex justify-end">
                            <Button
                              type="button"
                              size="sm"
                              variant="premium"
                              isLoading={isParsingText}
                              onClick={() => void handleParsePastedResume()}
                            >
                              Parse Pasted Resume
                            </Button>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* STEP 5: GITHUB CONNECT (OPTIONAL) */}
                {onboardingStep === 5 && (
                  <div className="space-y-5">
                    <div>
                      <h2 className="text-xl font-bold text-white mb-1.5">
                        Connect GitHub <span className="text-xs font-normal text-slate-400">(Optional)</span>
                      </h2>
                      <p className="text-xs text-slate-400">
                        Connect GitHub OAuth to verify repository skills and project milestones automatically, or skip for now.
                      </p>
                    </div>

                    <div className="rounded-xl border border-white/10 bg-white/5 p-4 flex items-center justify-between">
                      <div className="flex items-center space-x-3">
                        <Github className="w-6 h-6 text-slate-200" />
                        <div>
                          <p className="text-sm font-semibold text-white">
                            {hasGithub ? `Connected as @${githubUsername || 'github'}` : 'GitHub Not Connected'}
                          </p>
                          <p className="text-xs text-slate-400">
                            {hasGithub
                              ? 'Repository metadata and milestone checks are enabled.'
                              : 'Everything works without GitHub — connect anytime from Settings.'}
                          </p>
                        </div>
                      </div>
                      {!hasGithub ? (
                        <a
                          href="/api/github/connect?next=%2Fonboarding%3Fstep%3D5"
                          className="inline-flex items-center justify-center rounded-xl border border-white/10 bg-white/5 hover:bg-white/10 px-3 py-1.5 text-xs font-semibold text-slate-200 transition-colors"
                        >
                          Connect GitHub
                        </a>
                      ) : (
                        <Badge variant="success">Connected</Badge>
                      )}
                    </div>

                    {githubError && (
                      <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">
                        {githubError}
                      </div>
                    )}

                    <Input
                      label="GitHub Profile URL (Optional)"
                      placeholder="https://github.com/username"
                      value={onboardingData.githubUrl}
                      onChange={(e) => {
                        setStepError(null);
                        setOnboardingField('githubUrl', e.target.value);
                      }}
                      leftIcon={<Github className="w-4.5 h-4.5" />}
                    />

                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => {
                          setStepError(null);
                          setOnboardingStep(6);
                        }}
                        className="text-xs text-slate-400 hover:text-white underline cursor-pointer"
                      >
                        Skip for now
                      </button>
                    </div>
                  </div>
                )}

                {/* STEP 6: LINKEDIN PROFILE URL (OPTIONAL REFERENCE) */}
                {onboardingStep === 6 && (
                  <div className="space-y-5">
                    <div>
                      <h2 className="text-xl font-bold text-white mb-1.5">
                        LinkedIn Profile <span className="text-xs font-normal text-slate-400">(Optional)</span>
                      </h2>
                      <p className="text-xs text-slate-400">
                        We never scrape external URLs. Optionally enter your LinkedIn URL as a profile reference link.
                      </p>
                    </div>

                    <Input
                      label="LinkedIn Profile URL (Optional Reference)"
                      placeholder="https://linkedin.com/in/username"
                      value={onboardingData.linkedinUrl}
                      onChange={(e) => {
                        setStepError(null);
                        setOnboardingField('linkedinUrl', e.target.value);
                      }}
                      leftIcon={<Linkedin className="w-4.5 h-4.5" />}
                    />

                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => {
                          setStepError(null);
                          setOnboardingStep(7);
                        }}
                        className="text-xs text-slate-400 hover:text-white underline cursor-pointer"
                      >
                        Skip for now
                      </button>
                    </div>
                  </div>
                )}

                {/* STEP 7: WEEKLY TIME */}
                {onboardingStep === 7 && (
                  <div className="space-y-6">
                    <div>
                      <h2 className="text-xl font-bold text-white mb-1.5">
                        Weekly Time Commitment
                      </h2>
                      <p className="text-xs text-slate-400">
                        How many hours per week can you dedicate to building roadmap projects?
                      </p>
                    </div>

                    <div className="space-y-4">
                      <div className="flex items-center justify-between font-mono">
                        <span className="text-xs text-slate-400 uppercase tracking-widest">
                          Weekly Budget
                        </span>
                        <span className="text-lg font-bold text-indigo-400">
                          {onboardingData.weeklyHours} Hours / Week
                        </span>
                      </div>

                      <div className="flex items-center space-x-4">
                        <span className="text-xs text-slate-500">1 hr</span>
                        <input
                          type="range"
                          min={1}
                          max={80}
                          step={1}
                          value={Math.min(80, onboardingData.weeklyHours)}
                          onChange={(e) => {
                            setStepError(null);
                            setOnboardingField('weeklyHours', parseInt(e.target.value, 10) || 1);
                          }}
                          className="flex-1 accent-indigo-500 h-2 bg-white/10 rounded-lg cursor-pointer"
                        />
                        <span className="text-xs text-slate-500">80 hrs</span>
                      </div>

                      <Input
                        label="Exact Weekly Hours (1–168)"
                        type="number"
                        min={1}
                        max={168}
                        value={String(onboardingData.weeklyHours)}
                        onChange={(e) => {
                          setStepError(null);
                          const parsed = parseInt(e.target.value, 10);
                          setOnboardingField('weeklyHours', Number.isNaN(parsed) ? 0 : parsed);
                        }}
                      />
                    </div>
                  </div>
                )}

                {/* STEP 8: FINAL REVIEW & SKILL CONFIRMATION */}
                {onboardingStep === 8 && (
                  <div className="space-y-5">
                    <div>
                      <h2 className="text-xl font-bold text-white mb-1.5">
                        Final Profile Review
                      </h2>
                      <p className="text-xs text-slate-400">
                        Verify your profile details and confirm or dismiss detected skills before generating your roadmap.
                      </p>
                    </div>

                    <div className="space-y-2.5 font-sans text-xs sm:text-sm text-slate-300">
                      <div className="grid grid-cols-3 gap-2 py-2 border-b border-white/5">
                        <span className="text-slate-500 font-semibold uppercase text-[10px] tracking-wider">
                          Name
                        </span>
                        <span className="col-span-2 text-white font-bold">
                          {onboardingData.fullName}
                        </span>
                      </div>
                      <div className="grid grid-cols-3 gap-2 py-2 border-b border-white/5">
                        <span className="text-slate-500 font-semibold uppercase text-[10px] tracking-wider">
                          Target Role
                        </span>
                        <span className="col-span-2 text-indigo-300 font-bold">
                          {onboardingData.dreamRole || onboardingData.targetRoleId}
                        </span>
                      </div>
                      <div className="grid grid-cols-3 gap-2 py-2 border-b border-white/5">
                        <span className="text-slate-500 font-semibold uppercase text-[10px] tracking-wider">
                          Resume
                        </span>
                        <span className="col-span-2 text-slate-200 font-medium truncate">
                          {resumeStatus
                            ? `${onboardingData.resumeName || 'Uploaded'} (${resumeStatus})`
                            : 'Skipped (optional)'}
                        </span>
                      </div>
                      <div className="grid grid-cols-3 gap-2 py-2 border-b border-white/5">
                        <span className="text-slate-500 font-semibold uppercase text-[10px] tracking-wider">
                          GitHub
                        </span>
                        <span className="col-span-2 text-slate-300 truncate font-mono text-xs">
                          {hasGithub
                            ? `Connected (@${githubUsername || 'github'})`
                            : onboardingData.githubUrl || 'Skipped (optional)'}
                        </span>
                      </div>
                      <div className="grid grid-cols-3 gap-2 py-2 border-b border-white/5">
                        <span className="text-slate-500 font-semibold uppercase text-[10px] tracking-wider">
                          Weekly Hours
                        </span>
                        <span className="col-span-2 text-white font-bold">
                          {onboardingData.weeklyHours} Hours / Week
                        </span>
                      </div>
                    </div>

                    {/* Unified UserSkill evidence review + confirmation */}
                    <div className="space-y-2.5 pt-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-slate-300 uppercase tracking-wider">
                          Skills & Evidence
                        </span>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => void loadReviewSkills()}
                          leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
                        >
                          Refresh
                        </Button>
                      </div>

                      {selectedCatalogSkills.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {selectedCatalogSkills.map((s) => (
                            <Badge key={s.id} variant="glow" className="text-[11px]">
                              {s.name} (selected)
                            </Badge>
                          ))}
                        </div>
                      )}

                      {isLoadingReviewSkills ? (
                        <div className="flex items-center space-x-2 text-xs text-slate-400 py-2">
                          <Loader2 className="w-4 h-4 animate-spin text-indigo-400" />
                          <span>Loading detected skills...</span>
                        </div>
                      ) : reviewSkillsError ? (
                        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300 flex items-center justify-between">
                          <span>{reviewSkillsError}</span>
                          <Button size="sm" variant="ghost" onClick={() => void loadReviewSkills()}>
                            Retry
                          </Button>
                        </div>
                      ) : reviewSkills.length === 0 ? (
                        <p className="text-xs text-slate-500 italic">
                          No server-extracted skills yet — selected skills above will be saved when you generate your roadmap.
                        </p>
                      ) : (
                        <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                          {reviewSkills
                            .filter((s) => !s.dismissed)
                            .map((s) => (
                              <div
                                key={s.skillId}
                                className="rounded-xl border border-white/10 bg-white/5 p-2.5 flex items-center justify-between gap-2"
                              >
                                <div className="min-w-0">
                                  <div className="flex items-center space-x-2">
                                    <span className="text-xs font-semibold text-white truncate">
                                      {s.name}
                                    </span>
                                    <Badge variant="default" className="text-[10px]">
                                      {Math.round(s.confidence * 100)}%
                                    </Badge>
                                    {s.needsConfirmation && (
                                      <Badge variant="warning" className="text-[10px]">
                                        Confirm
                                      </Badge>
                                    )}
                                  </div>
                                  <p className="text-[11px] text-slate-400 truncate mt-0.5">
                                    {s.evidenceSummary}
                                  </p>
                                </div>
                                <div className="flex items-center space-x-1 shrink-0">
                                  {s.needsConfirmation && (
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="outline"
                                      disabled={reviewSkillBusyId === s.skillId}
                                      aria-label={`Confirm ${s.name}`}
                                      onClick={() => void handleConfirmSkill(s.skillId)}
                                      leftIcon={<Check className="w-3.5 h-3.5 text-emerald-400" />}
                                    >
                                      Confirm
                                    </Button>
                                  )}
                                  <Button
                                    type="button"
                                    size="icon"
                                    variant="ghost"
                                    disabled={reviewSkillBusyId === s.skillId}
                                    aria-label={`Dismiss ${s.name}`}
                                    onClick={() => void handleDismissSkill(s.skillId)}
                                  >
                                    <Trash2 className="w-3.5 h-3.5 text-slate-400 hover:text-rose-400" />
                                  </Button>
                                </div>
                              </div>
                            ))}
                        </div>
                      )}

                      {availableQuickAddSkills.length > 0 && (
                        <div className="flex items-center space-x-2 pt-1">
                          <select
                            aria-label="Add additional skill"
                            value={quickAddSkillId}
                            onChange={(e) => setQuickAddSkillId(e.target.value)}
                            style={{
                              backgroundColor: 'var(--input-bg)',
                              color: 'var(--text-primary)',
                              borderColor: 'var(--input-border)',
                            }}
                            className="flex-1 text-xs rounded-xl border px-3 py-2 focus:outline-none"
                          >
                            <option value="">Add an additional skill...</option>
                            {availableQuickAddSkills.map((s) => (
                              <option key={s.id} value={s.id}>
                                {s.name} ({s.category})
                              </option>
                            ))}
                          </select>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={!quickAddSkillId || reviewSkillBusyId === quickAddSkillId}
                            onClick={() => void handleQuickAddReviewSkill(quickAddSkillId)}
                          >
                            Add
                          </Button>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {(stepError || submitError) && (
                  <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300 flex items-start space-x-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{submitError || stepError}</span>
                  </div>
                )}
              </CardContent>

              <CardFooter className="flex items-center justify-between border-t border-white/5 mt-6 pt-4">
                <Button
                  type="button"
                  variant="ghost"
                  onClick={handleBack}
                  disabled={isSubmitting}
                  className={onboardingStep === 1 ? 'opacity-0 pointer-events-none' : ''}
                  leftIcon={<ArrowLeft className="w-4.5 h-4.5" />}
                >
                  Back
                </Button>

                <Button
                  type="button"
                  variant={onboardingStep === 8 ? 'premium' : 'default'}
                  isLoading={isSubmitting}
                  onClick={handleNext}
                  rightIcon={
                    onboardingStep === 8 ? (
                      <Sparkles className="w-4.5 h-4.5" />
                    ) : (
                      <ArrowRight className="w-4.5 h-4.5" />
                    )
                  }
                >
                  {onboardingStep === 8 ? 'Generate my roadmap' : 'Next Step'}
                </Button>
              </CardFooter>
            </Card>
          </motion.div>
        </AnimatePresence>
      </main>

      {/* Cockpit footer info */}
      <footer className="text-center text-[10px] text-slate-500 font-mono tracking-widest uppercase mt-8">
        ProjectPilot AI Secure Cockpit &bull; Encryption Active
      </footer>
    </div>
  );
}

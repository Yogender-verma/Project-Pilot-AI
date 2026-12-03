'use client';

import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  ExternalLink,
  FileText,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { confirmUserSkill, dismissUserSkill } from '@/app/actions/skillActions';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { UploadZone, type UploadZoneResponse } from '@/components/ui/UploadZone';
import {
  extractDisplayPdfFileName,
  formatFileSizeBytes,
  parseTimestampIsoFromStoragePath,
} from '@/lib/storage/resumeDisplay';

export interface ResumeCardUploadedPayload {
  path: string;
  fileName: string;
  sizeBytes?: number | null;
  uploadedAt?: string | null;
  parseStatus?: 'PENDING' | 'READY' | 'FAILED' | null;
  error?: string;
  parsedJson?: unknown;
}

export interface ResumeCardSkillItem {
  skillId: string;
  name: string;
  confidence: number;
  needsConfirmation: boolean;
  dismissed?: boolean;
  evidenceSummary?: string;
}

export interface ResumeCardProps {
  storagePath: string | null;
  fileName: string | null;
  sizeBytes?: number | null;
  uploadedAt?: string | null;
  parseStatus: string | null;
  parseError?: string | null;
  detectedSkills?: ResumeCardSkillItem[];
  maxSizeMB?: number;
  onUploaded: (payload: ResumeCardUploadedPayload) => void | Promise<void>;
  onRemoved: () => void | Promise<void>;
  onSkillsChanged?: () => void | Promise<void>;
}

function formatUploadDate(value: string | null | undefined, storagePath: string | null): string {
  const iso = value || parseTimestampIsoFromStoragePath(storagePath);
  if (!iso) return 'Date unavailable';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return 'Date unavailable';
  return dt.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function statusBadgeVariant(status: string | null): 'success' | 'danger' | 'default' {
  if (status === 'READY') return 'success';
  if (status === 'FAILED') return 'danger';
  return 'default';
}

export function ResumeCard({
  storagePath,
  fileName,
  sizeBytes,
  uploadedAt,
  parseStatus,
  parseError,
  detectedSkills,
  maxSizeMB = 10,
  onUploaded,
  onRemoved,
  onSkillsChanged,
}: ResumeCardProps) {
  const replaceInputRef = useRef<HTMLInputElement>(null);
  const lastFailedFileRef = useRef<File | null>(null);

  const [isViewing, setIsViewing] = useState(false);
  const [isReplacing, setIsReplacing] = useState(false);
  const [isRemoving, setIsRemoving] = useState(false);
  const [confirmRemoveOpen, setConfirmRemoveOpen] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [failedAction, setFailedAction] = useState<'view' | 'replace' | 'remove' | null>(null);
  const [reviewSkills, setReviewSkills] = useState<ResumeCardSkillItem[]>([]);
  const [showSkillReview, setShowSkillReview] = useState(false);
  const [skillBusyId, setSkillBusyId] = useState<string | null>(null);

  const hasSavedResume = Boolean(storagePath || fileName);
  const displayName = extractDisplayPdfFileName(fileName || storagePath, 'resume.pdf');

  const refreshDetectedSkills = async () => {
    try {
      const res = await fetch('/api/skills', { cache: 'no-store' });
      if (!res.ok) return;
      const json = await res.json();
      const rows = Array.isArray(json?.skills) ? (json.skills as ResumeCardSkillItem[]) : [];
      const pending = rows.filter(
        (row) => !row.dismissed && (row.needsConfirmation || (row.evidenceSummary || '').includes('resume')),
      );
      setReviewSkills(pending);
      if (pending.length > 0) {
        setShowSkillReview(true);
      }
    } catch {
      // ignore non-fatal skill refresh errors
    }
  };

  const handleView = async () => {
    setActionError(null);
    setFailedAction(null);
    setIsViewing(true);
    try {
      const res = await fetch('/api/resumes', { cache: 'no-store' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.signedUrl) {
        throw new Error(json?.error || 'Could not generate a signed link for your resume.');
      }
      window.open(String(json.signedUrl), '_blank', 'noopener,noreferrer');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to open resume PDF.';
      setActionError(msg);
      setFailedAction('view');
      toast.error(msg);
    } finally {
      setIsViewing(false);
    }
  };

  const executeReplaceUpload = async (file: File) => {
    setActionError(null);
    setFailedAction(null);

    if (file.size === 0 || file.size > maxSizeMB * 1024 * 1024) {
      const msg = `File must be non-empty and under ${maxSizeMB}MB.`;
      lastFailedFileRef.current = file;
      setActionError(msg);
      setFailedAction('replace');
      toast.error(msg);
      return;
    }

    if (!file.name.toLowerCase().endsWith('.pdf')) {
      const msg = 'Invalid file type. Only PDF files are supported.';
      lastFailedFileRef.current = file;
      setActionError(msg);
      setFailedAction('replace');
      toast.error(msg);
      return;
    }

    setIsReplacing(true);
    try {
      const fd = new FormData();
      fd.append('file', file);

      const res = await fetch('/api/resumes/upload', {
        method: 'POST',
        body: fd,
      });
      const json = await res.json().catch(() => ({}));

      if (!res.ok || !json?.path || json?.parseStatus === 'FAILED') {
        throw new Error(json?.error || 'Failed to replace resume. Your previous resume was kept.');
      }

      lastFailedFileRef.current = null;
      await onUploaded({
        path: String(json.path),
        fileName: String(json.fileName || file.name),
        sizeBytes: typeof json.sizeBytes === 'number' ? json.sizeBytes : file.size,
        uploadedAt:
          typeof json.uploadedAt === 'string' ? json.uploadedAt : new Date().toISOString(),
        parseStatus: json.parseStatus ?? 'READY',
        error: json.error,
        parsedJson: json.parsedJson,
      });

      await refreshDetectedSkills();
      await onSkillsChanged?.();
      toast.success('Resume replaced and skills refreshed.');
    } catch (err) {
      lastFailedFileRef.current = file;
      const msg =
        err instanceof Error
          ? err.message
          : 'Resume replace failed. Your previous resume is still saved.';
      setActionError(msg);
      setFailedAction('replace');
      toast.error(msg);
    } finally {
      setIsReplacing(false);
      if (replaceInputRef.current) {
        replaceInputRef.current.value = '';
      }
    }
  };

  const handleConfirmRemove = async () => {
    setActionError(null);
    setFailedAction(null);
    setIsRemoving(true);
    try {
      const res = await fetch('/api/resumes', { method: 'DELETE' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json?.error || 'Failed to delete resume.');
      }
      setConfirmRemoveOpen(false);
      setShowSkillReview(false);
      setReviewSkills([]);
      await onRemoved();
      await onSkillsChanged?.();
      toast.success('Resume removed. Your confirmed and manual skills remain saved.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to delete resume.';
      setActionError(msg);
      setFailedAction('remove');
      toast.error(msg);
    } finally {
      setIsRemoving(false);
    }
  };

  const handleRetry = () => {
    if (failedAction === 'view') {
      void handleView();
      return;
    }
    if (failedAction === 'remove') {
      void handleConfirmRemove();
      return;
    }
    if (failedAction === 'replace') {
      if (lastFailedFileRef.current) {
        void executeReplaceUpload(lastFailedFileRef.current);
      } else {
        replaceInputRef.current?.click();
      }
    }
  };

  const handleSkillDecision = async (skillId: string, action: 'confirm' | 'dismiss') => {
    setSkillBusyId(skillId);
    try {
      const res =
        action === 'confirm'
          ? await confirmUserSkill({ skillId })
          : await dismissUserSkill({ skillId });
      if (!res.success) {
        toast.error(res.error || 'Could not update skill.');
        return;
      }
      setReviewSkills((prev) =>
        action === 'dismiss'
          ? prev.filter((item) => item.skillId !== skillId)
          : prev.map((item) =>
              item.skillId === skillId ? { ...item, needsConfirmation: false } : item,
            ),
      );
      await onSkillsChanged?.();
    } finally {
      setSkillBusyId(null);
    }
  };

  const displayedReviewSkills =
    showSkillReview && reviewSkills.length > 0
      ? reviewSkills
      : showSkillReview && detectedSkills
        ? detectedSkills.filter((s) => !s.dismissed && s.needsConfirmation)
        : [];

  if (!hasSavedResume) {
    return (
      <UploadZone
        uploadUrl="/api/resumes/upload"
        maxSizeMB={maxSizeMB}
        onFileSelect={async (name, storageKey, response?: UploadZoneResponse) => {
          await onUploaded({
            path: storageKey,
            fileName: name,
            sizeBytes: undefined,
            uploadedAt: new Date().toISOString(),
            parseStatus: response?.parseStatus ?? 'PENDING',
            error: response?.error,
            parsedJson: response?.parsedJson,
          });
          if (response?.parseStatus === 'READY') {
            await refreshDetectedSkills();
            await onSkillsChanged?.();
          }
        }}
      />
    );
  }

  return (
    <div className="space-y-3">
      <input
        ref={replaceInputRef}
        type="file"
        accept=".pdf,application/pdf"
        aria-label="Replace resume PDF file"
        className="hidden"
        onChange={(e) => {
          const picked = e.target.files?.[0];
          if (picked) {
            void executeReplaceUpload(picked);
          }
        }}
      />

      <div
        data-testid="saved-resume-card"
        className="w-full rounded-2xl border border-indigo-500/25 bg-white/[0.03] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
      >
        <div className="flex items-start gap-3.5 min-w-0">
          <div className="p-2.5 rounded-xl bg-indigo-500/10 text-indigo-400 shrink-0">
            <FileText className="w-5 h-5" />
          </div>
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <p
                className="text-sm font-semibold truncate"
                style={{ color: 'var(--text-primary)' }}
              >
                {displayName}
              </p>
              <Badge variant={statusBadgeVariant(parseStatus)}>
                {parseStatus || 'SAVED'}
              </Badge>
            </div>
            <div
              className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs"
              style={{ color: 'var(--text-muted)' }}
            >
              <span>Uploaded: {formatUploadDate(uploadedAt, storagePath)}</span>
              <span>Size: {formatFileSizeBytes(sizeBytes)}</span>
            </div>
            {parseStatus === 'FAILED' && parseError && (
              <p className="text-xs text-rose-300 mt-1">{parseError}</p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button
            type="button"
            variant="outline"
            size="sm"
            isLoading={isViewing}
            disabled={isReplacing || isRemoving}
            leftIcon={<ExternalLink className="w-3.5 h-3.5" />}
            onClick={() => void handleView()}
          >
            View
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            isLoading={isReplacing}
            disabled={isViewing || isRemoving}
            leftIcon={<Upload className="w-3.5 h-3.5" />}
            onClick={() => replaceInputRef.current?.click()}
          >
            Replace
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={isViewing || isReplacing || isRemoving}
            leftIcon={<Trash2 className="w-3.5 h-3.5 text-rose-400" />}
            className="text-rose-300 hover:bg-rose-500/10"
            onClick={() => setConfirmRemoveOpen(true)}
          >
            Remove
          </Button>
        </div>
      </div>

      {actionError && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 flex items-center justify-between gap-3 text-xs text-rose-200">
          <div className="flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-300" />
            <span>{actionError}</span>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
            onClick={handleRetry}
          >
            Retry
          </Button>
        </div>
      )}

      {displayedReviewSkills.length > 0 && (
        <div className="rounded-xl border border-indigo-500/25 bg-indigo-500/5 p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-indigo-200">
              Detected Resume Skills for Confirmation
            </span>
            <button
              type="button"
              onClick={() => setShowSkillReview(false)}
              className="text-[11px] text-slate-400 hover:text-white cursor-pointer"
            >
              Hide
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            {displayedReviewSkills.map((skill) => (
              <div
                key={skill.skillId}
                className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/5 border border-white/10 text-xs"
              >
                <span className="text-slate-100">{skill.name}</span>
                {skill.needsConfirmation ? (
                  <>
                    <button
                      type="button"
                      disabled={skillBusyId === skill.skillId}
                      onClick={() => void handleSkillDecision(skill.skillId, 'confirm')}
                      aria-label={`Confirm ${skill.name}`}
                      className="p-0.5 rounded text-emerald-300 hover:bg-emerald-500/20 cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={skillBusyId === skill.skillId}
                      onClick={() => void handleSkillDecision(skill.skillId, 'dismiss')}
                      aria-label={`Dismiss ${skill.name}`}
                      className="p-0.5 rounded text-rose-300 hover:bg-rose-500/20 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </>
                ) : (
                  <Badge variant="success">Confirmed</Badge>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {confirmRemoveOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="remove-resume-dialog-title"
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="max-w-md w-full rounded-2xl border border-[var(--panel-border)] bg-[var(--panel-bg)] p-6 space-y-4 shadow-2xl">
            <h3 id="remove-resume-dialog-title" className="text-base font-bold text-white">
              Remove Saved Resume?
            </h3>
            <p className="text-xs text-slate-300 leading-relaxed">
              This will permanently delete <span className="font-semibold text-white">{displayName}</span> and its parsed resume record. Any skills you manually added or already confirmed will stay saved.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isRemoving}
                onClick={() => setConfirmRemoveOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="premium"
                size="sm"
                isLoading={isRemoving}
                onClick={() => void handleConfirmRemove()}
              >
                Confirm Remove
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

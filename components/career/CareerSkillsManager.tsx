'use client';

import React from 'react';
import { Check, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/Card';

export interface CareerUserSkillRow {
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

export interface CareerCatalogSkillOption {
  id: string;
  slug: string;
  name: string;
  category: string;
}

interface CareerSkillsManagerProps {
  userSkills: CareerUserSkillRow[];
  catalogOptions: CareerCatalogSkillOption[];
  skillsError: string | null;
  retryingSkills?: boolean;
  onRetrySkills?: () => void;
  addSkillId: string;
  busySkillId: string | null;
  rebuildingSkills: boolean;
  onAddSkillChange: (skillId: string) => void;
  onAddSkill: () => void;
  onConfirmSkill: (skillId: string) => void;
  onDismissSkill: (skillId: string) => void;
  onRebuildSkills: () => void;
}

export function CareerSkillsManager({
  userSkills,
  catalogOptions,
  skillsError,
  retryingSkills = false,
  onRetrySkills,
  addSkillId,
  busySkillId,
  rebuildingSkills,
  onAddSkillChange,
  onAddSkill,
  onConfirmSkill,
  onDismissSkill,
  onRebuildSkills,
}: CareerSkillsManagerProps) {
  return (
    <Card hoverEffect={false} className="bg-[var(--surface-card)] border-[var(--card-border)]">
      <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <CardTitle className="text-base sm:text-lg font-bold">
            Verified Skills &amp; Evidence
          </CardTitle>
          <CardDescription className="text-xs text-slate-400">
            Confirm or dismiss inferred skills and inspect evidence trails. Dismissed skills stay
            dismissed across rebuilds.
          </CardDescription>
        </div>
        <Button
          variant="outline"
          size="sm"
          isLoading={rebuildingSkills}
          onClick={onRebuildSkills}
          leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
        >
          Rebuild Skills
        </Button>
      </CardHeader>
      <CardContent className="space-y-4">
        {skillsError && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
            <span>{skillsError}</span>
            {onRetrySkills && (
              <Button
                variant="outline"
                size="sm"
                isLoading={retryingSkills}
                onClick={onRetrySkills}
              >
                Retry
              </Button>
            )}
          </div>
        )}

        {catalogOptions.length > 0 && (
          <div className="flex items-center gap-2">
            <select
              aria-label="Add verified skill"
              value={addSkillId}
              onChange={(e) => onAddSkillChange(e.target.value)}
              className="flex-1 bg-[var(--input-bg)] text-xs text-slate-200 rounded-xl border border-[var(--input-border)] px-3 py-2.5 focus:outline-none"
            >
              <option value="">Select a skill from catalog to add...</option>
              {catalogOptions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.category})
                </option>
              ))}
            </select>
            <Button
              variant="glow"
              size="sm"
              disabled={!addSkillId || busySkillId === addSkillId}
              onClick={onAddSkill}
              leftIcon={<Plus className="w-3.5 h-3.5" />}
            >
              Add Skill
            </Button>
          </div>
        )}

        {userSkills.length === 0 ? (
          <p className="text-xs text-slate-500 italic">
            No skills recorded yet. Upload a resume, connect GitHub, or add skills above.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {userSkills.map((s) => (
              <div
                key={s.skillId}
                className="rounded-xl border border-white/10 bg-white/[0.02] p-3 flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-white truncate">{s.name}</span>
                    <Badge variant="default" className="text-[10px]">
                      {Math.round(s.confidence * 100)}%
                    </Badge>
                    {s.needsConfirmation && (
                      <Badge variant="warning" className="text-[10px]">
                        Needs Confirmation
                      </Badge>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-400 truncate mt-0.5">{s.evidenceSummary}</p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {s.needsConfirmation && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busySkillId === s.skillId}
                      aria-label={`Confirm ${s.name}`}
                      onClick={() => onConfirmSkill(s.skillId)}
                      leftIcon={<Check className="w-3.5 h-3.5 text-emerald-400" />}
                    >
                      Confirm
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busySkillId === s.skillId}
                    aria-label={`Remove ${s.name}`}
                    onClick={() => onDismissSkill(s.skillId)}
                    leftIcon={<Trash2 className="w-3.5 h-3.5 text-slate-400 hover:text-rose-400" />}
                  >
                    Dismiss
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

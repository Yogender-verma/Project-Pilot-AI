'use client';

import React from 'react';
import { motion } from 'framer-motion';
import { ChevronDown, ChevronRight, ExternalLink } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import type { ProjectMissingSkillItem } from '@/lib/projects/types';

export interface ProjectMissingSkillsTabProps {
  missingLoading: boolean;
  missingError: string | null;
  missingData: { missingSkills: ProjectMissingSkillItem[] } | null;
  expandedSkillIds: Record<string, boolean>;
  onToggleMissingSkill: (skillId: string) => void;
  onRetryMissingSkills: () => void;
  onBackToMilestones: () => void;
}

export default function ProjectMissingSkillsTab({
  missingLoading,
  missingError,
  missingData,
  expandedSkillIds,
  onToggleMissingSkill,
  onRetryMissingSkills,
  onBackToMilestones,
}: ProjectMissingSkillsTabProps) {
  return (
    <motion.div
      key="missing-skills"
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -10 }}
      className="space-y-4"
    >
      {missingLoading ? (
        <div className="py-10 text-center text-xs text-slate-400">
          Checking your skill profile against this project...
        </div>
      ) : missingError ? (
        <div className="rounded-xl border border-rose-500/25 bg-rose-500/10 p-4 flex items-center justify-between gap-3">
          <span className="text-xs text-rose-300">{missingError}</span>
          <Button size="sm" variant="outline" onClick={onRetryMissingSkills}>
            Retry
          </Button>
        </div>
      ) : !missingData || missingData.missingSkills.length === 0 ? (
        <EmptyState
          title="You already cover all skills for this project"
          description="Your verified skill confidence already meets or exceeds the threshold for every skill required by this build."
          ctaLabel="Back to Milestones"
          onClick={onBackToMilestones}
        />
      ) : (
        <div className="space-y-3">
          <p className="text-xs text-slate-400">
            Click any missing or weak skill below to expand curated official guides and verified
            video tutorials.
          </p>
          {missingData.missingSkills.map((sk) => {
            const isExpanded = Boolean(expandedSkillIds[sk.skillId]);
            return (
              <Card
                key={sk.skillId}
                hoverEffect={false}
                className="bg-[var(--surface-card)] border-[var(--card-border)] overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => onToggleMissingSkill(sk.skillId)}
                  aria-expanded={isExpanded}
                  className="w-full flex items-center justify-between p-4 sm:p-5 text-left hover:bg-white/5 transition-colors cursor-pointer"
                >
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="font-bold text-white text-sm">{sk.name}</span>
                    <Badge variant={sk.status === 'missing' ? 'warning' : 'default'}>
                      {sk.status === 'missing' ? 'missing' : 'needs practice'}
                    </Badge>
                    <span className="text-[11px] font-mono text-slate-400">{sk.category}</span>
                  </div>
                  {isExpanded ? (
                    <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                  ) : (
                    <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                  )}
                </button>

                {isExpanded && (
                  <div className="px-4 sm:px-5 pb-5 pt-3 border-t border-white/5 space-y-4">
                    <div className="space-y-2">
                      <h4 className="text-xs font-bold uppercase tracking-wider text-indigo-300">
                        Curated Docs &amp; Guides
                      </h4>
                      {sk.resources.length > 0 ? (
                        <ul className="space-y-1.5">
                          {sk.resources.map((res) => (
                            <li key={res.url}>
                              <a
                                href={res.url}
                                target="_blank"
                                rel="noreferrer"
                                className="flex items-center justify-between gap-3 rounded-xl border border-white/5 bg-white/2 px-3 py-2 text-xs text-slate-200 hover:border-indigo-500/30 hover:text-white transition-colors"
                              >
                                <span className="font-medium truncate">{res.title}</span>
                                <span className="inline-flex items-center gap-1.5 shrink-0 text-[10px] uppercase tracking-wider text-indigo-300">
                                  {res.type}
                                  <ExternalLink className="w-3 h-3" />
                                </span>
                              </a>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-xs text-slate-500">No curated resources yet.</p>
                      )}
                    </div>

                    <div className="space-y-2">
                      <h4 className="text-xs font-bold uppercase tracking-wider text-indigo-300">
                        Video Tutorials
                      </h4>
                      {sk.videos.length > 0 ? (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                          {sk.videos.map((v) => (
                            <a
                              key={v.id}
                              href={v.url}
                              target="_blank"
                              rel="noreferrer"
                              className="rounded-xl border border-white/5 bg-white/2 p-3 flex flex-col justify-between gap-2 hover:border-indigo-500/30 transition-colors"
                            >
                              <span className="text-xs font-semibold text-white line-clamp-2">
                                {v.title}
                              </span>
                              <span className="text-[11px] text-slate-400 flex items-center justify-between">
                                <span>{v.channel || 'YouTube'}</span>
                                <ExternalLink className="w-3 h-3 text-indigo-400" />
                              </span>
                            </a>
                          ))}
                        </div>
                      ) : (
                        <p className="text-xs text-slate-500">No video yet</p>
                      )}
                    </div>
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}
    </motion.div>
  );
}

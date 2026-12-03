'use client';

import React from 'react';
import { motion } from 'framer-motion';
import { BookOpen, ChevronDown, ChevronRight, ExternalLink, Play, Video } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card';
import type { ProjectTheoryData } from '@/lib/projects/types';

export interface ProjectResourcesTabProps {
  theoryLoading: boolean;
  theoryError: string | null;
  theoryData: {
    guide: string;
    whyForYou: string | null;
    theory: ProjectTheoryData | null;
  } | null;
  primaryVideo: {
    title: string;
    channel?: string | null;
    url: string;
  } | null;
  fallbackGuide: string;
  expandedTheorySteps: Record<number, boolean>;
  onToggleTheoryStep: (stepNumber: number) => void;
  onRetryTheory: () => void;
}

export default function ProjectResourcesTab({
  theoryLoading,
  theoryError,
  theoryData,
  primaryVideo,
  fallbackGuide,
  expandedTheorySteps,
  onToggleTheoryStep,
  onRetryTheory,
}: ProjectResourcesTabProps) {

  return (
    <motion.div
      key="resources"
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -10 }}
      className="space-y-6"
    >
      <div className="flex items-center justify-between">
        <h2 className="text-xl font-bold text-white">Resources</h2>
        <span className="text-xs text-slate-400">Theory walkthrough &amp; project video</span>
      </div>

      {/* Section 1: Theory */}
      <Card hoverEffect={false} className="bg-[var(--surface-card)] border-[var(--card-border)]">
        <CardHeader>
          <CardTitle className="text-base font-bold flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-indigo-400" />
            <span>Theory</span>
          </CardTitle>
          <CardDescription className="text-xs">
            Project plan, recommended tech stack, system architecture, and step-by-step build notes.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5 text-xs sm:text-sm text-slate-300">
          {theoryLoading ? (
            <div className="py-6 text-xs text-slate-400">Loading theory guide...</div>
          ) : theoryError ? (
            <div className="rounded-xl border border-rose-500/25 bg-rose-500/10 p-4 flex items-center justify-between gap-3">
              <span className="text-xs text-rose-300">{theoryError}</span>
              <Button size="sm" variant="outline" onClick={onRetryTheory}>
                Retry
              </Button>
            </div>
          ) : theoryData?.theory ? (
            <>
              <div className="space-y-1.5">
                <h3 className="text-xs font-bold uppercase tracking-wider text-indigo-300">Plan</h3>
                <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                  {theoryData.theory.plan}
                </p>
              </div>

              <div className="space-y-2.5">
                <h3 className="text-xs font-bold uppercase tracking-wider text-indigo-300">
                  Tech Stack
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {theoryData.theory.techStack.map((item) => (
                    <div
                      key={item.name}
                      className="rounded-xl border border-white/5 bg-white/2 p-3 space-y-1"
                    >
                      <div className="font-bold text-white text-xs">{item.name}</div>
                      <p className="text-xs text-slate-400 leading-relaxed">{item.why}</p>
                    </div>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <h3 className="text-xs font-bold uppercase tracking-wider text-indigo-300">
                  Architecture
                </h3>
                <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                  {theoryData.theory.architecture}
                </p>
              </div>

              <div className="space-y-2.5 pt-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-indigo-300">
                  Step-by-Step Build Guide
                </h3>
                <div className="space-y-2.5">
                  {theoryData.theory.steps.map((step) => {
                    const isOpen = Boolean(expandedTheorySteps[step.stepNumber]);
                    return (
                      <div
                        key={step.stepNumber}
                        className="rounded-2xl border border-white/5 bg-white/2 overflow-hidden"
                      >
                        <button
                          type="button"
                          onClick={() => onToggleTheoryStep(step.stepNumber)}
                          aria-expanded={isOpen}
                          className="w-full flex items-center justify-between px-4 py-3 text-left hover:bg-white/5 transition-colors cursor-pointer"
                        >
                          <div className="flex items-center gap-2.5">
                            <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-indigo-500/20 text-[11px] font-bold text-indigo-300">
                              {step.stepNumber}
                            </span>
                            <span className="text-xs sm:text-sm font-bold text-white">
                              {step.title}
                            </span>
                          </div>
                          {isOpen ? (
                            <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                          ) : (
                            <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                          )}
                        </button>

                        {isOpen && (
                          <div className="px-4 pb-4 pt-1 border-t border-white/5 space-y-3 text-xs">
                            <div>
                              <p className="font-semibold text-slate-200 mb-1">What to build</p>
                              <p className="text-slate-300 leading-relaxed">{step.whatToBuild}</p>
                            </div>
                            <div>
                              <p className="font-semibold text-amber-300 mb-1">
                                Common mistakes to avoid
                              </p>
                              <ul className="list-disc pl-4 space-y-1 text-slate-400">
                                {step.commonMistakes.map((mistake, idx) => (
                                  <li key={idx}>{mistake}</li>
                                ))}
                              </ul>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          ) : (
            <p className="whitespace-pre-line text-xs sm:text-sm text-slate-300 leading-relaxed">
              {theoryData?.guide || fallbackGuide}
            </p>
          )}
        </CardContent>
      </Card>

      {/* Section 2: Video */}
      <Card hoverEffect={false} className="bg-[var(--surface-card)] border-[var(--card-border)]">
        <CardHeader>
          <CardTitle className="text-base font-bold flex items-center gap-2">
            <Video className="w-4 h-4 text-indigo-400" />
            <span>Video</span>
          </CardTitle>
          <CardDescription className="text-xs">
            Best verified walkthrough matching this project&apos;s title and tech stack.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {primaryVideo ? (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-2xl border border-white/10 bg-white/2 p-4">
              <div className="space-y-1 min-w-0">
                <h4 className="font-bold text-white text-sm leading-snug">{primaryVideo.title}</h4>
                <p className="text-xs text-slate-400">{primaryVideo.channel || 'YouTube'}</p>
              </div>
              <a
                href={primaryVideo.url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-500/30 bg-indigo-500/15 px-3.5 py-2 text-xs font-bold text-indigo-200 hover:bg-indigo-500/25 shrink-0 w-fit"
              >
                <Play className="w-3.5 h-3.5" />
                <span>Watch video</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
          ) : (
            <div className="rounded-xl border border-white/5 bg-white/2 p-6 text-center text-xs text-slate-400">
              No video yet
            </div>
          )}
        </CardContent>
      </Card>
    </motion.div>
  );
}

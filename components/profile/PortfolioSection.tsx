'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { AlertCircle, Globe, Loader2, Plus, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { UploadZone } from '@/components/ui/UploadZone';

export interface EditablePortfolioProject {
  name: string;
  description: string;
  tech: string[];
  link: string;
}

export interface EditableParsedPortfolio {
  projects: EditablePortfolioProject[];
  skills: string[];
  links: string[];
}

export function normalizeParsedPortfolio(raw: unknown): EditableParsedPortfolio {
  const pj = (raw && typeof raw === 'object' ? raw : {}) as Partial<EditableParsedPortfolio>;
  const projects = Array.isArray(pj.projects)
    ? pj.projects.map((proj) => ({
        name: typeof proj?.name === 'string' ? proj.name : '',
        description: typeof proj?.description === 'string' ? proj.description : '',
        tech: Array.isArray(proj?.tech)
          ? proj.tech.filter((t): t is string => typeof t === 'string')
          : [],
        link: typeof proj?.link === 'string' ? proj.link : '',
      }))
    : [];

  return {
    projects,
    skills: Array.isArray(pj.skills)
      ? pj.skills.filter((s): s is string => typeof s === 'string')
      : [],
    links: Array.isArray(pj.links)
      ? pj.links.filter((l): l is string => typeof l === 'string')
      : [],
  };
}

interface PortfolioSectionProps {
  portfolioUrl: string;
  onPortfolioUrlChange: (value: string) => void;
  portfolioFileName: string | null;
  onPortfolioFileNameChange: (name: string | null) => void;
  portfolioStatus: string | null;
  onPortfolioStatusChange: (status: string | null) => void;
  portfolioError: string | null;
  onPortfolioErrorChange: (error: string | null) => void;
  parsedPortfolio: EditableParsedPortfolio | null;
  onParsedPortfolioChange: (next: EditableParsedPortfolio | null) => void;
  onPortfolioUpdated?: () => void | Promise<void>;
  urlInputId?: string;
}

export function PortfolioSection({
  portfolioUrl,
  onPortfolioUrlChange,
  portfolioFileName,
  onPortfolioFileNameChange,
  portfolioStatus,
  onPortfolioStatusChange,
  portfolioError,
  onPortfolioErrorChange,
  parsedPortfolio,
  onParsedPortfolioChange,
  onPortfolioUpdated,
  urlInputId = 'portfolio-url-input',
}: PortfolioSectionProps) {
  const [pastedText, setPastedText] = useState('');
  const [isParsingText, setIsParsingText] = useState(false);
  const [isSavingProjects, setIsSavingProjects] = useState(false);

  const loadPortfolio = useCallback(async () => {
    try {
      const res = await fetch('/api/portfolio', { cache: 'no-store' });
      if (!res.ok) return;
      const json = await res.json();
      if (json.path) {
        onPortfolioFileNameChange(String(json.path).split('/').pop() || 'portfolio.pdf');
      }
      if (json.portfolioProfile) {
        onPortfolioStatusChange(json.portfolioProfile.status || null);
        onPortfolioErrorChange(json.portfolioProfile.error || null);
        if (json.portfolioProfile.parsedJson) {
          onParsedPortfolioChange(normalizeParsedPortfolio(json.portfolioProfile.parsedJson));
        }
      }
    } catch {
      // ignore transient poll errors
    }
  }, [
    onParsedPortfolioChange,
    onPortfolioErrorChange,
    onPortfolioFileNameChange,
    onPortfolioStatusChange,
  ]);

  useEffect(() => {
    if (portfolioStatus !== 'PENDING' && portfolioStatus !== 'PROCESSING') return;
    const timer = setInterval(() => {
      void loadPortfolio();
    }, 2500);
    return () => clearInterval(timer);
  }, [portfolioStatus, loadPortfolio]);

  const handleParseText = async () => {
    if (!pastedText.trim()) {
      const msg = 'no text found, please paste your portfolio project descriptions';
      onPortfolioErrorChange(msg);
      toast.error(msg);
      return;
    }
    setIsParsingText(true);
    onPortfolioErrorChange(null);
    try {
      const res = await fetch('/api/portfolio/parse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rawText: pastedText }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = json?.error || 'Failed to parse portfolio text.';
        onPortfolioStatusChange('FAILED');
        onPortfolioErrorChange(msg);
        toast.error(msg);
        return;
      }

      onPortfolioStatusChange(json.status || 'READY');
      if (json.parsedJson) {
        onParsedPortfolioChange(normalizeParsedPortfolio(json.parsedJson));
      }
      setPastedText('');
      await onPortfolioUpdated?.();
      toast.success('Portfolio project descriptions parsed and skills merged.');
    } finally {
      setIsParsingText(false);
    }
  };

  const handleSaveProjects = async () => {
    if (!parsedPortfolio) return;
    setIsSavingProjects(true);
    onPortfolioErrorChange(null);
    try {
      const cleanProjects = parsedPortfolio.projects
        .map((p) => ({
          name: p.name.trim(),
          description: p.description.trim(),
          tech: p.tech.map((t) => t.trim()).filter(Boolean),
          link: p.link.trim(),
        }))
        .filter((p) => p.name.length > 0);

      const payload = {
        ...parsedPortfolio,
        projects: cleanProjects,
      };
      const res = await fetch('/api/portfolio/parse', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ parsedJson: payload }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json?.error || 'Failed to save portfolio edits.');
        return;
      }
      if (json.parsedJson) {
        onParsedPortfolioChange(normalizeParsedPortfolio(json.parsedJson));
      }
      await onPortfolioUpdated?.();
      toast.success('Portfolio projects saved and skills updated.');
    } finally {
      setIsSavingProjects(false);
    }
  };

  const handleAddEmptyProject = () => {
    const base = parsedPortfolio ?? { projects: [], skills: [], links: [] };
    onParsedPortfolioChange({
      ...base,
      projects: [
        ...base.projects,
        { name: 'New Project', description: '', tech: [], link: '' },
      ],
    });
  };

  const handleDeleteProject = (idx: number) => {
    if (!parsedPortfolio) return;
    onParsedPortfolioChange({
      ...parsedPortfolio,
      projects: parsedPortfolio.projects.filter((_, i) => i !== idx),
    });
  };

  const urlTrimmed = portfolioUrl.trim();
  const urlInvalid =
    urlTrimmed.length > 0 &&
    (() => {
      try {
        return new URL(urlTrimmed).protocol !== 'https:';
      } catch {
        return true;
      }
    })();

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-bold uppercase tracking-wider text-indigo-300">
          Portfolio (optional)
        </span>
        {portfolioStatus && (
          <Badge variant={portfolioStatus === 'READY' ? 'success' : 'default'}>
            {portfolioStatus}
          </Badge>
        )}
      </div>

      <Input
        id={urlInputId}
        label="Portfolio URL (optional, reference only)"
        placeholder="https://your-portfolio.example.com"
        value={portfolioUrl}
        error={urlInvalid ? 'Portfolio URL must start with https://' : undefined}
        onChange={(e) => onPortfolioUrlChange(e.target.value)}
        leftIcon={<Globe className="w-4 h-4" />}
      />

      <p className="text-[11px] text-slate-400">
        Stored strictly as a reference link and never fetched or scraped. Optionally upload a portfolio PDF or paste project descriptions below to detect projects and skills.
      </p>

      <UploadZone
        uploadUrl="/api/portfolio/upload"
        noun="portfolio PDF"
        initialFileName={portfolioFileName}
        onFileSelect={(name, _path, response) => {
          onPortfolioFileNameChange(name);
          const status = response?.parseStatus ?? 'PENDING';
          onPortfolioStatusChange(status);
          if (status === 'FAILED') {
            const msg = response?.error || 'Failed to parse portfolio PDF.';
            onPortfolioErrorChange(msg);
            toast.error(msg);
          } else {
            onPortfolioErrorChange(null);
            if (response?.parsedJson) {
              onParsedPortfolioChange(normalizeParsedPortfolio(response.parsedJson));
            }
            if (status === 'READY') {
              toast.success('Portfolio PDF parsed and skills merged.');
              void onPortfolioUpdated?.();
            }
          }
        }}
        onClear={() => {
          onPortfolioFileNameChange(null);
          onPortfolioStatusChange(null);
          onPortfolioErrorChange(null);
          onParsedPortfolioChange(null);
          void fetch('/api/portfolio', { method: 'DELETE' })
            .then(() => onPortfolioUpdated?.())
            .catch(() => {});
        }}
      />

      {portfolioStatus === 'FAILED' && portfolioError && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300 flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{portfolioError}</span>
        </div>
      )}

      {(portfolioStatus === 'PENDING' || portfolioStatus === 'PROCESSING') && (
        <div className="flex items-center gap-2 text-xs text-indigo-300">
          <Loader2 className="w-4 h-4 animate-spin" />
          <span>Parsing portfolio project details...</span>
        </div>
      )}

      <div className="space-y-2">
        <label
          htmlFor={`${urlInputId}-paste`}
          className="text-xs font-semibold text-slate-300 block"
        >
          Paste portfolio project descriptions (optional)
        </label>
        <textarea
          id={`${urlInputId}-paste`}
          rows={3}
          placeholder="Paste project titles, architectures, tech stack, and links..."
          value={pastedText}
          onChange={(e) => setPastedText(e.target.value)}
          className="w-full bg-[var(--input-bg)] text-xs text-white placeholder-slate-500 p-3 rounded-xl border border-indigo-500/20 focus:outline-none focus:border-indigo-400 resize-none"
        />
        <Button
          type="button"
          size="sm"
          variant="outline"
          isLoading={isParsingText}
          onClick={() => void handleParseText()}
        >
          Parse Portfolio Text
        </Button>
      </div>

      {parsedPortfolio && (
        <div className="rounded-xl border border-white/10 bg-white/[0.02] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-white">
              Parsed Portfolio Projects ({parsedPortfolio.projects.length})
            </span>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                leftIcon={<Plus className="w-3.5 h-3.5" />}
                onClick={handleAddEmptyProject}
              >
                Add Project
              </Button>
              <Button
                type="button"
                size="sm"
                variant="glow"
                isLoading={isSavingProjects}
                onClick={() => void handleSaveProjects()}
              >
                Save Portfolio Projects
              </Button>
            </div>
          </div>

          {parsedPortfolio.projects.length === 0 ? (
            <p className="text-xs text-slate-400">
              No projects extracted yet — add one manually or paste project descriptions above.
            </p>
          ) : (
            <div className="space-y-3">
              {parsedPortfolio.projects.map((proj, idx) => (
                <div
                  key={`${idx}-${proj.name}`}
                  className="rounded-xl border border-white/10 bg-black/20 p-3 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-mono text-indigo-300">
                      Project #{idx + 1}
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      aria-label={`Delete portfolio project ${proj.name || idx + 1}`}
                      onClick={() => handleDeleteProject(idx)}
                      leftIcon={<Trash2 className="w-3.5 h-3.5 text-rose-400" />}
                    >
                      Delete
                    </Button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <Input
                      label="Project Name"
                      value={proj.name}
                      onChange={(e) => {
                        const nextProjects = [...parsedPortfolio.projects];
                        nextProjects[idx] = { ...proj, name: e.target.value };
                        onParsedPortfolioChange({ ...parsedPortfolio, projects: nextProjects });
                      }}
                    />
                    <Input
                      label="Project Link (optional)"
                      value={proj.link}
                      onChange={(e) => {
                        const nextProjects = [...parsedPortfolio.projects];
                        nextProjects[idx] = { ...proj, link: e.target.value };
                        onParsedPortfolioChange({ ...parsedPortfolio, projects: nextProjects });
                      }}
                    />
                  </div>
                  <Input
                    label="Description"
                    value={proj.description}
                    onChange={(e) => {
                      const nextProjects = [...parsedPortfolio.projects];
                      nextProjects[idx] = { ...proj, description: e.target.value };
                      onParsedPortfolioChange({ ...parsedPortfolio, projects: nextProjects });
                    }}
                  />
                  <Input
                    label="Tech Used (comma-separated)"
                    value={proj.tech.join(', ')}
                    onChange={(e) => {
                      const nextProjects = [...parsedPortfolio.projects];
                      nextProjects[idx] = {
                        ...proj,
                        tech: e.target.value.split(',').map((t) => t.trim()),
                      };
                      onParsedPortfolioChange({ ...parsedPortfolio, projects: nextProjects });
                    }}
                  />
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

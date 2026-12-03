'use client';

import { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import {
  Activity,
  Code,
  Info,
  Link2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Unlink,
} from 'lucide-react';
import {
  disconnectGithubAction,
  getGithubReposDetailAction,
  syncGithubReposAction,
  type GithubReposDetail,
} from '@/app/actions/githubActions';
import {
  clearPilotDataCache,
  revalidatePilotData,
  usePilotData,
} from '@/hooks/usePilotData';
import { PieChartSkeleton } from '@/components/charts/ChartSkeleton';
import GitHubSkeleton from '@/components/skeletons/GitHubSkeleton';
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
import { EmptyState } from '@/components/ui/EmptyState';
import { Progress } from '@/components/ui/Progress';
import Tooltip from '@/components/ui/Tooltip';

const LanguagePieChart = dynamic(
  () => import('@/components/charts/LanguagePieChart'),
  {
    ssr: false,
    loading: () => <PieChartSkeleton />,
  },
);

const CHART_COLORS = ['#6366f1', '#a855f7', '#10b981', '#f59e0b', '#ec4899', '#38bdf8'];

export default function GitHubAnalyticsPage() {
  const {
    data: rawDetail,
    loading: detailLoading,
    error: detailError,
    refetch,
  } = usePilotData('github-detail', getGithubReposDetailAction);
  const [syncing, setSyncing] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const detail: (GithubReposDetail & { syncStatus?: 'SYNCING' | 'IDLE' }) | undefined =
    rawDetail && typeof rawDetail === 'object'
      ? (rawDetail as GithubReposDetail & { syncStatus?: 'SYNCING' | 'IDLE' })
      : undefined;
  const isBackgroundSyncing = syncing || detail?.syncStatus === 'SYNCING';

  useEffect(() => {
    if (detail?.syncStatus !== 'SYNCING') return;
    const timer = setInterval(() => {
      void refetch();
    }, 2500);
    return () => clearInterval(timer);
  }, [detail?.syncStatus, refetch]);

  if (detailLoading) {
    return <GitHubSkeleton />;
  }

  if (detailError || !detail) {
    return (
      <Card className="bg-[var(--surface-card)] p-6 border-[var(--card-border)]">
        <p className="text-sm font-semibold text-rose-300">
          {detailError || 'Unable to load GitHub analytics.'}
        </p>
        <Button variant="outline" size="sm" className="mt-3" onClick={() => void refetch()}>
          Try again
        </Button>
      </Card>
    );
  }

  if (!detail.connected) {
    return (
      <div className="min-h-[60vh] py-6 space-y-4">
        <EmptyState
          title="GitHub is not connected"
          description="Connect your GitHub account with OAuth to scan repository languages, topics, and commits. Everything works without it."
          icon={<Github className="h-10 w-10 text-indigo-400" />}
          secondaryLabel="Manage in Settings"
          secondaryHref="/dashboard/settings"
        />
        <div className="flex justify-center">
          <a
            href="/api/github/connect?next=%2Fdashboard%2Fgithub"
            className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 px-5 py-2.5 text-xs font-bold text-white transition-colors"
          >
            <Github className="w-4 h-4" />
            <span>Connect GitHub</span>
          </a>
        </div>
      </div>
    );
  }

  const handleSync = async () => {
    setSyncing(true);
    setActionError(null);
    try {
      const res = await syncGithubReposAction();
      if (
        res &&
        typeof res === 'object' &&
        'success' in res &&
        (res as { success?: unknown }).success === false
      ) {
        const msg =
          'error' in res && typeof (res as { error?: unknown }).error === 'string'
            ? (res as { error: string }).error
            : 'Failed to sync GitHub repositories.';
        setActionError(msg);
        return;
      }
      if (res && typeof res === 'object' && 'rateLimited' in res && res.rateLimited) {
        setActionError('GitHub API rate limit reached. Cached data is still shown below.');
      }
      revalidatePilotData('github-detail');
      revalidatePilotData('github-overview');
      revalidatePilotData('dashboard-overview');
      revalidatePilotData('readiness');
      revalidatePilotData('user-shell');
      await refetch();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to sync GitHub repositories.');
    } finally {
      setSyncing(false);
    }
  };

  const handleDisconnect = async () => {
    setDisconnecting(true);
    setActionError(null);
    try {
      const res = await disconnectGithubAction();
      if (res && typeof res === 'object' && 'success' in res && !res.success) {
        setActionError('Failed to disconnect GitHub account.');
        return;
      }
      clearPilotDataCache();
      await refetch();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to disconnect GitHub.');
    } finally {
      setDisconnecting(false);
    }
  };

  const username = detail.username || 'GitHub User';
  const repos = Array.isArray(detail.repos) ? detail.repos : [];
  const activityDays = Array.isArray(detail.activityDays) ? detail.activityDays : [];
  const rawLanguages = Array.isArray(detail.languages) ? detail.languages : [];

  const totalRepos = repos.length;
  const totalCommits = activityDays.reduce((s, d) => s + (d?.commits ?? 0), 0);
  const overallScore = detail.overallScore ?? 0;
  const hasLinkedRepo = repos.some((r) => Boolean(r.linkedProject));
  const hasPolledCommits = Boolean(detail.hasPolledCommits);

  const languages = rawLanguages.slice(0, 6).map((l, idx) => ({
    name: l.name,
    value: l.sharePct,
    color: CHART_COLORS[idx % CHART_COLORS.length],
  }));

  return (
    <div className="space-y-8 pb-12 min-w-0 overflow-x-hidden">
      <header className="px-2 py-4 sm:px-0 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1
            className="text-2xl font-bold flex items-center space-x-2.5"
            style={{ color: 'var(--text-primary)' }}
          >
            <Github className="w-6 h-6 sm:w-5 sm:h-5 text-indigo-400 shrink-0" />
            <span>GitHub Deep Analytics</span>
          </h1>
          <p className="text-xs sm:text-sm mt-1" style={{ color: 'var(--text-secondary)' }}>
            Connected as{' '}
            <span className="text-indigo-300 font-bold">@{username}</span>
            {isBackgroundSyncing
              ? ' • Syncing...'
              : detail.lastSyncAt
                ? ` • Last sync: ${new Date(detail.lastSyncAt).toLocaleString()}`
                : ' • Not synced yet'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            isLoading={isBackgroundSyncing}
            onClick={() => void handleSync()}
            leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
          >
            {isBackgroundSyncing ? 'Syncing...' : 'Sync now'}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            isLoading={disconnecting}
            onClick={() => void handleDisconnect()}
            leftIcon={<Unlink className="w-3.5 h-3.5 text-rose-400" />}
          >
            Disconnect
          </Button>
        </div>
      </header>

      {actionError && (
        <Card className="bg-rose-500/10 border-rose-500/30 p-4 flex items-center justify-between gap-3">
          <p className="text-xs font-semibold text-rose-200">{actionError}</p>
          <Button variant="outline" size="sm" onClick={() => void handleSync()}>
            Retry
          </Button>
        </Card>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
        <Card
          hoverEffect
          glowColor="var(--color-primary)"
          className="bg-[var(--surface-card)] lg:col-span-3 flex flex-col justify-between border-[var(--card-border)]"
        >
          <CardHeader className="pb-2">
            <div className="flex items-center space-x-2 text-indigo-400">
              <Activity className="w-4 h-4 shrink-0" />
              <span className="text-[10px] font-bold uppercase tracking-wider font-mono">
                Profile Activity Metrics
              </span>
            </div>
            <CardTitle className="text-base font-bold">
              Contribution &amp; Repository Cache
            </CardTitle>
          </CardHeader>

          <CardContent className="grid grid-cols-2 sm:grid-cols-3 gap-6 pt-4 flex-1">
            <div className="space-y-1">
              <span className="text-[10px] font-mono uppercase tracking-widest block" style={{ color: 'var(--text-muted)' }}>
                Cached Repos
              </span>
              <h2 className="text-3xl font-extrabold" style={{ color: 'var(--text-primary)' }}>
                {totalRepos}
              </h2>
            </div>

            <div className="space-y-1">
              <span className="text-[10px] font-mono uppercase tracking-widest block" style={{ color: 'var(--text-muted)' }}>
                90d Commits
              </span>
              <h2 className="text-3xl font-extrabold" style={{ color: 'var(--text-primary)' }}>
                {totalCommits}
              </h2>
              {activityDays.length === 0 && (
                <div className="space-y-1.5 pt-0.5">
                  <p className="text-[11px] text-slate-400">
                    {!hasPolledCommits ? 'Not synced yet' : 'No commits recorded in this window.'}
                  </p>
                  {!hasPolledCommits && (
                    <Button
                      variant="outline"
                      size="sm"
                      isLoading={syncing}
                      onClick={() => void handleSync()}
                      className="h-7 px-2.5 text-[11px]"
                    >
                      Sync now
                    </Button>
                  )}
                </div>
              )}
            </div>

            <div className="space-y-1">
              <span className="text-[10px] font-mono uppercase tracking-widest flex items-center gap-1" style={{ color: 'var(--text-muted)' }}>
                Readiness Score
                <Tooltip content="Latest computed readiness snapshot total.">
                  <Info className="h-3 w-3 cursor-help text-slate-400" />
                </Tooltip>
              </span>
              <h2 className="text-3xl font-extrabold" style={{ color: 'var(--text-primary)' }}>
                {overallScore}%
              </h2>
              <Progress value={overallScore} className="h-1.5 mt-2" />
            </div>
          </CardContent>
        </Card>

        <Card hoverEffect className="bg-[var(--surface-card)] flex flex-col justify-between border-[var(--card-border)]">
          <CardHeader className="pb-2">
            <CardTitle className="text-base font-bold">Language Breakdown</CardTitle>
          </CardHeader>
          <CardContent className="h-[140px] flex items-center justify-center pt-2">
            {languages.length > 0 ? (
              <LanguagePieChart data={languages} />
            ) : (
              <p className="text-xs text-slate-500">No cached language data yet.</p>
            )}
          </CardContent>
          <CardFooter className="pt-2 flex flex-wrap gap-1 text-[9px] font-semibold justify-center">
            {languages.map((lang) => (
              <span
                key={lang.name}
                className="px-1.5 py-0.5 rounded flex items-center space-x-1"
                style={{ backgroundColor: 'var(--hover-bg)' }}
              >
                <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: lang.color }} />
                <span style={{ color: 'var(--text-secondary)' }}>
                  {lang.name} ({lang.value}%)
                </span>
              </span>
            ))}
          </CardFooter>
        </Card>
      </div>

      <section className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <h2 className="text-lg font-bold flex items-center space-x-2" style={{ color: 'var(--text-primary)' }}>
            <Code className="w-5 h-5 text-indigo-400 shrink-0" />
            <span>Cached Repositories</span>
          </h2>
          {!hasLinkedRepo && (
            <Link
              href="/dashboard/projects"
              className="text-xs text-indigo-400 hover:underline flex items-center gap-1"
            >
              <Link2 className="w-3.5 h-3.5 shrink-0" />
              <span>Link a repo to this project to get milestone suggestions</span>
            </Link>
          )}
        </div>

        {repos.length === 0 ? (
          <Card className="bg-[var(--surface-card)] border-[var(--card-border)] p-6">
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div className="flex items-center gap-3 text-xs text-slate-400">
                <ShieldCheck className="w-5 h-5 text-indigo-400 shrink-0" />
                <span>No repositories scanned yet. Click Sync now to scan repositories.</span>
              </div>
              <Link href="/dashboard/projects">
                <Button variant="ghost" size="sm" leftIcon={<Sparkles className="w-3.5 h-3.5" />}>
                  View Projects
                </Button>
              </Link>
            </div>
          </Card>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {repos.map((repo) => {
              const repoLanguages =
                repo.languages && typeof repo.languages === 'object' ? repo.languages : {};
              const repoTopics = Array.isArray(repo.topics) ? repo.topics : [];
              const langNames = Object.keys(repoLanguages).slice(0, 4);
              return (
                <Card key={repo.repoFullName} hoverEffect className="bg-[var(--surface-card)] flex flex-col justify-between border-[var(--card-border)]">
                  <CardHeader className="pb-2 px-4 pt-4">
                    <CardTitle className="text-sm font-bold truncate text-white">
                      {repo.repoFullName}
                    </CardTitle>
                    <CardDescription className="text-[11px]">
                      Last sync: {new Date(repo.fetchedAt).toLocaleDateString()}
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="px-4 py-2 space-y-2">
                    <div className="flex flex-wrap gap-1">
                      {langNames.map((lang) => (
                        <Badge key={lang} variant="default" className="text-[10px]">
                          {lang}
                        </Badge>
                      ))}
                    </div>
                    {repoTopics.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {repoTopics.slice(0, 4).map((topic) => (
                          <span
                            key={topic}
                            className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-500/10 text-indigo-300 font-mono"
                          >
                            {topic}
                          </span>
                        ))}
                      </div>
                    )}
                    {repo.linkedProject && (
                      <Link
                        href={`/dashboard/projects/${repo.linkedProject.id}`}
                        className="inline-flex items-center gap-1 text-[11px] text-emerald-300 hover:underline pt-1"
                      >
                        <Link2 className="w-3 h-3 shrink-0" />
                        <span className="truncate">Linked: {repo.linkedProject.title}</span>
                      </Link>
                    )}
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

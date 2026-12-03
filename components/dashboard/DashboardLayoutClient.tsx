'use client';

import React, { useState, useEffect } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { getCurrentUserShellAction, type UserShellData } from '@/app/actions/userActions';
import type { getNotifications } from '@/app/actions/notificationActions';
import { normalizeIanaTimeZone } from '@/lib/validation/timezone';
import { usePilotData, useSeedPilotCache } from '@/hooks/usePilotData';
import { createClient } from '@/lib/supabase/client';
import { Sidebar } from '@/components/layout/Sidebar';
import { NotificationCenter } from '@/components/notifications/NotificationCenter';
import { EmptyState } from '@/components/ui/EmptyState';
import { Badge } from '@/components/ui/Badge';
import { GlobalKeyboardShortcuts } from '@/components/dashboard/GlobalKeyboardShortcuts';
import { ThemeToggle } from '@/components/ui/ThemeToggle';
import { useAppStore } from '@/store/useAppStore';

const CommandPalette = dynamic(
  () => import('@/components/dashboard/CommandPalette').then((m) => m.CommandPalette),
  { ssr: false },
);

const MobileDrawer = dynamic(
  () => import('@/components/layout/MobileDrawer').then((m) => m.MobileDrawer),
  { ssr: false },
);
import {
  Award,
  Compass,
  Menu,
  Search,
  X
} from 'lucide-react';

export default function DashboardLayout({
  children,
  initialShell,
  initialNotifications,
}: {
  children: React.ReactNode;
  initialShell?: UserShellData;
  initialNotifications?: Awaited<ReturnType<typeof getNotifications>>;
}) {
  const pathname = usePathname();
  const { selectProject, syncUserProfile, isReadingMode } = useAppStore();
  useSeedPilotCache('user-shell', initialShell);
  useSeedPilotCache('notifications', initialNotifications);
  const { data: userShell, error: shellError } = usePilotData(
    'user-shell',
    getCurrentUserShellAction,
    { initialData: initialShell },
  );
  const readinessScore = userShell?.readinessTotal ?? 0;
  const searchableProjects = userShell?.searchableProjects ?? [];
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [pageSearchQuery, setPageSearchQuery] = useState('');
  const [hasNoMatches, setHasNoMatches] = useState(false);

  // Sync lightweight UI identity from getCurrentUserShellAction (fall back only on error).
  React.useEffect(() => {
    if (userShell) {
      syncUserProfile({
        id: userShell.id,
        fullName: userShell.fullName,
        username: userShell.username,
        email: userShell.email,
        imageUrl: userShell.imageUrl,
        dreamRole: userShell.dreamRole,
        targetRoleName: userShell.targetRoleName,
      });

      if (typeof window !== 'undefined' && typeof fetch === 'function') {
        try {
          const browserTz = normalizeIanaTimeZone(
            Intl.DateTimeFormat().resolvedOptions().timeZone,
            'UTC',
          );
          const syncKey = `pp_tz_synced:${userShell.id}:${browserTz}`;
          if (
            userShell.timezone !== browserTz &&
            !window.sessionStorage.getItem(syncKey)
          ) {
            window.sessionStorage.setItem(syncKey, '1');
            void fetch('/api/settings/timezone', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ timezone: browserTz }),
            }).catch(() => {});
          }
        } catch {
          // ignore storage/Intl errors in restricted environments
        }
      }
      return;
    }

    if (!shellError) return;

    const hydrateAuthFallback = async () => {
      try {
        const supabase = createClient();
        const {
          data: { user: authUser },
        } = await supabase.auth.getUser();
        if (authUser) {
          syncUserProfile({
            id: authUser.id,
            fullName:
              (typeof authUser.user_metadata?.full_name === 'string' && authUser.user_metadata.full_name) ||
              authUser.email?.split('@')[0] ||
              '',
            email: authUser.email || '',
            imageUrl:
              (typeof authUser.user_metadata?.avatar_url === 'string' && authUser.user_metadata.avatar_url) ||
              null,
            dreamRole: '',
          });
        }
      } catch (err) {
        console.error('Failed to hydrate auth fallback in dashboard layout:', err);
      }
    };
    void hydrateAuthFallback();
  }, [userShell, shellError, syncUserProfile]);

  // Reset search query on pathname change
  useEffect(() => {
    setPageSearchQuery('');
  }, [pathname]);

  // Inject search highlight styling dynamically
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const styleId = 'search-highlight-styles';
    let styleEl = document.getElementById(styleId);
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = styleId;
      styleEl.textContent = `
        ::highlight(search-results) {
          background-color: #a78bfa !important;
          color: #000000 !important;
        }
        [data-theme="light"] ::highlight(search-results) {
          background-color: #6366f1 !important;
          color: #ffffff !important;
        }
      `;
      document.head.appendChild(styleEl);
    }
  }, []);

  // Live page search highlight logic using CSS Custom Highlight API
  useEffect(() => {
    if (typeof CSS === 'undefined' || !CSS.highlights) {
      return;
    }

    if (!pageSearchQuery.trim()) {
      CSS.highlights.delete('search-results');
      setHasNoMatches(false);
      return;
    }

    const handleSearch = () => {
      const container = document.getElementById('dashboard-content-area');
      if (!container) return;

      const textNodes: Node[] = [];
      const walk = (node: Node) => {
        if (node.nodeType === Node.TEXT_NODE) {
          if (node.nodeValue?.trim()) textNodes.push(node);
        } else if (node.nodeType === Node.ELEMENT_NODE) {
          const el = node as Element;
          const tagName = el.tagName?.toLowerCase();
          if (el.id === 'search-empty-state') return;
          if (['script', 'style', 'noscript', 'iframe', 'input', 'textarea', 'select', 'code'].includes(tagName || '')) return;
          
          try {
            const style = window.getComputedStyle(el);
            if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return;
          } catch {
            // safe fallback
          }

          for (let i = 0; i < node.childNodes.length; i++) walk(node.childNodes[i]);
        } else {
          for (let i = 0; i < node.childNodes.length; i++) walk(node.childNodes[i]);
        }
      };
      walk(container);

      const ranges: Range[] = [];
      const normalizedQuery = pageSearchQuery.toLowerCase();

      for (const node of textNodes) {
        const text = node.nodeValue?.toLowerCase() || '';
        let index = text.indexOf(normalizedQuery);
        while (index !== -1) {
          try {
            const range = new Range();
            range.setStart(node, index);
            range.setEnd(node, index + pageSearchQuery.length);
            ranges.push(range);
          } catch {
            // safe fallback
          }
          index = text.indexOf(normalizedQuery, index + pageSearchQuery.length);
        }
      }

      if (ranges.length > 0) {
        const highlight = new Highlight(...ranges);
        CSS.highlights.set('search-results', highlight);
        setHasNoMatches(false);
      } else {
        CSS.highlights.delete('search-results');
        setHasNoMatches(true);
      }
    };

    const timeoutId = setTimeout(handleSearch, 50);
    return () => {
      clearTimeout(timeoutId);
      CSS.highlights?.delete('search-results');
    };
  }, [pageSearchQuery]);

  // Derive page name from route path
  const getPageTitle = () => {
    if (pathname === '/dashboard') return 'Dashboard';
    if (pathname.startsWith('/dashboard/projects'))
      return 'Projects';
    if (pathname.startsWith('/dashboard/roadmaps'))
      return 'Roadmaps';
    if (pathname.startsWith('/dashboard/mentor')) return 'AI Mentor Workspace';
    if (pathname.startsWith('/dashboard/github'))
      return 'GitHub Analytics';
    if (pathname.startsWith('/dashboard/career'))
      return 'Career Score';
    if (pathname.startsWith('/dashboard/settings')) return 'System Settings';
    return 'Dashboard';
  };

  return (
    /*
     * bg-[var(--background)] and text-[var(--foreground)] pick up the CSS
     * custom property values from globals.css, which flip when data-theme
     * changes on <html>.  All hard-coded hex colours have been replaced.
     */
    <div
      className='relative flex min-h-screen w-full max-w-full overflow-hidden'
      style={{
        backgroundColor: 'var(--background)',
        color: 'var(--foreground)',
      }}
    >
      {/* Dynamic Background glowing canvas */}

      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <div className='absolute top-[20%] right-0 translate-x-1/2 w-[400px] h-[400px] rounded-full bg-indigo-600/5 blur-[120px] pointer-events-none' />
        <div className='absolute bottom-[20%] left-0 translate-x-1/2 w-[400px] h-[400px] rounded-full bg-purple-600/5 blur-[120px] pointer-events-none' />

      </div>
      {/* Desktop Sidebar (Left Panel) */}
      {!isReadingMode && (
        <Sidebar
          collapsed={sidebarCollapsed}
          setCollapsed={setSidebarCollapsed}
        />
      )}

      {/* Main Workspace Frame (Right Panel) */}
      <div className='flex-1 flex flex-col min-w-0 overflow-x-hidden overflow-y-auto h-screen relative'>
        {/* Mobile Header (Topbar for small viewports) */}
        {!isReadingMode && (
          <header
            className='sticky top-0 z-30 grid min-h-[76px] grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-b px-4 py-3 backdrop-blur-xl sm:px-6 lg:hidden'
            style={{
              backgroundColor:
                'color-mix(in srgb, var(--surface-primary) 90%, transparent)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <Link href='/dashboard' className='flex items-center space-x-3 group'>
              <div className='p-2.5 bg-indigo-500/15 rounded-2xl text-indigo-400 border border-indigo-500/20 shadow-md'>
                <Compass className='w-6 h-6' />
              </div>
              <span
                className='text-lg font-extrabold tracking-wider select-none'
                style={{ color: 'var(--text-primary)' }}
              >
                Pilot<span className='text-indigo-400'>AI</span>
              </span>
            </Link>

            <div className='flex shrink-0 items-center space-x-3'>
              {/* Mobile theme toggle */}
              <ThemeToggle />

              {/* Mobile Notifications button */}
              <NotificationCenter mobile={true} initialNotifications={initialNotifications} />

              {/* Mobile Menu (Hamburger) button */}
              <button
                type='button'
                onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
                aria-label='Open navigation drawer'
                aria-expanded={mobileMenuOpen}
                aria-controls='mobile-drawer'
                className='p-3 rounded-2xl border transition-all cursor-pointer hover:scale-105 active:scale-95 shadow-sm'
                style={{
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-secondary)',
                  backgroundColor: 'var(--hover-bg)',
                }}
              >
                {mobileMenuOpen ? (
                  <X className='w-6 h-6' />
                ) : (
                  <Menu className='w-6 h-6' />
                )}
              </button>
            </div>
          </header>
        )}

        {/* Global Desktop Workspace Topbar */}
        {!isReadingMode && (
          <header
            className='sticky top-0 z-30 hidden min-h-[88px] items-center justify-between gap-8 border-b px-6 py-4 backdrop-blur-xl lg:flex lg:px-8'
            style={{
              backgroundColor:
                'color-mix(in srgb, var(--surface-primary) 90%, transparent)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <div className='flex min-w-0 items-center gap-3'>
              <h1
                className='text-xl font-extrabold tracking-tight'
                style={{ color: 'var(--text-primary)' }}
              >
                {getPageTitle()}
              </h1>
              <Badge
                variant='glow'
                className='hidden shrink-0 px-3 py-1 uppercase lg:inline-flex'
              >
                Ready Score: {readinessScore}%
              </Badge>
            </div>

            {/* Top Actions: Search, Theme, Notify, Profile */}
            <div className='flex shrink-0 items-center'>
              {/* Functional page live search */}
              {/* <div
                className="hidden h-11 min-w-56 items-center gap-3 rounded-2xl border px-4 transition-all focus-within:ring-2 focus-within:ring-[var(--color-primary)] lg:flex"
                style={{
                  borderColor: 'var(--border-subtle)',
                  backgroundColor: 'var(--hover-bg)',
                  color: 'var(--text-secondary)',
                }}
              >
                <Search className="w-4 h-4 text-indigo-400 shrink-0" aria-hidden="true" />
                <input
                  ref={searchInputRef}
                  type="text"
                  placeholder="Find on page..."
                  value={pageSearchQuery}
                  onChange={(e) => setPageSearchQuery(e.target.value)}
                  className="bg-transparent border-none outline-none text-xs text-[var(--text-primary)] w-full placeholder:text-slate-500 py-2"
                  aria-label="Search page content"
                />
                {pageSearchQuery && (
                  <button
                    type="button"
                    onClick={() => setPageSearchQuery('')}
                    className="rounded-lg p-1 text-slate-400 hover:text-white transition hover:bg-white/5 cursor-pointer"
                    aria-label="Clear search"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div> */}

              {/* Functional global command search */}
              <button
                type='button'
                onClick={() => setCommandPaletteOpen(true)}
                aria-label='Open global search (Ctrl K)'
                title='Open global search (Ctrl K)'
                className='hidden sm:flex items-center gap-3.5 h-11 min-w-60 lg:min-w-72 px-4 rounded-2xl border transition-all cursor-pointer hover:border-indigo-500/40 hover:bg-indigo-500/5 shadow-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500'
                style={{
                  borderColor: 'var(--border-subtle)',
                  backgroundColor: 'var(--hover-bg)',
                  color: 'var(--text-secondary)',
                }}
              >
                <Search
                  className='w-4.5 h-4.5 text-indigo-400 shrink-0'
                  aria-hidden='true'
                />
                <span className='text-xs font-medium flex-1 text-left'>
                  Search pages and projects...
                </span>
                <kbd
                  className='hidden lg:inline-flex rounded-lg border px-2 py-0.5 text-[11px] font-mono'
                  style={{
                    borderColor: 'var(--border-subtle)',
                    backgroundColor: 'var(--hover-bg)',
                    color: 'var(--text-muted)',
                  }}
                >
                  Ctrl K
                </kbd>
              </button>

              {/* AI Career readiness Quick Summary Widget */}
              <Link
                href='/dashboard/career'
                aria-label={`Career Score: ${readinessScore}% match rate`}
                title='View Career Readiness Score breakdown'
                className='flex items-center space-x-2.5 px-4 py-2.5 bg-indigo-500/10 rounded-2xl border border-indigo-500/25 text-xs font-bold text-indigo-400 hover:bg-indigo-500/15 transition-all shadow-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500'
              >
                <Award className='w-4 h-4 animate-bounce' aria-hidden='true' />
                <span>Career Score: {readinessScore}%</span>
              </Link>

              {/* Theme Switcher Toggle */}
              <ThemeToggle />

              {/* Notifications panel trigger */}
              <NotificationCenter initialNotifications={initialNotifications} />
            </div>
          </header>
        )}

        {/* Mobile Sidebar Navigation Drawer */}
        {!isReadingMode && mobileMenuOpen && (
          <MobileDrawer
            isOpen={mobileMenuOpen}
            onClose={() => setMobileMenuOpen(false)}
          />
        )}

        {/* Main Dashboard Pages Slot (Children content) */}
        <div 
          id="dashboard-content-area"
          className={isReadingMode ? "flex-1 w-full min-w-0 max-w-full overflow-x-hidden relative z-10 md:overflow-x-hidden" : "flex-1 min-w-0 max-w-full w-full mx-auto px-6 pt-6 sm:px-4 relative z-10 overflow-x-hidden md:overflow-x-hidden"}
        >
          <GlobalKeyboardShortcuts 
            onOpenCommandPalette={() => setCommandPaletteOpen((prev) => !prev)}
          />
          {commandPaletteOpen && (
            <CommandPalette
              open={commandPaletteOpen}
              onOpenChange={setCommandPaletteOpen}
              projects={searchableProjects}
              onProjectSelect={selectProject}
            />
          )}
          
          {/* Always render children so page state (e.g. Settings forms) isn't destroyed! */}
          {children}

          {/* Overlay EmptyState when there are no matches */}
          {hasNoMatches && (
            <div 
              id="search-empty-state" 
              className="absolute top-1/4 left-1/2 -translate-x-1/2 z-50 w-full max-w-md bg-[var(--background)] shadow-2xl rounded-2xl p-2 border border-indigo-500/20 backdrop-blur-sm"
            >
              <EmptyState
                title="No results found"
                description={`We couldn't find any matches for "${pageSearchQuery}" on this page.`}
                icon={<Search className="h-10 w-10 text-indigo-400" />}
                ctaLabel="Clear Search"
                onClick={() => setPageSearchQuery('')}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
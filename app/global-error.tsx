'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { AlertTriangle, RefreshCw, Home } from 'lucide-react';

interface GlobalErrorProps {
  error: Error & { digest?: string };
  reset: () => void;
}

const ERROR_THEME_SCRIPT = `(function(){try{var t=localStorage.getItem('projectpilot-theme');if(t!=='light'&&t!=='dark'){t=(window.matchMedia&&window.matchMedia('(prefers-color-scheme: light)').matches)?'light':'dark';}document.documentElement.setAttribute('data-theme',t);document.documentElement.classList.toggle('dark',t==='dark');document.documentElement.style.colorScheme=t;}catch(e){}})();`;

/**
 * Root-level App Router error boundary when the root layout itself throws.
 */
export default function GlobalError({ error, reset }: GlobalErrorProps) {
  useEffect(() => {
    console.error('Unhandled root layout error:', error);
  }, [error]);

  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: ERROR_THEME_SCRIPT }} />
        <style>{`
          :root {
            --ge-bg: #050505;
            --ge-fg: #f8fafc;
            --ge-card: #0f0f0f;
            --ge-muted: #a3a3a3;
            --ge-border: rgba(244, 63, 94, 0.3);
            --ge-btn-bg: #141414;
            --ge-btn-border: #2a2a2a;
            --ge-btn-fg: #f8fafc;
            --ge-digest-bg: #0c0c0c;
          }
          [data-theme="light"] {
            --ge-bg: #f3f2ff;
            --ge-fg: #141136;
            --ge-card: rgba(255, 255, 255, 0.96);
            --ge-muted: #4e4b7a;
            --ge-border: rgba(190, 18, 60, 0.25);
            --ge-btn-bg: rgba(79, 70, 229, 0.06);
            --ge-btn-border: rgba(79, 70, 229, 0.22);
            --ge-btn-fg: #141136;
            --ge-digest-bg: rgba(79, 70, 229, 0.06);
          }
        `}</style>
      </head>
      <body
        className="min-h-screen antialiased flex items-center justify-center p-6"
        style={{ backgroundColor: 'var(--ge-bg)', color: 'var(--ge-fg)' }}
      >
        <div
          className="w-full max-w-md rounded-2xl border p-7 text-center shadow-2xl"
          style={{ backgroundColor: 'var(--ge-card)', borderColor: 'var(--ge-border)' }}
        >
          <div className="mx-auto mb-5 flex h-12 w-12 items-center justify-center rounded-xl border border-rose-500/30 bg-rose-500/15 text-rose-500">
            <AlertTriangle className="h-6 w-6" />
          </div>

          <h1 className="text-xl font-semibold tracking-tight" style={{ color: 'var(--ge-fg)' }}>
            Something went wrong
          </h1>
          <p className="mt-2 text-sm" style={{ color: 'var(--ge-muted)' }}>
            ProjectPilot encountered an unexpected error while loading the application.
          </p>

          {error.digest && (
            <p
              className="mt-3 rounded-lg border px-3 py-1.5 font-mono text-xs"
              style={{
                backgroundColor: 'var(--ge-digest-bg)',
                borderColor: 'var(--ge-btn-border)',
                color: 'var(--ge-muted)',
              }}
            >
              Error reference: {error.digest}
            </p>
          )}

          <div className="mt-6 flex flex-col gap-3 sm:flex-row">
            <button
              type="button"
              onClick={reset}
              className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-indigo-500 cursor-pointer"
            >
              <RefreshCw className="h-4 w-4" />
              Try again
            </button>
            <Link
              href="/"
              className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-medium transition"
              style={{
                backgroundColor: 'var(--ge-btn-bg)',
                borderColor: 'var(--ge-btn-border)',
                color: 'var(--ge-btn-fg)',
              }}
            >
              <Home className="h-4 w-4" />
              Back home
            </Link>
          </div>
        </div>
      </body>
    </html>
  );
}

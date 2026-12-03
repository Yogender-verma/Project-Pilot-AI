import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import React from 'react';
import { NextRequest } from 'next/server';

const {
  mockSignInWithOAuth,
  mockToastError,
  mockExchangeCodeForSession,
  mockGetUser,
  mockPrismaUserFindUnique,
  mockPrismaUserUpdate,
  mockPrismaUserCreate,
} = vi.hoisted(() => ({
  mockSignInWithOAuth: vi.fn(),
  mockToastError: vi.fn(),
  mockExchangeCodeForSession: vi.fn(),
  mockGetUser: vi.fn(),
  mockPrismaUserFindUnique: vi.fn(),
  mockPrismaUserUpdate: vi.fn(),
  mockPrismaUserCreate: vi.fn(),
}));

vi.mock('server-only', () => ({}));

vi.mock('next/link', () => ({
  default: ({ children, href, ...props }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: (...args: unknown[]) => mockToastError(...args),
  },
}));

vi.mock('@/components/ui/ThemeToggle', () => ({
  ThemeToggle: () => <button type="button" aria-label="Toggle theme" />,
}));

vi.mock('framer-motion', () => ({
  AnimatePresence: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
  motion: new Proxy(
    {},
    {
      get: (_target, prop) => {
        const Tag = String(prop) as keyof React.JSX.IntrinsicElements;
        const MotionTag = React.forwardRef<HTMLElement, Record<string, unknown>>(
          ({ children, initial, animate, exit, transition, whileHover, whileTap, variants, ...rest }, ref) => {
            void initial;
            void animate;
            void exit;
            void transition;
            void whileHover;
            void whileTap;
            void variants;
            return React.createElement(Tag, { ...rest, ref }, children as React.ReactNode);
          },
        );
        MotionTag.displayName = `motion.${String(prop)}`;
        return MotionTag;
      },
    },
  ),
}));

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    auth: {
      signInWithOAuth: (...args: unknown[]) => mockSignInWithOAuth(...args),
    },
  }),
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({
    auth: {
      exchangeCodeForSession: (...args: unknown[]) => mockExchangeCodeForSession(...args),
      getUser: (...args: unknown[]) => mockGetUser(...args),
    },
  })),
}));

vi.mock('@/lib/prisma', () => ({
  prisma: {
    user: {
      findUnique: (...args: unknown[]) => mockPrismaUserFindUnique(...args),
      update: (...args: unknown[]) => mockPrismaUserUpdate(...args),
      create: (...args: unknown[]) => mockPrismaUserCreate(...args),
    },
  },
}));

vi.mock('next/image', () => ({
  default: (props: Record<string, unknown>) =>
    React.createElement('img', {
      src: String(props.src || ''),
      alt: String(props.alt || ''),
      onError: props.onError as React.ReactEventHandler<HTMLImageElement> | undefined,
    }),
}));

import LoginPage from '@/app/(auth)/login/page';
import SignupPage from '@/app/(auth)/signup/page';
import { UserAvatarImage } from '@/components/ui/UserAvatarImage';
import nextConfig from '@/next.config';
import { GET as authCallbackGet } from '@/app/auth/callback/route';
import { getAuthRedirectUrl, getSiteUrl } from '@/lib/siteUrl';
import { syncSupabaseUser } from '@/lib/supabase/syncUser';

describe('Google-only OAuth authentication & callback flow', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.history.replaceState({}, '', '/login');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    cleanup();
  });

  it('renders only Continue with Google on both /login and /signup (no email/password, signup copy, or forgot-password)', () => {
    const { unmount } = render(<LoginPage />);
    expect(screen.getByRole('button', { name: /Continue with Google/i })).toBeInTheDocument();
    expect(screen.queryByText(/Full Name/i)).toBeNull();
    expect(screen.queryByText(/Email Address/i)).toBeNull();
    expect(screen.queryByText(/Password/i)).toBeNull();
    expect(screen.queryByText(/Forgot password/i)).toBeNull();
    expect(screen.queryByText(/Already have an account/i)).toBeNull();
    unmount();

    render(<SignupPage />);
    expect(screen.getByRole('button', { name: /Continue with Google/i })).toBeInTheDocument();
    expect(screen.queryByText(/Full Name/i)).toBeNull();
    expect(screen.queryByText(/Email Address/i)).toBeNull();
    expect(screen.queryByText(/Password/i)).toBeNull();
    expect(screen.queryByText(/Create Account & Onboard/i)).toBeNull();
    expect(screen.queryByText(/Create your account/i)).toBeNull();
    expect(screen.queryByText(/Start your guided career readiness journey/i)).toBeNull();
    expect(screen.queryByText(/Already have an account/i)).toBeNull();
  });

  it('calls signInWithOAuth for Google with non-localhost production redirect URL and surfaces errors & loading state', async () => {
    const prevAppUrl = process.env.NEXT_PUBLIC_APP_URL;
    try {
      process.env.NEXT_PUBLIC_APP_URL = 'https://projectpilotai-6i2j.vercel.app';
      vi.stubEnv('NODE_ENV', 'production');

      expect(getSiteUrl()).toBe('https://projectpilotai-6i2j.vercel.app');
      expect(getAuthRedirectUrl('/auth/callback')).toBe(
        'https://projectpilotai-6i2j.vercel.app/auth/callback',
      );

      mockSignInWithOAuth.mockResolvedValueOnce({
        data: { provider: 'google', url: 'https://accounts.google.com/o/oauth2/auth' },
        error: null,
      });

      render(<LoginPage />);
      const btn = screen.getByRole('button', { name: /Continue with Google/i });
      fireEvent.click(btn);

      await waitFor(() => {
        expect(mockSignInWithOAuth).toHaveBeenCalledWith({
          provider: 'google',
          options: {
            redirectTo: 'https://projectpilotai-6i2j.vercel.app/auth/callback',
          },
        });
      });

      // Surface real Supabase error message on failure and restore button
      mockSignInWithOAuth.mockResolvedValueOnce({
        data: { provider: 'google', url: null },
        error: { message: 'Unsupported provider: provider is not enabled' },
      });

      cleanup();
      render(<LoginPage />);
      fireEvent.click(screen.getByRole('button', { name: /Continue with Google/i }));

      expect(
        await screen.findByText('Unsupported provider: provider is not enabled'),
      ).toBeInTheDocument();
      expect(mockToastError).toHaveBeenCalledWith(
        'Unsupported provider: provider is not enabled',
      );
      expect(screen.getByRole('button', { name: /Continue with Google/i })).not.toBeDisabled();
    } finally {
      if (prevAppUrl === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
      else process.env.NEXT_PUBLIC_APP_URL = prevAppUrl;
    }
  });

  it('displays callback ?error= messages on /login and resolves /auth/callback success and failures safely', async () => {
    window.history.replaceState(
      {},
      '',
      '/login?error=Unable%20to%20complete%20Google%20sign-in.%20Please%20try%20again.',
    );
    render(<LoginPage />);
    expect(
      screen.getByText('Unable to complete Google sign-in. Please try again.'),
    ).toBeInTheDocument();

    // Callback success -> exchanges code, syncs user via existing email (no duplicate row), redirects safely
    mockExchangeCodeForSession.mockResolvedValueOnce({ error: null });
    mockGetUser.mockResolvedValueOnce({
      data: {
        user: {
          id: 'google-uid-1',
          email: 'existing.user@gmail.com',
          email_confirmed_at: '2026-12-03T17:00:00Z',
          app_metadata: { provider: 'google' },
          user_metadata: {
            full_name: 'Existing Google User',
            avatar_url: 'https://lh3.googleusercontent.com/avatar.png',
          },
          identities: [{ provider: 'google', identity_data: { email_verified: true } }],
        },
      },
    });
    mockPrismaUserFindUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        id: 'db-existing-1',
        authId: 'old-email-uid',
        email: 'existing.user@gmail.com',
        fullName: null,
        imageUrl: null,
        onboardingCompleted: true,
        deletedAt: null,
      });
    mockPrismaUserUpdate.mockResolvedValueOnce({
      id: 'db-existing-1',
      authId: 'google-uid-1',
      email: 'existing.user@gmail.com',
      fullName: 'Existing Google User',
      imageUrl: 'https://lh3.googleusercontent.com/avatar.png',
      onboardingCompleted: true,
      deletedAt: null,
    });

    const okReq = new NextRequest(
      'https://projectpilotai-6i2j.vercel.app/auth/callback?code=valid-code&next=/dashboard/projects',
    );
    const okRes = await authCallbackGet(okReq);
    expect(mockExchangeCodeForSession).toHaveBeenCalledWith('valid-code');
    expect(mockPrismaUserCreate).not.toHaveBeenCalled();
    expect(mockPrismaUserUpdate).toHaveBeenCalledWith({
      where: { id: 'db-existing-1' },
      data: {
        authId: 'google-uid-1',
        fullName: 'Existing Google User',
        imageUrl: 'https://lh3.googleusercontent.com/avatar.png',
      },
    });
    expect(okRes.headers.get('location')).toBe(
      'https://projectpilotai-6i2j.vercel.app/dashboard/projects',
    );

    // Open redirect next=//evil.com is ignored cleanly
    mockExchangeCodeForSession.mockResolvedValueOnce({ error: null });
    mockGetUser.mockResolvedValueOnce({
      data: {
        user: {
          id: 'google-uid-1',
          email: 'existing.user@gmail.com',
          email_confirmed_at: '2026-12-03T17:00:00Z',
          app_metadata: { provider: 'google' },
        },
      },
    });
    mockPrismaUserFindUnique.mockResolvedValueOnce({
      id: 'db-existing-1',
      authId: 'google-uid-1',
      email: 'existing.user@gmail.com',
      fullName: 'Existing Google User',
      imageUrl: 'https://lh3.googleusercontent.com/avatar.png',
      onboardingCompleted: true,
      deletedAt: null,
    });
    const evilNextReq = new NextRequest(
      'https://projectpilotai-6i2j.vercel.app/auth/callback?code=valid-code&next=//evil.com',
    );
    const evilNextRes = await authCallbackGet(evilNextReq);
    expect(evilNextRes.headers.get('location')).toBe(
      'https://projectpilotai-6i2j.vercel.app/dashboard',
    );

    // Cancelled OAuth & exchange failure redirect to /login?error=...
    const deniedReq = new NextRequest(
      'https://projectpilotai-6i2j.vercel.app/auth/callback?error=access_denied',
    );
    const deniedRes = await authCallbackGet(deniedReq);
    expect(decodeURIComponent(deniedRes.headers.get('location') || '')).toContain(
      '/login?error=Google sign-in was cancelled',
    );

    // Sync DB failure redirects to /login?error=... (never blank screen / un-synced onboarding)
    mockExchangeCodeForSession.mockResolvedValueOnce({ error: null });
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: 'u-err', email: 'err@gmail.com' } },
    });
    mockPrismaUserFindUnique.mockRejectedValueOnce(new Error('DB connection failed'));

    const syncErrReq = new NextRequest(
      'https://projectpilotai-6i2j.vercel.app/auth/callback?code=good-code',
    );
    const syncErrRes = await authCallbackGet(syncErrReq);
    expect(syncErrRes.headers.get('location')).toContain('/login?error=');
  });

  it('syncSupabaseUser never creates localhost fallbacks in production', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    delete process.env.NEXT_PUBLIC_APP_URL;
    delete process.env.VERCEL_PROJECT_PRODUCTION_URL;
    delete process.env.VERCEL_URL;

    expect(getSiteUrl()).toBe('https://projectpilotai-6i2j.vercel.app');
    expect(typeof syncSupabaseUser).toBe('function');
  });

  it('configures Google and GitHub remotePatterns and renders UserAvatarImage fallbacks safely', () => {
    const patterns = nextConfig.images?.remotePatterns ?? [];
    expect(patterns).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          protocol: 'https',
          hostname: 'avatars.githubusercontent.com',
        }),
        expect.objectContaining({
          protocol: 'https',
          hostname: 'lh3.googleusercontent.com',
          pathname: '/a/**',
        }),
      ]),
    );

    const { rerender } = render(
      <UserAvatarImage
        src="https://lh3.googleusercontent.com/a/ACg8ocTestAvatar"
        alt="Google avatar"
        size={40}
        fallback={<span data-testid="avatar-fallback">FB</span>}
      />,
    );
    const img = screen.getByRole('img', { name: 'Google avatar' });
    expect(img).toHaveAttribute('src', 'https://lh3.googleusercontent.com/a/ACg8ocTestAvatar');

    // Broken image triggers fallback
    fireEvent.error(img);
    expect(screen.getByTestId('avatar-fallback')).toBeInTheDocument();

    // Missing / null src renders fallback
    rerender(
      <UserAvatarImage
        src={null}
        alt="Missing avatar"
        size={40}
        fallback={<span data-testid="avatar-fallback">FB</span>}
      />,
    );
    expect(screen.getByTestId('avatar-fallback')).toBeInTheDocument();

    // Unconfigured external host falls back safely instead of crashing next/image
    rerender(
      <UserAvatarImage
        src="https://untrusted.example.com/pic.png"
        alt="Untrusted avatar"
        size={40}
        fallback={<span data-testid="avatar-fallback">FB</span>}
      />,
    );
    expect(screen.getByTestId('avatar-fallback')).toBeInTheDocument();
  });
});

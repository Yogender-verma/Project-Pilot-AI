import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Log In',
  description: 'Sign in to your ProjectPilot AI dashboard to continue your roadmap and track milestones.',
};

export default function LoginLayout({ children }: { children: React.ReactNode }) {
  return children;
}

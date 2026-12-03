import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Sign Up',
  description: 'Create a free ProjectPilot AI account to map skill gaps and build role-matched projects.',
};

export default function SignupLayout({ children }: { children: React.ReactNode }) {
  return children;
}

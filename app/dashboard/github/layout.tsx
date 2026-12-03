import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'GitHub Analytics',
  description: 'Inspect connected GitHub repositories, languages, commit activity, and sync status.',
};

export default function GithubLayout({ children }: { children: React.ReactNode }) {
  return children;
}

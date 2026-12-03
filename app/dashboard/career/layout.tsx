import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Career Score',
  description: 'Review your live Readiness Score breakdown, confirmed skills, and missing role skill gaps.',
};

export default function CareerLayout({ children }: { children: React.ReactNode }) {
  return children;
}

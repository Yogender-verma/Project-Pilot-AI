import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Project Details',
  description: 'Track commit milestones, theory walkthroughs, linked repository commits, and skill gaps.',
};

export default function ProjectDetailsLayout({ children }: { children: React.ReactNode }) {
  return children;
}

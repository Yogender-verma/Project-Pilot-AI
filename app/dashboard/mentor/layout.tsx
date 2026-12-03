import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'AI Mentor',
  description: 'Chat with your context-aware AI Mentor about active projects, missing skills, and code.',
};

export default function MentorLayout({ children }: { children: React.ReactNode }) {
  return children;
}

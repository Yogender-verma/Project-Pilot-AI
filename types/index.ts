export interface OnboardingData {
  fullName: string;
  username: string;
  email: string;
  targetRoleId: string;
  dreamRole: string;
  manualSkillIds: string[];
  resumeFile: string | null;
  resumeName: string | null;
  githubUrl: string;
  linkedinUrl: string;
  linkedinText: string;
  portfolioUrl: string;
  weeklyHours: number;
}

export type NotificationType =
  | 'roadmap_ready'
  | 'milestone_suggested'
  | 'deadline_approaching'
  | 'deadline_missed'
  | 'project_stalled'
  | 'milestone_completed'
  | 'project_completed'
  | 'career_milestone_due';

export interface ProjectTheoryTechItem {
  name: string;
  why: string;
}

export interface ProjectTheoryStepItem {
  stepNumber: number;
  title: string;
  whatToBuild: string;
  commonMistakes: string[];
}

export interface ProjectTheoryData {
  plan: string;
  techStack: ProjectTheoryTechItem[];
  architecture: string;
  steps: ProjectTheoryStepItem[];
}

export interface ProjectSkillResourceItem {
  title: string;
  url: string;
  type: 'docs' | 'guide' | 'course' | 'reference';
}

export interface ProjectYoutubeLinkItem {
  id: string;
  url: string;
  title: string;
  channel: string | null;
  qualityScore: number;
}

export interface ProjectMissingSkillItem {
  skillId: string;
  slug: string;
  name: string;
  category: string | null;
  status: 'missing' | 'weak';
  confidence: number;
  videos: ProjectYoutubeLinkItem[];
  resources: ProjectSkillResourceItem[];
}

export interface ProjectMilestoneEvidence {
  source?: string;
  mode?: string;
  repoFullName?: string;
  commitSha?: string;
  message?: string;
  date?: string;
  url?: string;
  paths?: string[];
  reason?: string;
}

export interface ProjectMilestoneItem {
  id: string;
  milestoneTemplateId: string;
  orderIndex: number;
  title: string;
  commitMessage: string | null;
  description: string | null;
  expectedOutcome: string | null;
  status: 'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETED';
  source: 'MANUAL' | 'GITHUB';
  confidence: number | null;
  suggested: boolean;
  evidence: unknown;
  completedAt: string | null;
}

export interface ProjectOutOfOrderHint {
  earliestIncompleteOrder: number;
  earliestIncompleteTitle: string;
  completedHigherOrder: number;
}

export interface UserProjectDetailsData {
  id: string;
  status: 'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETED';
  progressPct: number;
  rank: number;
  whyForYou: string | null;
  repoFullName: string | null;
  hasGithub: boolean;
  githubUsername: string | null;
  connectedRepos: string[];
  readinessTotal: number;
  currentStreak: number;
  startedAt: string | null;
  completedAt: string | null;
  role: { slug: string; name: string } | null;
  outOfOrderHint: ProjectOutOfOrderHint | null;
  template: {
    id: string;
    level: 'EASY' | 'MEDIUM' | 'HARD';
    orderIndex: number;
    title: string;
    summary: string;
    guide: string;
    estimatedHours: number | null;
    readinessImpact: number;
    skills: Array<{
      id: string;
      slug: string;
      name: string;
      category: string | null;
    }>;
  };
  youtubeLinks: ProjectYoutubeLinkItem[];
  milestones: ProjectMilestoneItem[];
}

export type UserProjectDetailsResult =
  | { success: true; project: UserProjectDetailsData }
  | { success: false; error: string };

export type ProjectTheoryActionResult =
  | {
      success: true;
      guide: string;
      whyForYou: string | null;
      theory: ProjectTheoryData | null;
    }
  | { success: false; error: string };

export type ProjectMissingSkillsActionResult =
  | {
      success: true;
      totalProjectSkills: number;
      missingSkills: ProjectMissingSkillItem[];
    }
  | { success: false; error: string };

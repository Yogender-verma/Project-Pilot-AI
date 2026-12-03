import 'server-only';
import { z } from 'zod';

export const scoreWeightsSchema = z
  .object({
    skills: z.number().min(0).max(100),
    projects: z.number().min(0).max(100),
    consistency: z.number().min(0).max(100),
    coreSkillMultiplier: z.number().positive(),
  })
  .refine((v) => v.skills + v.projects + v.consistency === 100, {
    message: 'scoreWeights (skills + projects + consistency) must sum to 100',
  });

export const extractionThresholdsSchema = z
  .object({
    dropBelow: z.number().min(0).max(1),
    acceptAt: z.number().min(0).max(1),
    weakBelow: z.number().min(0).max(1),
    contextMatchBoost: z.number().min(0).max(1),
  })
  .refine((v) => v.dropBelow <= v.acceptAt, {
    message: 'extractionThresholds.dropBelow must be <= acceptAt',
  });

export const sourceWeightsSchema = z.object({
  resume: z.number().gt(0).max(1),
  github: z.number().gt(0).max(1),
  linkedin: z.number().gt(0).max(1),
  portfolio: z.number().gt(0).max(1),
  manual: z.number().gt(0).max(1),
  learned: z.number().gt(0).max(1),
});

export const githubLimitsSchema = z.object({
  maxRepos: z.number().int().positive(),
  maxConcurrency: z.number().int().positive(),
  maxFilesScanned: z.number().int().positive(),
  recencyHalfLifeDays: z.number().positive(),
  minRepoSizeKb: z.number().nonnegative(),
  manifestFiles: z.array(z.string().min(1)).min(1),
  maxManifestBytes: z.number().int().positive(),
  maxWebhookBodyBytes: z.number().int().positive(),
  activityPollIntervalMinutes: z.number().int().positive(),
  activityCommitPageSize: z.number().int().positive().max(100),
  activityLookbackDays: z.number().int().positive(),
  maxCommitPagesPerRepo: z.number().int().positive().max(20).default(5),
  minRateLimitRemaining: z.number().int().nonnegative().default(50),
  commitMaxExtraSuffixChars: z.number().int().nonnegative().default(24),
  manifestSubdirs: z
    .array(z.string().min(1))
    .default(['frontend', 'backend', 'client', 'server', 'api']),
  syncStatusTtlMs: z.number().int().positive().default(180_000),
});

export const consistencyConfigSchema = z.object({
  windowDays: z.number().int().positive(),
  streakBonusPerDay: z.number().nonnegative(),
  maxStreakBonus: z.number().nonnegative(),
});

export const roadmapConfigSchema = z.object({
  projectsPerLevel: z.number().int().positive(),
  topMissingSkillsForWhy: z.number().int().positive(),
  milestonesPerProject: z.number().int().positive().default(5),
});

export const aiLimitsSchema = z.object({
  jsonTimeoutMs: z.number().int().positive(),
  streamTimeoutMs: z.number().int().positive(),
  maxPromptTokens: z.number().int().positive(),
  maxChatHistoryMessages: z.number().int().positive(),
  maxChatHistoryTokens: z.number().int().positive(),
  maxResumeChars: z.number().int().positive(),
  maxPdfPages: z.number().int().positive(),
  maxPdfBytes: z.number().int().positive(),
  mentorTitleMaxChars: z.number().int().positive().default(50),
  maxChatSessionsListed: z.number().int().positive().default(50),
});

export const learningPathConfigSchema = z.object({
  topMissingSkills: z.number().int().positive(),
  videosPerSkill: z.number().int().positive(),
  videosPerProject: z.number().int().positive(),
});

export const youtubeConfigSchema = z.object({
  maxResultsPerQuery: z.number().int().positive(),
  minDurationSeconds: z.number().int().nonnegative(),
  maxDurationSeconds: z.number().int().positive(),
  language: z.string().min(2).max(10),
  minLikeViewRatio: z.number().min(0).max(1),
  dailyQuotaUnits: z.number().int().positive(),
  searchCostUnits: z.number().int().positive(),
  videoDetailsCostUnits: z.number().int().positive(),
  projectMinRelevanceScore: z.number().nonnegative().default(2),
  projectNeedsReviewScore: z.number().nonnegative().default(6.5),
  linkCheckTimeoutMs: z.number().int().positive().default(8000),
  linkCheckConcurrency: z.number().int().positive().default(6),
});

export const rateLimitsConfigSchema = z.object({
  chatMax: z.number().int().positive(),
  chatWindowMs: z.number().int().positive(),
  resumeUploadMax: z.number().int().positive(),
  resumeUploadWindowMs: z.number().int().positive(),
  resumeParseMax: z.number().int().positive().default(10),
  resumeParseWindowMs: z.number().int().positive().default(300_000),
  portfolioUploadMax: z.number().int().positive(),
  portfolioUploadWindowMs: z.number().int().positive(),
  roadmapGenerateMax: z.number().int().positive().default(5),
  roadmapGenerateWindowMs: z.number().int().positive().default(600_000),
  githubSyncMax: z.number().int().positive().default(10),
  githubSyncWindowMs: z.number().int().positive().default(300_000),
  rebuildMax: z.number().int().positive(),
  rebuildWindowMs: z.number().int().positive(),
  roleChangeMax: z.number().int().positive(),
  roleChangeWindowMs: z.number().int().positive(),
  roleChangeDailyMax: z.number().int().positive(),
  roleChangeDailyWindowMs: z.number().int().positive().default(86_400_000),
  authIpMax: z.number().int().positive().default(120),
  authIpWindowMs: z.number().int().positive().default(900_000),
  authEmailMax: z.number().int().positive().default(5),
  authEmailWindowMs: z.number().int().positive().default(900_000),
});

export const cacheConfigSchema = z.object({
  configTtlMs: z.number().int().nonnegative(),
  skillAliasTtlMs: z.number().int().nonnegative(),
  repoCacheTtlHours: z.number().positive(),
  webhookRetentionDays: z.number().int().positive(),
  rateLimitRetentionDays: z.number().int().positive(),
  catalogRevalidateSeconds: z.number().int().positive(),
  userSummarySeconds: z.number().int().positive().default(15),
  prismaPoolMax: z.number().int().positive().default(5),
  prismaPoolIdleTimeoutMs: z.number().int().positive().default(10000),
  prismaPoolConnectTimeoutMs: z.number().int().positive().default(15000),
  prismaStatementTimeoutMs: z.number().int().positive().default(15000),
  resumeSignedUrlSeconds: z.number().int().positive().default(300),
});

export const APP_CONFIG_SCHEMAS = {
  scoreWeights: scoreWeightsSchema,
  extractionThresholds: extractionThresholdsSchema,
  sourceWeights: sourceWeightsSchema,
  githubLimits: githubLimitsSchema,
  consistency: consistencyConfigSchema,
  roadmap: roadmapConfigSchema,
  aiLimits: aiLimitsSchema,
  learningPath: learningPathConfigSchema,
  youtube: youtubeConfigSchema,
  rateLimits: rateLimitsConfigSchema,
  cache: cacheConfigSchema,
} as const;

export type ConfigKey = keyof typeof APP_CONFIG_SCHEMAS;

export type ConfigValues = {
  [K in ConfigKey]: z.infer<(typeof APP_CONFIG_SCHEMAS)[K]>;
};

export const CONFIG_KEYS = Object.keys(APP_CONFIG_SCHEMAS) as ConfigKey[];

export const configEntrySchema = z.object({
  key: z.enum(CONFIG_KEYS as [ConfigKey, ...ConfigKey[]]),
  description: z.string().optional(),
  value: z.unknown(),
});

export const configFileSchema = z.array(configEntrySchema).min(1);

export const skillResourceSchema = z.object({
  title: z.string().trim().min(1),
  url: z
    .string()
    .trim()
    .url()
    .refine((val) => val.startsWith('https://'), 'Skill resource URL must use https://'),
  type: z.enum(['docs', 'guide', 'course', 'reference']).default('docs'),
});

export const skillDataItemSchema = z.object({
  slug: z.string().regex(/^[a-z0-9-]+$/, 'Skill slug must be lowercase kebab-case'),
  name: z.string().min(1),
  category: z.string().min(1),
  aliases: z.array(z.string().min(1)).default([]),
  contextHints: z.array(z.string().min(1)).default([]),
  resources: z.array(skillResourceSchema).default([]),
  isActive: z.boolean().default(true),
});

export const skillsFileSchema = z.array(skillDataItemSchema).min(1);

export const roleSkillDataSchema = z.object({
  skillSlug: z.string().min(1),
  weight: z.number().int().positive(),
  isCore: z.boolean().default(false),
});

export const roleDataSchema = z.object({
  slug: z.string().regex(/^[a-z0-9-]+$/, 'Role slug must be lowercase kebab-case'),
  name: z.string().min(1),
  description: z.string().optional(),
  isActive: z.boolean().default(true),
  skills: z.array(roleSkillDataSchema).min(1),
});

export const milestoneTemplateDataSchema = z.object({
  orderIndex: z.number().int().positive(),
  title: z.string().trim().min(1),
  commitMessage: z.string().trim().min(1).optional(),
  description: z.string().trim().optional(),
  expectedOutcome: z.string().trim().min(1).optional(),
  detectionHint: z.string().optional(),
});

export const projectTheoryTechSchema = z.object({
  name: z.string().trim().min(1),
  why: z.string().trim().min(1),
});

export const projectTheoryStepSchema = z.object({
  stepNumber: z.number().int().min(1).max(5),
  title: z.string().trim().min(1),
  whatToBuild: z.string().trim().min(1),
  commonMistakes: z.array(z.string().trim().min(1)).min(1),
});

export const projectTheorySchema = z.object({
  plan: z.string().trim().min(1),
  techStack: z.array(projectTheoryTechSchema).min(2),
  architecture: z.string().trim().min(1),
  steps: z.array(projectTheoryStepSchema).length(5),
});

export const projectTemplateDataSchema = z.object({
  level: z.enum(['EASY', 'MEDIUM', 'HARD']),
  orderIndex: z.number().int().positive(),
  title: z.string().min(1),
  summary: z.string().min(1),
  guide: z.string().min(1),
  theory: projectTheorySchema.optional(),
  estimatedHours: z.number().int().positive().nullable().optional(),
  readinessImpact: z.number().int().positive(),
  skillSlugs: z.array(z.string().min(1)).min(1),
  milestones: z.array(milestoneTemplateDataSchema).min(3, 'Each project must have at least 3 milestones'),
});

export const projectsFileSchema = z.object({
  roleSlug: z.string().regex(/^[a-z0-9-]+$/),
  templates: z.array(projectTemplateDataSchema).min(1),
});

export const youtubeDataItemSchema = z.object({
  kind: z.enum(['PROJECT', 'SKILL']),
  targetSlug: z.string().min(1),
  roleSlug: z.string().optional(),
  level: z.enum(['EASY', 'MEDIUM', 'HARD']).optional(),
  orderIndex: z.number().int().positive().optional(),
  url: z.string().url(),
  title: z.string().min(1),
  channel: z.string().optional(),
  qualityScore: z.number().nonnegative().default(0),
  hidden: z.boolean().optional(),
});

export const youtubeFileSchema = z.array(youtubeDataItemSchema);

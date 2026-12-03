import 'server-only';
import { z } from 'zod';

export const extractedSkillsSchema = z.object({
  skills: z
    .array(z.string().trim().min(1).max(60))
    .describe('Clean list of technical skill slugs or names found in the text.'),
});

export const impliedSkillSlugsSchema = z.object({
  skillSlugs: z
    .array(z.string().trim().min(1).max(60))
    .describe('Skill slugs from the provided catalog clearly implied by the described engineering work.'),
});

export const resumeExtractedProjectsSchema = z.object({
  projects: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(120),
        description: z.string().trim().max(1500).default(''),
        tech: z.array(z.string().trim().min(1).max(60)).default([]),
      }),
    )
    .max(20),
});

export const chatRequestSchema = z.object({
  sessionId: z.string().trim().min(1).max(128).nullable().optional(),
  regenerate: z.boolean().optional(),
  retryLastUserMessage: z.boolean().optional(),
  messages: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant', 'system']),
        content: z.string().min(1).max(8000),
      }),
    )
    .min(1)
    .max(50),
  translateLanguage: z.string().nullable().optional(),
});

export const renameChatSessionSchema = z.object({
  title: z.string().trim().min(1).max(120),
});

export const parsedResumeSchema = z.object({
  contact: z
    .object({
      name: z.string().trim().max(120).optional().default(''),
      email: z.string().trim().max(160).optional().default(''),
      phone: z.string().trim().max(40).optional().default(''),
      location: z.string().trim().max(120).optional().default(''),
    })
    .default({ name: '', email: '', phone: '', location: '' }),
  education: z
    .array(
      z.object({
        institution: z.string().trim().min(1).max(200),
        degree: z.string().trim().max(200).optional().default(''),
        field: z.string().trim().max(200).optional().default(''),
        period: z.string().trim().max(80).optional().default(''),
      }),
    )
    .max(20)
    .default([]),
  experience: z
    .array(
      z.object({
        company: z.string().trim().min(1).max(200),
        role: z.string().trim().max(200).optional().default(''),
        period: z.string().trim().max(80).optional().default(''),
        highlights: z.array(z.string().trim().max(500)).max(20).default([]),
      }),
    )
    .max(30)
    .default([]),
  projects: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(160),
        description: z.string().trim().max(1500).optional().default(''),
        tech: z.array(z.string().trim().max(60)).max(30).default([]),
      }),
    )
    .max(30)
    .default([]),
  skills: z.array(z.string().trim().min(1).max(80)).max(150).default([]),
  links: z.array(z.string().trim().max(500)).max(20).default([]),
  rawText: z.string().max(30000).optional(),
});

export const roadmapWhyForYouSchema = z.object({
  reasons: z
    .array(
      z.object({
        templateId: z.string().min(1),
        whyForYou: z.string().trim().min(1).max(400),
      }),
    )
    .max(30),
});

export type RoadmapWhyForYouOutput = z.infer<typeof roadmapWhyForYouSchema>;

export const milestoneDetectionSchema = z.object({
  suggestions: z
    .array(
      z.object({
        userMilestoneId: z.string().min(1),
        matched: z.boolean(),
        confidence: z.number().min(0).max(1),
        evidencePaths: z.array(z.string().max(260)).max(10).default([]),
        reason: z.string().trim().max(300).default(''),
      }),
    )
    .max(50),
});

export type MilestoneDetectionOutput = z.infer<typeof milestoneDetectionSchema>;

export const parsedPortfolioSchema = z.object({
  projects: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(160),
        description: z.string().trim().max(1500).optional().default(''),
        tech: z.array(z.string().trim().min(1).max(60)).max(30).default([]),
        link: z.string().trim().max(500).optional().default(''),
      }),
    )
    .max(30)
    .default([]),
  skills: z.array(z.string().trim().min(1).max(80)).max(150).default([]),
  links: z.array(z.string().trim().max(500)).max(30).default([]),
  rawText: z.string().max(30000).optional(),
});

export type ParsedResumeData = z.infer<typeof parsedResumeSchema>;
export type ParsedPortfolioData = z.infer<typeof parsedPortfolioSchema>;

export type ExtractedSkillsOutput = z.infer<typeof extractedSkillsSchema>;
export type ImpliedSkillSlugsOutput = z.infer<typeof impliedSkillSlugsSchema>;
export type ResumeExtractedProjectsOutput = z.infer<typeof resumeExtractedProjectsSchema>;
export type ChatRequestPayload = z.infer<typeof chatRequestSchema>;

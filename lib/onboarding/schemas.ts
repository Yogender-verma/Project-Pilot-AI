import { z } from 'zod';
import { optionalHttpUrlSchema } from '@/lib/validation/urls';

export const step1PersonalInfoSchema = z.object({
  fullName: z
    .string()
    .trim()
    .min(2, 'Full name must be at least 2 characters.')
    .max(120, 'Full name must be 120 characters or fewer.'),
});

export const step2SkillsSchema = z.object({
  manualSkillIds: z.array(z.string().min(1)).max(100),
});

export const step3RoleSchema = z.object({
  targetRoleId: z.string().trim().min(1, 'Please select a target role.'),
});

export const step5GithubSchema = z.object({
  githubUrl: optionalHttpUrlSchema,
});

export const step6LinkedinSchema = z.object({
  linkedinUrl: optionalHttpUrlSchema,
});

export const step7WeeklyHoursSchema = z.object({
  weeklyHours: z
    .number()
    .int('Weekly hours must be a whole number.')
    .min(1, 'Please commit at least 1 hour per week.')
    .max(168, 'Weekly hours cannot exceed 168 hours.'),
});

export const step8WeeklyHoursSchema = step7WeeklyHoursSchema;

export function validateOnboardingStep(
  step: number,
  data: {
    fullName: string;
    username?: string;
    manualSkillIds: string[];
    targetRoleId: string;
    githubUrl: string;
    linkedinUrl: string;
    linkedinText?: string;
    portfolioUrl?: string;
    weeklyHours: number;
  },
): { valid: boolean; error: string | null } {
  switch (step) {
    case 1: {
      const res = step1PersonalInfoSchema.safeParse({
        fullName: data.fullName,
      });
      return { valid: res.success, error: res.success ? null : (res.error.issues[0]?.message ?? 'Invalid input') };
    }
    case 2: {
      const res = step2SkillsSchema.safeParse({ manualSkillIds: data.manualSkillIds });
      return { valid: res.success, error: res.success ? null : (res.error.issues[0]?.message ?? 'Invalid skills') };
    }
    case 3: {
      const res = step3RoleSchema.safeParse({ targetRoleId: data.targetRoleId });
      return { valid: res.success, error: res.success ? null : (res.error.issues[0]?.message ?? 'Please select a role') };
    }
    case 4:
      return { valid: true, error: null };
    case 5: {
      const res = step5GithubSchema.safeParse({ githubUrl: data.githubUrl });
      return { valid: res.success, error: res.success ? null : (res.error.issues[0]?.message ?? 'Invalid GitHub URL') };
    }
    case 6: {
      const res = step6LinkedinSchema.safeParse({
        linkedinUrl: data.linkedinUrl,
      });
      return { valid: res.success, error: res.success ? null : (res.error.issues[0]?.message ?? 'Invalid LinkedIn URL') };
    }
    case 7: {
      const res = step7WeeklyHoursSchema.safeParse({ weeklyHours: data.weeklyHours });
      return { valid: res.success, error: res.success ? null : (res.error.issues[0]?.message ?? 'Invalid weekly hours') };
    }
    case 8: {
      const checks = [
        validateOnboardingStep(1, data),
        validateOnboardingStep(3, data),
        validateOnboardingStep(5, data),
        validateOnboardingStep(6, data),
        validateOnboardingStep(7, data),
      ];
      const failed = checks.find((c) => !c.valid);
      return failed ?? { valid: true, error: null };
    }
    default:
      return { valid: false, error: 'Invalid step.' };
  }
}

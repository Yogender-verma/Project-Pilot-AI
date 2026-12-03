import 'server-only';
import { z } from 'zod';
import { publicEnvSchema } from '@/lib/envPublic';

const nonEmptySecret = (name: string) =>
  z.string().trim().min(1, `${name} is required`);

const optionalPositiveInt = (name: string) =>
  z
    .string()
    .trim()
    .optional()
    .refine(
      (val) => val === undefined || val === '' || (/^\d+$/.test(val) && Number(val) > 0),
      `${name} must be a positive integer`
    );

export const serverEnvSchema = publicEnvSchema
  .extend({
    DATABASE_URL: nonEmptySecret('DATABASE_URL'),
    DIRECT_URL: nonEmptySecret('DIRECT_URL'),
    SUPABASE_SERVICE_ROLE_KEY: nonEmptySecret('SUPABASE_SERVICE_ROLE_KEY'),
    GOOGLE_GENERATIVE_AI_API_KEY: nonEmptySecret('GOOGLE_GENERATIVE_AI_API_KEY'),
    CRON_SECRET: z.string().trim().min(16, 'CRON_SECRET must be at least 16 characters'),
    NEXT_PUBLIC_APP_URL: z.string().trim().url('NEXT_PUBLIC_APP_URL must be a valid URL'),
    TOKEN_ENCRYPTION_KEY: z.string().trim().optional(),
    TOKEN_ENCRYPTION_KEYS_PREVIOUS: z.string().trim().optional(),
    GITHUB_CLIENT_ID: z.string().trim().optional(),
    GITHUB_CLIENT_SECRET: z.string().trim().optional(),
    GITHUB_WEBHOOK_SECRET: z.string().trim().optional(),
    INNGEST_EVENT_KEY: z.string().trim().optional(),
    INNGEST_SIGNING_KEY: z.string().trim().optional(),
    SUPABASE_RESUMES_BUCKET: z.string().trim().optional(),
    ACTIVITIES_RETENTION_DAYS: optionalPositiveInt('ACTIVITIES_RETENTION_DAYS'),
    DB_POOL_MAX: optionalPositiveInt('DB_POOL_MAX'),
    DB_POOL_IDLE_TIMEOUT_MS: optionalPositiveInt('DB_POOL_IDLE_TIMEOUT_MS'),
    DB_POOL_CONNECT_TIMEOUT_MS: optionalPositiveInt('DB_POOL_CONNECT_TIMEOUT_MS'),
  })
  .superRefine((data, ctx) => {
    const hasGithubId = Boolean(data.GITHUB_CLIENT_ID);
    const hasGithubSecret = Boolean(data.GITHUB_CLIENT_SECRET);
    if (hasGithubId !== hasGithubSecret) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [hasGithubId ? 'GITHUB_CLIENT_SECRET' : 'GITHUB_CLIENT_ID'],
        message: 'GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET must be configured together',
      });
    }
    if ((hasGithubId || hasGithubSecret) && !data.TOKEN_ENCRYPTION_KEY) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['TOKEN_ENCRYPTION_KEY'],
        message: 'TOKEN_ENCRYPTION_KEY is required when GitHub OAuth is configured',
      });
    }

    const hasInngestEvent = Boolean(data.INNGEST_EVENT_KEY);
    const hasInngestSigning = Boolean(data.INNGEST_SIGNING_KEY);
    if (hasInngestEvent !== hasInngestSigning) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [hasInngestEvent ? 'INNGEST_SIGNING_KEY' : 'INNGEST_EVENT_KEY'],
        message: 'INNGEST_EVENT_KEY and INNGEST_SIGNING_KEY must be configured together',
      });
    }
  });

export type ServerEnv = z.infer<typeof serverEnvSchema>;

let cachedValidatedEnv: ServerEnv | null = null;

export function validateServerEnv(
  source: Record<string, string | undefined> = process.env,
  options: { useCache?: boolean } = {}
): ServerEnv {
  const useCache = options.useCache ?? source === process.env;
  if (useCache && cachedValidatedEnv) {
    return cachedValidatedEnv;
  }

  const parsed = serverEnvSchema.safeParse(source);
  if (!parsed.success) {
    // Report variable names and reasons only — never print raw values.
    const issues = parsed.error.issues.map((issue) => {
      const key = issue.path.length > 0 ? issue.path.join('.') : 'env';
      return `${key} (${issue.message})`;
    });
    throw new Error(`Server environment validation failed: ${issues.join('; ')}`);
  }

  if (useCache) {
    cachedValidatedEnv = parsed.data;
  }
  return parsed.data;
}

export function clearServerEnvCache(): void {
  cachedValidatedEnv = null;
}

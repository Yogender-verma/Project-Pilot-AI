import { z } from 'zod';

function parseBooleanFlag(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value.trim() === '') {
    return fallback;
  }
  const normalized = value.trim().toLowerCase();
  return normalized === 'true' || normalized === '1' || normalized === 'yes';
}

export const publicEnvSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.string().trim().url('NEXT_PUBLIC_SUPABASE_URL must be a valid URL'),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().trim().min(1, 'NEXT_PUBLIC_SUPABASE_ANON_KEY is required'),
  NEXT_PUBLIC_APP_URL: z
    .string()
    .trim()
    .url('NEXT_PUBLIC_APP_URL must be a valid URL')
    .optional()
    .or(z.literal('')),
  NEXT_PUBLIC_ENABLE_GOOGLE_AUTH: z.string().optional(),
  NEXT_PUBLIC_ENABLE_GITHUB_AUTH: z.string().optional(),
});

export interface PublicEnv {
  NEXT_PUBLIC_SUPABASE_URL: string;
  NEXT_PUBLIC_SUPABASE_ANON_KEY: string;
  NEXT_PUBLIC_APP_URL: string;
  NEXT_PUBLIC_ENABLE_GOOGLE_AUTH: boolean;
  NEXT_PUBLIC_ENABLE_GITHUB_AUTH: boolean;
}

export function validatePublicEnv(source: Record<string, string | undefined> = process.env): PublicEnv {
  const candidate = {
    NEXT_PUBLIC_SUPABASE_URL: source.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: source.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    NEXT_PUBLIC_APP_URL: source.NEXT_PUBLIC_APP_URL,
    NEXT_PUBLIC_ENABLE_GOOGLE_AUTH: source.NEXT_PUBLIC_ENABLE_GOOGLE_AUTH,
    NEXT_PUBLIC_ENABLE_GITHUB_AUTH: source.NEXT_PUBLIC_ENABLE_GITHUB_AUTH,
  };

  const parsed = publicEnvSchema.safeParse(candidate);
  if (!parsed.success) {
    const missingOrInvalid = parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
    throw new Error(`Invalid public environment configuration: ${missingOrInvalid.join('; ')}`);
  }

  return {
    NEXT_PUBLIC_SUPABASE_URL: parsed.data.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: parsed.data.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    NEXT_PUBLIC_APP_URL: parsed.data.NEXT_PUBLIC_APP_URL || '',
    NEXT_PUBLIC_ENABLE_GOOGLE_AUTH: parseBooleanFlag(parsed.data.NEXT_PUBLIC_ENABLE_GOOGLE_AUTH, true),
    NEXT_PUBLIC_ENABLE_GITHUB_AUTH: parseBooleanFlag(parsed.data.NEXT_PUBLIC_ENABLE_GITHUB_AUTH, true),
  };
}

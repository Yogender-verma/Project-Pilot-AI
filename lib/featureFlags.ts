export const FEATURE_FLAGS = {
  /**
   * Phone number + password login requires an SMS provider (costs money).
   * Kept behind a feature flag and not built yet per the MVP plan.
   */
  ENABLE_PHONE_AUTH: process.env.NEXT_PUBLIC_ENABLE_PHONE_AUTH === 'true',
  /**
   * Social OAuth sign-in providers are disabled by default until enabled in Supabase Auth.
   */
  ENABLE_GOOGLE_AUTH: process.env.NEXT_PUBLIC_ENABLE_GOOGLE_AUTH === 'true',
  ENABLE_GITHUB_AUTH: process.env.NEXT_PUBLIC_ENABLE_GITHUB_AUTH === 'true',
} as const;

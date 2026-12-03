import 'server-only';
import { cache } from 'react';
import { createServerClient } from '@supabase/ssr';
import { createClient as createSupabaseAdminClient, type User as SupabaseUser } from '@supabase/supabase-js';
import { cookies } from 'next/headers';

export async function createClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!url || !anonKey) {
    throw new Error(
      'Missing NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_ANON_KEY environment variables.',
    );
  }

  const cookieStore = await cookies();

  return createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) =>
            cookieStore.set(name, value, options),
          );
        } catch {
          // Server Components cannot set cookies; Proxy refreshes sessions.
        }
      },
    },
  });
}

/**
 * Server-only Supabase admin client using the service role key.
 * Never import this in Client Components.
 */
export function createAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !serviceRoleKey) {
    throw new Error(
      'Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY environment variables.',
    );
  }

  return createSupabaseAdminClient(url, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

const loadStrictRequestSupabaseUser = cache(async (): Promise<SupabaseUser | null> => {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
    return null;
  }

  try {
    const supabase = await createClient();
    const {
      data: { user },
      error,
    } = await supabase.auth.getUser();

    if (error || !user) {
      return null;
    }

    return user;
  } catch {
    return null;
  }
});

/**
 * Verifies the user locally using Supabase asymmetric ES256 JWKS (`getClaims()`) when available
 * (falls back to Auth server automatically if WebCrypto/JWKS is unavailable or token is near expiry).
 * Trade-off: skips a ~300-600ms network roundtrip on read requests while honoring JWT expiry (~1h);
 * sensitive mutations pass `{ strict: true }` to validate live session revocation with `getUser()`.
 */
const loadRequestSupabaseUser = cache(async (): Promise<SupabaseUser | null> => {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
    return null;
  }

  try {
    const supabase = await createClient();
    const { data, error } = await supabase.auth.getClaims();
    const claims = data?.claims as
      | (Record<string, unknown> & {
          sub?: string;
          email?: string;
          role?: string;
          aud?: string;
          amr?: Array<{ method?: string; timestamp?: number }>;
          user_metadata?: Record<string, unknown>;
          app_metadata?: Record<string, unknown>;
        })
      | undefined;

    if (error || !claims?.sub) {
      return null;
    }

    const signInTimestamp = claims.amr?.[0]?.timestamp;
    const lastSignInAt =
      typeof signInTimestamp === 'number'
        ? new Date(signInTimestamp * 1000).toISOString()
        : undefined;

    return {
      id: claims.sub,
      aud: typeof claims.aud === 'string' ? claims.aud : 'authenticated',
      role: typeof claims.role === 'string' ? claims.role : 'authenticated',
      email: typeof claims.email === 'string' ? claims.email : undefined,
      app_metadata: claims.app_metadata ?? {},
      user_metadata: claims.user_metadata ?? {},
      last_sign_in_at: lastSignInAt,
      created_at: lastSignInAt ?? '',
    } as SupabaseUser;
  } catch {
    return null;
  }
});

/**
 * Returns the verified Supabase Auth user from the current request cookies, or null.
 * Deduplicated per server request with React `cache()`.
 * Uses fast local JWKS claim verification for reads; pass `{ strict: true }` to force a live Auth server check.
 */
export async function getSupabaseUser(options?: {
  strict?: boolean;
}): Promise<SupabaseUser | null> {
  if (options?.strict) {
    return loadStrictRequestSupabaseUser();
  }
  return loadRequestSupabaseUser();
}

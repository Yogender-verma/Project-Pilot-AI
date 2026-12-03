# Deployment & Production Runbook

## Target Topology
- **Compute:** Vercel Next.js App Router deployment (`vercel.json` region: `bom1`)
- **Database:** Supabase PostgreSQL (matching `ap-south-1` / Mumbai region alongside Vercel `bom1`)
- **Storage:** Private Supabase Storage bucket (`SUPABASE_RESUMES_BUCKET`, default `resumes`)
- **Background Queue:** Inngest (`INNGEST_EVENT_KEY` + `INNGEST_SIGNING_KEY`, endpoint `/api/inngest`)
- **Scheduled Crons (`vercel.json`):**
  - `/api/cron/purge-deleted-accounts` (`0 0 * * *`)
  - `/api/cron/keep-alive` (`0 12 * * *`)

## Environment Variables (Names Only)

### Required in Production
- `DATABASE_URL` — Pooled PostgreSQL connection string (`pgbouncer=true` transaction pooler for runtime)
- `DIRECT_URL` — Direct/session PostgreSQL connection string (used by Prisma CLI & migrations)
- `NEXT_PUBLIC_SUPABASE_URL` — Supabase project base URL
- `NEXT_PUBLIC_SUPABASE_ANON_KEY` — Supabase public anon key
- `SUPABASE_SERVICE_ROLE_KEY` — Server-only admin key (used strictly on server routes/workers)
- `GOOGLE_GENERATIVE_AI_API_KEY` — Google Gemini API key
- `CRON_SECRET` — Random high-entropy bearer secret (>= 16 chars, matches Vercel Cron authorization)
- `NEXT_PUBLIC_APP_URL` — Canonical deployment origin (`https://projectpilotai-6i2j.vercel.app`)

### Recommended / Feature Integrations
- `TOKEN_ENCRYPTION_KEY` — 32-byte key (64 hex chars or 44-char base64) for AES-256-GCM GitHub token encryption
- `TOKEN_ENCRYPTION_KEYS_PREVIOUS` — Optional comma-separated older 32-byte keys during key rotation
- `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `GITHUB_WEBHOOK_SECRET` — Dedicated GitHub OAuth & push webhook verification
- `INNGEST_EVENT_KEY`, `INNGEST_SIGNING_KEY` — Required for async background jobs (`/api/inngest`)
- `NEXT_PUBLIC_ENABLE_GOOGLE_AUTH`, `NEXT_PUBLIC_ENABLE_GITHUB_AUTH`, `NEXT_PUBLIC_ENABLE_PHONE_AUTH` — Auth provider UI toggles

### Optional Runtime & CLI Tuning
- `SUPABASE_RESUMES_BUCKET` (defaults to `resumes`)
- `ACTIVITIES_RETENTION_DAYS` (retention window override)
- `DB_POOL_MAX`, `DB_POOL_IDLE_TIMEOUT_MS`, `DB_POOL_CONNECT_TIMEOUT_MS`, `DB_STATEMENT_TIMEOUT_MS`
- `GEMINI_MODEL` (defaults to `gemini-2.5-flash`)
- `YOUTUBE_API_KEY` (CLI-only, used by `npm run youtube:fetch`)

## Production Database Order of Operations

Run migrations and idempotent seeding from a trusted CI/operator environment using `DIRECT_URL` before serving traffic:

1. **Apply pending schema & index migrations:**
   ```bash
   npx prisma migrate deploy
   ```
   *(Includes additive composite performance indexes in `prisma/migrations/20261203120000_perf_composite_indexes/migration.sql`.)*
2. **Apply / verify Supabase RLS policies (if setting up a fresh database):**
   Execute `prisma/rls/policies.sql` in the Supabase SQL Editor or `psql` against `DIRECT_URL`.
3. **Seed reference catalogs and `AppConfig` safely (idempotent, never overwrites real users):**
   ```bash
   npm run db:seed
   ```
4. **Verify migration state:**
   ```bash
   npx prisma migrate status
   ```

## Supabase Auth: Google-Only OAuth Setup

ProjectPilot AI authenticates users exclusively via Google OAuth through Supabase (`supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: getAuthRedirectUrl('/auth/callback') } })`), matching [supabase/config.toml](../supabase/config.toml).

1. **Google Cloud Console:**
   - Create/select a Google Cloud project and configure the **OAuth consent screen** as **External** and **Publish App** (leave **Testing** mode so any Gmail user can sign in).
   - Create an **OAuth client ID** (**Web application**) with:
     - **Authorized JavaScript origins:** `https://projectpilotai-6i2j.vercel.app` and `http://localhost:3000`
     - **Authorized redirect URI:** `https://coopcjgqcxqoyupsczsd.supabase.co/auth/v1/callback`
2. **Supabase Dashboard:**
   - Go to **Authentication -> Providers -> Google**, enable it, and enter your Google Client ID and Client Secret (never commit the Google Client Secret to git or `.env` files).
   - Go to **Authentication -> URL Configuration**, set **Site URL** to `https://projectpilotai-6i2j.vercel.app`, and add `https://projectpilotai-6i2j.vercel.app/**` and `http://localhost:3000/**` under **Redirect URLs**.
3. **Vercel Environment:**
   - Set `NEXT_PUBLIC_APP_URL` to `https://projectpilotai-6i2j.vercel.app` and redeploy.

## Post-Deploy Smoke Checks
1. Confirm `GET /` and `GET /login` render cleanly with security headers present.
2. Confirm `GET /api/cron/keep-alive` returns `401` without bearer token and `200` with `Authorization: Bearer $CRON_SECRET`.
3. Verify Inngest dashboard registers all functions at `/api/inngest`.

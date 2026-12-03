# Project Pilot AI

Project Pilot AI is a guided career-readiness roadmap platform for students and early-career engineers. It combines resume parsing, deterministic GitHub activity and dependency signal extraction, a configurable **Readiness Score**, curated project roadmaps with 5-commit milestones, and a grounded AI Career Mentor.

## Tech Stack

- **Framework:** Next.js 16 (App Router, Turbopack) + React 19 + TypeScript (`strict: true`)
- **Database & ORM:** PostgreSQL (Supabase) + Prisma 7 (`@prisma/adapter-pg` / `pg`)
- **Auth & Storage:** Supabase Auth + private Supabase Storage bucket (`SUPABASE_RESUMES_BUCKET`, default `resumes`)
- **AI & Validation:** Google Gemini (`@ai-sdk/google` via `lib/ai/`), Zod schemas (`lib/ai/schemas.ts`, `lib/config/schemas.ts`)
- **GitHub Integration:** Octokit (`@octokit/rest`, `@octokit/webhooks`), AES-256-GCM OAuth token encryption (`lib/crypto/tokens.ts`)
- **Background Jobs:** Inngest (`lib/inngest/`)
- **Testing & Quality:** Vitest (`tests/unit/`), Playwright (`tests/e2e/`), ESLint 9, secret scanner (`scripts/checks/check-secrets.mjs`)

## Repository Layout

- `app/` — Next.js App Router pages (`(marketing)`, `(auth)`, `dashboard/`, `onboarding/`, `u/`) and API routes (`app/api/`), plus Server Actions (`app/actions/`)
- `components/` — Modular React components grouped by domain (`ai/`, `career/`, `charts/`, `dashboard/`, `layout/`, `projects/`, `providers/`, `resume/`, `settings/`, `skeletons/`, `ui/`)
- `lib/` — Server and client domain logic (`ai/`, `auth/`, `cache/`, `config/`, `crypto/`, `data/`, `github/`, `inngest/`, `learning/`, `maintenance/`, `notifications/`, `onboarding/`, `projects/`, `readiness/`, `roadmap/`, `roles/`, `security/`, `skills/`, `storage/`, `supabase/`, `validation/`, `youtube/`)
- `hooks/` & `store/` — Client state and data-fetching hooks (`hooks/usePilotData.ts`, `hooks/useSpeechRecognition.ts`, Zustand slices)
- `data/` — Seeded catalogs (`roles/`, `projects/`, `skills/`, `youtube/links.json`) and runtime `AppConfig` (`data/config/app-config.json`)
- `prisma/` — Schema (`prisma/schema.prisma`), SQL migrations (`prisma/migrations/`), RLS policies (`prisma/rls/policies.sql`), and idempotent seed (`prisma/seed.ts`)
- `scripts/` — Grouped operational tooling (`checks/`, `db/`, `loadtest/`, `ops/`)
- `tests/` — Unit/integration suite (`tests/unit/`) and Playwright E2E suite (`tests/e2e/`)
- `docs/` — [ARCHITECTURE.md](docs/ARCHITECTURE.md), [SECURITY.md](docs/SECURITY.md), [DEPLOYMENT.md](docs/DEPLOYMENT.md)

## Quick Start

1. **Install dependencies:**
   ```bash
   npm install
   ```
2. **Configure environment variables:**
   Copy `.env.example` to `.env.local` and set the required values (see `.env.example` and `docs/DEPLOYMENT.md`). Never commit `.env*` files.
3. **Generate Prisma client & apply migrations on your target DB:**
   ```bash
   npx prisma generate
   npx prisma migrate deploy
   npm run db:seed
   ```
4. **Run locally:**
   ```bash
   npm run dev
   ```

## Available Scripts

- `npx tsc --noEmit` — TypeScript typecheck
- `npm run lint` — ESLint check
- `npm test -- --maxWorkers=2` — Vitest unit test suite (`tests/unit/`)
- `npm run build` — `prisma generate && next build`
- `npm run data:validate` — Validate `data/` catalogs & `AppConfig` invariants
- `npm run security:scan` — Check working tree for accidentally committed secrets or `.env` files
- `npm run loadtest` — Safe localhost-only loopback & simulated pool load tester (`scripts/loadtest/load-test-local.ts`)
- `npm run test:e2e` — Playwright E2E suite (`tests/e2e/`)

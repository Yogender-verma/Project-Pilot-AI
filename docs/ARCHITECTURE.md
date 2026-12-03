# Architecture Overview

## High-Level Data Flow

```text
Browser (Next.js App Router Client + Server Components)
  ├── Supabase SSR Cookie Auth (proxy.ts + lib/auth/serverUser.ts)
  ├── Server Actions (app/actions/*) & Route Handlers (app/api/*)
  │     ├── Cached Config & Catalogs (lib/config/, lib/cache/catalogCache.ts)
  │     ├── Per-User Short TTL Summary Cache (lib/cache/userSummaryCache.ts)
  │     ├── Readiness & Gap Engine (lib/readiness/, lib/skills/)
  │     ├── Roadmap & Milestone Engine (lib/roadmap/, lib/projects/)
  │     └── PostgreSQL via Prisma 7 + pg Pool (lib/prisma.ts)
  ├── Private Object Storage (Supabase Storage -> resumes PDFs)
  └── Async Background Jobs (Inngest -> lib/inngest/functions/*)
        ├── resume/parse.requested
        ├── roadmap/generate.requested
        ├── github/push.received (verified via HMAC webhook)
        ├── github/sync.requested (manual "Sync now" background worker)
        └── Scheduled maintenance crons
```

## Key Design Subsystems

### 1. Configuration (`AppConfig`)
All scoring weights, AI timeouts, GitHub API limits, rate-limit windows, and pool/cache TTLs live in `data/config/app-config.json`, validated by Zod (`lib/config/schemas.ts`), seeded into `AppConfig`, and cached in memory with short TTL (`lib/config/index.ts`).

### 2. Readiness & Deterministic Skill Engine (`lib/skills/`, `lib/readiness/`)
- Catalog aliases (`lib/skills/catalog.ts`) compile into a `Map` for single-pass `O(N)` n-gram matching (`lib/skills/match.ts`) over resume text, linked GitHub repo metadata/manifests, and manual additions.
- Multi-source signals combine via noisy-or confidence (`lib/skills/merge.ts`) while preserving explicit user confirmations/dismissals (`lib/skills/rebuild.ts`).
- Readiness computes Weighted Skills Score + Project Completion Impact + Consistency Streak Bonus (`lib/readiness/pure.ts`).

### 3. GitHub Scanning & Commit Milestone Matching (`lib/github/`)
- **Repo Scanner (`lib/github/scan.ts`):** Uses `maxRepos` caps, `If-None-Match` ETag headers (`GithubRepoCache`), `pushed_at` checks, root file listings, and bounded subfolder manifest discovery (`frontend`, `backend`, `client`, `server`, `api`).
- **Async Sync (`app/actions/githubActions.ts`, `lib/inngest/functions/githubSync.ts`, `lib/github/syncState.ts`):** Dispatches manual `"Sync now"` requests to Inngest when `INNGEST_EVENT_KEY` is configured (falling back inline locally), exposing live `SYNCING` / `IDLE` state to `/dashboard/github`.
- **Commit Matching (`lib/github/commitMatch.ts`):** Pre-indexes normalized milestone commit headers in a `Map` (`O(C + M)` for exact commit matches) to auto-complete project milestones cleanly.

### 4. Performance & Bundle Strategy
- Single-round-trip bootstrap actions (`getDashboardOverviewAction`, `getCareerBootstrapAction`, `getSettingsBootstrapAction`) eliminate redundant `loadReadinessContext` and client waterfall fetches.
- Heavy client modules (`recharts`, secondary project detail tabs `ProjectResourcesTab` / `ProjectMissingSkillsTab`) load asynchronously via `next/dynamic`, paired with `experimental.optimizePackageImports` in `next.config.ts`.
- Database safety bounds include `DB_POOL_MAX`, `DB_POOL_CONNECT_TIMEOUT_MS`, `DB_STATEMENT_TIMEOUT_MS`, bounded `take` pagination, and composite SQL indexes (`prisma/migrations/20261203120000_perf_composite_indexes/migration.sql`).

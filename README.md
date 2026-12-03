# ProjectPilot AI

**From your current skills to your dream career.**

[Problem Statement](#problem-statement) · [Solution](#solution) · [Features](#features) · [Tech Stack](#tech-stack) · [Architecture](#architecture) · [Future Scope](#future-scope)

---

## Problem Statement

Every student has a dream job, but most students do not have a clear path to reach it. They struggle with questions such as:

- What programming languages, frameworks, and tools should I learn next?
- Which projects should I build to qualify for my target role?
- How should I structure and develop those projects step by step?
- Where can I find reliable learning resources tied to what I am missing?
- How do I know whether my existing projects are relevant to my target career?
- How close am I to becoming genuinely job-ready?

Students routinely jump between video platforms, coding practice sites, resume checkers, and generic project-idea lists. None of those disconnected tools tie everything back to an individual student's current background and career target. Even after finishing several tutorials or side projects, students still lack clarity on their remaining skill gaps and actual readiness.

**The real problem is not the lack of learning resources or project ideas. It is the lack of personalized direction, structured guidance, and measurable career progress.**

---

## Solution

ProjectPilot AI is an AI-powered personalized career guidance and readiness platform that connects what a student already knows to what their target role demands through skill extraction, skill-gap mapping, structured project roadmaps, curated learning links, repository tracking, and a weighted readiness score.

### Complete User Journey

#### Step 1: Student Profile Creation
- Students sign in using Google OAuth via Supabase Auth.
- Upload a PDF resume (or paste resume text) and optionally add manual skills from a verified catalog.
- Optionally connect a GitHub account via OAuth so repositories can be inspected safely.
- Optionally attach a LinkedIn URL reference (note: external URLs are never scraped, and PDF/HTML portfolio parsing endpoints are currently disabled—see [Features](#features)).

#### Step 2: AI Profile Analysis
- **Resume analysis:** Extracts structured education, experience, existing projects, and skills using Google Gemini alongside deterministic catalog/alias matching (`lib/skills/match.ts`) into an editable `ResumeProfile`.
- **GitHub repository analysis:** Inspects repositories (`maxRepos` bounded, ETag-cached) for languages, topics, and dependency manifests across root directories and common monorepo subfolders.
- **Unified skill graph:** Combines multi-source signals (`MANUAL`, `RESUME`, `GITHUB`, `LEARNED`, `PORTFOLIO`) using noisy-or confidence merging while respecting explicit user confirmations and dismissals.

#### Step 3: Dream Job Selection
Students select a target career role. Currently seeded roles in `data/roles/` are:
- **Frontend Developer** (`frontend`)
- **Backend Developer** (`backend`)
- **Full Stack Developer** (`fullstack`)
- **Data Analyst** (`data-analyst`)

*(Additional technical roles such as AI/ML Engineer are planned under [Future Scope](#future-scope).)*

#### Step 4: Skill Gap Analysis
Compares the student's combined skill confidences against weighted `RoleSkill` requirements (including core-skill multipliers) to classify competencies into:
- **Skills you already have** (`have`)
- **Skills that need reinforcement** (`weak`)
- **Missing languages, frameworks, and tools** (`missing`), ordered by role importance

#### Step 5: Personalized Learning Roadmap
For the student's top missing and weak role skills, ProjectPilot AI builds a targeted learning path with official documentation references and quality-scored YouTube tutorials stored in `YoutubeLink` *(when tutorials are not yet indexed for a skill, the UI shows `"no videos yet"` and flags them for offline/CLI seeding)*.

#### Step 6: Nine Personalized Project Recommendations
Generates a 9-project roadmap (`3 Easy`, `3 Medium`, `3 Hard`) tailored to the selected role and remaining skill gaps:
- Summarizes what the project is and why it matters for the student's specific skill gaps (`whyForYou`, generated via Gemini with deterministic fallback).
- Lists required technologies, missing-skill coverage, estimated build hours, and readiness impact points.
- Provides plain-language build theory (plan, tech stack rationale, architecture overview, numbered steps), 5 structured milestones with target commit messages, and relevant YouTube resources when available.

#### Step 7: GitHub-Based Project Progress Tracking
Students can optionally link a GitHub repository (`owner/name`) to any recommended project:
- Monitors commits via HMAC-SHA256 verified GitHub push webhooks (`/api/webhooks/github`) and manual/ETag-cached commit polling (`lib/github/pollCommits.ts`).
- Matches incoming commit messages against incomplete milestone commit targets (`lib/github/commitMatch.ts`) and logs daily commit and milestone activity in `ActivityDay`.
- **Realistic validation boundary:** Commit matching cannot verify full architectural quality or runtime correctness by itself, so ProjectPilot AI supports manual milestone toggling and confirmation alongside automated commit detection.

#### Step 8: Career Readiness Score
Computes a transparent `0–100` Readiness Score persisted over time in `ReadinessSnapshot`, displaying the exact category breakdown rather than an opaque percentage:
- **Skills Match (45%):** Weighted coverage of target role skills (`coreSkillMultiplier: 1.5`).
- **Projects Completed (35%):** Weighted progress across recommended projects and their `readinessImpact`.
- **Consistency and Development Activity (20%):** Recent active days and streak bonuses over the configured 30-day window in the student's IANA timezone (`ActivityDay`).

#### Step 9: AI Career Mentor
An interactive streaming AI mentor (`/dashboard/mentor`) grounded strictly server-side (`buildDbMentorContext`) with the student's target role, Readiness Score breakdown, top skill gaps, active in-progress project, and next incomplete milestone, with persistent session history (`AiSession` / `AiMessage`).

---

## Features

The table below distinguishes between capabilities that are **Implemented** today, **Partially Implemented**, and **Planned / Currently Disabled**:

| # | Capability | Status | Current Implementation Details |
| :--- | :--- | :--- | :--- |
| 1 | AI-Powered Resume Analysis | **Implemented** | Private Supabase Storage PDF upload (`pdf-parse`), pasted-text fallback (`/api/resumes/parse`), Gemini structured JSON extraction with deterministic skill-matching fallback, and editable fields. |
| 2 | GitHub Profile & Repository Analysis | **Implemented** | AES-256-GCM encrypted GitHub OAuth tokens (`ConnectedAccount`), Octokit repo scanning with `If-None-Match` ETag caching (`GithubRepoCache`), manifest parsing, and async Inngest sync. |
| 3 | LinkedIn Profile Information | **Partially Implemented** | Onboarding collects an optional LinkedIn profile URL reference without scraping external sites. Database fields (`User.linkedinText`, `PortfolioProfile`) exist, while `/api/portfolio/upload` and `/api/portfolio/parse` are disabled (`410`). |
| 4 | Dream Job / Career Role Selection | **Partially Implemented** | Supports switching among 4 seeded roles (`Frontend Developer`, `Backend Developer`, `Full Stack Developer`, `Data Analyst`) with archived roadmaps in Settings. Roles like AI/ML Engineer are planned. |
| 5 | Personalized Skill Gap Analysis | **Implemented** | Weighted comparison of noisy-or user skill confidences against `RoleSkill` weights into `have`, `weak`, and `missing` skills with manual confirm, dismiss, and custom addition. |
| 6 | Career Readiness Assessment | **Implemented** | `45%` Skills + `35%` Projects + `20%` Consistency weighted scoring with `ReadinessSnapshot` history and Recharts visualization. |
| 7 | Personalized Learning Roadmaps | **Implemented** | Top missing/weak skills ordered by weight with curated documentation links and stored YouTube tutorials (`getLearningPathForUser`). |
| 8 | Nine Difficulty-Based Project Recommendations | **Implemented** | Selects `3` Easy + `3` Medium + `3` Hard projects (`36` templates, `180` milestones total across 4 roles) prioritized by missing-skill overlap, plus personalized `whyForYou` explanations. |
| 9 | Step-by-Step Project Development Guides | **Implemented** | Project detail workspace displays build theory, tech stack rationale, architecture plan, expandable build steps, and 5 target milestones with copyable conventional commit prompts. |
| 10 | YouTube Learning Resource Integration | **Partially Implemented** | Surfaces `169` seeded/scored tutorials (`YoutubeLink`) populated via the YouTube Data API v3 CLI (`npm run youtube:fetch`). On-demand live YouTube fetching during user requests is not yet connected. |
| 11 | Missing Technology & Tool Recommendations | **Implemented** | Career page and each project's **Missing Skills** tab highlight uncovered technologies, core flags, confidence scores, and curated docs. |
| 12 | GitHub Project Progress Tracking | **Implemented** | Repo linking (`owner/name`), HMAC-verified push webhooks, and ETag-cached commit polling match commit messages to milestones alongside manual completion controls. |
| 13 | Development Activity Streaks | **Implemented** | Timezone-aware daily commit and milestone logging in `ActivityDay`, contributing up to `maxStreakBonus: 20` inside the 20% Consistency score. |
| 14 | AI Career Mentor & Doubt Resolution | **Implemented** | Streaming `@ai-sdk/google` chat (`/api/chat`) grounded server-side in DB readiness/project context, DB rate-limited, and rendered safely via `react-markdown` + `remark-gfm`. |
| 15 | Student Dashboard & Profile Management | **Implemented** | Overview dashboard, projects filter/detail tabs, career explorer, GitHub analytics, notifications, JSON data export (`/api/settings/export`), and soft-delete/restore. Public profile routes (`/api/public/[username]`) are disabled (`404`). |

---

## Tech Stack

Verified directly against `package.json`, `next.config.ts`, `prisma/schema.prisma`, `vercel.json`, and `lib/`:

| Category | Technologies & Libraries |
| :--- | :--- |
| **Frontend** | Next.js 16 (`16.4.6`, App Router, Turbopack), React 19 (`19.2.4`), TypeScript 5, Tailwind CSS 4 (`@tailwindcss/postcss`), Zustand 5, Framer Motion 12, Recharts 3, Lucide React, ReactMarkdown (`react-markdown`, `remark-gfm`), Sonner, Radix UI Tooltip, Geist font, Web Speech API (`hooks/useSpeechRecognition.ts`) |
| **Backend** | Next.js Route Handlers (`app/api/*`), React Server Actions (`app/actions/*`), Zod 4 validation, `pdf-parse` + `pdfjs-dist` (`serverExternalPackages`), same-origin CSRF verification (`lib/security/csrf.ts`), PostgreSQL-backed `RateLimit` fixed windows, `proxy.ts` session guard |
| **Database & ORM** | PostgreSQL (hosted on Supabase), Prisma 7 (`@prisma/client`, `@prisma/adapter-pg`, `pg` connection pool), Supabase Row Level Security policies (`prisma/rls/policies.sql`), `AppConfig` runtime config store |
| **Authentication** | Supabase Auth (`@supabase/ssr`, `@supabase/supabase-js`) using Google OAuth (`/auth/callback` session code exchange + `syncSupabaseUser`) and private Supabase Storage (`resumes` bucket) |
| **AI Integration** | Google Gemini (`gemini-2.5-flash` default via `@ai-sdk/google` + Vercel AI SDK `ai` `generateText` / `streamText`), prompt-injection sanitization (`lib/ai/sanitizePrompt.ts`), deterministic n-gram skill fallback (`lib/skills/match.ts`) |
| **External APIs & Integrations** | GitHub OAuth & REST API (`@octokit/rest`), GitHub push webhooks (`@octokit/webhooks` HMAC-SHA256 verification), AES-256-GCM token encryption (`lib/crypto/tokens.ts`), YouTube Data API v3 (`scripts/ops/youtube-fetch.ts`) |
| **Background Processing** | Inngest 4 (`/api/inngest` for resume parsing, roadmap generation, webhook processing, manual GitHub sync, and maintenance jobs, with inline fallback in local dev) + Vercel Cron routes (`/api/cron/*` protected by constant-time `CRON_SECRET` auth) |
| **Testing** | Vitest 4 + React Testing Library + `jsdom` (`tests/unit/`), Playwright (`tests/e2e/`), local loopback concurrency load script (`npm run loadtest`) |
| **Development Tools** | ESLint 9 (`eslint-config-next`, `eslint-plugin-jsx-a11y`), Prisma CLI 7, catalog integrity validator (`npm run data:validate`), secret scanner (`npm run security:scan`), YouTube audit & link checks (`npm run youtube:audit`, `npm run links:check`) |
| **Deployment** | Vercel (`vercel.json`, `bom1` region, cron schedules) + Supabase (Auth, PostgreSQL, Storage) |

---

## Architecture

ProjectPilot AI follows a server-first Next.js App Router architecture where authenticated server components, Server Actions, and Route Handlers act as the trust boundary around PostgreSQL, Supabase Storage, external APIs, and Gemini calls.

```mermaid
flowchart TD
  Browser["Next.js App Router UI (Client + Server Components)"] -->|"SSR Cookie Session + CSRF Check"| Proxy["proxy.ts & Server Auth (lib/auth/serverUser.ts)"]
  Proxy -->|"Google OAuth Code Exchange"| SupabaseAuth["Supabase Auth & Private Resumes Bucket"]
  Proxy -->|"Server Actions & API Routes"| Core["Domain Engines (Skills, Readiness, Roadmap, Mentor)"]
  Core -->|"Pooled SQL (pg + @prisma/adapter-pg)"| Postgres[("Supabase PostgreSQL + RLS")]
  Core -->|"Structured JSON & Streaming Chat"| Gemini["Google Gemini (@ai-sdk/google)"]
  Core -->|"Encrypted OAuth Tokens & ETag Scan"| GitHub["GitHub REST API & Webhooks"]
  Core -->|"Async Event Dispatch"| Inngest["Inngest Workers (/api/inngest)"]
  Inngest --> Postgres
  VercelCron["Vercel Cron (/api/cron/*)"] -->|"Bearer CRON_SECRET"| Core
  YoutubeCLI["YouTube Fetch CLI (npm run youtube:fetch)"] -->|"YouTube Data API v3"| Postgres
  PlannedServices["Planned: LinkedIn PDF Parser, Auto Live Video Fetch, Multi-Role Expansion"] -.->|"Not Yet Connected"| Core
```

### Internal Component Responsibilities

- **Authentication & Authorization (`proxy.ts`, `app/auth/callback/route.ts`, `lib/auth/serverUser.ts`, `lib/supabase/syncUser.ts`):**
  - `proxy.ts` refreshes Supabase SSR cookies using `getClaims()` and protects `/dashboard`, `/onboarding`, `/auth-callback`, and `/restore-account`.
  - Every Server Action and API route resolves the authenticated user via `getAuthenticatedDbUser()` / `requireAuthenticatedDbUserId()`, enforcing `User.deletedAt === null` on every request and scoping all Prisma queries by `userId`.
  - `syncSupabaseUser` links Google OAuth accounts by `authId` or verified normalized email so duplicate `User` rows are not created.
- **Database & Configuration (`prisma/schema.prisma`, `lib/prisma.ts`, `lib/config/index.ts`):**
  - All scoring weights, AI timeouts, GitHub scan limits, rate-limit windows, and pool bounds are stored in `data/config/app-config.json`, validated by Zod (`lib/config/schemas.ts`), seeded into `AppConfig`, and cached with TTL.
  - Prisma 7 connects through `@prisma/adapter-pg` with bounded pool size and statement timeouts (`DB_POOL_MAX`, `DB_STATEMENT_TIMEOUT_MS`). Row Level Security policies are defined in `prisma/rls/policies.sql`.
- **Resume Parsing & Deterministic Skill Engine (`lib/ai/parseResume.ts`, `lib/skills/*`):**
  - Uploaded PDFs are validated (extension, MIME, `%PDF-` header, size) before storage in the private Supabase bucket and parsed via `pdf-parse`.
  - Skill aliases compile into a `Map` for `O(N)` n-gram scanning (`lib/skills/match.ts`), merged with AI extractions via noisy-or confidence (`lib/skills/merge.ts`) while preserving user confirmations/dismissals (`lib/skills/rebuild.ts`).
- **Recommendation & Readiness Engines (`lib/roadmap/`, `lib/readiness/`):**
  - `selectRoadmapTemplates` ranks templates per difficulty (`3/3/3`) by missing-skill overlap and hashes user skill state (`skillsHash`) to avoid redundant regeneration.
  - `computeAndSaveReadiness` computes weighted Skills (`45`), Projects (`35`), and Consistency (`20`) scores and stores snapshots in `ReadinessSnapshot`.
- **GitHub Integration & Progress Tracking (`lib/github/`, `app/api/webhooks/github/`):**
  - OAuth state is HMAC-SHA256 signed with timing-safe verification and single-use replay protection; GitHub tokens are encrypted at rest with AES-256-GCM (`TOKEN_ENCRYPTION_KEY`).
  - Scans and commit polling respect `GithubRepoCache` ETags and `minRateLimitRemaining` guards, matching commit messages (`O(C + M)`) to project milestones.
- **Background Jobs & Scheduled Tasks (`lib/inngest/functions/*`, `app/api/cron/*`, `vercel.json`):**
  - Inngest handles asynchronous resume parsing, roadmap generation, webhook events, manual `"Sync now"` GitHub scans, and maintenance tasks (`/api/inngest` fails closed with `503` in production if `INNGEST_SIGNING_KEY` is missing).
  - Vercel Crons trigger `/api/cron/purge-deleted-accounts` (daily `00:00 UTC`) and `/api/cron/keep-alive` (daily `12:00 UTC`), verified with constant-time `CRON_SECRET` checks; `/api/cron/cleanup-activities` prunes old `ActivityDay` and `RateLimit` entries.
- **AI Career Mentor (`app/api/chat/route.ts`, `lib/ai/chat.ts`):**
  - Truncates chat history to `maxChatHistoryMessages` / `maxChatHistoryTokens`, grounds prompts strictly with server-loaded DB readiness and project context (`buildDbMentorContext`), enforces DB rate limits, and streams responses safely.

### Repository Layout & Local Development

- `app/` — App Router pages (`(marketing)`, `(auth)`, `dashboard/`, `onboarding/`), Server Actions (`app/actions/`), and API routes (`app/api/`)
- `components/` — Domain UI components (`ai/`, `auth/`, `career/`, `charts/`, `dashboard/`, `layout/`, `profile/`, `projects/`, `providers/`, `settings/`, `skeletons/`, `ui/`)
- `lib/` — Domain engines, Supabase/Prisma clients, AI/GitHub/YouTube modules, and security helpers
- `data/` — Seeded catalogs (`roles/`, `projects/`, `skills/`, `youtube/links.json`) and runtime `AppConfig`
- `prisma/` — Prisma 7 schema, migrations, RLS policies (`prisma/rls/policies.sql`), and idempotent seed (`prisma/seed.ts`)
- `docs/` — [ARCHITECTURE.md](docs/ARCHITECTURE.md), [SECURITY.md](docs/SECURITY.md), and [DEPLOYMENT.md](docs/DEPLOYMENT.md)

#### Quick Start

1. **Install dependencies:**
   ```bash
   npm install
   ```
2. **Configure environment variables:**
   Copy `.env.example` to `.env.local` and provide your Supabase, PostgreSQL, Gemini, and integration keys (see `docs/DEPLOYMENT.md`). Never commit `.env*` files.
3. **Generate Prisma client, run migrations, and seed catalogs:**
   ```bash
   npx prisma generate
   npx prisma migrate deploy
   npm run db:seed
   ```
4. **Start the development server:**
   ```bash
   npm run dev
   ```

#### Verification & Operational Scripts

- `npx tsc --noEmit` — TypeScript strict typecheck
- `npm run lint` — ESLint check
- `npm test -- --maxWorkers=2` — Vitest unit and UI integration test suite (`tests/unit/`)
- `npm run test:e2e` — Playwright end-to-end suite (`tests/e2e/`)
- `npm run build` — `prisma generate && next build`
- `npm run data:validate` — Validate `data/` catalogs and `AppConfig` invariants
- `npm run security:scan` — Scan working tree for committed secrets or `.env` files
- `npm run youtube:fetch` / `npm run youtube:audit` — Populate and audit curated `YoutubeLink` records

---

## Future Scope

The following capabilities are planned enhancements and are **not yet implemented**:

- **Additional career tracks:** Expand beyond the 4 seeded roles to support AI/ML Engineer, DevOps/Cloud Engineer, Mobile Developer, and Cybersecurity paths.
- **LinkedIn profile & portfolio PDF analysis:** Re-enable and harden structured parsing for exported LinkedIn PDFs and personal portfolio project descriptions.
- **Automated live YouTube discovery:** Automatically queue and fetch fresh YouTube Data API v3 tutorials whenever newly added or niche skills have empty video results.
- **Deeper milestone & code quality detection:** Combine commit-message matching with diff/test-result heuristics and optional repository checks instead of relying solely on commit headers and manual toggles.
- **Interactive skill assessments & daily practice:** Add hands-on quizzes, coding challenges, and concept checkpoints tied directly to weak or missing role skills.
- **Shareable progress reports & college analytics:** Reintroduce verified public/shareable readiness portfolios and aggregate cohort dashboards for mentors, bootcamps, and universities.
- **Collaborative & peer-learning features:** Enable team project tracking, peer code reviews, and mentor feedback workflows on active roadmaps.

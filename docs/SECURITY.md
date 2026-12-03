# Security Architecture & Hardening Controls

## Authentication & Authorization
- **Session verification:** All server routes and actions authenticate via Supabase Auth (`lib/auth/serverUser.ts` -> `getAuthenticatedDbUser()` / `requireAuthenticatedDbUserId()`).
- **Soft-deleted account enforcement:** Every authenticated API route (`/api/resumes/*`, `/api/portfolio/*`, `/api/settings/*`, `/api/chat`, `/api/chat/[sessionId]`, `/api/github/connect`, `/api/github/callback`) and Server Action checks `User.deletedAt` against the DB on every request, blocking deleted/disabled users with HTTP `403` (except explicit restoration flows).
- **Ownership scoping:** All Prisma queries scope by the authenticated `userId` (`aiSession`, `userProject`, `userMilestone`, `notification`, `resumeProfile`).
- **OAuth safety:** GitHub OAuth (`app/api/github/connect` & `callback`) signs state with HMAC-SHA256 (`signOAuthState` / `verifyOAuthState`), verifies cookie nonce with `crypto.timingSafeEqual`, enforces single-use nonce replay protection via `checkDbRateLimit`, validates `next` redirects strictly via `getSafeNextPath` (`lib/validation/urls.ts`), and avoids reflecting provider error descriptions into query strings.

## Cryptography & Secret Management
- **GitHub OAuth tokens:** Encrypted at rest in `ConnectedAccount.accessTokenEnc` with AES-256-GCM and per-token random IVs (`lib/crypto/tokens.ts`).
- **Key rotation:** `TOKEN_ENCRYPTION_KEYS_PREVIOUS` supports comma-separated previous 32-byte keys as decryption fallback; `rotateEncryptedToken()` re-encrypts legacy ciphertexts under the primary `TOKEN_ENCRYPTION_KEY`.
- **Environment validation:** `lib/envPublic.ts` validates `NEXT_PUBLIC_*` at build/runtime; `lib/env.ts` + `instrumentation.ts` validate required server variables at Node startup (naming missing variables without printing secret values).
- **Secret scanning & log redaction:**
  - `scripts/checks/check-secrets.mjs` (`npm run security:scan`) runs locally and in GitHub Actions CI.
  - `lib/security/redact.ts` and `lib/logger.ts` scrub Postgres connection strings, JWTs, bearer tokens, API key prefixes, emails, stack frames, and active secret env values before writing error logs.

## Request & Input Defenses
- **CSRF / Same-Origin check:** Mutating cookie-authenticated endpoints enforce `verifySameOriginRequest` (`lib/security/csrf.ts`), validating `Sec-Fetch-Site`, `Origin`, and `Referer`.
- **Constant-time Cron auth:** Vercel Cron routes (`/api/cron/keep-alive`, `/api/cron/cleanup-activities`, `/api/cron/purge-deleted-accounts`) verify `Authorization: Bearer <CRON_SECRET>` using `verifyCronSecretHeader` (`lib/security/cronAuth.ts` SHA-256 + `crypto.timingSafeEqual`).
- **Inngest fail-closed:** `app/api/inngest/route.ts` rejects requests with `503` in `NODE_ENV === 'production'` if `INNGEST_SIGNING_KEY` is missing.
- **Database-backed rate limiting:** `checkDbRateLimit` (`lib/rateLimit.ts`) enforces fixed-window limits in PostgreSQL across serverless instances (`RateLimit` table) with parameters loaded from `AppConfig.rateLimits`.
- **PDF upload validation:** `lib/storage/pdfUpload.ts` checks non-empty bounded size, `.pdf` extension, MIME type, and `%PDF-` magic header bytes before storing into a private Supabase Storage bucket (`public: false`).
- **Prompt-injection & XSS defenses:**
  - Untrusted resume text and mentor parameters pass through `sanitizePromptData` and `sanitizeTranslateLanguage` (`lib/ai/sanitizePrompt.ts`), isolating data inside explicitly untrusted blocks.
  - Assistant markdown renders through `components/ai/MarkdownContent.tsx` (`react-markdown` + `remark-gfm`, zero `dangerouslySetInnerHTML`, `sanitizeExternalUrl` restricts links to `http:` / `https:`).

## Security Headers & RLS
- `next.config.ts` sets: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Content-Security-Policy: frame-ancestors 'none'`, `Content-Security-Policy-Report-Only`, `Cross-Origin-Opener-Policy: same-origin`, `Referrer-Policy: strict-origin-when-cross-origin`, `Strict-Transport-Security`, and `Permissions-Policy: camera=(), microphone=(self), geolocation=()`.
- `prisma/rls/policies.sql` enables Row Level Security across all Prisma models plus private `resumes` storage bucket object policies scoped by `auth.uid()`.

## Dependency Audit Status
- `npm audit --audit-level=moderate` reports transitive advisories in build/SDK dependencies (`effect` via `prisma` CLI `@prisma/config`, `zod < 4.6.6` inside `inngest/node_modules/zod`, `glob`/`minimatch` via Google `gaxios`/`gcp-metadata`). Avoid `npm audit fix --force` because it downgrades `prisma` or `inngest` across major versions; track upstream minor releases instead.

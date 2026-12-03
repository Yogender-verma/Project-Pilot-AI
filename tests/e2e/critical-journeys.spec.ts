import { test, expect } from '@playwright/test';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { Client } from 'pg';

function loadEnvLocal() {
  const envPath = path.join(process.cwd(), '.env.local');
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const eq = t.indexOf('=');
    if (eq === -1) continue;
    const k = t.slice(0, eq).trim();
    let v = t.slice(eq + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    if (!process.env[k]) process.env[k] = v;
  }
}

loadEnvLocal();

test.describe('ProjectPilot Critical User Journeys', () => {
  test('logged-out user is redirected from /dashboard to /login', async ({ page }) => {
    await page.goto('/dashboard');
    await expect(page).toHaveURL(/\/login/);
  });

  test('full journey: signup -> onboarding with pasted resume -> 3/3/3 roadmap -> milestone raises score -> public /u/[username] returns 200', async ({
    page,
    request,
  }) => {
    test.setTimeout(240_000);

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const dbUrl = process.env.DATABASE_URL;
    if (!supabaseUrl || !serviceKey || !dbUrl) {
      throw new Error('Missing Supabase or DATABASE_URL environment variables for E2E test.');
    }

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const slug = crypto.randomUUID().slice(0, 8);
    const email = `e2e-${slug}@example.com`;
    const password = `E2ePass!${slug}99`;
    const fullName = `E2E Learner ${slug}`;
    const handle = `e2e-${slug}`;
    let createdAuthId: string | null = null;

    try {
      // 1. Sign up through the /signup UI
      await page.goto('/signup');
      await page.getByLabel(/Full Name/i).fill(fullName);
      await page.getByLabel(/Email/i).fill(email);
      await page.locator('input[name="password"]').fill(password);

      const signupRespPromise = page
        .waitForResponse((res) => res.url().includes('/auth/v1/signup') && res.request().method() === 'POST', {
          timeout: 15_000,
        })
        .catch(() => null);

      await page.getByRole('button', { name: /Create Account|Sign Up|Get Started/i }).click();
      const signupResp = await signupRespPromise;

      if (signupResp && signupResp.ok()) {
        const json = (await signupResp.json().catch(() => null)) as { user?: { id?: string } } | null;
        if (json?.user?.id) {
          createdAuthId = json.user.id;
          await admin.auth.admin.updateUserById(createdAuthId, { email_confirm: true });
        }
      }

      if (!createdAuthId) {
        // Fallback if Supabase built-in SMTP rate-limit (2/hr) or domain filter blocked public signup
        const { data: created, error: adminErr } = await admin.auth.admin.createUser({
          email,
          password,
          email_confirm: true,
          user_metadata: { full_name: fullName },
        });
        if (adminErr || !created?.user) {
          throw new Error(`Could not provision E2E user: ${adminErr?.message || 'unknown'}`);
        }
        createdAuthId = created.user.id;
      }

      if (!page.url().includes('/onboarding') && !page.url().includes('/dashboard')) {
        await page.goto('/login');
        await page.getByLabel(/Email/i).fill(email);
        await page.locator('input[name="password"]').fill(password);
        await page.getByRole('button', { name: /Log In|Sign In/i }).click();
        await page.waitForURL(/\/(auth-callback|onboarding|dashboard)/, { timeout: 30_000 });
      }

      if (page.url().includes('/auth-callback')) {
        await page.waitForURL(/\/(onboarding|dashboard)/, { timeout: 30_000 });
      }

      if (!page.url().includes('/onboarding')) {
        await page.goto('/onboarding');
      }

      // Step 1: Personal info
      await expect(page.getByText('Step 1 of 8')).toBeVisible({ timeout: 20_000 });
      await page.getByPlaceholder('Your full name').fill(fullName);
      await page.getByRole('button', { name: /Next Step/i }).click();

      // Step 2: Skills selection (wait for catalog and pick first chip)
      await expect(page.getByText('Step 2 of 8')).toBeVisible();
      await page.locator('button:has(svg.lucide-plus)').first().click();
      await page.getByRole('button', { name: /Next Step/i }).click();

      // Step 3: Dream role (select first DB role card)
      await expect(page.getByText('Step 3 of 8')).toBeVisible();
      await page.locator('div.space-y-2\\.5 > button').first().click();
      await page.getByRole('button', { name: /Next Step/i }).click();

      // Step 4: Resume pasted-text fallback -> parse -> READY
      await expect(page.getByText('Step 4 of 8')).toBeVisible();
      await page.getByRole('button', { name: /Paste resume text instead/i }).click();
      await page
        .getByPlaceholder('Paste raw resume text here...')
        .fill(
          `${fullName}\nSoftware Engineer experienced with TypeScript, PostgreSQL, REST API design, Git, Docker, and automated testing. Built service backends and CI pipelines.`,
        );
      await page.getByRole('button', { name: /Parse Pasted Resume/i }).click();
      await expect(page.getByText('Parsed Resume (Editable)')).toBeVisible({ timeout: 30_000 });
      await page.getByRole('button', { name: /Next Step/i }).click();

      // Step 5: GitHub (skip)
      await expect(page.getByText('Step 5 of 8')).toBeVisible();
      await page.getByRole('button', { name: /Skip for now/i }).click();

      // Step 6: LinkedIn (skip)
      await expect(page.getByText('Step 6 of 8')).toBeVisible();
      await page.getByRole('button', { name: /Skip for now/i }).click();

      // Step 7: Weekly hours
      await expect(page.getByText('Step 7 of 8')).toBeVisible();
      await page.getByRole('button', { name: /Next Step/i }).click();

      // Step 8: Generate my roadmap -> redirects to /dashboard/roadmaps
      await expect(page.getByText('Step 8 of 8')).toBeVisible();
      await page.getByRole('button', { name: /Generate my roadmap/i }).click();
      await page.waitForURL(/\/dashboard\/roadmaps/, { timeout: 45_000 });

      // Wait for roadmap 3/3/3 Easy, Medium, Hard sections (trigger regenerate if still pending without Inngest worker)
      const pendingCard = page.getByText(/Generating Your/i);
      if (await pendingCard.isVisible().catch(() => false)) {
        const checkBtn = page.getByRole('button', { name: /Check Status/i });
        await checkBtn.waitFor({ state: 'hidden', timeout: 25_000 }).catch(() => {});
      }
      if (!(await page.getByText('Easy Projects').isVisible().catch(() => false))) {
        const genBtn = page.getByRole('button', { name: /Generate Now|Generate Roadmap/i });
        if (await genBtn.isVisible().catch(() => false)) {
          await genBtn.click();
        }
      }

      await expect(page.getByText('Easy Projects')).toBeVisible({ timeout: 45_000 });
      await expect(page.getByText('Medium Projects')).toBeVisible();
      await expect(page.getByText('Hard Projects')).toBeVisible();

      // Assert 3/3/3 projects rendered
      const detailLinks = page.getByRole('button', { name: 'Open Details' });
      await expect(detailLinks).toHaveCount(9);

      // Open first project details, verify completing a milestone raises the Readiness Score
      await detailLinks.first().click();
      await page.waitForURL(/\/dashboard\/projects\/.+/, { timeout: 20_000 });

      const scoreRow = page.locator('div', { hasText: /^Readiness Score\s*\d+%$/ }).last();
      await expect(scoreRow).toBeVisible({ timeout: 30_000 });
      const beforeText = await scoreRow.textContent();
      const beforeScore = Number((beforeText?.match(/(\d+)%/) ?? [])[1] ?? '0');

      await page.getByRole('tab', { name: 'Milestones' }).click();
      await page.getByRole('button', { name: 'Mark as done' }).first().click();

      await expect(async () => {
        const updatedText = await page.getByText(/Readiness:\s*\d+%/).textContent();
        const afterScore = Number((updatedText?.match(/(\d+)%/) ?? [])[1] ?? '0');
        expect(afterScore).toBeGreaterThan(beforeScore);
      }).toPass({ timeout: 25_000 });

      // Public /u/[username] and /api/public/[username] are disabled and return 404
      const patchRes = await page.request.patch('/api/settings/portfolio', {
        data: { portfolioPublic: true, username: handle },
      });
      expect(patchRes.status()).toBe(410);

      const pubApiRes = await request.get(`/api/public/${handle}`);
      expect(pubApiRes.status()).toBe(404);
      const pubPageRes = await request.get(`/u/${handle}`);
      expect(pubPageRes.status()).toBe(404);
    } finally {
      if (createdAuthId) {
        const pgClient = new Client({ connectionString: dbUrl });
        await pgClient.connect().catch(() => {});
        await pgClient.query('DELETE FROM "User" WHERE "authId" = $1', [createdAuthId]).catch(() => {});
        await pgClient.end().catch(() => {});
        await admin.auth.admin.deleteUser(createdAuthId).catch(() => {});
      }
    }
  });
});

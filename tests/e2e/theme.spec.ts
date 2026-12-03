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

async function maybeCaptureScreenshot(page: import('@playwright/test').Page, name: string) {
  const dir = process.env.CAPTURE_THEME_SCREENSHOTS_DIR;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, name), fullPage: true });
}

test.describe('Light & Dark Theme Support', () => {
  test('landing and auth pages toggle theme, persist after reload, and update computed colors', async ({
    browser,
  }) => {
    const context = await browser.newContext({ colorScheme: 'dark' });
    const page = await context.newPage();

    try {
      await page.goto('/');
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

      const darkStyles = await page.evaluate(() => {
        const s = window.getComputedStyle(document.body);
        return { bg: s.backgroundColor, color: s.color };
      });
      await maybeCaptureScreenshot(page, 'landing-dark.png');

      // Click the visible 1-click theme toggle in landing Navbar
      const toggle = page.locator('[data-testid="theme-toggle"]:visible').first();
      await expect(toggle).toBeVisible();
      await toggle.click();

      await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
      await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);

      await expect(async () => {
        const s = await page.evaluate(() => {
          const style = window.getComputedStyle(document.body);
          return { bg: style.backgroundColor, color: style.color };
        });
        expect(s.bg).not.toBe(darkStyles.bg);
        expect(s.color).not.toBe(darkStyles.color);
      }).toPass({ timeout: 3_000 });

      // Allow CSS background/color transition (300ms) to finish before measuring & screenshotting
      await page.waitForTimeout(400);
      await maybeCaptureScreenshot(page, 'landing-light.png');

      const lightStyles = await page.evaluate(() => {
        const s = window.getComputedStyle(document.body);
        return {
          bg: s.backgroundColor,
          color: s.color,
          stored: window.localStorage.getItem('projectpilot-theme'),
        };
      });

      expect(lightStyles.stored).toBe('light');

      // Reload page and ensure light theme persists without flashing back to dark
      await page.reload();
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
      await page.waitForTimeout(350);
      const reloadedStyles = await page.evaluate(() => ({
        bg: window.getComputedStyle(document.body).backgroundColor,
        stored: window.localStorage.getItem('projectpilot-theme'),
      }));
      expect(reloadedStyles.stored).toBe('light');
      expect(reloadedStyles.bg).toBe(lightStyles.bg);

      // Navigate to /login and verify toggle works there too
      await page.goto('/login');
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
      const loginToggle = page.locator('[data-testid="theme-toggle"]:visible').first();
      await expect(loginToggle).toBeVisible();
      await loginToggle.click();
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    } finally {
      await context.close();
    }
  });

  test('first visit follows prefers-color-scheme: light without freezing localStorage', async ({
    browser,
  }) => {
    const context = await browser.newContext({ colorScheme: 'light' });
    const page = await context.newPage();

    try {
      await page.goto('/');
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
      const stored = await page.evaluate(() => window.localStorage.getItem('projectpilot-theme'));
      expect(stored).toBeNull();
    } finally {
      await context.close();
    }
  });

  test('dashboard toggles cleanly between dark and light and persists across reload', async ({
    browser,
  }) => {
    test.setTimeout(90_000);

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const dbUrl = process.env.DATABASE_URL;
    if (!supabaseUrl || !serviceKey || !dbUrl) {
      throw new Error('Missing Supabase or DATABASE_URL environment variables for theme E2E test.');
    }

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const slug = crypto.randomUUID().slice(0, 8);
    const email = `e2e-theme-${slug}@example.com`;
    const password = `ThemePass!${slug}99`;
    let createdAuthId: string | null = null;

    const context = await browser.newContext({ colorScheme: 'dark' });
    const page = await context.newPage();

    try {
      const { data: created, error: adminErr } = await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { full_name: `Theme Tester ${slug}` },
      });
      if (adminErr || !created?.user) {
        throw new Error(`Could not provision theme test user: ${adminErr?.message || 'unknown'}`);
      }
      createdAuthId = created.user.id;

      const pgClient = new Client({ connectionString: dbUrl });
      await pgClient.connect();
      try {
        await pgClient.query(
          `INSERT INTO "User" ("id", "authId", "fullName", "email", "onboardingCompleted", "createdAt", "updatedAt")
           VALUES ($1, $2, $3, $4, true, NOW(), NOW())
           ON CONFLICT ("authId") DO UPDATE SET "onboardingCompleted" = true, "updatedAt" = NOW()`,
          [`e2e_theme_${slug}`, createdAuthId, `Theme Tester ${slug}`, email],
        );
      } finally {
        await pgClient.end();
      }

      await page.goto('/login');
      await page.getByLabel(/Email/i).fill(email);
      await page.locator('input[name="password"]').fill(password);
      await page.getByRole('button', { name: /Log In|Sign In/i }).click();

      await page.waitForURL(/\/(auth-callback|dashboard)/, { timeout: 30_000 });
      if (page.url().includes('/auth-callback')) {
        await page.waitForURL(/\/dashboard/, { timeout: 30_000 });
      }

      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
      const dashToggle = page.locator('[data-testid="theme-toggle"]:visible').first();
      await expect(dashToggle).toBeVisible({ timeout: 20_000 });
      await page
        .locator('main .animate-pulse')
        .first()
        .waitFor({ state: 'detached', timeout: 15_000 })
        .catch(() => {});

      const dashDarkBg = await page.evaluate(
        () => window.getComputedStyle(document.body).backgroundColor,
      );
      await maybeCaptureScreenshot(page, 'dashboard-dark.png');

      await dashToggle.click();
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
      await page.waitForTimeout(350);

      const dashLightBg = await page.evaluate(
        () => window.getComputedStyle(document.body).backgroundColor,
      );
      expect(dashLightBg).not.toBe(dashDarkBg);
      await maybeCaptureScreenshot(page, 'dashboard-light.png');

      await page.reload();
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
      await expect(page.locator('[data-testid="theme-toggle"]:visible').first()).toBeVisible();
    } finally {
      await context.close();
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

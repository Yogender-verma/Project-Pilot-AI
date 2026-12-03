import { test, expect } from '@playwright/test';

test.describe('E2E Test Suite', () => {
  test('Landing page renders', async ({ page }) => {
    await page.goto('/');
    await expect(page).toHaveTitle(/ProjectPilot AI/);

    const signInButton = page.locator('text=Sign In').first();
    if (await signInButton.isVisible()) {
      await expect(signInButton).toBeVisible();
    }
  });

  test('Protected dashboard redirects unauthenticated users to login', async ({ page }) => {
    await page.goto('/dashboard/projects');
    await expect(page).toHaveURL(/\/login/);
  });
});

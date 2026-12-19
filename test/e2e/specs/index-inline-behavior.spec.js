import { test, expect } from '../support/browser-coverage.js';
import { authenticateAsRole } from '../support/site-session-helpers.js';

test.describe('index inline behavior characterization', () => {
  test('index loads nav markup and reports connected api status', async ({ page }) => {
    await authenticateAsRole(page, 'deacon');

    await page.goto('/index.html');

    await expect(page.locator('#site-nav-container .site-nav')).toBeVisible();
    await expect(page.locator('#api-status')).toHaveClass(/connected/);
    await expect(page.locator('#api-status-text')).toHaveText(/Connected to server/i);
  });

  test('sign out all devices revokes every live browser session', async ({ page, browser }) => {
    await authenticateAsRole(page, 'deacon');
    const otherContext = await browser.newContext({
      baseURL: process.env.E2E_BASE_URL || `http://127.0.0.1:${process.env.E2E_PORT || 3101}`
    });
    const otherPage = await otherContext.newPage();
    await authenticateAsRole(otherPage, 'deacon');

    await page.goto('/index.html');
    await otherPage.goto('/index.html');
    page.once('dialog', dialog => dialog.accept());
    await page.locator('#signOutAllDevicesBtn').click();
    await expect(page).toHaveURL(/email-login\.html/);

    await otherPage.goto('/members.html');
    await expect(otherPage).toHaveURL(/email-login\.html/);
    await otherContext.close();
  });
});

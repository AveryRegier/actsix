import fs from 'fs';
import path from 'path';
import { test, expect } from '../support/browser-coverage.js';
import { findLatestCodeForEmail } from '../../harness/fake-mailbox.js';

test.describe('email authentication security (site-only)', () => {
  test('a validation code cannot be reused by another browser', async ({ page, browser }) => {
    const seed = JSON.parse(fs.readFileSync(
      path.join(process.cwd(), 'test-results', 'e2e-summary-seed.json'),
      'utf8'
    )).deacon;
    const secondContext = await browser.newContext({
      baseURL: process.env.E2E_BASE_URL || `http://127.0.0.1:${process.env.E2E_PORT || 3101}`
    });
    const secondPage = await secondContext.newPage();
    const dialogs = [page, secondPage].map(currentPage => {
      const handler = dialog => dialog.accept();
      currentPage.on('dialog', handler);
      return [currentPage, handler];
    });

    try {
      await page.goto('/email-login.html');
      await page.locator('#email').fill(seed.email);
      await page.locator('#emailLoginForm button[type="submit"]').click();
      await expect(page.locator('#validationForm')).toBeVisible();
      await expect.poll(() => findLatestCodeForEmail(seed.email)).not.toBeNull();
      const firstCode = findLatestCodeForEmail(seed.email);

      await secondPage.goto('/email-login.html');
      await secondPage.locator('#email').fill(seed.email);
      await secondPage.locator('#emailLoginForm button[type="submit"]').click();
      await expect(secondPage.locator('#validationForm')).toBeVisible();
      await expect.poll(() => {
        const latest = findLatestCodeForEmail(seed.email);
        return latest && latest !== firstCode ? latest : null;
      }).not.toBeNull();
      const secondCode = findLatestCodeForEmail(seed.email);

      await page.locator('#code').fill(firstCode);
      await page.locator('#validationForm button[type="submit"]').click();
      await expect(page).toHaveURL(/\/$/);

      await secondPage.locator('#code').fill(firstCode);
      await secondPage.locator('#validationForm button[type="submit"]').click();
      await expect(secondPage.locator('#validationForm')).toBeVisible();
      await expect(secondPage).toHaveURL(/email-login\.html/);

      await secondPage.locator('#code').fill(secondCode);
      await secondPage.locator('#validationForm button[type="submit"]').click();
      await expect(secondPage.locator('#validationForm')).toBeVisible();
      await expect(secondPage).toHaveURL(/email-login\.html/);
    } finally {
      for (const [currentPage, handler] of dialogs) {
        currentPage.off('dialog', handler);
      }
      await secondContext.close();
    }
  });
});

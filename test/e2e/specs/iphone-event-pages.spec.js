import fs from 'fs';
import path from 'path';
import { test, expect } from '../support/browser-coverage.js';
import { authenticateAsSeededMember } from '../support/site-session-helpers.js';

test.describe('iPhone event pages', () => {
  test.use({
    viewport: { width: 375, height: 667 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true
  });

  test('signups and assignments work in portrait and landscape', async ({ page }) => {
    const seed = JSON.parse(fs.readFileSync(
      path.join(process.cwd(), 'test-results', 'e2e-summary-seed.json'), 'utf8'
    )).cancelEvents.iphoneCoverage;
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));

    async function expectNoHorizontalOverflow() {
      const widths = await page.evaluate(() => ({
        content: document.documentElement.scrollWidth,
        viewport: document.documentElement.clientWidth
      }));
      expect(widths.content).toBeLessThanOrEqual(widths.viewport + 1);
    }

    await authenticateAsSeededMember(page, 'staff');
    await page.goto('/sign-ups.html');
    const dateGroup = page.locator('.signups-date-group').filter({ hasText: seed.title })
      .filter({ has: page.locator(`a[href*="${seed.serviceDate}"]`) });
    const card = dateGroup.locator('.signups-event-card', { hasText: seed.title });
    await expect(card).toBeVisible();
    await expectNoHorizontalOverflow();
    await card.locator('.signup-action-btn[data-available="true"]').tap();
    await expect(card.getByText('Your status: Assigned to Aisle 2 Front Left (A)')).toBeVisible();
    await expect(card.locator('.seat-section[data-serving="true"]')).toHaveCount(4);
    await expectNoHorizontalOverflow();

    await page.goto(`/event-assignments.html?eventId=${encodeURIComponent(seed.eventId)}`);
    await expectNoHorizontalOverflow();
    const coverageDialog = page.getByRole('dialog');
    await page.locator('.position-coverage-trigger[data-position-id="2-FL-A"]').tap();
    await expect(coverageDialog.locator('.seat-section[data-serving="true"]')).toHaveCount(4);
    await expectNoHorizontalOverflow();
    await coverageDialog.getByRole('button', { name: 'Close' }).tap();

    await page.setViewportSize({ width: 667, height: 375 });
    await page.goto(`/event-assignments.html?serviceDate=${encodeURIComponent(seed.serviceDate)}`);
    await expectNoHorizontalOverflow();
    await page.locator('.position-coverage-trigger[data-position-id="2-FL-B"]').tap();
    await expect(coverageDialog.getByText('If filled, this position would serve these sections.')).toBeVisible();
    await expect(coverageDialog.locator('.seat-section[data-serving="true"]')).toHaveCount(2);
    await coverageDialog.getByRole('button', { name: 'Close' }).tap();

    await page.locator('.assignment-edit-trigger[data-position-id="2-FL-B"]').tap();
    await page.getByRole('radio', { name: /SortDeacon/ }).check();
    await page.getByRole('button', { name: 'Save', exact: true }).tap();
    await expect(page.getByText('Assignments updated.')).toBeVisible();
    await page.locator('.position-coverage-trigger[data-position-id="2-FL-A"]').tap();
    await expect(coverageDialog.locator('.seat-section[data-serving="true"]')).toHaveCount(2);
    await coverageDialog.getByRole('button', { name: 'Close' }).tap();
    expect(errors).toEqual([]);
  });
});

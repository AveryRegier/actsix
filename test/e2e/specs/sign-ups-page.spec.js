import fs from 'fs';
import path from 'path';
import { test, expect } from '../support/browser-coverage.js';
import { authenticateAsSeededMember } from '../support/site-session-helpers.js';

function readSignupToggleSeed() {
  const seed = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'test-results', 'e2e-summary-seed.json'), 'utf8'));
  return seed.cancelEvents.signupToggle;
}

test.describe('sign ups page (site-only)', () => {
  test('sign-ups page redirects unauthenticated users', async ({ page }) => {
    await page.goto('/sign-ups.html');
    await expect(page).toHaveURL(/email-login\.html/);
  });

  for (const role of ['deacon', 'admin', 'staff']) {
    test(`${role} sees restricted sign-ups only when eligible`, async ({ page }) => {
      const seed = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'test-results', 'e2e-summary-seed.json'), 'utf8'))
        .cancelEvents.restrictedSignup;
      await authenticateAsSeededMember(page, role);
      await page.goto('/sign-ups.html');
      await expect(page.locator('.signups-event-card', { hasText: 'E2E Restricted Parent' })).toBeVisible();
      const card = page.locator('.signups-event-card', { hasText: seed.title });
      if (role === 'staff') {
        await expect(card).toHaveCount(0);
        return;
      }

      await expect(card).toBeVisible();
      await card.getByRole('button', { name: 'Available', exact: true }).click();
      await expect(card.getByText('Your status: Assigned to Aisle 4 Front Center')).toBeVisible();
      await card.getByRole('button', { name: 'Unavailable', exact: true }).click();
      await expect(card.getByText('Your status: Marked unavailable')).toBeVisible();
      await page.goto(`/event-assignments.html?serviceDate=${encodeURIComponent(seed.serviceDate)}`);
      await expect(page.getByText(seed.title, { exact: false }).first()).toBeVisible();
    });
  }

  test('availability buttons show a busy state, send one request, and Unavailable frees the position', async ({ page }) => {
    const seed = readSignupToggleSeed();
    await authenticateAsSeededMember(page, 'deacon');

    const signupRequests = [];
    page.on('request', (req) => {
      if (req.method() === 'PUT' && /\/api\/events\/[^/]+\/signup$/.test(req.url())) {
        signupRequests.push(req.url());
      }
    });

    await page.goto('/sign-ups.html');
    const card = page.locator('.signups-date-group')
      .filter({ has: page.locator(`a[href*="${seed.serviceDate}"]`) })
      .locator('.signups-event-card', { hasText: seed.title });
    const availableButton = card.locator('.signup-action-btn[data-available="true"]');
    await expect(availableButton).toBeVisible();

    // Clicking twice in one task proves the first click disables the card's buttons and relabels it.
    const busyState = await availableButton.evaluate((button) => {
      button.click();
      button.click();
      const siblings = Array.from(button.parentNode.querySelectorAll('.signup-action-btn'));
      return {
        text: button.textContent,
        ariaBusy: button.getAttribute('aria-busy'),
        allDisabled: siblings.every((sibling) => sibling.disabled),
      };
    });
    expect(busyState).toEqual({ text: 'Signing Up...', ariaBusy: 'true', allDisabled: true });

    await expect(card.getByText('Your status: Assigned to Aisle 2 Front Left (A)')).toBeVisible();
    await expect(card.getByRole('img', { name: 'Your assigned aisle: 2; colored areas show your serving sections' })).toBeVisible();
    await expect(card.locator('.seat-section[data-serving="true"]')).toHaveCount(4);
    await expect(card.locator('.seat-section[data-coverage="primary"][fill="#82bc87"]')).toHaveCount(1);
    await expect(card.locator('.seat-section[data-coverage="additional"][fill="#d98279"]')).toHaveCount(3);
    await expect(card.getByText('Filled: 1/2')).toBeVisible();
    await expect(card.locator('.signup-action-btn[data-available="true"]')).toHaveCount(0);
    await expect(card.locator('.signup-action-btn[data-available="false"]')).toBeVisible();
    expect(signupRequests).toHaveLength(1);

    await page.goto(`/event-assignments.html?eventId=${encodeURIComponent(seed.eventId)}`);
    const coverageDialog = page.getByRole('dialog');
    await page.locator('.position-coverage-trigger[data-position-id="2-FL-A"]').click();
    await expect(coverageDialog.getByText('Sections currently served by this position.')).toBeVisible();
    await expect(coverageDialog.getByRole('img', { name: 'Serving sections for Aisle 2 Front Left (A)' })).toBeVisible();
    await expect(coverageDialog.locator('.seat-section[data-serving="true"]')).toHaveCount(4);
    await expect(coverageDialog.locator('.seat-section[data-coverage="primary"]')).toHaveCount(1);
    await expect(coverageDialog.locator('.seat-section[data-coverage="additional"]')).toHaveCount(3);
    await coverageDialog.getByRole('button', { name: 'Close' }).click();
    await page.locator('.position-coverage-trigger[data-position-id="2-FL-B"]').click();
    await expect(coverageDialog.getByText('If filled, this position would serve these sections.')).toBeVisible();
    await expect(coverageDialog.locator('.seat-section[data-serving="true"]')).toHaveCount(2);
    await expect(coverageDialog.locator('.seat-section[data-coverage="primary"]')).toHaveCount(1);
    await expect(coverageDialog.locator('.seat-section[data-coverage="additional"]')).toHaveCount(1);
    await coverageDialog.getByRole('button', { name: 'Close' }).click();

    await page.setViewportSize({ width: 500, height: 800 });
    await page.goto(`/event-assignments.html?serviceDate=${encodeURIComponent(seed.serviceDate)}`);
    await page.locator('.position-coverage-trigger[data-position-id="2-FL-A"]').click();
    await expect(coverageDialog.locator('.seat-section[data-serving="true"]')).toHaveCount(4);
    await coverageDialog.getByRole('button', { name: 'Close' }).click();

    await page.goto('/sign-ups.html');
    await expect(card.getByText('Your status: Assigned to Aisle 2 Front Left (A)')).toBeVisible();
    const unavailableButton = card.locator('.signup-action-btn[data-available="false"]');
    const unavailableBusyState = await unavailableButton.evaluate((button) => {
      button.click();
      return { text: button.textContent, disabled: button.disabled };
    });
    expect(unavailableBusyState).toEqual({ text: 'Marking Unavailable...', disabled: true });

    await expect(card.getByText('Your status: Marked unavailable')).toBeVisible();
    await expect(card.getByText('Filled: 0/2')).toBeVisible();
    await expect(card.locator('.signup-action-btn[data-available="false"]')).toHaveCount(0);
    await expect(card.locator('.signup-action-btn[data-available="true"]')).toBeVisible();
    expect(signupRequests).toHaveLength(2);

    await page.goto(`/event-assignments.html?serviceDate=${encodeURIComponent(seed.serviceDate)}`);
    await expect(page.getByText('Filled: 0/2')).toBeVisible();
    await expect(page.locator('.unavailable-members-callout')).toContainText('Unavailable members:');
    await expect(page.locator('.unavailable-members-callout')).toContainText('SortDeacon');
  });
});

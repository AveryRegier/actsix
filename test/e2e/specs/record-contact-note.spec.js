import { test, expect } from '../support/browser-coverage.js';
import { authenticateAsRole } from '../support/site-session-helpers.js';

test.describe('record contact notes (site-only)', () => {
  test('records household note without contacted members and uses logged-in recorder', async ({ page }) => {
    await authenticateAsRole(page, 'deacon');

    await page.goto('/contact-summary.html');
    const householdRow = page.locator('.summary-row').filter({ hasText: 'SortAlpha' });
    await expect(householdRow).toBeVisible();
    await householdRow.locator('a[href^="record-contact.html"]').click();
    const householdId = new URL(page.url()).searchParams.get('householdId');
    expect(householdId).toBeTruthy();

    const memberCheckboxes = page.locator('#membersSection input[name="memberId"]');
    const deaconCheckboxes = page.locator('#deaconsSection input[name="deaconId"]');
    await expect(memberCheckboxes).toHaveCount(1);
    await expect(memberCheckboxes).toBeChecked();
    await expect(deaconCheckboxes).toHaveCount(1);
    await expect(deaconCheckboxes).toBeChecked();

    await page.locator('#contact-type').selectOption('note');
    await memberCheckboxes.uncheck();

    await expect(memberCheckboxes).not.toBeChecked();
    await expect(deaconCheckboxes).not.toBeChecked();
    await expect(deaconCheckboxes).toBeDisabled();
    await expect(page.locator('#note-recorder-hint')).toBeVisible();

    const summary = `Household note without contacted members ${Date.now()}`;
    await page.locator('#summary').fill(summary);
    await page.locator('#submitContactBtn').click();

    await expect(page).toHaveURL(/\/contact-summary\.html$/);
    const updatedHouseholdRow = page.locator('.summary-row').filter({ hasText: 'SortAlpha' });
    await expect(updatedHouseholdRow).toContainText(summary);
    await expect(updatedHouseholdRow).toContainText('Updated by Seed SortDeacon');
  });
});

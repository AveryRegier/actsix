import { test, expect } from '../support/browser-coverage.js';
import { authenticateAsSeededMember } from '../support/site-session-helpers.js';

async function openMemberEditorAsStaff(page, memberId) {
  await page.goto(`/edit-member.html?memberId=${encodeURIComponent(memberId)}`);
  await expect(page.locator('#memberForm')).toBeVisible();
  await expect(page.locator('input[name="tags"][value="deacon"]')).toBeVisible();
}

test.describe('session security changes (site-only)', () => {
  test('removing a role invalidates the member existing session', async ({ page, browser }) => {
    const target = await authenticateAsSeededMember(page, 'roleSecurity');
    const staffContext = await browser.newContext({
      baseURL: process.env.E2E_BASE_URL || `http://127.0.0.1:${process.env.E2E_PORT || 3101}`
    });
    const staffPage = await staffContext.newPage();
    await authenticateAsSeededMember(staffPage, 'staff');

    await openMemberEditorAsStaff(staffPage, target.memberId);
    await staffPage.locator('input[name="tags"][value="deacon"]').uncheck();
    await staffPage.locator('#saveBtn').click();
    await expect(staffPage).toHaveURL(/household\.html/);

    await page.goto('/members.html');
    await expect(page).toHaveURL(/email-login\.html/);
    await staffContext.close();
  });

  test('marking a member deceased rejects the existing session', async ({ page, browser }) => {
    const target = await authenticateAsSeededMember(page, 'disabledSecurity');
    const staffContext = await browser.newContext({
      baseURL: process.env.E2E_BASE_URL || `http://127.0.0.1:${process.env.E2E_PORT || 3101}`
    });
    const staffPage = await staffContext.newPage();
    await authenticateAsSeededMember(staffPage, 'staff');

    await openMemberEditorAsStaff(staffPage, target.memberId);
    await staffPage.locator('input[name="tags"][value="deceased"]').check();
    await staffPage.locator('#saveBtn').click();
    await expect(staffPage).toHaveURL(/household\.html/);

    await page.goto('/members.html');
    await expect(page).toHaveURL(/email-login\.html/);
    await staffContext.close();
  });
});

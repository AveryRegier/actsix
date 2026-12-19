import fs from 'fs';
import path from 'path';
import { expect } from '@playwright/test';
import { findLatestCodeForEmail } from '../../harness/fake-mailbox.js';

const PRINCIPALS = {
  deacon: {
    memberId: '688acafeb02a1cc05f074c03',
    householdId: '688acafeb02a1cc05f074c02',
    email: 'deacon-seeded@example.test',
  },
  staff: {
    memberId: '688ac9e0b02a1cc05f074c01',
    householdId: '688ac9e0b02a1cc05f074c00',
    email: 'staff-seeded@example.test',
  },
  helper: {
    memberId: '688acb51b02a1cc05f074c05',
    householdId: '688acb51b02a1cc05f074c04',
    email: 'helper-seeded@example.test',
  },
};

function principalForRole(role) {
  const summaryPath = path.join(process.cwd(), 'test-results', 'e2e-summary-seed.json');
  if (fs.existsSync(summaryPath)) {
    const seeded = JSON.parse(fs.readFileSync(summaryPath, 'utf8'));
    if (seeded[role]) return seeded[role];
  }
  return PRINCIPALS[role] || PRINCIPALS.deacon;
}

export function getKnownHouseholdId(role = 'deacon') {
  return principalForRole(role).householdId;
}

export async function authenticateAsRole(page, role = 'deacon') {
  return authenticateAsPrincipal(page, role, principalForRole(role));
}

// Uses members created in global-setup so server-side member lookups succeed.
export async function authenticateAsSeededMember(page, role) {
  const seed = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'test-results', 'e2e-summary-seed.json'), 'utf8'));
  return authenticateAsPrincipal(page, role, seed[role]);
}

async function authenticateAsPrincipal(page, role, principal) {
  const acceptLoginDialog = dialog => dialog.accept();
  page.on('dialog', acceptLoginDialog);
  await page.goto('/email-login.html');
  await page.locator('#email').fill(principal.email);
  await page.locator('#emailLoginForm button[type="submit"]').click();
  await expect(page.locator('#validationForm')).toBeVisible();

  await expect.poll(() => findLatestCodeForEmail(principal.email), {
    timeout: 5_000
  }).not.toBeNull();
  const validationCode = findLatestCodeForEmail(principal.email);
  await page.locator('#code').fill(validationCode);
  await page.locator('#validationForm button[type="submit"]').click();
  await expect(page).toHaveURL(/\/$/);
  page.off('dialog', acceptLoginDialog);
  await page.evaluate(memberId => localStorage.setItem('memberId', memberId), principal.memberId);

  await page.addInitScript((memberId) => {
    try {
      localStorage.setItem('memberId', memberId);
    } catch {
      // Ignore storage errors in hardened browser contexts.
    }
  }, principal.memberId);

  return principal;
}

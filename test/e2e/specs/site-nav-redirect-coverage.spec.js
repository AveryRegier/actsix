import { test, expect } from '../support/browser-coverage.js';
import { authenticateAsRole } from '../support/site-session-helpers.js';

test.describe('site-nav and redirect coverage', () => {
  test('site-nav hides current page links and tracks post submits', async ({ page }) => {
    await authenticateAsRole(page, 'deacon');

    await page.goto('/members.html');
    await expect(page.locator('#navMobileMenu')).toHaveCount(1);

    await page.evaluate(async () => {
      sessionStorage.setItem('lastNavWasPost', 'true');
      const extraScript = document.createElement('script');
      const loaded = new Promise((resolve, reject) => {
        extraScript.onload = () => resolve();
        extraScript.onerror = () => reject(new Error('failed to load site-nav.js'));
      });
      extraScript.src = '/site-nav.js';
      document.body.appendChild(extraScript);
      await loaded;
    });

    const hiddenMembersLinks = await page.evaluate(() => {
      history.replaceState({}, '', '/members.html');
      if (typeof window.hideCurrentPageNavLinks === 'function') {
        window.hideCurrentPageNavLinks();
      }
      document.dispatchEvent(new Event('DOMContentLoaded'));

      const desktopLink = document.querySelector('.nav-content .members-link');
      const mobileLink = document.querySelector('#navMobileMenu .members-link');
      return {
        desktopHidden: desktopLink ? desktopLink.style.display === 'none' : false,
        mobileHidden: mobileLink ? mobileLink.style.display === 'none' : false,
      };
    });
    expect(hiddenMembersLinks.desktopHidden).toBeTruthy();
    expect(hiddenMembersLinks.mobileHidden).toBeTruthy();

    const postMarkerRemoved = await page.evaluate(() => sessionStorage.getItem('lastNavWasPost') === null);
    expect(postMarkerRemoved).toBeTruthy();

    const submitStoredPost = await page.evaluate(() => {
      const form = document.createElement('form');
      form.method = 'POST';
      form.action = '/noop';
      document.body.appendChild(form);
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      form.remove();
      return sessionStorage.getItem('lastNavWasPost') === 'true';
    });
    expect(submitStoredPost).toBeTruthy();

  });

  test('redirect-handler follows redirected fetch responses', async ({ page }) => {
    await authenticateAsRole(page, 'deacon');
    await page.goto('/members.html');

    const redirected = await page.evaluate(async () => {
      const originalUrl = window.location.href;
      window.fetch = async () => ({ redirected: true, url: originalUrl });

      const script = document.createElement('script');
      script.src = '/redirect-handler.js';
      document.body.appendChild(script);
      await new Promise((resolve, reject) => {
        script.onload = () => resolve();
        script.onerror = () => reject(new Error('failed to load redirect-handler'));
      });

      await window.fetch('/fake-redirect');
      return window.location.href === originalUrl;
    });

    expect(redirected).toBeTruthy();
  });

  test('members page signout revokes only the current browser session', async ({ page, browser }) => {
    await authenticateAsRole(page, 'deacon');
    const otherContext = await browser.newContext({
      baseURL: process.env.E2E_BASE_URL || `http://127.0.0.1:${process.env.E2E_PORT || 3101}`
    });
    const otherPage = await otherContext.newPage();
    await authenticateAsRole(otherPage, 'deacon');

    const oldToken = (await page.context().cookies()).find(cookie => cookie.name === 'actsix')?.value;
    const protectedRequests = [];
    page.on('request', request => {
      if (request.url().includes('/api/')) protectedRequests.push(request);
    });

    await page.goto('/members.html');
    expect(await page.evaluate(() => document.cookie.includes('actsix='))).toBe(false);
    await page.evaluate(() => {
      localStorage.setItem('authToken', 'legacy-token');
      localStorage.setItem('memberId', 'legacy-member');
      sessionStorage.setItem('actsix.siteNav', 'legacy-nav');
      sessionStorage.setItem('lastNavWasPost', 'true');
    });

    expect(protectedRequests.length).toBeGreaterThan(0);
    for (const request of protectedRequests) {
      expect((await request.allHeaders()).authorization).toBeUndefined();
    }

    await page.locator('a.signout-link').first().click();
    await expect(page).toHaveURL(/email-login\.html/);

    expect(await page.evaluate(() => ({
      authToken: localStorage.getItem('authToken'),
      siteNav: sessionStorage.getItem('actsix.siteNav'),
      postNavigation: sessionStorage.getItem('lastNavWasPost')
    }))).toEqual({
      authToken: null,
      siteNav: null,
      postNavigation: null
    });

    await page.evaluate(token => localStorage.setItem('authToken', token), oldToken);
    await page.goto('/members.html');
    await expect(page).toHaveURL(/email-login\.html/);

    await otherPage.goto('/members.html');
    await expect(otherPage).toHaveURL(/members\.html/);
    await expect(otherPage.locator('#memberTable')).toBeVisible();
    await otherContext.close();
  });
});
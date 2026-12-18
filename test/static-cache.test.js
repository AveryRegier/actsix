import { beforeAll, describe, expect, test } from 'vitest';
import { createApp } from '../src/api.js';

describe('static asset cache validation', () => {
  let app;

  beforeAll(() => {
    app = createApp();
  });

  test.each([
    ['/site.css', 'text/css'],
    ['/site-nav.js', 'application/javascript'],
    ['/help/images/login-email-form.png', 'image/png'],
    ['/help/behaviors/login.md', 'text/markdown; charset=utf-8'],
  ])('%s revalidates with a build ETag', async (path, contentType) => {
    const first = await app.request(`http://localhost${path}`);

    expect(first.status).toBe(200);
    expect(first.headers.get('cache-control')).toBe('public, max-age=0, must-revalidate');
    expect(first.headers.get('content-type')).toBe(contentType);
    expect(first.headers.get('etag')).toMatch(/^".+"$/);
    expect(first.headers.get('last-modified')).toBeTruthy();

    const second = await app.request(`http://localhost${path}`, {
      headers: {
        'if-none-match': first.headers.get('etag'),
      },
    });

    expect(second.status).toBe(304);
    expect(second.headers.get('etag')).toBe(first.headers.get('etag'));
    expect(second.headers.get('last-modified')).toBe(first.headers.get('last-modified'));
  });
});

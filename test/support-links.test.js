import { describe, expect, test } from 'vitest';
import { normalizeSupportLinks } from '../src/util/support-links.js';
import { getValidSupportLinks, renderSupportLinks } from '../site/support-links.js';

describe('support links', () => {
  test('normalizes valid HTTP links', () => {
    const result = normalizeSupportLinks([
      { label: '  Meal signup  ', url: 'https://example.test/meals' }
    ]);

    expect(result).toEqual({
      value: [{ label: 'Meal signup', url: 'https://example.test/meals' }]
    });
  });

  test('rejects unsafe and incomplete links', () => {
    expect(normalizeSupportLinks([{ label: 'Updates', url: 'javascript:alert(1)' }]).error)
      .toContain('must use http or https');
    expect(normalizeSupportLinks([{ label: '', url: 'https://example.test' }]).error)
      .toContain('.label is required');
  });

  test('renders only valid links and escapes labels', () => {
    const links = getValidSupportLinks([
      { label: 'Care <page>', url: 'https://example.test/care' },
      { label: 'Bad', url: 'javascript:alert(1)' }
    ]);

    expect(links).toHaveLength(1);
    expect(renderSupportLinks(links)).toContain('Care &lt;page&gt;');
    expect(renderSupportLinks(links)).not.toContain('javascript:');
  });
});

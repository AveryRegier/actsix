import { describe, expect, test } from 'vitest';
import { getHouseholdSummaryMembers, normalizeSupportLinks } from '../src/util/support-links.js';
import { getSummarySupportLinks, getValidSupportLinks, renderSupportLinks } from '../site/support-links.js';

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

  test('summary links include sources from deceased household members', () => {
    const members = [
      {
        _id: 'active',
        firstName: 'Pat',
        tags: ['member'],
        supportLinks: [{ label: 'CaringBridge', url: 'https://example.test/pat' }]
      },
      {
        _id: 'deceased',
        firstName: 'Alex',
        tags: ['member', 'deceased'],
        supportLinks: [{ label: 'Meal signup', url: 'https://example.test/alex' }]
      }
    ];

    const membersWithHousehold = members.map(member => ({ ...member, householdId: 'household' }));
    const summaryMembers = getHouseholdSummaryMembers(membersWithHousehold, 'household');
    const summaryLinks = summaryMembers.supportLinks;
    const renderedLinks = getSummarySupportLinks({ supportLinks: summaryLinks });

    expect(summaryMembers.members.map(member => member._id)).toEqual(['active']);
    expect(renderedLinks).toEqual([
      {
        label: 'Pat: CaringBridge',
        url: 'https://example.test/pat',
        memberId: 'active',
        memberFirstName: 'Pat'
      },
      {
        label: 'Alex: Meal signup',
        url: 'https://example.test/alex',
        memberId: 'deceased',
        memberFirstName: 'Alex'
      }
    ]);
  });
});

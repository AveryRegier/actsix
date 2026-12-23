import { describe, expect, test } from 'vitest';
import { renderAssignedAisleMap } from '../site/worship-map.js';

function getServingSections(positionId, assignedPositionIds) {
  const markup = renderAssignedAisleMap(positionId, '', assignedPositionIds);
  return Array.from(markup.matchAll(/data-section="([^"]+)" data-serving="true"/g), match => match[1]);
}

describe('assigned worship map', () => {
  test('a lone member serves both sides of their aisle, including matching vacant back post', () => {
    expect(getServingSections('2-FL-B', ['2-FL-B'])).toEqual([
      '1-2', '2-3', '8-9', '9-10'
    ]);
  });

  test('paired members serve only their A/B side and do not claim a staffed back post', () => {
    const assigned = ['2-FL-A', '2-FL-B', '4-FC-A', '9-BL'];

    expect(getServingSections('2-FL-A', assigned)).toEqual(['1-2']);
    expect(getServingSections('2-FL-B', assigned)).toEqual(['2-3']);
  });

  test('A member serves both sides when B position is vacant', () => {
    const assigned = [
      '1-FFL', '2-FL-A', '2-FL-B', '3-FCL-A', '3-FCL-B',
      '4-FC-A', '5-FCR-A', '5-FCR-B', '6-FR-A', '6-FR-B', '7-FFR'
    ];

    expect(getServingSections('4-FC-A', assigned)).toEqual([
      '3-4', '4-5', '11-12', '12-13'
    ]);
  });

  test('front member serves only matching aisle section when its back post is unstaffed', () => {
    const assigned = [
      '1-FFL', '2-FL-A', '2-FL-B', '3-FCL-A', '3-FCL-B',
      '4-FC-A', '4-FC-B', '5-FCR-A', '5-FCR-B', '6-FR-A', '6-FR-B', '7-FFR'
    ];

    expect(getServingSections('4-FC-A', assigned)).toEqual(['3-4', '11-12']);
    expect(getServingSections('4-FC-A', [...assigned, '12-BC'])).toEqual(['3-4']);
  });

  test('back position serves only adjacent sections on its aisle', () => {
    expect(getServingSections('12-BC', ['12-BC'])).toEqual([
      '11-12', '12-13'
    ]);
  });

  test('assignment view can label the same map for a position', () => {
    const markup = renderAssignedAisleMap('2-FL-A', '', ['2-FL-A'], {
      legend: 'Serving sections',
      ariaLabel: 'Serving sections for Aisle 2'
    });
    expect(markup).toContain('aria-label="Serving sections for Aisle 2"');
    expect(markup).toContain('>Serving sections</div>');
    expect(Array.from(markup.matchAll(/data-serving="true"/g))).toHaveLength(4);
  });
});

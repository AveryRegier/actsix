import { test, expect } from 'vitest';
import {
  normalizeEventPositions,
  deriveEventStatusFromPositions,
  assignPositions,
  normalizeEventBody,
  getEventTypeConfig
} from '../src/api/events.js';

const TEST_EVENT_TYPE_CONFIG_MAP = {
  'service-a': {
    eventType: 'service-a',
    title: 'Service A',
    allowedRoles: ['deacon', 'staff'],
    assignmentRoles: ['deacon', 'staff'],
    defaultPositions: [
      { positionId: 'P1', label: 'Position 1', priority: 1, isCritical: true },
      { positionId: 'P2', label: 'Position 2', priority: 2, isCritical: false }
    ]
  }
};

test('generic event body requires supported event type', () => {
  expect(normalizeEventBody({ serviceDate: '2026-06-07', serviceTime: '08:30', positions: [] }).error).toContain('eventType');
  expect(normalizeEventBody({ eventType: 'unknown', serviceDate: '2026-06-07', serviceTime: '08:30', positions: [{}] }, TEST_EVENT_TYPE_CONFIG_MAP).error).toContain('Unsupported eventType');
});

test('generic event body normalizes supported typed event', () => {
  const normalized = normalizeEventBody({
    eventType: 'service-a',
    serviceDate: '2026-06-07',
    serviceTime: '08:30'
  }, TEST_EVENT_TYPE_CONFIG_MAP);

  expect(normalized.error).toBeUndefined();
  expect(normalized.data.eventType).toBe('service-a');
  expect(normalized.data.neededCount).toBeGreaterThan(0);
  expect(normalized.data.positions[0].positionId).toBe('P1');
});

test('generic event status derives red/yellow/green from critical and total fill', () => {
  const red = deriveEventStatusFromPositions([
    { positionId: 'A', label: 'A', priority: 1, isCritical: true, assignedMemberId: null },
    { positionId: 'B', label: 'B', priority: 2, isCritical: false, assignedMemberId: 'm2' }
  ]);
  const yellow = deriveEventStatusFromPositions([
    { positionId: 'A', label: 'A', priority: 1, isCritical: true, assignedMemberId: 'm1' },
    { positionId: 'B', label: 'B', priority: 2, isCritical: false, assignedMemberId: null }
  ]);
  const green = deriveEventStatusFromPositions([
    { positionId: 'A', label: 'A', priority: 1, isCritical: true, assignedMemberId: 'm1' },
    { positionId: 'B', label: 'B', priority: 2, isCritical: false, assignedMemberId: 'm2' }
  ]);

  expect(red.color).toBe('red');
  expect(yellow.color).toBe('yellow');
  expect(green.color).toBe('green');
});

test.each([
  ['lords-supper-standard', ['2-FL', '3-FCL', '4-FC', '5-FCR', '6-FR']],
  ['lords-supper-full', [
    '2-FL-A', '2-FL-B', '3-FCL-A', '3-FCL-B', '4-FC-A',
    '4-FC-B', '5-FCR-A', '5-FCR-B', '6-FR-A', '6-FR-B'
  ]]
])('%s status reflects auditorium coverage and per-member workload', (eventType, centerPositions) => {
  const ids = [
    '1-FFL', ...centerPositions, '7-FFR', '8-BFL', '9-BL', '10-SABL',
    '11-BCL', '12-BC', '13-BCR', '14-SABR', '15-BR', '16-BFR'
  ];
  const initialAssignments = new Set([
    '1-FFL', '7-FFR', '9-BL', '11-BCL', '12-BC', '13-BCR', '15-BR',
    ...centerPositions.filter(id => !id.endsWith('-B'))
  ]);
  const positions = ids.map((positionId, index) => ({
    positionId,
    label: positionId,
    priority: index + 1,
    isCritical: true,
    assignedMemberId: initialAssignments.has(positionId) ? `member-${positionId}` : null
  }));
  expect(deriveEventStatusFromPositions(positions.map(position => ({
    ...position, assignedMemberId: null
  })), eventType).color).toBe('red');
  expect(deriveEventStatusFromPositions(positions, eventType).color).toBe('yellow');
  expect(deriveEventStatusFromPositions(positions.map(position =>
    position.positionId === '12-BC' ? { ...position, assignedMemberId: null } : position
  ), eventType).color).toBe('red');
  expect(deriveEventStatusFromPositions(positions.map(position =>
    position.positionId === '1-FFL' || position.positionId.startsWith('2-FL')
      ? { ...position, assignedMemberId: null } : position
  ), eventType).color).toBe('red');
  expect(deriveEventStatusFromPositions(positions.map(position => ({
    ...position, assignedMemberId: `member-${position.positionId}`
  })), eventType).color).toBe('green');
  expect(deriveEventStatusFromPositions(positions.map(position =>
    position.positionId === '9-BL' ? { ...position, assignedMemberId: 'member-11-BCL' } : position
  ), eventType).color).toBe('red');
});

test('generic assignment uses priority order and signup order', () => {
  const result = assignPositions([
    { memberId: 'm2', isAvailable: true, createdAt: '2026-06-07T10:00:00.000Z' },
    { memberId: 'm1', isAvailable: true, createdAt: '2026-06-07T09:00:00.000Z' }
  ], normalizeEventPositions([
    { positionId: 'P1', label: 'P1', priority: 1, isCritical: true },
    { positionId: 'P2', label: 'P2', priority: 2, isCritical: false }
  ]));

  expect(result.positions[0].assignedMemberId).toBe('m1');
  expect(result.positions[1].assignedMemberId).toBe('m2');
});

test('generic config resolves configured event type', () => {
  const config = getEventTypeConfig('service-a', TEST_EVENT_TYPE_CONFIG_MAP);
  expect(config.title).toBe('Service A');
  expect(config.allowedRoles).toContain('deacon');
});
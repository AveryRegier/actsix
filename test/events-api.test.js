import { beforeEach, describe, expect, test, vi } from 'vitest';
import jwt from 'jsonwebtoken';
import { safeCollectionCount, safeCollectionFind, safeCollectionInsert } from '../src/util/helpers.js';

const initialMembers = [
  { _id: 'member-1', firstName: 'Ada', lastName: 'One', email: 'ada@example.com', gender: 'male', tags: ['deacon'] },
  { _id: 'member-2', firstName: 'Ben', lastName: 'Two', email: 'ben@example.com', gender: 'female', tags: ['deacon'] }
];

const mockState = {
  event_types: [],
  events: [],
  event_calendar: [],
  event_signups: [],
  households: [],
  members: clone(initialMembers),
  counters: {
    event_types: 1,
    events: 1,
    event_calendar: 1,
    event_signups: 1,
    households: 1
  }
};

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function matchesQuery(doc, query = {}) {
  return Object.entries(query).every(([key, value]) => {
    if (value && typeof value === 'object' && '$in' in value) {
      const docValue = doc[key];
      if (Array.isArray(docValue)) {
        return docValue.some(item => value.$in.includes(item));
      }
      return value.$in.includes(docValue);
    }
    if (value && typeof value === 'object' && '$ne' in value) {
      return doc[key] !== value.$ne;
    }
    if (value && typeof value === 'object' && '$gte' in value) {
      return doc[key] >= value.$gte;
    }
    if (value && typeof value === 'object' && '$gt' in value) {
      return doc[key] > value.$gt;
    }
    return doc[key] === value;
  });
}

vi.mock('../src/util/helpers.js', () => ({
  safeCollectionFind: vi.fn(async (collectionName, query = {}) => {
    const docs = mockState[collectionName] || [];
    return clone(docs.filter(doc => matchesQuery(doc, query)));
  }),
  safeCollectionFindOne: vi.fn(async (collectionName, query = {}) => {
    const docs = mockState[collectionName] || [];
    const match = docs.find(doc => matchesQuery(doc, query));
    return match ? clone(match) : null;
  }),
  safeCollectionCount: vi.fn(async (collectionName, query = {}) => {
    const docs = mockState[collectionName] || [];
    return docs.filter(doc => matchesQuery(doc, query)).length;
  }),
  safeCollectionInsert: vi.fn(async (collectionName, data) => {
    const nextId = `${collectionName}-${mockState.counters[collectionName] || 1}`;
    mockState.counters[collectionName] = (mockState.counters[collectionName] || 1) + 1;
    const inserted = { _id: nextId, ...clone(data) };
    if (!mockState[collectionName]) {
      mockState[collectionName] = [];
    }
    mockState[collectionName].push(inserted);
    return { insertedId: nextId };
  }),
  safeCollectionUpdate: vi.fn(async (collectionName, query, update) => {
    const docs = mockState[collectionName] || [];
    const index = docs.findIndex(doc => matchesQuery(doc, query));
    if (index === -1) {
      return { matchedCount: 0, modifiedCount: 0 };
    }
    const nextDoc = {
      ...docs[index],
      ...(update.$set || {})
    };
    docs[index] = nextDoc;
    return { matchedCount: 1, modifiedCount: 1 };
  })
}));

describe('events API routes', () => {
  beforeEach(() => {
    mockState.event_types = [
      {
        _id: 'event_types-1',
        eventType: 'service-a',
        title: 'Service A',
        allowedRoles: ['deacon', 'staff', 'elder', 'helper'],
        assignmentRoles: ['deacon', 'staff'],
        assigneeRoles: ['deacon', 'elder', 'usher'],
        quickAddAssigneeRole: 'usher',
        requiredGender: 'male',
        scheduleDependencies: [
          { eventType: 'service-leadership', offsetMinutes: -30, uniquePer: 'day' },
          { eventType: 'service-setup', offsetMinutes: -60, uniquePer: 'day' },
          { eventType: 'service-cleanup', offsetMinutes: 60, uniquePer: 'slot' }
        ],
        defaultPositions: [
          { positionId: 'P1', label: 'Position 1', priority: 1, isCritical: true },
          { positionId: 'P2', label: 'Position 2', priority: 2, isCritical: false }
        ],
        isActive: true
      },
      {
        _id: 'event_types-2',
        eventType: 'service-leadership',
        title: 'Service Leadership',
        allowedRoles: ['deacon', 'staff', 'elder', 'helper'],
        assignmentRoles: ['deacon', 'staff'],
        assigneeRoles: ['deacon', 'elder', 'usher'],
        quickAddAssigneeRole: 'usher',
        requiredGender: 'male',
        defaultPositions: [
          { positionId: 'LEADER', label: 'Event Leader', priority: 1, isCritical: true, allowSelfSignup: false },
          { positionId: 'ASSIST', label: 'Event Assistant', priority: 2, isCritical: false }
        ],
        isSchedulable: false,
        isActive: true
      },
      {
        _id: 'event_types-3',
        eventType: 'service-setup',
        title: 'Service Setup',
        allowedRoles: ['deacon', 'staff', 'elder', 'helper'],
        assignmentRoles: ['deacon', 'staff'],
        assigneeRoles: ['deacon', 'elder', 'usher'],
        quickAddAssigneeRole: 'usher',
        requiredGender: 'male',
        defaultPositions: [
          { positionId: 'S1', label: 'Setup 1', priority: 1, isCritical: true }
        ],
        isSchedulable: false,
        isActive: true
      },
      {
        _id: 'event_types-4',
        eventType: 'service-cleanup',
        title: 'Service Cleanup',
        allowedRoles: ['deacon', 'staff', 'elder', 'helper'],
        assignmentRoles: ['deacon', 'staff'],
        assigneeRoles: ['deacon', 'elder', 'usher'],
        quickAddAssigneeRole: 'usher',
        requiredGender: 'male',
        defaultPositions: [
          { positionId: 'C1', label: 'Cleanup 1', priority: 1, isCritical: true }
        ],
        isSchedulable: false,
        isActive: true
      }
    ];
    mockState.events = [];
    mockState.event_calendar = [];
    mockState.event_signups = [];
    mockState.households = [];
    mockState.members = clone(initialMembers);
    mockState.counters.event_types = 5;
    mockState.counters.events = 1;
    mockState.counters.event_calendar = 1;
    mockState.counters.event_signups = 1;
    mockState.counters.households = 1;
    process.env.GENERATION_API_KEY = 'test-generation-key';
  });

  test('deacons and admins can view and sign up for restricted event types', async () => {
    const { createApp } = await import('../src/api.js');
    const app = createApp();
    mockState.event_types[0].allowedRoles.push('usher');
    const restrictedTypes = ['lords-supper-setup', 'lords-supper-leadership', 'lords-supper-cleanup'];
    for (const eventType of restrictedTypes) {
      const positions = [{ positionId: 'P1', label: 'Position 1', priority: 1 }];
      mockState.event_types.push({
        eventType, title: eventType, allowedRoles: ['deacon', 'admin'], assignmentRoles: ['deacon', 'staff'],
        assigneeRoles: ['deacon'], defaultPositions: positions, isActive: true
      });
      mockState.events.push({ _id: `definition-${eventType}`, eventType, positions });
      mockState.event_calendar.push({
        _id: `calendar-${eventType}`, eventId: `definition-${eventType}`, eventType,
        serviceDate: '2999-01-01', serviceTime: '08:30'
      });
    }
    mockState.event_calendar.push({
      _id: 'calendar-public', eventType: 'service-a', serviceDate: '2999-01-01', serviceTime: '09:30'
    });
    mockState.members.push(
      { _id: 'staff-member', tags: ['staff'] },
      { _id: 'elder-member', tags: ['elder'] },
      { _id: 'usher-member', tags: ['usher'] },
      { _id: 'helper-member', tags: ['helper'] },
      { _id: 'multi-role-member', tags: ['deacon', 'staff'] },
      { _id: 'admin-member', tags: ['admin'] },
      { _id: 'staff-admin', tags: ['staff', 'admin'] },
      { _id: 'helper-admin', tags: ['helper', 'admin'] }
    );
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'actsix-e2e-secret';
    const headersFor = (id, role) => ({
      authorization: `Bearer ${jwt.sign({ id, role, aud: 'actsix-server' }, process.env.JWT_SECRET)}`,
      'content-type': 'application/json'
    });

    for (const [id, role] of [
      ['staff-member', 'staff'], ['elder-member', 'elder'], ['usher-member', 'usher'],
      ['helper-member', 'helper'], ['staff-member', 'deacon']
    ]) {
      const headers = headersFor(id, role);
      const memberEvents = await (await app.request('/api/member/assignments', { headers })).json();
      expect(memberEvents.map(item => item.event._id)).toEqual(['calendar-public']);
      const dateResponse = await app.request('/api/event-assignments?serviceDate=2999-01-01', { headers });
      expect(dateResponse.status).toBe(200);
      expect((await dateResponse.json()).map(item => item.event._id)).toEqual(['calendar-public']);
      const list = await (await app.request('/api/events', { headers })).json();
      expect(list.events.every(event => !restrictedTypes.includes(event.eventType))).toBe(true);

      for (const eventType of restrictedTypes) {
        const path = `/api/events/calendar-${eventType}`;
        expect((await app.request(`/api/events?eventType=${eventType}`, { headers })).status).toBe(403);
        expect((await app.request(path, { headers })).status).toBe(403);
        expect((await app.request(`${path}/assignments`, { headers })).status).toBe(403);
        expect((await app.request(`${path}/signup`, {
          method: 'PUT', headers, body: JSON.stringify({ isAvailable: true })
        })).status).toBe(403);
        expect((await app.request(`${path}/assignments`, {
          method: 'PUT', headers, body: JSON.stringify({ assignments: [] })
        })).status).toBe(403);
        expect((await app.request(`${path}/cancel`, { method: 'PUT', headers })).status).toBe(403);
        expect((await app.request(`${path}/assignment-candidates`, {
          method: 'POST', headers, body: '{}'
        })).status).toBe(403);
      }
    }
    expect(mockState.event_signups).toHaveLength(0);

    for (const [id, role] of [
      ['multi-role-member', 'deacon'], ['admin-member', 'admin'],
      ['staff-admin', 'staff'], ['helper-admin', 'helper']
    ]) {
      const headers = headersFor(id, role);
      const memberEvents = await (await app.request('/api/member/assignments', { headers })).json();
      expect(memberEvents.map(item => item.event._id)).toEqual(expect.arrayContaining(
        restrictedTypes.map(eventType => `calendar-${eventType}`)
      ));
      const dateResponse = await app.request('/api/event-assignments?serviceDate=2999-01-01', { headers });
      expect(dateResponse.status).toBe(200);
      expect(await dateResponse.json()).toHaveLength(4);
      const list = await (await app.request('/api/events', { headers })).json();
      expect(list.events.map(event => event.eventType)).toEqual(expect.arrayContaining(restrictedTypes));
      expect((await app.request('/sign-ups.html', { headers })).status).toBe(200);
      expect((await app.request('/event-assignments.html', { headers })).status).toBe(200);
      expect(await (await app.request('/site-nav.html', { headers })).text()).toContain('/sign-ups.html');

      for (const eventType of restrictedTypes) {
        const path = `/api/events/calendar-${eventType}`;
        expect((await app.request(`/api/events?eventType=${eventType}`, { headers })).status).toBe(200);
        expect((await app.request(path, { headers })).status).toBe(200);
        expect((await app.request(`${path}/assignments`, { headers })).status).toBe(200);
        expect((await app.request(`${path}/signup`, {
          method: 'PUT', headers, body: JSON.stringify({ isAvailable: true })
        })).status).toBe(200);
      }
    }
  });

  test('scheduling still creates restricted dependencies without exposing them to staff', async () => {
    const { createApp } = await import('../src/api.js');
    const app = createApp();
    for (const config of mockState.event_types.filter(type => type.eventType !== 'service-a')) {
      config.allowedRoles = ['deacon'];
    }
    mockState.members.push({ _id: 'staff-member', tags: ['staff'] });
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'actsix-e2e-secret';
    const token = jwt.sign(
      { id: 'staff-member', role: 'staff', aud: 'actsix-server' }, process.env.JWT_SECRET
    );
    const response = await app.request('/api/events', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ eventType: 'service-a', serviceDate: '2999-01-02', serviceTime: '08:30' })
    });

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.autoScheduledEvents).toEqual([]);
    expect(body.autoScheduledCount).toBe(0);
    expect(mockState.event_calendar.map(event => event.eventType)).toEqual(expect.arrayContaining([
      'service-a', 'service-leadership', 'service-setup', 'service-cleanup'
    ]));
  });

  test('allowedRoles uses every member tag for viewing and signing up', async () => {
    const { createApp } = await import('../src/api.js');
    const app = createApp();
    mockState.event_types[0].allowedRoles = ['usher'];
    mockState.members.push(
      { _id: 'elder-usher', tags: ['elder', 'usher'] },
      { _id: 'elder-only', tags: ['elder'] },
      { _id: 'admin-only', tags: ['admin'] }
    );
    mockState.event_calendar.push({
      _id: 'calendar-tag-access', eventType: 'service-a', serviceDate: '2999-01-03', serviceTime: '09:00'
    });
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'actsix-e2e-secret';

    for (const [memberId, role, allowed] of [
      ['elder-usher', 'elder', true], ['elder-only', 'elder', false], ['admin-only', 'admin', true]
    ]) {
      const token = jwt.sign({ id: memberId, role, aud: 'actsix-server' }, process.env.JWT_SECRET);
      const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
      const list = await (await app.request('/api/events', { headers })).json();
      expect(list.events.some(event => event._id === 'calendar-tag-access')).toBe(allowed);
      const feed = await (await app.request('/api/member/assignments', { headers })).json();
      expect(feed.some(item => item.event._id === 'calendar-tag-access')).toBe(allowed);
      expect((await app.request('/api/events/calendar-tag-access', { headers })).status).toBe(allowed ? 200 : 403);
      expect((await app.request('/api/events/calendar-tag-access/signup', {
        method: 'PUT', headers, body: JSON.stringify({ isAvailable: true })
      })).status).toBe(allowed ? 200 : 403);
    }
  });

  test('GET /api/events returns all allowed event types when no filter is provided', async () => {
    const { createApp } = await import('../src/api.js');
    const app = createApp();

    const response = await app.request('/api/events', {
      headers: { 'x-api-key': 'test-generation-key' }
    });

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.count).toBe(0);
  });

  test('POST /api/events creates a typed event from DB config', async () => {
    const { createApp } = await import('../src/api.js');
    const app = createApp();

    const response = await app.request('/api/events', {
      method: 'POST',
      headers: {
        'x-api-key': 'test-generation-key',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        eventType: 'service-a',
        serviceDate: '2026-06-07',
        serviceTime: '08:30'
      })
    });

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.event.eventType).toBe('service-a');
    expect(body.event.neededCount).toBe(2);
    expect(mockState.events).toHaveLength(4);
    expect(body.autoScheduledCount).toBe(3);
    expect(mockState.event_calendar).toHaveLength(4);
  });

  test('GET /api/events/types returns schedulable event types for role', async () => {
    const { createApp } = await import('../src/api.js');
    const app = createApp();

    const response = await app.request('/api/events/types', {
      headers: { 'x-api-key': 'test-generation-key' }
    });

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.count).toBeGreaterThan(0);
    expect(body.eventTypes.some(type => type.eventType === 'service-a')).toBe(true);
  });

  test('POST /api/events supports multiple service times and auto-schedules dependencies', async () => {
    const { createApp } = await import('../src/api.js');
    const app = createApp();

    const response = await app.request('/api/events', {
      method: 'POST',
      headers: {
        'x-api-key': 'test-generation-key',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        eventType: 'service-a',
        serviceDate: '2026-06-07',
        serviceTimes: ['08:30', '10:00']
      })
    });

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.count).toBe(2);
    expect(body.autoScheduledCount).toBe(4);
    expect(body.autoScheduledEvents.some(event => event.title.includes('Service Leadership'))).toBe(true);
    expect(body.autoScheduledEvents.some(event => event.title.includes('Service Setup'))).toBe(true);
    expect(mockState.event_calendar.filter(event => event.eventType === 'service-a')).toHaveLength(2);
    expect(mockState.event_calendar.filter(event => event.eventType === 'service-leadership')).toHaveLength(1);
    expect(mockState.event_calendar.filter(event => event.eventType === 'service-setup')).toHaveLength(1);
    expect(mockState.event_calendar.filter(event => event.eventType === 'service-cleanup')).toHaveLength(2);
    const leadershipLeaderSignup = mockState.event_signups.find(signup => signup.eventType === 'service-leadership' && signup.positionId === 'LEADER');
    expect(leadershipLeaderSignup).toBeDefined();
    expect(leadershipLeaderSignup.memberId).toBe('script-generator');
  });

  test('POST /api/events rejects duplicate typed event for same service slot', async () => {
    const { createApp } = await import('../src/api.js');
    const app = createApp();
    const payload = {
      eventType: 'service-a',
      serviceDate: '2026-06-07',
      serviceTime: '08:30'
    };

    await app.request('/api/events', {
      method: 'POST',
      headers: {
        'x-api-key': 'test-generation-key',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload)
    });

    const duplicateResponse = await app.request('/api/events', {
      method: 'POST',
      headers: {
        'x-api-key': 'test-generation-key',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload)
    });

    expect(duplicateResponse.status).toBe(400);
    const body = await duplicateResponse.json();
    expect(body.message).toContain('already exists');
  });

  test('PUT signup treats concurrent duplicate-key insert as success and preserves winning position', async () => {
    const { createApp } = await import('../src/api.js');
    const app = createApp();
    const calendarId = 'calendar-signup-race';
    const eventId = 'definition-signup-race';
    mockState.events.push({
      _id: eventId,
      eventType: 'service-a',
      positions: [{ positionId: 'P1', label: 'Position 1', priority: 1 }]
    });
    mockState.event_calendar.push({
      _id: calendarId,
      eventId,
      eventType: 'service-a',
      serviceDate: '2026-12-01',
      serviceTime: '08:30'
    });

    const winner = {
      _id: 'signup-race-winner',
      calendarId,
      eventId,
      eventType: 'service-a',
      memberId: 'member-1',
      isAvailable: true,
      assignedPositionId: 'P1'
    };
    safeCollectionInsert.mockImplementationOnce(async (collectionName) => {
      expect(collectionName).toBe('event_signups');
      setTimeout(() => mockState.event_signups.push(clone(winner)), 10);
      const error = new Error('E11000 duplicate key error');
      error.name = 'DuplicateKeyError';
      error.code = 11000;
      throw error;
    });

    process.env.JWT_SECRET = process.env.JWT_SECRET || 'actsix-e2e-secret';
    const token = jwt.sign(
      { id: 'member-1', email: 'ada@example.com', role: 'deacon', aud: 'actsix-server' },
      process.env.JWT_SECRET
    );
    const response = await app.request(`/api/events/${calendarId}/signup`, {
      method: 'PUT',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json'
      },
      body: JSON.stringify({ isAvailable: true })
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ message: 'Availability updated successfully' });
    expect(mockState.event_signups).toHaveLength(1);
    expect(mockState.event_signups[0]).toMatchObject({
      _id: winner._id,
      isAvailable: true,
      assignedPositionId: 'P1'
    });
  });

  test('PUT signup reuses one row across Available, Unavailable, Available', async () => {
    const { createApp } = await import('../src/api.js');
    const app = createApp();
    const calendarId = 'calendar-signup-toggle-cycle';
    const eventId = 'definition-signup-toggle-cycle';
    mockState.events.push({
      _id: eventId,
      eventType: 'service-a',
      positions: [{ positionId: 'P1', label: 'Position 1', priority: 1 }]
    });
    mockState.event_calendar.push({
      _id: calendarId,
      eventId,
      eventType: 'service-a',
      serviceDate: '2026-12-01',
      serviceTime: '08:30'
    });

    process.env.JWT_SECRET = process.env.JWT_SECRET || 'actsix-e2e-secret';
    const token = jwt.sign(
      { id: 'member-1', email: 'ada@example.com', role: 'deacon', aud: 'actsix-server' },
      process.env.JWT_SECRET
    );
    const toggleAvailability = isAvailable => app.request(`/api/events/${calendarId}/signup`, {
      method: 'PUT',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json'
      },
      body: JSON.stringify({ isAvailable })
    });

    expect((await toggleAvailability(true)).status).toBe(200);
    const originalSignupId = mockState.event_signups[0]._id;
    expect(mockState.event_signups).toHaveLength(1);
    expect(mockState.event_signups[0].assignedPositionId).toBe('P1');

    expect((await toggleAvailability(false)).status).toBe(200);
    expect(mockState.event_signups).toHaveLength(1);
    expect(mockState.event_signups[0].assignedPositionId).toBeNull();
    expect(mockState.event_signups[0].unavailableAt).toEqual(expect.any(String));

    expect((await toggleAvailability(true)).status).toBe(200);
    expect(mockState.event_signups).toHaveLength(1);
    expect(mockState.event_signups[0]._id).toBe(originalSignupId);
    expect(mockState.event_signups[0].assignedPositionId).toBe('P1');
    expect(mockState.event_signups[0].unavailableAt).toBeNull();
  });

  test("PUT signup fills Lord's Supper Full 21 positions in configured priority order", async () => {
    const { createApp } = await import('../src/api.js');
    const app = createApp();
    const eventType = 'lords-supper-full';
    const positionIds = [
      '1-FFL', '2-FL-A', '2-FL-B', '3-FCL-A', '3-FCL-B',
      '4-FC-A', '4-FC-B', '5-FCR-A', '5-FCR-B', '6-FR-A', '6-FR-B', '7-FFR',
      '8-BFL', '9-BL', '10-SABL', '11-BCL', '12-BC', '13-BCR', '14-SABR', '15-BR', '16-BFR'
    ];
    const positionOrder = [
      '4-FC-A', '3-FCL-A', '5-FCR-A', '2-FL-A', '6-FR-A', '1-FFL', '7-FFR',
      '10-SABL', '14-SABR', '12-BC', '11-BCL', '13-BCR', '9-BL', '15-BR',
      '4-FC-B', '3-FCL-B', '5-FCR-B', '2-FL-B', '6-FR-B', '8-BFL', '16-BFR'
    ];
    const priorityByPositionId = new Map(positionOrder.map((positionId, index) => [positionId, index + 1]));
    const defaultPositions = positionIds.map(positionId => ({
      positionId,
      label: positionId,
      priority: priorityByPositionId.get(positionId)
    }));
    mockState.event_types.push({
      _id: 'event_types-full',
      eventType,
      title: "Lord's Supper (Full 21)",
      allowedRoles: ['deacon', 'staff', 'elder', 'usher'],
      assignmentRoles: ['deacon', 'staff'],
      defaultPositions,
      isActive: true
    });
    mockState.events.push({
      _id: 'definition-full-priority',
      eventType,
      positions: defaultPositions.map((position, index) => ({ ...position, priority: index + 1 }))
    });
    mockState.event_calendar.push({
      _id: 'calendar-full-priority',
      eventId: 'definition-full-priority',
      eventType,
      serviceDate: '2999-01-01',
      serviceTime: '08:30'
    });

    process.env.JWT_SECRET = process.env.JWT_SECRET || 'actsix-e2e-secret';
    for (const [index, expectedPositionId] of ['4-FC-A', '3-FCL-A', '5-FCR-A'].entries()) {
      const memberId = `priority-member-${index}`;
      mockState.members.push({ _id: memberId, tags: ['deacon'] });
      const token = jwt.sign(
        { id: memberId, email: `${memberId}@example.com`, role: 'deacon', aud: 'actsix-server' },
        process.env.JWT_SECRET
      );
      const response = await app.request('/api/events/calendar-full-priority/signup', {
        method: 'PUT',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json'
        },
        body: JSON.stringify({ isAvailable: true })
      });

      expect(response.status).toBe(200);
      expect(mockState.event_signups[index].assignedPositionId).toBe(expectedPositionId);
    }
  });

  test('PUT unavailable treats concurrent duplicate-key insert as success and clears winning position', async () => {
    const { createApp } = await import('../src/api.js');
    const app = createApp();
    const calendarId = 'calendar-unavailable-race';
    const eventId = 'definition-unavailable-race';
    mockState.events.push({
      _id: eventId,
      eventType: 'service-a',
      positions: [{ positionId: 'P1', label: 'Position 1', priority: 1 }]
    });
    mockState.event_calendar.push({
      _id: calendarId,
      eventId,
      eventType: 'service-a',
      serviceDate: '2026-12-01',
      serviceTime: '08:30'
    });

    const winner = {
      _id: 'signup-unavailable-race-winner',
      calendarId,
      eventId,
      eventType: 'service-a',
      memberId: 'member-1',
      isAvailable: true,
      assignedPositionId: 'P1'
    };
    safeCollectionInsert.mockImplementationOnce(async (collectionName) => {
      expect(collectionName).toBe('event_signups');
      setTimeout(() => mockState.event_signups.push(clone(winner)), 10);
      const error = new Error('E11000 duplicate key error');
      error.name = 'DuplicateKeyError';
      error.code = 11000;
      throw error;
    });

    process.env.JWT_SECRET = process.env.JWT_SECRET || 'actsix-e2e-secret';
    const token = jwt.sign(
      { id: 'member-1', email: 'ada@example.com', role: 'deacon', aud: 'actsix-server' },
      process.env.JWT_SECRET
    );
    const response = await app.request(`/api/events/${calendarId}/signup`, {
      method: 'PUT',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json'
      },
      body: JSON.stringify({ isAvailable: false })
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ message: 'Availability updated successfully' });
    expect(mockState.event_signups).toHaveLength(1);
    expect(mockState.event_signups[0]).toMatchObject({
      _id: winner._id,
      isAvailable: false,
      assignedPositionId: null
    });
  });

  test('PUT unavailable clears matching canonical and legacy signup rows', async () => {
    const { createApp } = await import('../src/api.js');
    const app = createApp();
    const calendarId = 'calendar-mixed-signups';
    const eventId = 'definition-mixed-signups';
    mockState.events.push({
      _id: eventId,
      eventType: 'service-a',
      positions: [{ positionId: 'P1', label: 'Position 1', priority: 1 }]
    });
    mockState.event_calendar.push({
      _id: calendarId,
      eventId,
      eventType: 'service-a',
      serviceDate: '2026-12-01',
      serviceTime: '08:30'
    });
    mockState.event_signups.push(
      {
        _id: 'signup-canonical',
        calendarId,
        eventId,
        memberId: 'member-1',
        isAvailable: true,
        assignedPositionId: null
      },
      {
        _id: 'signup-legacy',
        eventId: calendarId,
        memberId: 'member-1',
        isAvailable: true,
        assignedPositionId: 'P1'
      }
    );

    process.env.JWT_SECRET = process.env.JWT_SECRET || 'actsix-e2e-secret';
    const token = jwt.sign(
      { id: 'member-1', email: 'ada@example.com', role: 'deacon', aud: 'actsix-server' },
      process.env.JWT_SECRET
    );
    const response = await app.request(`/api/events/${calendarId}/signup`, {
      method: 'PUT',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json'
      },
      body: JSON.stringify({ isAvailable: false })
    });

    expect(response.status).toBe(200);
    expect(mockState.event_signups).toHaveLength(2);
    expect(mockState.event_signups.every(signup => signup.isAvailable === false)).toBe(true);
    expect(mockState.event_signups.every(signup => signup.assignedPositionId === null)).toBe(true);
    expect(mockState.event_signups.find(signup => signup._id === 'signup-legacy').eventId).toBe(calendarId);
  });

  test('POST /api/events/:id/assignment-candidates creates a member and household', async () => {
    const { createApp } = await import('../src/api.js');
    const app = createApp();

    const createResponse = await app.request('/api/events', {
      method: 'POST',
      headers: {
        'x-api-key': 'test-generation-key',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        eventType: 'service-a',
        serviceDate: '2026-06-07',
        serviceTime: '08:30'
      })
    });

    const created = await createResponse.json();
    const eventId = created.id;

    const response = await app.request(`/api/events/${eventId}/assignment-candidates`, {
      method: 'POST',
      headers: {
        'x-api-key': 'test-generation-key',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        fullName: 'New Usher',
        gender: 'female'
      })
    });

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.candidate.firstName).toBe('New');
    expect(body.candidate.lastName).toBe('Usher');
    expect(body.candidate.tags).toContain('usher');
    expect(body.candidate.gender).toBe('male');
    expect(body.candidate.householdId).toBeTruthy();
    expect(mockState.households).toHaveLength(1);
    expect(mockState.members.some(member => member.firstName === 'New' && member.lastName === 'Usher')).toBe(true);
  });

  test('GET /api/events/:id/assignments only returns candidates matching requiredGender', async () => {
    const { createApp } = await import('../src/api.js');
    const app = createApp();

    const createResponse = await app.request('/api/events', {
      method: 'POST',
      headers: {
        'x-api-key': 'test-generation-key',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        eventType: 'service-a',
        serviceDate: '2026-06-07',
        serviceTime: '08:30'
      })
    });

    const created = await createResponse.json();
    const response = await app.request(`/api/events/${created.id}/assignments`, {
      headers: { 'x-api-key': 'test-generation-key' }
    });

    expect(response.status).toBe(200);
    const body = await response.json();
    const candidateIds = (body.assignmentCandidates || []).map(candidate => candidate._id);
    expect(candidateIds).toContain('member-1');
    expect(candidateIds).not.toContain('member-2');
    expect(body.requiredGender).toBe('male');
  });

  test('admin-tagged deacon can manage event assignments in event and date views', async () => {
    const { createApp } = await import('../src/api.js');
    const app = createApp();
    mockState.members.push({ _id: 'script-generator', tags: ['admin'] });

    const createResponse = await app.request('/api/events', {
      method: 'POST',
      headers: {
        'x-api-key': 'test-generation-key',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        eventType: 'service-a',
        serviceDate: '2026-06-07',
        serviceTime: '08:30'
      })
    });
    const created = await createResponse.json();
    mockState.event_signups.push({
      _id: 'signup-unavailable-member',
      calendarId: created.id,
      memberId: 'member-1',
      isAvailable: false,
      unavailableAt: '2026-06-07T08:00:00.000Z',
      assignedPositionId: null
    });
    mockState.event_signups.push({
      _id: 'signup-no-response',
      calendarId: created.id,
      memberId: 'member-2',
      isAvailable: false,
      assignedPositionId: null
    });
    const definitionId = mockState.event_calendar.find(event => event._id === created.id).eventId;
    mockState.event_signups.push(
      {
        _id: 'signup-another-date', calendarId: 'another-date', eventId: definitionId,
        memberId: 'member-2', isAvailable: false, unavailableAt: '2026-06-14T08:00:00.000Z'
      },
      {
        _id: 'signup-legacy', eventId: created.id, memberId: 'member-1',
        isAvailable: false, unavailableAt: '2026-06-07T08:00:00.000Z'
      }
    );

    const eventAssignmentsResponse = await app.request(`/api/events/${created.id}/assignments`, {
      headers: { 'x-api-key': 'test-generation-key' }
    });
    expect(eventAssignmentsResponse.status).toBe(200);
    const eventAssignments = await eventAssignmentsResponse.json();
    expect(eventAssignments.canManageAssignments).toBe(true);
    expect(eventAssignments.unavailableMembers).toEqual([
      { _id: 'member-1', firstName: 'Ada', lastName: 'One' }
    ]);

    const dateAssignmentsResponse = await app.request('/api/event-assignments?serviceDate=2026-06-07', {
      headers: { 'x-api-key': 'test-generation-key' }
    });
    expect(dateAssignmentsResponse.status).toBe(200);
    const dateAssignments = await dateAssignmentsResponse.json();
    expect(dateAssignments[0].canManageAssignments).toBe(true);
    expect(dateAssignments[0].event.status).toEqual(dateAssignments[0].status);
    expect(dateAssignments[0].event.status.totalPositions).toBeGreaterThan(0);
    expect(dateAssignments[0].unavailableMembers).toEqual([
      { _id: 'member-1', firstName: 'Ada', lastName: 'One' }
    ]);

    const saveResponse = await app.request(`/api/events/${created.id}/assignments`, {
      method: 'PUT',
      headers: {
        'x-api-key': 'test-generation-key',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ assignments: [{ positionId: 'P2', memberId: 'member-1' }] })
    });
    expect(saveResponse.status).toBe(200);

    const clearResponse = await app.request(`/api/events/${created.id}/assignments`, {
      method: 'PUT',
      headers: {
        'x-api-key': 'test-generation-key',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ assignments: [{ positionId: 'P2', memberId: null }] })
    });
    expect(clearResponse.status).toBe(200);
    const cleared = await clearResponse.json();
    expect(cleared.event.positions.find(p => p.positionId === 'P2').assignedMember).toBeNull();

    const afterClear = await (await app.request('/api/event-assignments?serviceDate=2026-06-07', {
      headers: { 'x-api-key': 'test-generation-key' }
    })).json();
    expect(afterClear[0].positions.find(p => p.positionId === 'P2').assignedMember).toBeNull();
    expect(afterClear[0].status.filledCount).toBe(0);

    // Duplicate signups holding the same position must all be released by one clear.
    for (const memberId of ['member-1', 'member-1b']) {
      mockState.event_signups.push({
        _id: `dup-${memberId}`, calendarId: created.id, memberId, isAvailable: true, assignedPositionId: 'P2'
      });
    }
    const dupClear = await app.request(`/api/events/${created.id}/assignments`, {
      method: 'PUT',
      headers: { 'x-api-key': 'test-generation-key', 'Content-Type': 'application/json' },
      body: JSON.stringify({ assignments: [{ positionId: 'P2', memberId: null }] })
    });
    expect((await dupClear.json()).event.positions.find(p => p.positionId === 'P2').assignedMember).toBeNull();
  });

  test('resolveCancelGroup groups shared dependents under the owner type scheduled that day', async () => {
    const { resolveCancelGroup } = await import('../src/api/events.js');
    const shared = [{ eventType: 'ls-setup', offsetMinutes: -60, uniquePer: 'day' }];
    const map = {
      'ls-full': { eventType: 'ls-full', title: 'Full', isSchedulable: true, scheduleDependencies: shared },
      'ls-standard': { eventType: 'ls-standard', title: 'Standard', isSchedulable: true, scheduleDependencies: shared },
      'ls-setup': { eventType: 'ls-setup', title: 'Setup', isSchedulable: false, scheduleDependencies: [] }
    };

    expect(resolveCancelGroup('ls-setup', map, ['ls-standard', 'ls-setup']).key).toBe('ls-standard');
    expect(resolveCancelGroup('ls-standard', map, ['ls-standard', 'ls-setup']).key).toBe('ls-standard');
    expect(resolveCancelGroup('ls-setup', map, ['ls-full', 'ls-setup']).key).toBe('ls-full');
  });

  test('PUT /api/events/:id/cancel marks event cancelled and excludes it from upcoming member assignments', async () => {
    const { createApp } = await import('../src/api.js');
    const app = createApp();
    const futureDate = new Date(Date.now() + 86400000).toISOString().slice(0, 10);

    mockState.event_calendar.push(
      {
        _id: 'calendar-active',
        eventId: 'definition-active',
        eventType: 'service-a',
        serviceDate: futureDate,
        serviceTime: '08:30',
        neededCount: 2,
        criticalPositionIds: ['P1']
      },
      {
        _id: 'calendar-cancelled',
        eventId: 'definition-cancelled',
        eventType: 'service-a',
        serviceDate: futureDate,
        serviceTime: '10:30',
        neededCount: 2,
        criticalPositionIds: ['P1']
      }
    );
    mockState.event_signups.push({
      _id: 'signup-cancelled',
      calendarId: 'calendar-cancelled',
      memberId: 'script-generator',
      isAvailable: true,
      assignedPositionId: null
    });

    const deniedResponse = await app.request('/api/events/calendar-cancelled/cancel', {
      method: 'PUT',
      headers: { 'x-api-key': 'test-generation-key' }
    });
    expect(deniedResponse.status).toBe(403);

    mockState.members.push({ _id: 'script-generator', tags: ['admin'] });
    const cancelResponse = await app.request('/api/events/calendar-cancelled/cancel', {
      method: 'PUT',
      headers: { 'x-api-key': 'test-generation-key' }
    });

    expect(cancelResponse.status).toBe(200);
    const cancelBody = await cancelResponse.json();
    expect(cancelBody.event.isCancelled).toBe(true);
    expect(cancelBody.event.cancelledAt).toBeTruthy();
    expect(cancelBody.event.cancelledBy).toBe('script-generator');

    const repeatResponse = await app.request('/api/events/calendar-cancelled/cancel', {
      method: 'PUT',
      headers: { 'x-api-key': 'test-generation-key' }
    });
    expect(repeatResponse.status).toBe(200);
    expect((await repeatResponse.json()).event.cancelledAt).toBe(cancelBody.event.cancelledAt);

    const missingResponse = await app.request('/api/events/does-not-exist/cancel', {
      method: 'PUT',
      headers: { 'x-api-key': 'test-generation-key' }
    });
    expect(missingResponse.status).toBe(404);

    safeCollectionFind.mockClear();
    safeCollectionCount.mockClear();
    const assignmentsResponse = await app.request('/api/member/assignments', {
      headers: { 'x-api-key': 'test-generation-key' }
    });

    expect(assignmentsResponse.status).toBe(200);
    const assignments = await assignmentsResponse.json();
    expect(assignments.map(assignment => assignment.event._id)).toEqual(['calendar-active']);
    expect(safeCollectionCount).not.toHaveBeenCalled();
    expect(safeCollectionFind.mock.calls.filter(([collectionName]) => collectionName === 'event_signups'))
      .toEqual(expect.arrayContaining([
        ['event_signups', { calendarId: { $in: ['calendar-active'] } }, { throwOnError: true }]
      ]));
  });

  test('member assignments count assigned signups with one indexed read', async () => {
    const { createApp } = await import('../src/api.js');
    const app = createApp();
    for (let i = 0; i < 6; i++) {
      mockState.event_calendar.push({
        _id: `calendar-${i}`, eventType: 'service-a', serviceDate: '2999-01-01',
        neededCount: 2, criticalPositionIds: ['P1']
      });
    }
    mockState.event_signups.push(
      { _id: 'assigned', calendarId: 'calendar-0', memberId: 'script-generator', assignedPositionId: 'P1' },
      { _id: 'unassigned', calendarId: 'calendar-0', memberId: 'member-1', assignedPositionId: null },
      { _id: 'missing-position', calendarId: 'calendar-0', memberId: 'member-2' },
      { _id: 'other', calendarId: 'calendar-1', memberId: 'member-1', assignedPositionId: 'P2' }
    );
    safeCollectionFind.mockClear();
    const response = await app.request('/api/member/assignments', {
      headers: { 'x-api-key': 'test-generation-key' }
    });
    expect(response.status).toBe(200);
    const result = await response.json();
    expect(result).toHaveLength(6);
    expect(result[0].signup._id).toBe('assigned');
    expect(result[0].event.status).toMatchObject({
      color: 'yellow', filledCount: 1, criticalFilledCount: 1, openCount: 1
    });
    expect(result[0].event.assignedPositionIds).toEqual(['P1']);
    expect(result[1].event.status).toMatchObject({
      color: 'red', filledCount: 1, criticalFilledCount: 0
    });
    expect(result[1].event.assignedPositionIds).toEqual(['P2']);
    expect(result[2].event.assignedPositionIds).toEqual([]);
    expect(result[2].event.status.filledCount).toBe(0);
    expect(safeCollectionFind.mock.calls.filter(
      ([collectionName]) => collectionName === 'event_signups'
    )).toHaveLength(1);
  });

  test('Lord’s Supper coverage status agrees across event and signup views', async () => {
    const { createApp } = await import('../src/api.js');
    const app = createApp();
    const eventType = 'lords-supper-full';
    const ids = [
      '1-FFL', '2-FL-A', '2-FL-B', '3-FCL-A', '3-FCL-B',
      '4-FC-A', '4-FC-B', '5-FCR-A', '5-FCR-B', '6-FR-A', '6-FR-B',
      '7-FFR', '8-BFL', '9-BL', '10-SABL', '11-BCL', '12-BC',
      '13-BCR', '14-SABR', '15-BR', '16-BFR'
    ];
    const positions = ids.map((positionId, index) => ({
      positionId, label: positionId, priority: index + 1, isCritical: true
    }));
    mockState.event_types.push({
      _id: 'type-full', eventType, title: 'Full service', allowedRoles: ['deacon'],
      assignmentRoles: ['deacon'],
      defaultPositions: positions.filter(position => position.positionId !== '8-BFL'),
      isActive: true
    });
    mockState.events.push({ _id: 'definition-full', eventType, positions });
    mockState.event_calendar.push({
      _id: 'calendar-full', eventId: 'definition-full', eventType,
      serviceDate: '2999-01-01', serviceTime: '08:30',
      neededCount: ids.length, criticalPositionIds: ids
    });
    const assigned = [
      '1-FFL', '2-FL-A', '3-FCL-A', '4-FC-A', '5-FCR-A', '6-FR-A',
      '7-FFR', '9-BL', '11-BCL', '12-BC', '13-BCR', '15-BR'
    ];
    mockState.event_signups.push(...assigned.map((positionId, index) => ({
      _id: `signup-${index}`, calendarId: 'calendar-full', eventId: 'definition-full',
      memberId: index === 0 ? 'member-1' : `member-${index + 2}`,
      isAvailable: true, assignedPositionId: positionId
    })));
    mockState.event_signups.push({
      _id: 'stale-unavailable', calendarId: 'calendar-full', eventId: 'definition-full',
      memberId: 'unavailable-member', isAvailable: false, assignedPositionId: '12-BC'
    });
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'actsix-e2e-secret';
    const token = jwt.sign(
      { id: 'member-1', email: 'ada@example.com', role: 'deacon', aud: 'actsix-server' },
      process.env.JWT_SECRET
    );
    const headers = { authorization: `Bearer ${token}` };

    async function expectStatus(color) {
      const eventResponse = await app.request(`/api/events?eventType=${eventType}`, { headers });
      const signupResponse = await app.request('/api/member/assignments', { headers });
      const assignmentResponse = await app.request('/api/event-assignments?serviceDate=2999-01-01', { headers });
      expect(eventResponse.status).toBe(200);
      expect(signupResponse.status).toBe(200);
      expect(assignmentResponse.status).toBe(200);
      expect((await eventResponse.json()).events[0].status.color).toBe(color);
      expect((await signupResponse.json())[0].event.status.color).toBe(color);
      expect((await assignmentResponse.json())[0].status.color).toBe(color);
    }

    await expectStatus('yellow');
    const backSignup = mockState.event_signups.find(signup => signup.assignedPositionId === '12-BC');
    backSignup.assignedPositionId = null;
    await expectStatus('red');
    backSignup.assignedPositionId = '12-BC';
    const assignedIds = new Set(assigned);
    mockState.event_signups.push(...ids.filter(id => !assignedIds.has(id)).map((positionId, index) => ({
      _id: `signup-remaining-${index}`, calendarId: 'calendar-full', eventId: 'definition-full',
      memberId: `remaining-member-${index}`, isAvailable: true, assignedPositionId: positionId
    })));
    await expectStatus('green');
  });

  test('member assignments reports signup read errors instead of empty status', async () => {
    const { createApp } = await import('../src/api.js');
    mockState.event_calendar.push({
      _id: 'calendar-error', eventType: 'service-a', serviceDate: '2999-01-01'
    });
    const originalFind = safeCollectionFind.getMockImplementation();
    safeCollectionFind.mockImplementation(async (collection, query, options) => {
      if (collection === 'event_signups'
        && Array.isArray(query.calendarId?.$in)
        && query.calendarId.$in.includes('calendar-error')) {
        throw new Error('signup read failed');
      }
      return originalFind(collection, query, options);
    });
    try {
      const response = await createApp().request('/api/member/assignments', {
        headers: { 'x-api-key': 'test-generation-key' }
      });
      expect(response.status).toBe(500);
    } finally {
      safeCollectionFind.mockImplementation(originalFind);
    }
  });

  test('PUT /api/events/:id/assignments keeps member on explicitly selected position', async () => {
    const { createApp } = await import('../src/api.js');
    const app = createApp();

    const createResponse = await app.request('/api/events', {
      method: 'POST',
      headers: {
        'x-api-key': 'test-generation-key',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        eventType: 'service-a',
        serviceDate: '2026-06-07',
        serviceTime: '08:30'
      })
    });

    const created = await createResponse.json();
    const eventId = created.id;

    const assignResponse = await app.request(`/api/events/${eventId}/assignments`, {
      method: 'PUT',
      headers: {
        'x-api-key': 'test-generation-key',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        assignments: [
          {
            positionId: 'P2',
            memberId: 'member-1'
          }
        ]
      })
    });

    expect(assignResponse.status).toBe(200);
    const body = await assignResponse.json();
    const p2 = (body.event.positions || []).find(position => position.positionId === 'P2');
    const p1 = (body.event.positions || []).find(position => position.positionId === 'P1');

    expect(p2?.assignedMember?._id).toBe('member-1');
    expect(p1?.assignedMember?._id).not.toBe('member-1');
  });

  test('PUT /api/events/:id/assignments clear keeps position open after reload', async () => {
    const { createApp } = await import('../src/api.js');
    const app = createApp();

    const createResponse = await app.request('/api/events', {
      method: 'POST',
      headers: {
        'x-api-key': 'test-generation-key',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        eventType: 'service-a',
        serviceDate: '2026-06-07',
        serviceTime: '08:30'
      })
    });

    const created = await createResponse.json();
    const eventId = created.id;

    await app.request(`/api/events/${eventId}/assignments`, {
      method: 'PUT',
      headers: {
        'x-api-key': 'test-generation-key',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        assignments: [
          {
            positionId: 'P2',
            memberId: 'member-1'
          }
        ]
      })
    });

    const clearResponse = await app.request(`/api/events/${eventId}/assignments`, {
      method: 'PUT',
      headers: {
        'x-api-key': 'test-generation-key',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        assignments: [
          {
            positionId: 'P2',
            memberId: null
          }
        ]
      })
    });
    expect(clearResponse.status).toBe(200);

    const reloadResponse = await app.request(`/api/events/${eventId}/assignments`, {
      headers: { 'x-api-key': 'test-generation-key' }
    });
    expect(reloadResponse.status).toBe(200);

    const body = await reloadResponse.json();
    const p2 = (body.event.positions || []).find(position => position.positionId === 'P2');
    expect(p2?.assignedMember).toBeNull();
    expect((body.event.positions || []).some(position => position.assignedMember?._id === 'member-1')).toBe(false);
  });
});

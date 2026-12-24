import { afterEach, describe, expect, test, vi } from 'vitest';

const eventTypeCollection = vi.hoisted(() => ({
  findOne: vi.fn(),
  updateOne: vi.fn()
}));
const eventCalendarCollection = vi.hoisted(() => ({ find: vi.fn() }));
const signupCollection = vi.hoisted(() => ({
  find: vi.fn(),
  updateOne: vi.fn()
}));

vi.mock('../src/util/sengoClient.js', () => ({
  db: {
    collection: vi.fn(name => ({
      'event_types': eventTypeCollection,
      'event_calendar': eventCalendarCollection,
      'event_signups': signupCollection
    })[name])
  }
}));

describe('ballot collection event type seed', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
  });

  test.each([
    ['inserted', { matchedCount: 0, upsertedCount: 1, upsertedId: 'new-id' }],
    ['updated', { matchedCount: 1, upsertedCount: 0, upsertedId: null }]
  ])('%s creates the same ballot collection configuration', async (action, writeResult) => {
    eventTypeCollection.findOne.mockReset();
    eventTypeCollection.updateOne.mockReset().mockResolvedValue(writeResult);
    eventCalendarCollection.find.mockReturnValue({ toArray: vi.fn().mockResolvedValue([]) });
    vi.spyOn(process, 'argv', 'get').mockReturnValue(['node', 'seed-event-types.js', '--only=ballot-collection']);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});

    await import('../scripts/seed-event-types.js');
    await vi.waitFor(() => expect(log).toHaveBeenCalled());

    expect(eventTypeCollection.updateOne).toHaveBeenCalledWith(
      { eventType: 'ballot-collection' },
      expect.objectContaining({
        $set: expect.any(Object),
        $setOnInsert: { createdAt: expect.any(String) }
      }),
      { upsert: true }
    );
    const doc = eventTypeCollection.updateOne.mock.calls[0][1].$set;
    expect(doc).toMatchObject({
      eventType: 'ballot-collection',
      title: 'Ballot Collection',
      allowedRoles: ['deacon', 'staff', 'elder', 'usher', 'admin'],
      assignmentRoles: ['deacon', 'staff'],
      assigneeRoles: ['deacon', 'elder', 'usher'],
      quickAddAssigneeRole: 'usher',
      requiredGender: null,
      isSchedulable: true,
      isActive: true,
      scheduleDependencies: []
    });
    expect(doc.defaultPositions).toHaveLength(10);
    expect(doc.defaultPositions).toEqual(Array.from({ length: 10 }, (_, index) => ({
      positionId: `BALLOT${index + 1}`,
      label: `Ballot Collector ${index + 1}`,
      note: null,
      priority: index + 1,
      isCritical: true,
      allowSelfSignup: true
    })));
    const result = JSON.parse(log.mock.calls[0][0]);
    expect(result.results[0]).toMatchObject({
      eventType: 'ballot-collection',
      action,
      positionCount: 10
    });
  });

  test.each([
    ['lords-supper-standard', [
      '4-FC', '3-FCL', '5-FCR', '2-FL', '6-FR', '1-FFL', '7-FFR',
      '10-SABL', '14-SABR', '12-BC', '11-BCL', '13-BCR', '9-BL', '15-BR',
      '8-BFL', '16-BFR'
    ]],
    ['lords-supper-full', [
      '4-FC-A', '3-FCL-A', '5-FCR-A', '2-FL-A', '6-FR-A', '1-FFL', '7-FFR',
      '10-SABL', '14-SABR', '12-BC', '11-BCL', '13-BCR', '9-BL', '15-BR',
      '4-FC-B', '3-FCL-B', '5-FCR-B', '2-FL-B', '6-FR-B', '8-BFL', '16-BFR'
    ]]
  ])('seeds %s priorities in requested signup order', async (eventType, expectedPositionIds) => {
    eventTypeCollection.findOne.mockReset();
    eventTypeCollection.updateOne.mockReset().mockResolvedValue({
      matchedCount: 1,
      upsertedCount: 0,
      upsertedId: null
    });
    eventCalendarCollection.find.mockReturnValue({ toArray: vi.fn().mockResolvedValue([]) });
    vi.spyOn(process, 'argv', 'get').mockReturnValue(['node', 'seed-event-types.js', `--only=${eventType}`]);
    vi.spyOn(console, 'log').mockImplementation(() => {});

    await import('../scripts/seed-event-types.js');
    await vi.waitFor(() => expect(eventTypeCollection.updateOne).toHaveBeenCalled());

    const seededPositions = eventTypeCollection.updateOne.mock.calls[0][1].$set.defaultPositions;
    expect(seededPositions.map(position => position.positionId)).toEqual(expectedPositionIds);
    expect(seededPositions.map(position => position.priority)).toEqual(
      Array.from({ length: expectedPositionIds.length }, (_, index) => index + 1)
    );
    const result = JSON.parse(console.log.mock.calls[0][0]);
    expect(result.results[0]).toMatchObject({ eventType, action: 'updated' });
  });

  test.each(['lords-supper-setup', 'lords-supper-leadership', 'lords-supper-cleanup'])(
    'restricts %s visibility when updating existing event types',
    async eventType => {
      eventTypeCollection.updateOne.mockReset().mockResolvedValue({ matchedCount: 1, upsertedCount: 0 });
      eventCalendarCollection.find.mockReturnValue({ toArray: vi.fn().mockResolvedValue([]) });
      vi.spyOn(process, 'argv', 'get').mockReturnValue(['node', 'seed-event-types.js', `--only=${eventType}`]);
      const log = vi.spyOn(console, 'log').mockImplementation(() => {});

      await import('../scripts/seed-event-types.js');
      await vi.waitFor(() => expect(log).toHaveBeenCalled());

      expect(eventTypeCollection.updateOne.mock.calls[0][1].$set).toMatchObject({
        eventType,
        allowedRoles: ['deacon', 'admin']
      });
      expect(eventTypeCollection.updateOne.mock.calls[0][1].$set).not.toHaveProperty('requiredViewerTag');
    }
  );

  test('reorders upcoming signups by signup time using updated position priorities', async () => {
    eventTypeCollection.updateOne.mockReset().mockResolvedValue({
      matchedCount: 1,
      upsertedCount: 0,
      upsertedId: null
    });
    eventCalendarCollection.find.mockReturnValue({
      toArray: vi.fn().mockResolvedValue([
        { _id: 'calendar-current', eventType: 'lords-supper-full', serviceDate: '2999-01-01' },
        { _id: 'calendar-cancelled', eventType: 'lords-supper-full', serviceDate: '2999-01-01', isCancelled: true }
      ])
    });
    signupCollection.find
      .mockReturnValueOnce({
        toArray: vi.fn().mockResolvedValue([
          {
            _id: 'signup-oldest', calendarId: 'calendar-current', memberId: 'member-oldest',
            isAvailable: true, createdAt: '2026-01-02T08:00:00.000Z',
            positionId: '2-FL-A', assignedPositionId: '16-BFR'
          },
          {
            _id: 'signup-second', calendarId: 'calendar-current', memberId: 'member-second',
            isAvailable: true, createdAt: '2026-01-03T08:00:00.000Z',
            assignedPositionId: '4-FC-A'
          },
          {
            _id: 'signup-opt-out', calendarId: 'calendar-current', memberId: 'member-opt-out',
            isAvailable: true, assignmentOptOut: true, assignedPositionId: '7-FFR'
          },
          {
            _id: 'signup-unavailable', calendarId: 'calendar-current', memberId: 'member-unavailable',
            isAvailable: false, assignedPositionId: null
          }
        ])
      })
      .mockReturnValueOnce({
        toArray: vi.fn().mockResolvedValue([
          {
            _id: 'signup-legacy', eventId: 'calendar-current', memberId: 'member-legacy',
            isAvailable: true, createdAt: '2026-01-01T08:00:00.000Z', assignedPositionId: '8-BFL'
          }
        ])
      });
    signupCollection.updateOne.mockReset().mockResolvedValue({ matchedCount: 1 });
    vi.spyOn(process, 'argv', 'get').mockReturnValue(['node', 'seed-event-types.js', '--only=lords-supper-full']);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});

    await import('../scripts/seed-event-types.js');
    await vi.waitFor(() => expect(log).toHaveBeenCalled());

    expect(eventCalendarCollection.find).toHaveBeenCalledWith({
      eventType: { $in: ['lords-supper-full'] },
      serviceDate: { $gte: expect.any(String) }
    });
    expect(signupCollection.updateOne.mock.calls.map(([filter, update]) => [
      filter._id,
      update.$set.assignedPositionId
    ])).toEqual([
      ['signup-legacy', '4-FC-A'],
      ['signup-oldest', '3-FCL-A'],
      ['signup-second', '5-FCR-A']
    ]);
    expect(JSON.parse(log.mock.calls[0][0]).results[0]).toMatchObject({
      eventType: 'lords-supper-full',
      reassignedSignupCount: 3
    });
  });

  test('dry run previews signup reassignment without writing', async () => {
    eventTypeCollection.findOne.mockReset().mockResolvedValue({ _id: 'existing-type' });
    eventTypeCollection.updateOne.mockReset();
    eventCalendarCollection.find.mockReturnValue({
      toArray: vi.fn().mockResolvedValue([
        { _id: 'calendar-current', eventType: 'lords-supper-full', serviceDate: '2999-01-01' }
      ])
    });
    signupCollection.find
      .mockReset()
      .mockReturnValueOnce({
        toArray: vi.fn().mockResolvedValue([{
          _id: 'signup-current', calendarId: 'calendar-current', memberId: 'member-current',
          isAvailable: true, createdAt: '2026-01-01T08:00:00.000Z', assignedPositionId: '16-BFR'
        }])
      })
      .mockReturnValueOnce({ toArray: vi.fn().mockResolvedValue([]) });
    signupCollection.updateOne.mockReset();
    vi.spyOn(process, 'argv', 'get').mockReturnValue([
      'node', 'seed-event-types.js', '--only=lords-supper-full', '--dry-run'
    ]);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});

    await import('../scripts/seed-event-types.js');
    await vi.waitFor(() => expect(log).toHaveBeenCalled());

    expect(eventTypeCollection.updateOne).not.toHaveBeenCalled();
    expect(signupCollection.updateOne).not.toHaveBeenCalled();
    expect(JSON.parse(log.mock.calls[0][0]).results[0]).toMatchObject({
      eventType: 'lords-supper-full',
      action: 'would-update',
      wouldReassignSignupCount: 1
    });
  });
});

import { beforeEach, expect, test, vi } from 'vitest';

const { find } = vi.hoisted(() => ({ find: vi.fn() }));
vi.mock('../src/util/sengoClient.js', () => ({
  db: { collection: () => ({ find }) }
}));
vi.mock('../src/util/logger.js', () => ({
  getLogger: () => ({ error: vi.fn() })
}));

beforeEach(() => {
  find.mockReset();
});

test('strict collection reads propagate database failures', async () => {
  const { safeCollectionFind } = await import('../src/util/helpers.js');
  const error = new Error('read failed');
  find.mockReturnValue({ toArray: vi.fn().mockRejectedValue(error) });

  await expect(safeCollectionFind('event_signups', {}, { throwOnError: true })).rejects.toBe(error);
  await expect(safeCollectionFind('event_signups')).resolves.toEqual([]);
});

test('collection reads forward Sengo options without helper options', async () => {
  const { safeCollectionFind } = await import('../src/util/helpers.js');
  find.mockReturnValue({ toArray: vi.fn().mockResolvedValue([{ _id: 'row' }]) });

  await expect(safeCollectionFind(
    'event_calendar',
    { eventType: 'service' },
    { sort: { serviceDate: 1 }, limit: 5, throwOnError: true }
  )).resolves.toEqual([{ _id: 'row' }]);

  expect(find).toHaveBeenCalledWith(
    { eventType: 'service' },
    { sort: { serviceDate: 1 }, limit: 5 }
  );
});

import { expect, test, vi } from 'vitest';

const { find } = vi.hoisted(() => ({ find: vi.fn() }));
vi.mock('../src/util/sengoClient.js', () => ({
  db: { collection: () => ({ find }) }
}));
vi.mock('../src/util/logger.js', () => ({
  getLogger: () => ({ error: vi.fn() })
}));

test('strict collection reads propagate database failures', async () => {
  const { safeCollectionFind } = await import('../src/util/helpers.js');
  const error = new Error('read failed');
  find.mockReturnValue({ toArray: vi.fn().mockRejectedValue(error) });

  await expect(safeCollectionFind('event_signups', {}, { throwOnError: true })).rejects.toBe(error);
  await expect(safeCollectionFind('event_signups')).resolves.toEqual([]);
});

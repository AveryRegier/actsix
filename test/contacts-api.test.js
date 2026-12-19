import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';

const safeCollectionFind = vi.hoisted(() => vi.fn());
const safeCollectionFindOne = vi.hoisted(() => vi.fn());
const safeCollectionInsert = vi.hoisted(() => vi.fn());
const safeCollectionUpdate = vi.hoisted(() => vi.fn());

vi.mock('../src/util/helpers.js', () => ({
  safeCollectionFind,
  safeCollectionFindOne,
  safeCollectionInsert,
  safeCollectionUpdate,
  getCache: vi.fn(),
  setCache: vi.fn(),
  deleteCache: vi.fn()
}));

import registerContactRoutes from '../src/api/contacts.js';

function createApp(memberId = 'recorder') {
  const app = new Hono();
  app.use('*', async (c, next) => {
    c.req.memberId = memberId;
    c.req.role = 'deacon';
    await next();
  });
  registerContactRoutes(app);
  return app;
}

describe('note contacts', () => {
  beforeEach(() => {
    safeCollectionFind.mockReset();
    safeCollectionFindOne.mockReset();
    safeCollectionInsert.mockReset();
    safeCollectionUpdate.mockReset();
    safeCollectionFind.mockResolvedValue([]);
    safeCollectionInsert.mockResolvedValue({ insertedId: 'contact' });
    safeCollectionUpdate.mockResolvedValue({ matchedCount: 1 });
  });

  it('records household notes without contacted members and uses current user as recorder', async () => {
    const response = await createApp().request('https://app.example.test/api/contacts', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        householdId: 'household',
        memberId: [],
        deaconId: ['someone-else'],
        contactType: 'note',
        summary: 'Family moved to a new neighborhood',
        contactDate: '2026-12-19'
      })
    });

    expect(response.status).toBe(200);
    expect(safeCollectionInsert).toHaveBeenCalledWith('contacts', expect.objectContaining({
      householdId: 'household',
      memberId: [],
      deaconId: ['recorder'],
      contactType: 'note'
    }));
  });

  it('keeps member and contacted-by requirements for non-note contacts', async () => {
    const response = await createApp().request('https://app.example.test/api/contacts', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        householdId: 'household',
        memberId: [],
        deaconId: ['recorder'],
        contactType: 'phone',
        summary: 'Called family',
        contactDate: '2026-12-19'
      })
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      message: expect.stringContaining('memberId')
    });
    expect(safeCollectionInsert).not.toHaveBeenCalled();
  });

  it('returns household notes in contact history without member records', async () => {
    safeCollectionFind.mockImplementation(async (collectionName) => {
      if (collectionName === 'members') {
        return [];
      }
      if (collectionName === 'households') {
        return [{ _id: 'household' }];
      }
      if (collectionName === 'contacts') {
        return [{
          _id: 'note-contact',
          householdId: 'household',
          memberId: [],
          deaconId: ['recorder'],
          contactType: 'note',
          summary: 'General knowledge',
          contactDate: '2026-12-19T12:00:00.000Z'
        }];
      }
      return [];
    });

    const response = await createApp().request(
      'https://app.example.test/api/households/household/contacts'
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.contacts).toHaveLength(1);
    expect(safeCollectionFind).toHaveBeenCalledWith('contacts', {
      $or: [
        { memberId: { $in: [] } },
        { householdId: 'household' }
      ]
    });
  });
});

import { createRequire } from 'node:module';
import { afterEach, expect, test, vi } from 'vitest';
import { S3BucketSimulator } from './harness/s3-bucket-simulator.js';

const require = createRequire(import.meta.url);
const { SengoClient } = require('sengo');
const sengoRequire = createRequire(require.resolve('sengo'));
const { S3Client } = sengoRequire('@aws-sdk/client-s3');

afterEach(() => vi.restoreAllMocks());

test('signup read indexes restrict unavailable and calendar lookups', async () => {
  const simulator = new S3BucketSimulator();
  vi.spyOn(S3Client.prototype, 'send').mockImplementation(command => simulator.handleCommand(command));
  const client = new SengoClient({ logger: { level: 'error' } });
  try {
    const signups = client.db('signup-index-test').collection('event_signups');
    for (const signup of [
      { _id: 'unavailable', calendarId: 'c1', eventId: 'definition', memberId: 'm1', isAvailable: false },
      { _id: 'available', calendarId: 'c1', eventId: 'definition', memberId: 'm2', isAvailable: true },
      { _id: 'other-date', calendarId: 'c2', eventId: 'definition', memberId: 'm3', isAvailable: false },
      { _id: 'legacy', eventId: 'c1', memberId: 'm4', isAvailable: false }
    ]) await signups.insertOne(signup);
    for (const keys of [
      { calendarId: 1 },
      { memberId: 1 },
      { calendarId: 1, isAvailable: 1, memberId: 1 },
      { eventId: 1, isAvailable: 1, memberId: 1 }
    ]) await signups.createIndex(keys);

    for (const [query, indexName, ids, documentsLoaded] of [
      [{ calendarId: 'c1', isAvailable: false }, 'calendarId_1_isAvailable_1_memberId_1', ['unavailable'], 1],
      [{ eventId: 'c1', isAvailable: false }, 'eventId_1_isAvailable_1_memberId_1', ['legacy'], 1],
      [{ calendarId: 'c1' }, 'calendarId_1', ['available', 'unavailable'], 2]
    ]) {
      const explain = await signups.find(query, { explain: 'executionStats' });
      expect(explain.queryPlanner.winningPlan).toMatchObject({ stage: 'INDEX_LOOKUP', indexName });
      expect(explain.executionStats.documentsLoaded).toBe(documentsLoaded);
      expect(explain.result.map(signup => signup._id).sort()).toEqual(ids);
    }

    await signups.updateOne({ _id: 'available' }, { $set: { isAvailable: false } });
    await signups.updateOne({ _id: 'unavailable' }, { $set: { isAvailable: true } });
    const updated = await signups.find(
      { calendarId: 'c1', isAvailable: false }, { explain: 'executionStats' }
    );
    expect(updated.executionStats.documentsLoaded).toBe(1);
    expect(updated.result.map(signup => signup._id)).toEqual(['available']);
  } finally {
    await client.close();
  }
});

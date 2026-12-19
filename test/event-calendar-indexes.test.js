import { createRequire } from 'node:module';
import { afterEach, expect, test, vi } from 'vitest';
import { S3BucketSimulator } from './harness/s3-bucket-simulator.js';

const require = createRequire(import.meta.url);
const { SengoClient } = require('sengo');
const sengoRequire = createRequire(require.resolve('sengo'));
const { S3Client } = sengoRequire('@aws-sdk/client-s3');

afterEach(() => vi.restoreAllMocks());

test('calendar nav query uses event type and service date index', async () => {
  const simulator = new S3BucketSimulator();
  vi.spyOn(S3Client.prototype, 'send').mockImplementation(command => simulator.handleCommand(command));
  const client = new SengoClient({ logger: { level: 'error' } });
  try {
    const calendar = client.db('calendar-index-test').collection('event_calendar');
    await calendar.insertOne({ _id: 'past', eventType: 'service', serviceDate: '2025-01-01' });
    await calendar.insertOne({ _id: 'future', eventType: 'service', serviceDate: '2027-01-01' });
    await calendar.insertOne({ _id: 'other', eventType: 'meeting', serviceDate: '2027-01-02' });
    await calendar.createIndex({ eventType: 1, serviceDate: 1 });

    const explained = await calendar.find({
      eventType: { $in: ['service'] },
      serviceDate: { $gt: '2026-01-01' }
    }, { explain: 'executionStats', limit: 1 });

    expect(explained.queryPlanner.winningPlan).toMatchObject({
      stage: 'INDEX_LOOKUP',
      indexName: 'eventType_1_serviceDate_1'
    });
    expect(explained.executionStats.documentsLoaded).toBe(1);
    expect(explained.result.map(event => event._id)).toEqual(['future']);
  } finally {
    await client.close();
  }
});

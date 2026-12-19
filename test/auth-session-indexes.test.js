import { createRequire } from 'node:module';
import { afterEach, expect, test, vi } from 'vitest';
import { S3BucketSimulator } from './harness/s3-bucket-simulator.js';
import { ensureAuthSessionIndexes } from '../src/auth/session-storage.js';

const require = createRequire(import.meta.url);
const { SengoClient } = require('sengo');
const sengoRequire = createRequire(require.resolve('sengo'));
const { S3Client } = sengoRequire('@aws-sdk/client-s3');

afterEach(() => vi.restoreAllMocks());

test('auth sessions use a unique indexed jti lookup', async () => {
    const simulator = new S3BucketSimulator();
    vi.spyOn(S3Client.prototype, 'send').mockImplementation(command => simulator.handleCommand(command));
    const client = new SengoClient({ logger: { level: 'error' } });
    try {
        const sessions = client.db('auth-session-index-test').collection('auth_sessions');
        await ensureAuthSessionIndexes(sessions);
        await ensureAuthSessionIndexes(sessions);

        const indexes = await sessions.listIndexes();
        expect(indexes).toContainEqual(expect.objectContaining({
            name: 'jti_1',
            key: { jti: 1 },
            unique: true
        }));

        await sessions.insertOne({ _id: 'session-a', jti: 'token-a', memberId: 'member' });
        await expect(sessions.insertOne({
            _id: 'session-b',
            jti: 'token-a',
            memberId: 'other-member'
        })).rejects.toThrow();

        const explained = await sessions.find({ jti: 'token-a' }, { explain: 'executionStats' });
        expect(explained.queryPlanner.winningPlan).toMatchObject({
            stage: 'INDEX_LOOKUP',
            indexName: 'jti_1'
        });
        expect(explained.executionStats.documentsLoaded).toBe(1);
    } finally {
        await client.close();
    }
});

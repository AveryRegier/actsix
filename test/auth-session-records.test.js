import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import jwt from 'jsonwebtoken';
import { S3BucketSimulator } from './harness/s3-bucket-simulator.js';
import { recordAuthSession } from '../src/auth/session-storage.js';

const require = createRequire(import.meta.url);
const { SengoClient } = require('sengo');
const sengoRequire = createRequire(require.resolve('sengo'));
const { S3Client } = sengoRequire('@aws-sdk/client-s3');

describe('auth session records', () => {
    let originalSecret;

    beforeEach(() => {
        originalSecret = process.env.JWT_SECRET;
        process.env.JWT_SECRET = 'test-secret';
    });

    afterEach(() => {
        vi.restoreAllMocks();
        if (originalSecret === undefined) delete process.env.JWT_SECRET;
        else process.env.JWT_SECRET = originalSecret;
    });

    it('records separate sessions for two logins by the same member', async () => {
        const simulator = new S3BucketSimulator();
        vi.spyOn(S3Client.prototype, 'send').mockImplementation(command => simulator.handleCommand(command));
        const client = new SengoClient({ logger: { level: 'error' } });
        const collection = client.db('auth-session-record-test').collection('auth_sessions');

        const firstToken = jwt.sign(
            { id: 'member', sessionVersion: 2 },
            process.env.JWT_SECRET,
            { expiresIn: '1h', jwtid: 'session-a' }
        );
        const secondToken = jwt.sign(
            { id: 'member', sessionVersion: 2 },
            process.env.JWT_SECRET,
            { expiresIn: '1h', jwtid: 'session-b' }
        );

        try {
            await recordAuthSession(firstToken, 'email', collection);
            await recordAuthSession(secondToken, 'email', collection);

            const records = await collection.find({ memberId: 'member' }).toArray();
            expect(records.map(record => record.jti).sort()).toEqual(['session-a', 'session-b']);
            expect(records.every(record => record.revokedAt === null)).toBe(true);
        } finally {
            await client.close();
        }
    });

    it('rejects malformed token claims before storage', async () => {
        await expect(recordAuthSession('not-a-token', 'email')).rejects.toThrow(
            'Cannot create session record from invalid token claims.'
        );
    });
});

import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { S3BucketSimulator } from './harness/s3-bucket-simulator.js';
import {
    allowEmailCodeRequest,
    allowEmailCodeVerification,
    claimRateLimit
} from '../src/auth/auth-rate-limit.js';

const require = createRequire(import.meta.url);
const { SengoClient } = require('sengo');
const sengoRequire = createRequire(require.resolve('sengo'));
const { S3Client } = sengoRequire('@aws-sdk/client-s3');

describe('authentication rate limits', () => {
    let originalSecret;

    beforeEach(() => {
        originalSecret = process.env.JWT_SECRET;
        process.env.JWT_SECRET = 'rate-limit-secret';
    });

    afterEach(() => {
        vi.restoreAllMocks();
        delete process.env.EMAIL_CODE_REQUEST_LIMIT;
        delete process.env.EMAIL_CODE_REQUEST_IP_LIMIT;
        delete process.env.EMAIL_CODE_VERIFY_LIMIT;
        delete process.env.EMAIL_CODE_VERIFY_IP_LIMIT;
        if (originalSecret === undefined) delete process.env.JWT_SECRET;
        else process.env.JWT_SECRET = originalSecret;
    });

    it('claims only the configured number of concurrent slots', async () => {
        const simulator = new S3BucketSimulator();
        vi.spyOn(S3Client.prototype, 'send').mockImplementation(command => simulator.handleCommand(command));
        const client = new SengoClient({ logger: { level: 'error' } });
        const collection = client.db('auth-rate-limit-test').collection('auth_rate_limits');
        const now = 1_800_000_000_000;

        try {
            const results = await Promise.all(Array.from(
                { length: 6 },
                () => claimRateLimit('request', 'member@example.test', 5, {
                    collection,
                    windowMs: 60_000,
                    now
                })
            ));
            expect(results.filter(result => result.allowed)).toHaveLength(5);
            expect(results.filter(result => !result.allowed)).toHaveLength(1);

            const stored = await collection.find({}).toArray();
            expect(stored).toHaveLength(5);
            expect(JSON.stringify(stored)).not.toContain('member@example.test');
            const indexes = await collection.listIndexes();
            const lookupIndex = indexes.find(
                index => index.name === 'scope_1_identifierHash_1_windowStart_1'
            );
            expect(lookupIndex).toMatchObject({
                key: { scope: 1, identifierHash: 1, windowStart: 1 }
            });
        } finally {
            await client.close();
        }
    });

    it('limits both email address and client identity for code requests', async () => {
        const simulator = new S3BucketSimulator();
        vi.spyOn(S3Client.prototype, 'send').mockImplementation(command => simulator.handleCommand(command));
        const client = new SengoClient({ logger: { level: 'error' } });
        const collection = client.db('auth-request-limit-test').collection('auth_rate_limits');
        process.env.EMAIL_CODE_REQUEST_LIMIT = '1';
        process.env.EMAIL_CODE_REQUEST_IP_LIMIT = '2';
        const options = { collection, windowMs: 60_000, now: 1_800_000_000_000 };

        try {
            await expect(allowEmailCodeRequest(
                'Member@Example.Test',
                '192.0.2.10',
                options
            )).resolves.toMatchObject({ allowed: true });
            await expect(allowEmailCodeRequest(
                'member@example.test',
                '192.0.2.11',
                options
            )).resolves.toMatchObject({ allowed: false });
            await expect(allowEmailCodeRequest(
                'other@example.test',
                '192.0.2.11',
                options
            )).resolves.toMatchObject({ allowed: true });
        } finally {
            await client.close();
        }
    });

    it('limits both email address and client identity for code verification', async () => {
        const simulator = new S3BucketSimulator();
        vi.spyOn(S3Client.prototype, 'send').mockImplementation(command => simulator.handleCommand(command));
        const client = new SengoClient({ logger: { level: 'error' } });
        const collection = client.db('auth-verify-limit-test').collection('auth_rate_limits');
        process.env.EMAIL_CODE_VERIFY_LIMIT = '1';
        process.env.EMAIL_CODE_VERIFY_IP_LIMIT = '2';
        const options = { collection, windowMs: 60_000, now: 1_800_000_000_000 };

        try {
            await expect(allowEmailCodeVerification(
                'Member@Example.Test',
                '192.0.2.10',
                options
            )).resolves.toMatchObject({ allowed: true });
            await expect(allowEmailCodeVerification(
                'member@example.test',
                '192.0.2.11',
                options
            )).resolves.toMatchObject({ allowed: false });
            await expect(allowEmailCodeVerification(
                'other@example.test',
                '192.0.2.11',
                options
            )).resolves.toMatchObject({ allowed: true });
        } finally {
            await client.close();
        }
    });
});

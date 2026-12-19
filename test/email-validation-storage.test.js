import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { S3BucketSimulator } from './harness/s3-bucket-simulator.js';
import {
    clearValidationCodesForMemberId,
    consumeValidationCode,
    ensureEmailValidationCodeIndexes,
    findValidationCodeRecord,
    storeValidationCode
} from '../src/auth/email-validation-storage.js';

const require = createRequire(import.meta.url);
const { SengoClient } = require('sengo');
const sengoRequire = createRequire(require.resolve('sengo'));
const { S3Client } = sengoRequire('@aws-sdk/client-s3');

describe('email validation code storage', () => {
    let originalSecret;

    beforeEach(() => {
        originalSecret = process.env.JWT_SECRET;
        process.env.JWT_SECRET = 'email-code-secret';
    });

    afterEach(() => {
        vi.restoreAllMocks();
        if (originalSecret === undefined) delete process.env.JWT_SECRET;
        else process.env.JWT_SECRET = originalSecret;
    });

    it('stores a keyed hash instead of the plaintext validation code', async () => {
        const simulator = new S3BucketSimulator();
        vi.spyOn(S3Client.prototype, 'send').mockImplementation(command => simulator.handleCommand(command));
        const client = new SengoClient({ logger: { level: 'error' } });
        const collection = client.db('email-code-hash-test').collection('email_validation_codes');
        const clearLegacy = vi.fn();

        try {
            await storeValidationCode(
                { _id: 'member-a' },
                '123456',
                Date.now() + 60_000,
                { collection, clearLegacy }
            );

            const records = await collection.find({}).toArray();
            expect(records).toHaveLength(1);
            expect(records[0]).not.toHaveProperty('code');
            expect(JSON.stringify(records[0])).not.toContain('123456');
            expect(records[0].codeHash).toMatch(/^[0-9a-f]{64}$/);
            expect(clearLegacy).toHaveBeenCalledWith('member-a');
            await expect(findValidationCodeRecord(
                'member-a',
                '123456',
                { collection }
            )).resolves.toMatchObject({ memberId: 'member-a' });
            await expect(findValidationCodeRecord(
                'member-b',
                '123456',
                { collection }
            )).resolves.toBeNull();
        } finally {
            await client.close();
        }
    });

    it('indexes lookup fields and clears all records for one member', async () => {
        const simulator = new S3BucketSimulator();
        vi.spyOn(S3Client.prototype, 'send').mockImplementation(command => simulator.handleCommand(command));
        const client = new SengoClient({ logger: { level: 'error' } });
        const collection = client.db('email-code-index-test').collection('email_validation_codes');

        try {
            await ensureEmailValidationCodeIndexes(collection);
            await storeValidationCode(
                { _id: 'member-a' },
                '123456',
                Date.now() + 60_000,
                { collection, clearLegacy: vi.fn() }
            );
            await storeValidationCode(
                { _id: 'member-a' },
                '654321',
                Date.now() + 60_000,
                { collection, clearLegacy: vi.fn() }
            );

            const indexes = await collection.listIndexes();
            const lookupIndex = indexes.find(index => index.name === 'memberId_1_codeHash_1_usedAt_1');
            expect(lookupIndex).toMatchObject({
                name: 'memberId_1_codeHash_1_usedAt_1',
                key: { memberId: 1, codeHash: 1, usedAt: 1 }
            });
            expect(lookupIndex.unique).not.toBe(true);
            expect(await clearValidationCodesForMemberId(
                'member-a',
                { collection, clearLegacy: vi.fn() }
            )).toBe(2);
            expect(await collection.find({ memberId: 'member-a' }).toArray()).toEqual([]);
        } finally {
            await client.close();
        }
    });

    it('atomically consumes unexpired codes once under concurrent verification', async () => {
        const simulator = new S3BucketSimulator();
        vi.spyOn(S3Client.prototype, 'send').mockImplementation(command => simulator.handleCommand(command));
        const client = new SengoClient({ logger: { level: 'error' } });
        const collection = client.db('email-code-consume-test').collection('email_validation_codes');
        const now = Date.now();

        try {
            await storeValidationCode(
                { _id: 'member-a' },
                '123456',
                now + 60_000,
                { collection, clearLegacy: vi.fn() }
            );

            const attempts = await Promise.all([
                consumeValidationCode('member-a', '123456', { collection, now }),
                consumeValidationCode('member-a', '123456', { collection, now })
            ]);
            expect(attempts.sort()).toEqual([false, true]);
            await expect(consumeValidationCode(
                'member-a',
                '123456',
                { collection, now }
            )).resolves.toBe(false);

            await storeValidationCode(
                { _id: 'member-a' },
                '654321',
                now - 1,
                { collection, clearLegacy: vi.fn() }
            );
            await expect(consumeValidationCode(
                'member-a',
                '654321',
                { collection, now }
            )).resolves.toBe(false);
        } finally {
            await client.close();
        }
    });
});

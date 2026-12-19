import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import jwt from 'jsonwebtoken';
import { S3BucketSimulator } from './harness/s3-bucket-simulator.js';
import {
    clearAuthSessionCache,
    recordAuthSession,
    revokeAllAuthSessions,
    revokeAuthSession,
    validateAuthSession
} from '../src/auth/session-storage.js';

vi.mock('../src/auth/auth-revocation-marker.js', () => ({
    bumpAuthRevocationMarker: vi.fn(),
    refreshAuthRevocationMarker: vi.fn(() => null)
}));

const require = createRequire(import.meta.url);
const { SengoClient } = require('sengo');
const sengoRequire = createRequire(require.resolve('sengo'));
const { S3Client } = sengoRequire('@aws-sdk/client-s3');

describe('auth session records', () => {
    let originalSecret;

    beforeEach(() => {
        originalSecret = process.env.JWT_SECRET;
        process.env.JWT_SECRET = 'test-secret';
        clearAuthSessionCache();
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

    it('reuses successful session validation from bounded local memory', async () => {
        const session = {
            jti: 'cached-session',
            memberId: 'member',
            sessionVersion: 0,
            revokedAt: null,
            expiresAt: 120_000
        };
        const member = {
            _id: 'member',
            sessionVersion: 0,
            tags: ['deacon']
        };
        const collection = {
            findOne: vi.fn(async () => session)
        };
        const findMember = vi.fn(async () => member);
        const decoded = {
            id: 'member',
            jti: 'cached-session',
            sessionVersion: 0
        };

        const first = await validateAuthSession(decoded, {
            collection,
            findMember,
            now: 1_000
        });
        const second = await validateAuthSession(decoded, {
            collection,
            findMember,
            now: 2_000
        });

        expect(second).toBe(first);
        expect(collection.findOne).toHaveBeenCalledOnce();
        expect(findMember).toHaveBeenCalledOnce();
    });

    it('keeps validation cached until the session expires', async () => {
        const collection = {
            findOne: vi.fn(async () => ({
                jti: 'expiring-cache-session',
                memberId: 'member',
                sessionVersion: 0,
                revokedAt: null,
                expiresAt: 120_000
            }))
        };
        const findMember = vi.fn(async () => ({
            _id: 'member',
            sessionVersion: 0,
            tags: ['deacon']
        }));
        const decoded = {
            id: 'member',
            jti: 'expiring-cache-session',
            sessionVersion: 0
        };

        await validateAuthSession(decoded, {
            collection,
            findMember,
            now: 1_000
        });
        await validateAuthSession(decoded, {
            collection,
            findMember,
            now: 2_000
        });
        await validateAuthSession(decoded, {
            collection,
            findMember,
            now: 7_000
        });
        await validateAuthSession(decoded, {
            collection,
            findMember,
            now: 120_000
        });

        expect(collection.findOne).toHaveBeenCalledTimes(2);
        expect(findMember).toHaveBeenCalledOnce();
    });

    it('evicts the least recently used validation when the cache is full', async () => {
        const originalMaxEntries = process.env.AUTH_SESSION_CACHE_MAX_ENTRIES;
        process.env.AUTH_SESSION_CACHE_MAX_ENTRIES = '2';
        const collection = {
            findOne: vi.fn(async ({ jti }) => ({
                jti,
                memberId: 'member',
                sessionVersion: 0,
                revokedAt: null,
                expiresAt: 120_000
            }))
        };
        const findMember = vi.fn(async () => ({
            _id: 'member',
            sessionVersion: 0,
            tags: ['deacon']
        }));
        const decoded = jti => ({ id: 'member', jti, sessionVersion: 0 });

        try {
            await validateAuthSession(decoded('session-a'), { collection, findMember, now: 1_000 });
            await validateAuthSession(decoded('session-b'), { collection, findMember, now: 1_000 });
            await validateAuthSession(decoded('session-c'), { collection, findMember, now: 1_000 });
            await validateAuthSession(decoded('session-a'), { collection, findMember, now: 2_000 });

            expect(collection.findOne).toHaveBeenCalledTimes(4);
        } finally {
            if (originalMaxEntries === undefined) {
                delete process.env.AUTH_SESSION_CACHE_MAX_ENTRIES;
            } else {
                process.env.AUTH_SESSION_CACHE_MAX_ENTRIES = originalMaxEntries;
            }
        }
    });

    it('rejects malformed or unknown session identifiers before member lookup', async () => {
        const simulator = new S3BucketSimulator();
        vi.spyOn(S3Client.prototype, 'send').mockImplementation(command => simulator.handleCommand(command));
        const client = new SengoClient({ logger: { level: 'error' } });
        const collection = client.db('auth-session-unknown-test').collection('auth_sessions');
        const findMember = vi.fn();

        try {
            expect(await validateAuthSession(
                { id: 'member', sessionVersion: 0 },
                { collection, findMember }
            )).toBeNull();
            expect(await validateAuthSession(
                { id: 'member', jti: 'unknown', sessionVersion: 0 },
                { collection, findMember }
            )).toBeNull();
            expect(findMember).not.toHaveBeenCalled();
        } finally {
            await client.close();
        }
    });

    it('validates one device independently from another', async () => {
        const simulator = new S3BucketSimulator();
        vi.spyOn(S3Client.prototype, 'send').mockImplementation(command => simulator.handleCommand(command));
        const client = new SengoClient({ logger: { level: 'error' } });
        const collection = client.db('auth-session-validation-test').collection('auth_sessions');
        const first = jwt.sign(
            { id: 'member', sessionVersion: 3 },
            process.env.JWT_SECRET,
            { expiresIn: '1h', jwtid: 'session-a' }
        );
        const second = jwt.sign(
            { id: 'member', sessionVersion: 3 },
            process.env.JWT_SECRET,
            { expiresIn: '1h', jwtid: 'session-b' }
        );

        try {
            await recordAuthSession(first, 'email', collection);
            await recordAuthSession(second, 'email', collection);
            await collection.updateOne(
                { jti: 'session-a' },
                { $set: { revokedAt: new Date().toISOString(), revokedReason: 'signout' } }
            );
            const findMember = vi.fn(async memberId => ({
                _id: memberId,
                sessionVersion: 3,
                tags: ['deacon']
            }));

            expect(await validateAuthSession(jwt.decode(first), { collection, findMember })).toBeNull();
            expect(await validateAuthSession(jwt.decode(second), { collection, findMember })).toMatchObject({
                member: { _id: 'member' },
                session: { jti: 'session-b' }
            });
            expect(findMember).toHaveBeenCalledTimes(1);
        } finally {
            await client.close();
        }
    });

    it('rejects stale member session versions and expired sessions', async () => {
        const simulator = new S3BucketSimulator();
        vi.spyOn(S3Client.prototype, 'send').mockImplementation(command => simulator.handleCommand(command));
        const client = new SengoClient({ logger: { level: 'error' } });
        const collection = client.db('auth-session-version-test').collection('auth_sessions');
        const token = jwt.sign(
            { id: 'member', sessionVersion: 1 },
            process.env.JWT_SECRET,
            { expiresIn: '1h', jwtid: 'session-a' }
        );

        try {
            await recordAuthSession(token, 'email', collection);
            expect(await validateAuthSession(jwt.decode(token), {
                collection,
                findMember: async () => ({ _id: 'member', sessionVersion: 2 })
            })).toBeNull();

            await collection.updateOne(
                { jti: 'session-a' },
                { $set: { expiresAt: Date.now() - 1 } }
            );
            const findMember = vi.fn(async () => ({ _id: 'member', sessionVersion: 1 }));
            expect(await validateAuthSession(jwt.decode(token), { collection, findMember })).toBeNull();
            expect(findMember).not.toHaveBeenCalled();
        } finally {
            await client.close();
        }
    });

    it('rejects a session when the member is deceased', async () => {
        const simulator = new S3BucketSimulator();
        vi.spyOn(S3Client.prototype, 'send').mockImplementation(command => simulator.handleCommand(command));
        const client = new SengoClient({ logger: { level: 'error' } });
        const collection = client.db('auth-session-disabled-test').collection('auth_sessions');
        const token = jwt.sign(
            { id: 'member', sessionVersion: 0 },
            process.env.JWT_SECRET,
            { expiresIn: '1h', jwtid: 'session-a' }
        );

        try {
            await recordAuthSession(token, 'email', collection);
            expect(await validateAuthSession(jwt.decode(token), {
                collection,
                findMember: async () => ({
                    _id: 'member',
                    sessionVersion: 0,
                    tags: ['deacon', 'deceased']
                })
            })).toBeNull();
        } finally {
            await client.close();
        }
    });

    it('revoking one session leaves another device session valid', async () => {
        const simulator = new S3BucketSimulator();
        vi.spyOn(S3Client.prototype, 'send').mockImplementation(command => simulator.handleCommand(command));
        const client = new SengoClient({ logger: { level: 'error' } });
        const collection = client.db('auth-session-revoke-test').collection('auth_sessions');
        const first = jwt.sign(
            { id: 'member', sessionVersion: 0 },
            process.env.JWT_SECRET,
            { expiresIn: '1h', jwtid: 'session-a' }
        );
        const second = jwt.sign(
            { id: 'member', sessionVersion: 0 },
            process.env.JWT_SECRET,
            { expiresIn: '1h', jwtid: 'session-b' }
        );

        try {
            await recordAuthSession(first, 'email', collection);
            await recordAuthSession(second, 'email', collection);
            const findMember = async memberId => ({ _id: memberId, sessionVersion: 0 });
            await validateAuthSession(jwt.decode(first), { collection, findMember });
            expect(await revokeAuthSession('session-a', 'signout', collection)).toBe(true);

            expect(await validateAuthSession(jwt.decode(first), { collection, findMember })).toBeNull();
            expect(await validateAuthSession(jwt.decode(second), { collection, findMember })).toMatchObject({
                session: { jti: 'session-b' }
            });
        } finally {
            await client.close();
        }
    });

    it('revoking all member sessions rejects every device without updating session records', async () => {
        const simulator = new S3BucketSimulator();
        vi.spyOn(S3Client.prototype, 'send').mockImplementation(command => simulator.handleCommand(command));
        const client = new SengoClient({ logger: { level: 'error' } });
        const collection = client.db('auth-session-revoke-all-test').collection('auth_sessions');
        let member = { _id: 'member', sessionVersion: 7 };
        const first = jwt.sign(
            { id: 'member', sessionVersion: 7 },
            process.env.JWT_SECRET,
            { expiresIn: '1h', jwtid: 'session-a' }
        );
        const second = jwt.sign(
            { id: 'member', sessionVersion: 7 },
            process.env.JWT_SECRET,
            { expiresIn: '1h', jwtid: 'session-b' }
        );

        try {
            await recordAuthSession(first, 'email', collection);
            await recordAuthSession(second, 'email', collection);
            const findCachedMember = vi.fn(async () => member);
            await validateAuthSession(jwt.decode(first), { collection, findMember: findCachedMember });
            await validateAuthSession(jwt.decode(second), { collection, findMember: findCachedMember });
            const updateMember = vi.fn(async (memberId, sessionVersion) => {
                member = { _id: memberId, sessionVersion };
                return { matchedCount: 1, modifiedCount: 1 };
            });

            const nextVersion = await revokeAllAuthSessions('member', {
                findMember: async () => member,
                updateMember
            });

            expect(nextVersion).toBeGreaterThan(7);
            expect(updateMember).toHaveBeenCalledOnce();
            expect(findCachedMember).toHaveBeenCalledTimes(2);
            expect(await collection.countDocuments({ memberId: 'member' })).toBe(2);
            expect(await validateAuthSession(jwt.decode(first), {
                collection,
                findMember: async () => member
            })).toBeNull();
            expect(await validateAuthSession(jwt.decode(second), {
                collection,
                findMember: async () => member
            })).toBeNull();
        } finally {
            await client.close();
        }
    });
});

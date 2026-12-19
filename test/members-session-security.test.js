import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';

const existingMember = vi.hoisted(() => ({
    _id: 'member',
    firstName: 'Ada',
    lastName: 'Member',
    relationship: 'head',
    gender: 'female',
    tags: ['deacon', 'member'],
    sessionVersion: 4
}));
const safeCollectionUpdate = vi.hoisted(() => vi.fn());
const safeCollectionInsert = vi.hoisted(() => vi.fn());

vi.mock('../src/util/helpers.js', () => ({
    safeCollectionFind: vi.fn(async (collectionName) => {
        if (collectionName === 'members') return [{ ...existingMember }];
        return [];
    }),
    safeCollectionFindOne: vi.fn(),
    safeCollectionInsert,
    safeCollectionUpdate
}));
vi.mock('../src/auth/auth-revocation-marker.js', () => ({
    bumpAuthRevocationMarker: vi.fn(),
    refreshAuthRevocationMarker: vi.fn(() => null)
}));

import registerMemberRoutes from '../src/api/members.js';
import {
    clearAuthSessionCache,
    validateAuthSession
} from '../src/auth/session-storage.js';

function appForRole(role) {
    const app = new Hono();
    app.use('*', async (c, next) => {
        c.req.memberId = 'actor';
        c.req.role = role;
        await next();
    });
    registerMemberRoutes(app);
    return app;
}

function updateRequest(app, tags, email) {
    return app.request('https://app.example.test/api/members/member', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
            firstName: 'Ada',
            lastName: 'Member',
            relationship: 'head',
            gender: 'female',
            tags,
            ...(email === undefined ? {} : { email })
        })
    });
}

describe('member security tag session invalidation', () => {
    beforeEach(() => {
        clearAuthSessionCache();
        safeCollectionUpdate.mockReset();
        safeCollectionUpdate.mockResolvedValue({ matchedCount: 1, modifiedCount: 1 });
        safeCollectionInsert.mockReset();
        safeCollectionInsert.mockResolvedValue({ insertedId: 'new-member' });
    });

    it('bumps session version when a privileged tag is changed', async () => {
        const collection = {
            findOne: vi.fn(async () => ({
                jti: 'cached-role-session',
                memberId: 'member',
                sessionVersion: 4,
                revokedAt: null,
                expiresAt: Date.now() + 60_000
            }))
        };
        const decoded = {
            id: 'member',
            jti: 'cached-role-session',
            sessionVersion: 4
        };
        const findMember = vi.fn(async () => ({ ...existingMember }));
        await validateAuthSession(decoded, { collection, findMember });

        const response = await updateRequest(appForRole('deacon'), ['member']);

        expect(response.status).toBe(200);
        const update = safeCollectionUpdate.mock.calls[0][2].$set;
        expect(update.tags).toEqual(['member']);
        expect(update.sessionVersion).toBeGreaterThan(4);

        await validateAuthSession(decoded, { collection, findMember });
        expect(collection.findOne).toHaveBeenCalledTimes(2);
    });

    it('bumps session version when a member becomes deceased', async () => {
        const response = await updateRequest(appForRole('deacon'), ['deacon', 'deceased']);

        expect(response.status).toBe(200);
        const update = safeCollectionUpdate.mock.calls[0][2].$set;
        expect(update.tags).toContain('deceased');
        expect(update.sessionVersion).toBeGreaterThan(4);
    });

    it('keeps session version for a non-security tag change', async () => {
        const response = await updateRequest(appForRole('deacon'), ['deacon', 'member', 'shut-in']);

        expect(response.status).toBe(200);
        const update = safeCollectionUpdate.mock.calls[0][2].$set;
        expect(update.tags).toContain('shut-in');
        expect(update.sessionVersion).toBe(4);
    });

    it('ignores attempted tag changes from an unprivileged member', async () => {
        const response = await updateRequest(appForRole('member'), ['admin']);

        expect(response.status).toBe(200);
        const update = safeCollectionUpdate.mock.calls[0][2].$set;
        expect(update.tags).toEqual(['deacon', 'member']);
        expect(update.sessionVersion).toBe(4);
    });

    it('normalizes email addresses on member create and update', async () => {
        const app = appForRole('deacon');
        const createResponse = await app.request('https://app.example.test/api/members', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
                householdId: 'household',
                firstName: 'Ada',
                lastName: 'Member',
                relationship: 'head',
                gender: 'female',
                email: '  Ada@Example.Test '
            })
        });

        expect(createResponse.status).toBe(200);
        expect(safeCollectionInsert.mock.calls.at(-1)[1].email).toBe('ada@example.test');

        const updateResponse = await updateRequest(
            app,
            ['deacon', 'member'],
            '  ADA@EXAMPLE.TEST '
        );
        expect(updateResponse.status).toBe(200);
        expect(safeCollectionUpdate.mock.calls.at(-1)[2].$set.email).toBe('ada@example.test');
    });
});

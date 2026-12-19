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

vi.mock('../src/util/helpers.js', () => ({
    safeCollectionFind: vi.fn(async (collectionName) => {
        if (collectionName === 'members') return [{ ...existingMember }];
        return [];
    }),
    safeCollectionFindOne: vi.fn(),
    safeCollectionInsert: vi.fn(),
    safeCollectionUpdate
}));

import registerMemberRoutes from '../src/api/members.js';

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

function updateRequest(app, tags) {
    return app.request('https://app.example.test/api/members/member', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
            firstName: 'Ada',
            lastName: 'Member',
            relationship: 'head',
            gender: 'female',
            tags
        })
    });
}

describe('member security tag session invalidation', () => {
    beforeEach(() => {
        safeCollectionUpdate.mockReset();
        safeCollectionUpdate.mockResolvedValue({ matchedCount: 1, modifiedCount: 1 });
    });

    it('bumps session version when a privileged tag is changed', async () => {
        const response = await updateRequest(appForRole('deacon'), ['member']);

        expect(response.status).toBe(200);
        const update = safeCollectionUpdate.mock.calls[0][2].$set;
        expect(update.tags).toEqual(['member']);
        expect(update.sessionVersion).toBeGreaterThan(4);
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
});

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';
import registerSessionRoutes from '../src/api/sessions.js';

vi.mock('../src/auth/session-storage.js', () => ({
    revokeAllAuthSessions: vi.fn()
}));

import { revokeAllAuthSessions } from '../src/auth/session-storage.js';

describe('session API', () => {
    let app;

    beforeEach(() => {
        revokeAllAuthSessions.mockReset();
        app = new Hono();
        app.use('*', async (c, next) => {
            c.req.memberId = c.req.header('x-test-member');
            await next();
        });
        registerSessionRoutes(app);
    });

    it('revokes all sessions for the authenticated member and clears the cookie', async () => {
        revokeAllAuthSessions.mockResolvedValue(12);

        const response = await app.request('https://app.example.test/api/sessions/revoke-all', {
            method: 'POST',
            headers: { 'x-test-member': 'member' }
        });

        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({
            message: 'All sessions revoked',
            sessionVersion: 12
        });
        expect(revokeAllAuthSessions).toHaveBeenCalledWith('member');
        expect(response.headers.get('set-cookie')).toContain('actsix=;');
    });

    it('does not allow unauthenticated or generated members to revoke sessions', async () => {
        const unauthenticated = await app.request(
            'https://app.example.test/api/sessions/revoke-all',
            { method: 'POST' }
        );
        const generated = await app.request(
            'https://app.example.test/api/sessions/revoke-all',
            {
                method: 'POST',
                headers: { 'x-test-member': 'script-generator' }
            }
        );

        expect(unauthenticated.status).toBe(403);
        expect(generated.status).toBe(403);
        expect(revokeAllAuthSessions).not.toHaveBeenCalled();
    });
});

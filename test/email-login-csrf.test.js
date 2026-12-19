import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Hono } from 'hono';
import jwt from 'jsonwebtoken';
import { vi } from 'vitest';
import registerEmailLoginRoutes from '../src/auth/email-login.js';
import { validateAuthSession } from '../src/auth/session-storage.js';

vi.mock('../src/auth/session-storage.js', () => ({
    recordAuthSession: vi.fn(),
    validateAuthSession: vi.fn(decoded => ({
        member: { _id: decoded.id, tags: [decoded.role] },
        session: { jti: decoded.jti }
    }))
}));

describe('cookie-authenticated requests', () => {
    let app;
    let token;
    let originalSecret;
    let protectedHandler;

    beforeEach(() => {
        originalSecret = process.env.JWT_SECRET;
        process.env.JWT_SECRET = 'test-secret';
        token = jwt.sign(
            { id: 'member', role: 'deacon', sessionVersion: 0 },
            process.env.JWT_SECRET,
            { jwtid: 'member-session' }
        );
        app = new Hono();
        registerEmailLoginRoutes(app);
        protectedHandler = vi.fn(c => c.text('ok'));
        app.post('/protected', protectedHandler);
        app.get('/protected', protectedHandler);
    });

    afterEach(() => {
        if (originalSecret === undefined) delete process.env.JWT_SECRET;
        else process.env.JWT_SECRET = originalSecret;
    });

    const request = (app, token, method, headers = {}) => app.request('https://app.example.test/protected', {
        method,
        headers: { cookie: `actsix=${token}`, ...headers }
    });

    it('allows same-origin form and fetch requests', async () => {
        expect((await request(app, token, 'POST', { origin: 'https://app.example.test' })).status).toBe(200);
        expect((await request(app, token, 'POST', { 'sec-fetch-site': 'same-origin' })).status).toBe(200);
        expect((await request(app, token, 'GET')).status).toBe(200);
    });

    it('rejects cross-origin and unverifiable cookie-authenticated writes', async () => {
        expect((await request(app, token, 'POST', { origin: 'https://attacker.example.test' })).status).toBe(403);
        expect((await request(app, token, 'POST', { origin: 'null' })).status).toBe(403);
        expect((await request(app, token, 'POST', { 'sec-fetch-site': 'cross-site' })).status).toBe(403);
        expect((await request(app, token, 'POST')).status).toBe(403);
    });

    it('preserves bearer-authenticated server-to-server writes', async () => {
        const serverToken = jwt.sign(
            { id: 'member', role: 'deacon', aud: 'actsix-server' },
            process.env.JWT_SECRET
        );
        const response = await app.request('https://app.example.test/protected', {
            method: 'POST',
            headers: { authorization: `Bearer ${serverToken}` }
        });
        expect(response.status).toBe(200);
    });

    it('does not invoke a protected handler for an invalid session record', async () => {
        validateAuthSession.mockResolvedValueOnce(null);

        const response = await request(app, token, 'GET');

        expect(response.status).toBe(403);
        expect(protectedHandler).not.toHaveBeenCalled();
    });
});

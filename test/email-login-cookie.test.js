import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';

vi.mock('../src/auth/auth.js', () => ({
    authenticateUser: vi.fn(),
    clearValidationCodesForMemberId: vi.fn(),
    findMemberByEmail: vi.fn(),
    generateToken: vi.fn(() => 'signed-token'),
    generateAndSendValidationCode: vi.fn(),
    verifyToken: vi.fn(() => null),
    roleForTags: vi.fn(() => 'deacon')
}));
vi.mock('../src/auth/session-storage.js', () => ({
    recordAuthSession: vi.fn(),
    revokeAuthSession: vi.fn(),
    validateAuthSession: vi.fn(() => null)
}));
vi.mock('../src/auth/auth-rate-limit.js', () => ({
    allowEmailCodeRequest: vi.fn(() => ({ allowed: true, retryAfterSeconds: 0 })),
    allowEmailCodeVerification: vi.fn(() => ({ allowed: true, retryAfterSeconds: 0 })),
    requestClientIdentifier: vi.fn(() => '127.0.0.1')
}));
vi.mock('../src/auth/auth-audit.js', () => ({
    auditAuthEvent: vi.fn(),
    authAuditFingerprint: vi.fn(value => `hash:${value}`)
}));

import {
    authenticateUser,
    clearValidationCodesForMemberId,
    findMemberByEmail,
    generateAndSendValidationCode,
    generateToken,
    verifyToken
} from '../src/auth/auth.js';
import { recordAuthSession, revokeAuthSession, validateAuthSession } from '../src/auth/session-storage.js';
import { allowEmailCodeRequest, allowEmailCodeVerification } from '../src/auth/auth-rate-limit.js';
import { auditAuthEvent } from '../src/auth/auth-audit.js';
import registerEmailLoginRoutes from '../src/auth/email-login.js';

describe('email login session cookie', () => {
    let app;
    let originalAllowedFrameHost;

    beforeEach(() => {
        originalAllowedFrameHost = process.env.ALLOWED_FRAME_HOST;
        delete process.env.ALLOWED_FRAME_HOST;
        authenticateUser.mockReset();
        generateToken.mockClear();
        verifyToken.mockReturnValue(null);
        validateAuthSession.mockResolvedValue(null);
        allowEmailCodeRequest.mockResolvedValue({
            allowed: true,
            retryAfterSeconds: 0
        });
        allowEmailCodeVerification.mockResolvedValue({
            allowed: true,
            retryAfterSeconds: 0
        });
        revokeAuthSession.mockReset();
        app = new Hono();
        registerEmailLoginRoutes(app);
    });

    afterEach(() => {
        if (originalAllowedFrameHost === undefined) delete process.env.ALLOWED_FRAME_HOST;
        else process.env.ALLOWED_FRAME_HOST = originalAllowedFrameHost;
        vi.clearAllMocks();
    });

    it('sets an HttpOnly secure cookie without returning the token', async () => {
        authenticateUser.mockResolvedValue({ _id: 'member' });

        const response = await app.request('https://app.example.test/email-validate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: '  Member@Example.Test ', validationCode: '123456' })
        });

        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ memberId: 'member' });
        expect(authenticateUser).toHaveBeenCalledWith('member@example.test', '123456');
        expect(clearValidationCodesForMemberId).toHaveBeenCalledWith('member');
        expect(generateToken).toHaveBeenCalledWith({ _id: 'member' });
        expect(recordAuthSession).toHaveBeenCalledWith('signed-token', 'email');
        expect(auditAuthEvent).toHaveBeenCalledWith(
            'email_login_succeeded',
            expect.objectContaining({ memberId: 'member' })
        );

        const cookie = response.headers.get('set-cookie');
        expect(cookie).toContain('actsix=signed-token');
        expect(cookie).toContain('Path=/');
        expect(cookie).toContain('Max-Age=31190400');
        expect(cookie).toContain('HttpOnly');
        expect(cookie).toContain('Secure');
        expect(cookie).toContain('SameSite=Lax');
    });

    it('uses a cross-site-capable cookie for the configured frame host', async () => {
        process.env.ALLOWED_FRAME_HOST = 'embed.example.test';
        authenticateUser.mockResolvedValue({ _id: 'member' });

        const response = await app.request('https://app.example.test/email-validate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: 'member@example.test', validationCode: '123456' })
        });

        const cookie = response.headers.get('set-cookie');
        expect(response.status).toBe(200);
        expect(cookie).toContain('Secure');
        expect(cookie).toContain('SameSite=None');
    });

    it('does not set a cookie for an invalid validation code', async () => {
        authenticateUser.mockResolvedValue(null);

        const response = await app.request('https://app.example.test/email-validate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: 'member@example.test', validationCode: 'wrong' })
        });

        expect(response.status).toBe(401);
        expect(response.headers.get('set-cookie')).toBeNull();
        expect(clearValidationCodesForMemberId).not.toHaveBeenCalled();
        expect(generateToken).not.toHaveBeenCalled();
        expect(auditAuthEvent).toHaveBeenCalledWith(
            'email_code_verification_failed',
            expect.objectContaining({
                subjectHash: 'hash:member@example.test'
            })
        );
    });

    it('does not log email addresses while requesting a code', async () => {
        const consoleLog = vi.spyOn(console, 'log').mockImplementation(() => {});
        findMemberByEmail.mockResolvedValue({ _id: 'member', email: 'member@example.test' });
        generateAndSendValidationCode.mockResolvedValue();

        const response = await app.request('https://app.example.test/email-request-code', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: 'member@example.test' })
        });

        expect(response.status).toBe(200);
        expect(consoleLog).not.toHaveBeenCalled();
    });

    it('throttles code requests before member lookup', async () => {
        allowEmailCodeRequest.mockResolvedValue({
            allowed: false,
            retryAfterSeconds: 120
        });

        const response = await app.request('https://app.example.test/email-request-code', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'X-Forwarded-For': '192.0.2.10'
            },
            body: JSON.stringify({ email: 'member@example.test' })
        });

        expect(response.status).toBe(429);
        expect(response.headers.get('retry-after')).toBe('120');
        expect(findMemberByEmail).not.toHaveBeenCalled();
        expect(generateAndSendValidationCode).not.toHaveBeenCalled();
    });

    it('returns the same generic response for known and unknown members', async () => {
        findMemberByEmail.mockResolvedValueOnce({
            _id: 'member',
            email: 'known@example.test'
        }).mockResolvedValueOnce(null);

        const requestCode = email => app.request('https://app.example.test/email-request-code', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email })
        });

        const knownResponse = await requestCode('known@example.test');
        const unknownResponse = await requestCode('unknown@example.test');
        const knownBody = await knownResponse.json();
        const unknownBody = await unknownResponse.json();

        expect(knownResponse.status).toBe(200);
        expect(unknownResponse.status).toBe(200);
        expect(knownBody).toEqual(unknownBody);
        expect(JSON.stringify(knownBody)).not.toContain('known@example.test');
        expect(generateAndSendValidationCode).toHaveBeenCalledTimes(1);
    });

    it('throttles code verification before authentication', async () => {
        allowEmailCodeVerification.mockResolvedValue({
            allowed: false,
            retryAfterSeconds: 90
        });

        const response = await app.request('https://app.example.test/email-validate', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'X-Forwarded-For': '192.0.2.10'
            },
            body: JSON.stringify({
                email: 'member@example.test',
                validationCode: '123456'
            })
        });

        expect(response.status).toBe(429);
        expect(response.headers.get('retry-after')).toBe('90');
        expect(authenticateUser).not.toHaveBeenCalled();
        expect(recordAuthSession).not.toHaveBeenCalled();
        expect(auditAuthEvent).toHaveBeenCalledWith(
            'email_code_verification_throttled',
            expect.any(Object)
        );
    });

    it('removes legacy localStorage credentials during signout', async () => {
        const response = await app.request('https://app.example.test/signout');

        expect(response.status).toBe(200);
        const body = await response.text();
        expect(body).toContain("localStorage.removeItem('authToken')");
        expect(body).toContain("localStorage.removeItem('memberId')");
        expect(body).toContain("sessionStorage.removeItem('actsix.siteNav')");
        expect(body).toContain("sessionStorage.removeItem('lastNavWasPost')");
        expect(response.headers.get('set-cookie')).toContain('actsix=;');
    });

    it('revokes only the authenticated cookie session during signout', async () => {
        verifyToken.mockReturnValue({ id: 'member', jti: 'session-a', sessionVersion: 0 });
        validateAuthSession.mockResolvedValue({
            member: { _id: 'member', tags: ['deacon'] },
            session: { jti: 'session-a' }
        });
        revokeAuthSession.mockResolvedValue(true);

        const response = await app.request('https://app.example.test/signout', {
            headers: { cookie: 'actsix=signed-token' }
        });

        expect(response.status).toBe(200);
        expect(revokeAuthSession).toHaveBeenCalledWith('session-a');
        expect(auditAuthEvent).toHaveBeenCalledWith(
            'auth_session_revoked',
            expect.objectContaining({ scope: 'current_session' })
        );
    });
});

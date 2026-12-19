import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const logger = vi.hoisted(() => ({
    info: vi.fn()
}));

vi.mock('../src/util/logger.js', () => ({
    getLogger: vi.fn(() => logger)
}));

import { auditAuthEvent, authAuditFingerprint } from '../src/auth/auth-audit.js';

describe('authentication audit logging', () => {
    let originalSecret;

    beforeEach(() => {
        originalSecret = process.env.JWT_SECRET;
        process.env.JWT_SECRET = 'audit-secret';
        vi.clearAllMocks();
    });

    afterEach(() => {
        if (originalSecret === undefined) delete process.env.JWT_SECRET;
        else process.env.JWT_SECRET = originalSecret;
    });

    it('fingerprints identifiers without recording their raw values', () => {
        const fingerprint = authAuditFingerprint('member@example.test');

        expect(fingerprint).toMatch(/^[0-9a-f]{64}$/);
        expect(fingerprint).not.toContain('member@example.test');
        expect(authAuditFingerprint('member@example.test')).toBe(fingerprint);
        expect(authAuditFingerprint('other@example.test')).not.toBe(fingerprint);
    });

    it('emits structured security events without attaching secrets', () => {
        const subjectHash = authAuditFingerprint('member@example.test');
        auditAuthEvent('email_code_verification_failed', { subjectHash });

        expect(logger.info).toHaveBeenCalledWith(
            {
                securityEvent: 'email_code_verification_failed',
                subjectHash
            },
            'Authentication security audit'
        );
        expect(JSON.stringify(logger.info.mock.calls)).not.toContain('member@example.test');
        expect(JSON.stringify(logger.info.mock.calls)).not.toContain('123456');
    });
});

import { createHmac } from 'node:crypto';
import { getLogger } from '../util/logger.js';

function auditSecret() {
    const secret = process.env.AUTH_AUDIT_SECRET
        || process.env.AUTH_RATE_LIMIT_SECRET
        || process.env.EMAIL_VALIDATION_CODE_SECRET
        || process.env.JWT_SECRET;
    if (!secret) {
        throw new Error('Auth audit fingerprint secret is not configured.');
    }
    return secret;
}

export function authAuditFingerprint(value) {
    return createHmac('sha256', auditSecret())
        .update(String(value || 'unknown'))
        .digest('hex');
}

export function auditAuthEvent(event, details = {}) {
    getLogger().info({
        securityEvent: event,
        ...details
    }, 'Authentication security audit');
}

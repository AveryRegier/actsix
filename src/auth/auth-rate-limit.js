import { createHmac } from 'node:crypto';
import { db } from '../util/sengoClient.js';
import { normalizeEmailAddress } from './email-normalization.js';

export const AUTH_RATE_LIMIT_COLLECTION = 'auth_rate_limits';
const DEFAULT_REQUEST_WINDOW_MS = 15 * 60 * 1000;
const DEFAULT_REQUEST_EMAIL_LIMIT = 5;
const DEFAULT_REQUEST_IP_LIMIT = 30;
const DEFAULT_VERIFY_EMAIL_LIMIT = 10;
const DEFAULT_VERIFY_IP_LIMIT = 100;
const RATE_LIMIT_INDEX_KEYS = { scope: 1, identifierHash: 1, windowStart: 1 };
const RATE_LIMIT_INDEX_NAME = 'scope_1_identifierHash_1_windowStart_1';
const indexInitialization = new WeakMap();
let rateLimitCollection;

function positiveInteger(value, fallback) {
    const parsed = Number.parseInt(value, 10);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function rateLimitSecret() {
    const secret = process.env.AUTH_RATE_LIMIT_SECRET
        || process.env.EMAIL_VALIDATION_CODE_SECRET
        || process.env.JWT_SECRET;
    if (!secret) {
        throw new Error('AUTH_RATE_LIMIT_SECRET, EMAIL_VALIDATION_CODE_SECRET, or JWT_SECRET is required.');
    }
    return secret;
}

function hashIdentifier(identifier) {
    return createHmac('sha256', rateLimitSecret())
        .update(String(identifier || 'unknown'))
        .digest('hex');
}

function isOccupiedSlotError(error) {
    return error?.name === 'PreconditionFailed'
        || error?.Code === 'PreconditionFailed'
        || error?.name === 'DuplicateKeyError'
        || /duplicate key/i.test(error?.message || '');
}

export function getAuthRateLimitCollection() {
    rateLimitCollection ||= db.collection(AUTH_RATE_LIMIT_COLLECTION);
    return rateLimitCollection;
}

async function createLookupIndex(collection) {
    const existing = (await collection.listIndexes()).find(index => index.name === RATE_LIMIT_INDEX_NAME);
    if (existing) {
        if (existing.unique === true
            || JSON.stringify(existing.key) !== JSON.stringify(RATE_LIMIT_INDEX_KEYS)) {
            throw new Error(`Index ${RATE_LIMIT_INDEX_NAME} has unexpected metadata.`);
        }
        return;
    }

    await collection.createIndex(RATE_LIMIT_INDEX_KEYS);
    const created = (await collection.listIndexes()).find(index => index.name === RATE_LIMIT_INDEX_NAME);
    if (!created || created.unique === true
        || JSON.stringify(created.key) !== JSON.stringify(RATE_LIMIT_INDEX_KEYS)) {
        throw new Error(`Index ${RATE_LIMIT_INDEX_NAME} could not be verified.`);
    }
}

export function ensureAuthRateLimitIndexes(collection = getAuthRateLimitCollection()) {
    if (!indexInitialization.has(collection)) {
        const initialization = createLookupIndex(collection).catch(error => {
            indexInitialization.delete(collection);
            throw error;
        });
        indexInitialization.set(collection, initialization);
    }
    return indexInitialization.get(collection);
}

export function requestClientIdentifier(c) {
    const forwarded = c.req.header('x-forwarded-for');
    if (forwarded) {
        return forwarded.split(',')[0].trim();
    }
    return c.req.header('cf-connecting-ip')
        || c.req.header('x-real-ip')
        || 'unknown';
}

export async function claimRateLimit(scope, identifier, limit, {
    collection = getAuthRateLimitCollection(),
    windowMs = DEFAULT_REQUEST_WINDOW_MS,
    now = Date.now()
} = {}) {
    if (!scope || !Number.isInteger(limit) || limit < 1) {
        throw new Error('Rate-limit scope and positive limit are required.');
    }

    const windowStart = Math.floor(now / windowMs) * windowMs;
    const expiresAt = windowStart + windowMs;
    const identifierHash = hashIdentifier(identifier);
    await ensureAuthRateLimitIndexes(collection);
    const occupied = await collection.countDocuments({
        scope,
        identifierHash,
        windowStart
    });
    if (occupied >= limit) {
        return {
            allowed: false,
            retryAfterSeconds: Math.max(1, Math.ceil((expiresAt - now) / 1000))
        };
    }

    for (let offset = 0; offset < limit; offset += 1) {
        const slot = (occupied + offset) % limit;
        try {
            await collection.insertOne({
                _id: `${scope}:${identifierHash}:${windowStart}:${slot}`,
                scope,
                identifierHash,
                windowStart,
                expiresAt,
                slot
            });
            return {
                allowed: true,
                retryAfterSeconds: 0
            };
        } catch (error) {
            if (!isOccupiedSlotError(error)) {
                throw error;
            }
        }
    }

    return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil((expiresAt - now) / 1000))
    };
}

export async function allowEmailCodeRequest(email, clientIdentifier, options = {}) {
    const requestEmailLimit = positiveInteger(
        process.env.EMAIL_CODE_REQUEST_LIMIT,
        DEFAULT_REQUEST_EMAIL_LIMIT
    );
    const requestIpLimit = positiveInteger(
        process.env.EMAIL_CODE_REQUEST_IP_LIMIT,
        DEFAULT_REQUEST_IP_LIMIT
    );
    const clientResult = await claimRateLimit(
        'email-code-request-ip',
        clientIdentifier,
        requestIpLimit,
        options
    );
    if (!clientResult.allowed) {
        return clientResult;
    }

    const emailResult = await claimRateLimit(
        'email-code-request-address',
        normalizeEmailAddress(email),
        requestEmailLimit,
        options
    );
    return emailResult.allowed
        ? emailResult
        : {
            allowed: false,
            retryAfterSeconds: emailResult.retryAfterSeconds
        };
}

export async function allowEmailCodeVerification(email, clientIdentifier, options = {}) {
    const verifyEmailLimit = positiveInteger(
        process.env.EMAIL_CODE_VERIFY_LIMIT,
        DEFAULT_VERIFY_EMAIL_LIMIT
    );
    const verifyIpLimit = positiveInteger(
        process.env.EMAIL_CODE_VERIFY_IP_LIMIT,
        DEFAULT_VERIFY_IP_LIMIT
    );
    const clientResult = await claimRateLimit(
        'email-code-verify-ip',
        clientIdentifier,
        verifyIpLimit,
        options
    );
    if (!clientResult.allowed) {
        return clientResult;
    }

    const emailResult = await claimRateLimit(
        'email-code-verify-address',
        normalizeEmailAddress(email),
        verifyEmailLimit,
        options
    );
    return emailResult.allowed
        ? emailResult
        : {
            allowed: false,
            retryAfterSeconds: emailResult.retryAfterSeconds
        };
}

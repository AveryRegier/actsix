import { db } from '../util/sengoClient.js';
import jwt from 'jsonwebtoken';
import { safeCollectionFindOne, safeCollectionUpdate } from '../util/helpers.js';

export const AUTH_SESSION_COLLECTION = 'auth_sessions';
const JTI_INDEX_KEYS = { jti: 1 };
const JTI_INDEX_NAME = 'jti_1';
const indexInitialization = new WeakMap();
let authSessionCollection;

export function getAuthSessionCollection() {
    authSessionCollection ||= db.collection(AUTH_SESSION_COLLECTION);
    return authSessionCollection;
}

async function createUniqueJtiIndex(collection) {
    const existing = (await collection.listIndexes()).find(index => index.name === JTI_INDEX_NAME);
    if (existing) {
        if (existing.unique !== true || JSON.stringify(existing.key) !== JSON.stringify(JTI_INDEX_KEYS)) {
            throw new Error(`Index ${JTI_INDEX_NAME} has unexpected metadata.`);
        }
        return;
    }

    await collection.createIndex(JTI_INDEX_KEYS, { unique: true });
    const created = (await collection.listIndexes()).find(index => index.name === JTI_INDEX_NAME);
    if (created?.unique !== true || JSON.stringify(created.key) !== JSON.stringify(JTI_INDEX_KEYS)) {
        throw new Error(`Index ${JTI_INDEX_NAME} could not be verified.`);
    }
}

export function ensureAuthSessionIndexes(collection = getAuthSessionCollection()) {
    if (!indexInitialization.has(collection)) {
        const initialization = createUniqueJtiIndex(collection).catch(error => {
            indexInitialization.delete(collection);
            throw error;
        });
        indexInitialization.set(collection, initialization);
    }
    return indexInitialization.get(collection);
}

export async function recordAuthSession(token, authMethod, collection = getAuthSessionCollection()) {
    const decoded = jwt.decode(token);
    if (!decoded || typeof decoded === 'string'
        || typeof decoded.jti !== 'string'
        || typeof decoded.id !== 'string'
        || typeof decoded.exp !== 'number'
        || !Number.isInteger(decoded.sessionVersion)) {
        throw new Error('Cannot create session record from invalid token claims.');
    }

    await ensureAuthSessionIndexes(collection);
    const now = new Date().toISOString();
    await collection.insertOne({
        _id: decoded.jti,
        jti: decoded.jti,
        memberId: decoded.id,
        sessionVersion: decoded.sessionVersion,
        authMethod,
        createdAt: now,
        expiresAt: decoded.exp * 1000,
        revokedAt: null,
        revokedReason: null
    });

    return decoded;
}

export async function validateAuthSession(decoded, {
    collection = getAuthSessionCollection(),
    findMember = memberId => safeCollectionFindOne('members', { _id: memberId })
} = {}) {
    if (!decoded
        || typeof decoded.jti !== 'string'
        || typeof decoded.id !== 'string'
        || !Number.isInteger(decoded.sessionVersion)) {
        return null;
    }

    const session = await collection.findOne({ jti: decoded.jti });
    if (!session
        || session.memberId !== decoded.id
        || session.sessionVersion !== decoded.sessionVersion
        || session.revokedAt !== null
        || typeof session.expiresAt !== 'number'
        || session.expiresAt <= Date.now()) {
        return null;
    }

    const member = await findMember(decoded.id);
    const memberSessionVersion = currentSessionVersion(member);
    if (!member
        || member.tags?.includes('deceased')
        || memberSessionVersion !== decoded.sessionVersion) {
        return null;
    }

    return { member, session };
}

export async function revokeAuthSession(jti, revokedReason = 'signout', collection = getAuthSessionCollection()) {
    if (typeof jti !== 'string' || !jti) {
        return false;
    }

    const result = await collection.updateOne(
        { jti },
        {
            $set: {
                revokedAt: new Date().toISOString(),
                revokedReason
            }
        }
    );
    return result?.matchedCount === 1;
}

export function currentSessionVersion(member) {
    return Number.isInteger(member?.sessionVersion) && member.sessionVersion >= 0
        ? member.sessionVersion
        : 0;
}

const SECURITY_TAGS = new Set([
    'deacon',
    'deaconess',
    'elder',
    'staff',
    'usher',
    'helper',
    'admin',
    'deceased'
]);

function securityTags(memberTags = []) {
    return [...new Set(memberTags.filter(tag => SECURITY_TAGS.has(tag)))].sort();
}

export function sessionVersionAfterTagChange(member, nextTags) {
    const currentVersion = currentSessionVersion(member);
    const currentSecurityTags = securityTags(member?.tags);
    const nextSecurityTags = securityTags(nextTags);
    if (JSON.stringify(currentSecurityTags) === JSON.stringify(nextSecurityTags)) {
        return currentVersion;
    }
    return Math.max(Date.now(), currentVersion + 1);
}

export async function revokeAllAuthSessions(memberId, {
    findMember = id => safeCollectionFindOne('members', { _id: id }),
    updateMember = (id, sessionVersion) => safeCollectionUpdate(
        'members',
        { _id: id },
        { $set: { sessionVersion } },
        { skipCacheInvalidation: true }
    )
} = {}) {
    const member = await findMember(memberId);
    if (!member) {
        throw new Error(`Cannot revoke sessions for missing member ${memberId}.`);
    }

    const currentVersion = currentSessionVersion(member);
    const nextVersion = Math.max(Date.now(), currentVersion + 1);
    const result = await updateMember(memberId, nextVersion);
    if (result?.matchedCount !== 1 && result?.modifiedCount !== 1) {
        throw new Error(`Could not revoke sessions for member ${memberId}.`);
    }
    return nextVersion;
}

import { db } from '../util/sengoClient.js';
import jwt from 'jsonwebtoken';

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

import { db } from '../util/sengoClient.js';

export const AUTH_SESSION_COLLECTION = 'auth_sessions';
const JTI_INDEX_KEYS = { jti: 1 };
const JTI_INDEX_NAME = 'jti_1';
const indexInitialization = new WeakMap();

export function getAuthSessionCollection() {
    return db.collection(AUTH_SESSION_COLLECTION);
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

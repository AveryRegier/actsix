import { createHmac, randomUUID } from 'node:crypto';
import { db } from '../util/sengoClient.js';
import { safeCollectionUpdate } from '../util/helpers.js';

export const EMAIL_VALIDATION_CODE_COLLECTION = 'email_validation_codes';
const LOOKUP_INDEX_KEYS = { memberId: 1, codeHash: 1, usedAt: 1 };
const LOOKUP_INDEX_NAME = 'memberId_1_codeHash_1_usedAt_1';
const indexInitialization = new WeakMap();
let emailValidationCodeCollection;

export function getEmailValidationCodeCollection() {
    emailValidationCodeCollection ||= db.collection(EMAIL_VALIDATION_CODE_COLLECTION);
    return emailValidationCodeCollection;
}

function validationCodeSecret() {
    const secret = process.env.EMAIL_VALIDATION_CODE_SECRET || process.env.JWT_SECRET;
    if (!secret) {
        throw new Error('EMAIL_VALIDATION_CODE_SECRET or JWT_SECRET is required for email login.');
    }
    return secret;
}

export function hashValidationCode(memberId, code) {
    if (!memberId || !code) {
        return null;
    }
    return createHmac('sha256', validationCodeSecret())
        .update(`${memberId}\0${code}`)
        .digest('hex');
}

async function createLookupIndex(collection) {
    const existing = (await collection.listIndexes()).find(index => index.name === LOOKUP_INDEX_NAME);
    if (existing) {
        if (existing.unique === true
            || JSON.stringify(existing.key) !== JSON.stringify(LOOKUP_INDEX_KEYS)) {
            throw new Error(`Index ${LOOKUP_INDEX_NAME} has unexpected metadata.`);
        }
        return;
    }

    await collection.createIndex(LOOKUP_INDEX_KEYS);
    const created = (await collection.listIndexes()).find(index => index.name === LOOKUP_INDEX_NAME);
    if (!created || created.unique === true
        || JSON.stringify(created.key) !== JSON.stringify(LOOKUP_INDEX_KEYS)) {
        throw new Error(`Index ${LOOKUP_INDEX_NAME} could not be verified.`);
    }
}

export function ensureEmailValidationCodeIndexes(collection = getEmailValidationCodeCollection()) {
    if (!indexInitialization.has(collection)) {
        const initialization = createLookupIndex(collection).catch(error => {
            indexInitialization.delete(collection);
            throw error;
        });
        indexInitialization.set(collection, initialization);
    }
    return indexInitialization.get(collection);
}

export async function storeValidationCode(member, code, expiresAt, {
    collection = getEmailValidationCodeCollection(),
    clearLegacy = async memberId => safeCollectionUpdate(
        'members',
        { _id: memberId },
        { $set: { validationCodes: [] } },
        { skipCacheInvalidation: true }
    )
} = {}) {
    const codeHash = hashValidationCode(member?._id, code);
    if (!member?._id || !codeHash || !Number.isFinite(expiresAt)) {
        throw new Error('Cannot store invalid email validation code.');
    }

    await ensureEmailValidationCodeIndexes(collection);
    await clearLegacy(member._id);
    await collection.insertOne({
        _id: randomUUID(),
        memberId: member._id,
        codeHash,
        createdAt: new Date().toISOString(),
        expiresAt,
        usedAt: null
    });
}

export async function findValidationCodeRecord(memberId, code, {
    collection = getEmailValidationCodeCollection()
} = {}) {
    const codeHash = hashValidationCode(memberId, code);
    if (!codeHash) {
        return null;
    }

    return collection.findOne({
        memberId,
        codeHash,
        usedAt: null
    });
}

export async function consumeValidationCode(memberId, code, {
    collection = getEmailValidationCodeCollection(),
    now = Date.now()
} = {}) {
    const codeHash = hashValidationCode(memberId, code);
    if (!codeHash) {
        return false;
    }

    const result = await collection.updateOne(
        {
            memberId,
            codeHash,
            usedAt: null,
            expiresAt: { $gt: now }
        },
        { $set: { usedAt: new Date(now).toISOString() } }
    );
    return result?.matchedCount === 1;
}

export async function clearValidationCodesForMemberId(memberId, {
    collection = getEmailValidationCodeCollection(),
    clearLegacy = async id => safeCollectionUpdate(
        'members',
        { _id: id },
        { $set: { validationCodes: [] } },
        { skipCacheInvalidation: true }
    )
} = {}) {
    if (!memberId || memberId === 'script-generator') {
        return 0;
    }

    await clearLegacy(memberId);
    const records = await collection.find({ memberId }, { sort: { createdAt: 1 } }).toArray();
    let deleted = 0;
    for (const record of records) {
        const result = await collection.deleteOne({ _id: record._id });
        deleted += result?.deletedCount === 1 ? 1 : 0;
    }
    return deleted;
}

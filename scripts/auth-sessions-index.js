#!/usr/bin/env node

import { ensureAuthSessionIndexes, getAuthSessionCollection } from '../src/auth/session-storage.js';
import { sengo } from '../src/util/sengoClient.js';

const bucketName = process.env.S3_BUCKET || 'deacon-care-system';
const confirmBucketIndex = process.argv.indexOf('--confirm-bucket');
const confirmBucket = confirmBucketIndex >= 0
    ? process.argv[confirmBucketIndex + 1]
    : null;

try {
    if (confirmBucket !== bucketName) {
        throw new Error(`Write operation requires --confirm-bucket ${bucketName}.`);
    }

    await ensureAuthSessionIndexes(getAuthSessionCollection());
    console.log(`Verified unique jti index for auth_sessions in ${bucketName}.`);
} finally {
    await sengo.close();
}

#!/usr/bin/env node

import {
    ensureAuthRateLimitIndexes,
    getAuthRateLimitCollection
} from '../src/auth/auth-rate-limit.js';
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

    await ensureAuthRateLimitIndexes(getAuthRateLimitCollection());
    console.log(`Verified authentication rate-limit lookup index in ${bucketName}.`);
} finally {
    await sengo.close();
}

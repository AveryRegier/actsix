import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const sengoRequire = createRequire(require.resolve('sengo'));
const {
    HeadObjectCommand,
    PutObjectCommand,
    S3Client
} = sengoRequire('@aws-sdk/client-s3');

const DEFAULT_CHECK_INTERVAL_MS = 60_000;
const markerKey = 'auth/revocation-marker';
const defaultClient = new S3Client({});
let markerEtag;
let markerInitialized = false;
let nextCheckAt = 0;
let markerCheckPromise;

function positiveInteger(value, fallback) {
    const parsed = Number.parseInt(value, 10);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function checkIntervalMs() {
    return positiveInteger(
        process.env.AUTH_REVOCATION_CHECK_INTERVAL_MS,
        DEFAULT_CHECK_INTERVAL_MS
    );
}

function markerBucket() {
    return process.env.S3_BUCKET || 'deacon-care-system';
}

function isMissingObjectError(error) {
    return error?.name === 'NotFound'
        || error?.name === 'NoSuchKey'
        || error?.Code === 'NotFound'
        || error?.Code === 'NoSuchKey'
        || error?.$metadata?.httpStatusCode === 404;
}

export function refreshAuthRevocationMarker({
    client = defaultClient,
    now = Date.now(),
    onChanged
} = {}) {
    if (markerCheckPromise) {
        return markerCheckPromise;
    }
    if (now < nextCheckAt) {
        return null;
    }

    nextCheckAt = now + checkIntervalMs();
    markerCheckPromise = (async () => {
        let currentEtag = null;
        try {
            const result = await client.send(new HeadObjectCommand({
                Bucket: markerBucket(),
                Key: markerKey
            }));
            currentEtag = result.ETag || null;
        } catch (error) {
            if (!isMissingObjectError(error)) {
                nextCheckAt = 0;
                throw error;
            }
        }

        const changed = markerInitialized && currentEtag !== markerEtag;
        markerEtag = currentEtag;
        markerInitialized = true;
        if (changed) {
            onChanged?.();
        }
        return changed;
    })();
    markerCheckPromise = markerCheckPromise.finally(() => {
        markerCheckPromise = null;
    });
    return markerCheckPromise;
}

export async function bumpAuthRevocationMarker({
    client = defaultClient,
    now = Date.now()
} = {}) {
    const result = await client.send(new PutObjectCommand({
        Bucket: markerBucket(),
        Key: markerKey,
        Body: randomUUID(),
        ContentType: 'text/plain'
    }));
    markerEtag = result.ETag || randomUUID();
    markerInitialized = true;
    nextCheckAt = now + checkIntervalMs();
}

export function resetAuthRevocationMarker() {
    markerEtag = undefined;
    markerInitialized = false;
    nextCheckAt = 0;
    markerCheckPromise = null;
}

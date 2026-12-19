import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    bumpAuthRevocationMarker,
    refreshAuthRevocationMarker,
    resetAuthRevocationMarker
} from '../src/auth/auth-revocation-marker.js';

describe('authentication revocation marker', () => {
    beforeEach(() => {
        resetAuthRevocationMarker();
        vi.stubEnv('S3_BUCKET', 'auth-marker-test');
    });

    afterEach(() => {
        vi.unstubAllEnvs();
        resetAuthRevocationMarker();
    });

    it('checks the marker once per interval and invalidates on ETag change', async () => {
        let etag = '"first"';
        const client = {
            send: vi.fn(async () => ({ ETag: etag }))
        };
        const onChanged = vi.fn();

        await refreshAuthRevocationMarker({
            client,
            now: 1_000,
            onChanged
        });
        expect(refreshAuthRevocationMarker({
            client,
            now: 30_000,
            onChanged
        })).toBeNull();

        etag = '"second"';
        await refreshAuthRevocationMarker({
            client,
            now: 61_001,
            onChanged
        });

        expect(client.send).toHaveBeenCalledTimes(2);
        expect(onChanged).toHaveBeenCalledOnce();
    });

    it('starts no timer or background work when requests stop', async () => {
        const client = {
            send: vi.fn(async () => ({ ETag: '"first"' }))
        };
        const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');
        const setIntervalSpy = vi.spyOn(globalThis, 'setInterval');

        await refreshAuthRevocationMarker({ client, now: 1_000 });

        expect(setTimeoutSpy).not.toHaveBeenCalled();
        expect(setIntervalSpy).not.toHaveBeenCalled();
    });

    it('shares one in-flight marker check between concurrent requests', async () => {
        let release;
        const pending = new Promise(resolve => {
            release = resolve;
        });
        const client = {
            send: vi.fn(async () => {
                await pending;
                return { ETag: '"unchanged"' };
            })
        };

        const first = refreshAuthRevocationMarker({ client, now: 1_000 });
        const second = refreshAuthRevocationMarker({ client, now: 1_000 });
        expect(second).toBe(first);
        release();
        await first;
        expect(client.send).toHaveBeenCalledOnce();
    });

    it('retries on the next request after a marker check failure', async () => {
        const client = {
            send: vi.fn()
                .mockRejectedValueOnce(new Error('temporary S3 failure'))
                .mockResolvedValueOnce({ ETag: '"recovered"' })
        };

        await expect(refreshAuthRevocationMarker({
            client,
            now: 1_000
        })).rejects.toThrow('temporary S3 failure');
        await expect(refreshAuthRevocationMarker({
            client,
            now: 1_001
        })).resolves.toBe(false);
        expect(client.send).toHaveBeenCalledTimes(2);
    });

    it('updates the known ETag after publishing a revocation', async () => {
        const client = {
            send: vi.fn()
                .mockResolvedValueOnce({ ETag: '"initial"' })
                .mockResolvedValueOnce({ ETag: '"revoked"' })
                .mockResolvedValueOnce({ ETag: '"revoked"' })
        };
        const onChanged = vi.fn();

        await refreshAuthRevocationMarker({ client, now: 1_000, onChanged });
        await bumpAuthRevocationMarker({ client, now: 1_000 });
        await refreshAuthRevocationMarker({ client, now: 62_000, onChanged });

        expect(client.send).toHaveBeenCalledTimes(3);
        expect(onChanged).not.toHaveBeenCalled();
        expect(client.send.mock.calls[1][0].constructor.name).toBe('PutObjectCommand');
    });
});

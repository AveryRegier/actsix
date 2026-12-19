import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiFetch } from '../site/fetch-utils.js';

describe('apiFetch authentication transport', () => {
    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    it('uses cookies without reading or sending a legacy localStorage bearer token', async () => {
        const getItem = vi.fn(() => 'legacy-token');
        const cookie = vi.fn(() => 'actsix=legacy-token');
        vi.stubGlobal('localStorage', { getItem });
        vi.stubGlobal('document', {
            get cookie() {
                return cookie();
            }
        });
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', {
            status: 200,
            headers: { 'Content-Type': 'application/json' }
        })));

        await apiFetch('/api/session', {
            headers: { 'X-Request-Id': 'request-id' }
        });

        expect(getItem).not.toHaveBeenCalled();
        expect(cookie).not.toHaveBeenCalled();
        expect(fetch).toHaveBeenCalledWith('/api/session', {
            credentials: 'include',
            headers: { 'X-Request-Id': 'request-id' }
        });
    });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const safeCollectionFind = vi.hoisted(() => vi.fn());
vi.mock('../src/util/helpers.js', () => ({
    safeCollectionFind,
    safeCollectionUpdate: vi.fn()
}));
vi.mock('../src/auth/email-validation-storage.js', () => ({
    clearValidationCodesForMemberId: vi.fn(),
    findValidationCodeRecord: vi.fn(),
    storeValidationCode: vi.fn()
}));

import { authenticateUser } from '../src/auth/auth.js';

describe('disabled member email authentication', () => {
    beforeEach(() => {
        safeCollectionFind.mockResolvedValue([{
            _id: 'member',
            email: 'member@example.test',
            tags: ['deacon', 'deceased'],
            validationCodes: [{ code: '123456', expiresAt: Date.now() + 60_000 }]
        }]);
    });

    afterEach(() => vi.restoreAllMocks());

    it('rejects a valid validation code for a deceased member', async () => {
        expect(await authenticateUser('member@example.test', '123456')).toBeNull();
    });
});

import { afterEach, describe, expect, it, vi } from 'vitest';

const randomInt = vi.hoisted(() => vi.fn());

vi.mock('node:crypto', async importOriginal => {
    const original = await importOriginal();
    return {
        ...original,
        randomInt
    };
});

import { normalizeEmailAddress } from '../src/auth/email-normalization.js';
import { generateValidationCode } from '../src/auth/auth.js';

describe('validation code generation', () => {
    afterEach(() => vi.clearAllMocks());

    it('uses cryptographically secure randomness for the full six-digit range', () => {
        randomInt.mockReturnValueOnce(100000).mockReturnValueOnce(999999);

        expect(generateValidationCode()).toBe('100000');
        expect(generateValidationCode()).toBe('999999');
        expect(randomInt).toHaveBeenNthCalledWith(1, 100000, 1000000);
        expect(randomInt).toHaveBeenNthCalledWith(2, 100000, 1000000);
    });

    it('normalizes valid email strings and rejects non-strings', () => {
        expect(normalizeEmailAddress('  Member@Example.Test ')).toBe('member@example.test');
        expect(normalizeEmailAddress(null)).toBe('');
    });
});

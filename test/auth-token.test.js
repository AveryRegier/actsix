import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import jwt from 'jsonwebtoken';
import { generateToken } from '../src/auth/auth.js';

describe('ActSix session token claims', () => {
    let originalSecret;

    beforeEach(() => {
        originalSecret = process.env.JWT_SECRET;
        process.env.JWT_SECRET = 'test-secret';
    });

    afterEach(() => {
        if (originalSecret === undefined) delete process.env.JWT_SECRET;
        else process.env.JWT_SECRET = originalSecret;
    });

    it('creates a unique session ID for each independently issued token', () => {
        const user = { _id: 'member', email: 'member@example.test', tags: ['deacon'] };
        const first = jwt.verify(generateToken(user), process.env.JWT_SECRET);
        const second = jwt.verify(generateToken(user), process.env.JWT_SECRET);

        expect(first.jti).toMatch(/^[0-9a-f-]{36}$/);
        expect(second.jti).toMatch(/^[0-9a-f-]{36}$/);
        expect(first.jti).not.toBe(second.jti);
        expect(first.sessionVersion).toBe(0);
    });

    it('includes the current non-negative member session version', () => {
        const token = generateToken({
            _id: 'member',
            email: 'member@example.test',
            tags: [],
            sessionVersion: 4
        });

        expect(jwt.verify(token, process.env.JWT_SECRET)).toMatchObject({
            id: 'member',
            sessionVersion: 4
        });
    });
});

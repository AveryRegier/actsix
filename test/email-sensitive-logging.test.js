import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const logger = vi.hoisted(() => ({
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn()
}));
const sendMail = vi.hoisted(() => vi.fn());

vi.mock('../src/util/logger.js', () => ({
    getLogger: vi.fn(() => logger)
}));
vi.mock('nodemailer', () => ({
    default: {
        createTransport: vi.fn(() => ({ sendMail }))
    }
}));

describe('email logging', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.stubEnv('USE_FAKE_MAILER', '1');
    });

    afterEach(() => vi.unstubAllEnvs());

    it('does not include recipient or message secrets in email logs', async () => {
        vi.resetModules();
        sendMail.mockResolvedValue();
        const { sendEmail } = await import('../src/util/email.js');

        await sendEmail(
            'member@example.test',
            'ActSix verification code: 123456',
            { text: '123456 is your code', html: '<p>123456</p>' }
        );

        expect(sendMail).toHaveBeenCalledOnce();
        expect(logger.info).toHaveBeenCalledWith('Email sent');
        expect(JSON.stringify(logger.info.mock.calls)).not.toContain('member@example.test');
        expect(JSON.stringify(logger.info.mock.calls)).not.toContain('123456');
    });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../site/fetch-utils.js', () => ({ apiFetch: vi.fn() }));

import { apiFetch } from '../site/fetch-utils.js';
import { ensureLoginStorage, initializeEmailLoginForms } from '../site/email-login-forms.js';

describe('email login storage', () => {
    let elements;
    let cookies;
    let writes;
    let allowCookies;
    let pageWindow;

    beforeEach(() => {
        cookies = new Map();
        writes = [];
        allowCookies = true;
        const form = () => ({ style: {}, addEventListener: vi.fn(), querySelector: vi.fn() });
        const input = value => ({ value, addEventListener: vi.fn() });
        elements = {
            emailLoginForm: { ...form(), email: { value: 'member@example.test' }, requestSubmit: vi.fn() },
            validationForm: form(),
            email: input('member@example.test'),
            validationEmail: { value: 'member@example.test' },
            code: { ...input('123456'), focus: vi.fn() },
            changeEmailBtn: { addEventListener: vi.fn() },
            loginStorageError: { hidden: true },
            loginStorageErrorMessage: { textContent: '' }
        };
        pageWindow = { self: {}, top: {}, isSecureContext: true, location: { href: '' } };
        const document = {
            getElementById: id => elements[id],
            get cookie() {
                return [...cookies].map(([name, value]) => `${name}=${value}`).join('; ');
            },
            set cookie(value) {
                writes.push(value);
                if (!allowCookies) return;
                const [pair] = value.split(';');
                const [name, content] = pair.split('=');
                if (value.includes('max-age=0')) cookies.delete(name);
                else cookies.set(name, content);
            }
        };
        vi.stubGlobal('window', pageWindow);
        vi.stubGlobal('document', document);
        vi.stubGlobal('location', { protocol: 'https:' });
        vi.stubGlobal('localStorage', { setItem: vi.fn(), removeItem: vi.fn() });
        vi.stubGlobal('alert', vi.fn());
        vi.spyOn(console, 'log').mockImplementation(() => {});
        vi.spyOn(console, 'error').mockImplementation(() => {});
        apiFetch.mockReset();
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    it('relies on the server cookie and redirects after embedded login', async () => {
        apiFetch.mockResolvedValue({ token: 'must-not-be-stored', memberId: 'member' });
        initializeEmailLoginForms();
        await elements.validationForm.onsubmit({ preventDefault() {} });
        expect(writes).toHaveLength(0);
        expect(console.log).not.toHaveBeenCalled();
        expect(localStorage.removeItem).toHaveBeenCalledWith('authToken');
        expect(localStorage.setItem).toHaveBeenCalledTimes(1);
        expect(localStorage.setItem).toHaveBeenCalledWith('memberId', 'member');
        expect(pageWindow.location.href).toBe('/');
    });

    it('redirects after top-level login without handling the token', async () => {
        pageWindow.top = pageWindow.self;
        apiFetch.mockResolvedValue({ memberId: 'member' });
        initializeEmailLoginForms();
        await elements.validationForm.onsubmit({ preventDefault() {} });
        expect(apiFetch).toHaveBeenCalledWith('/email-validate', expect.objectContaining({
            method: 'POST'
        }));
        expect(writes).toHaveLength(0);
        expect(pageWindow.location.href).toBe('/');
    });

    it('submits the active form when Enter is pressed', () => {
        initializeEmailLoginForms();
        const emailKeydown = elements.email.addEventListener.mock.calls.find(
            ([eventName]) => eventName === 'keydown'
        )[1];
        const codeKeydown = elements.code.addEventListener.mock.calls.find(
            ([eventName]) => eventName === 'keydown'
        )[1];

        const emailEvent = { key: 'Enter', isComposing: false, preventDefault: vi.fn() };
        emailKeydown(emailEvent);
        expect(emailEvent.preventDefault).toHaveBeenCalledOnce();
        expect(elements.emailLoginForm.requestSubmit).toHaveBeenCalledOnce();

        elements.validationForm.requestSubmit = vi.fn();
        const codeEvent = { key: 'Enter', isComposing: false, preventDefault: vi.fn() };
        codeKeydown(codeEvent);
        expect(elements.validationForm.requestSubmit).toHaveBeenCalledOnce();
    });

    it('does not submit while an input method is composing text', () => {
        initializeEmailLoginForms();
        const emailKeydown = elements.email.addEventListener.mock.calls.find(
            ([eventName]) => eventName === 'keydown'
        )[1];
        const event = { key: 'Enter', isComposing: true, preventDefault: vi.fn() };

        emailKeydown(event);

        expect(event.preventDefault).not.toHaveBeenCalled();
        expect(elements.emailLoginForm.requestSubmit).not.toHaveBeenCalled();
    });

    it('requests storage access during the email submission when cookies are blocked', async () => {
        allowCookies = false;
        document.requestStorageAccess = vi.fn(() => {
            allowCookies = true;
            return Promise.resolve();
        });
        apiFetch.mockResolvedValue({ message: 'sent' });
        initializeEmailLoginForms();
        const submission = elements.emailLoginForm.onsubmit({ preventDefault() {} });
        expect(document.requestStorageAccess).toHaveBeenCalledOnce();
        await submission;
        expect(console.log).not.toHaveBeenCalled();
        expect(apiFetch).toHaveBeenCalledOnce();
        expect(elements.validationForm.style.display).toBe('block');
    });

    it('shows a direct-login fallback when storage access is denied', async () => {
        allowCookies = false;
        document.requestStorageAccess = vi.fn().mockRejectedValue(new Error('denied'));
        initializeEmailLoginForms();
        await elements.emailLoginForm.onsubmit({ preventDefault() {} });
        expect(apiFetch).not.toHaveBeenCalled();
        expect(elements.loginStorageError.hidden).toBe(false);
        expect(elements.loginStorageErrorMessage.textContent).toContain('did not grant cookie access');
    });

    it('rejects insecure embedded contexts', async () => {
        pageWindow.isSecureContext = false;
        await expect(ensureLoginStorage()).rejects.toThrow('requires HTTPS');
    });

    it('rejects a storage grant that does not enable cookies', async () => {
        allowCookies = false;
        document.requestStorageAccess = vi.fn().mockResolvedValue();
        await expect(ensureLoginStorage()).rejects.toThrow('still blocks cookies');
    });
});

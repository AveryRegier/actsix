export function authCookieSameSite() {
    return process.env.ALLOWED_FRAME_HOST ? 'None' : 'Lax';
}

export function authCookieOptions() {
    return {
        path: '/',
        secure: true,
        sameSite: authCookieSameSite()
    };
}

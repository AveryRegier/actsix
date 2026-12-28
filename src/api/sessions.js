import { deleteCookie } from 'hono/cookie';
import { revokeAllAuthSessions } from '../auth/session-storage.js';
import { getLogger } from '../util/logger.js';
import { auditAuthEvent } from '../auth/auth-audit.js';
import { authCookieOptions } from '../auth/auth-cookie-policy.js';

export default function registerSessionRoutes(app) {
    app.post('/api/sessions/revoke-all', async (c) => {
        if (!c.req.memberId || c.req.memberId === 'script-generator') {
            return c.json({ error: 'Unauthorized access' }, 403);
        }

        try {
            const sessionVersion = await revokeAllAuthSessions(c.req.memberId);
            deleteCookie(c, 'actsix', authCookieOptions());
            auditAuthEvent('auth_session_revoked', {
                memberId: c.req.memberId,
                scope: 'all_sessions',
                reason: 'user_requested'
            });
            return c.json({ message: 'All sessions revoked', sessionVersion });
        } catch (error) {
            getLogger().error(error, 'Error revoking all member sessions');
            return c.json({ error: 'Unable to revoke sessions' }, 500);
        }
    });
}

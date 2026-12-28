import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { authenticateUser, clearValidationCodesForMemberId, findMemberByEmail, generateToken, generateAndSendValidationCode, roleForTags, verifyToken } from './auth.js';
import { addContext, follow, getLogger } from '../util/logger.js';
import { recordAuthSession, revokeAuthSession, validateAuthSession } from './session-storage.js';
import {
  allowEmailCodeRequest,
  allowEmailCodeVerification,
  requestClientIdentifier
} from './auth-rate-limit.js';
import { normalizeEmailAddress } from './email-normalization.js';
import { auditAuthEvent, authAuditFingerprint } from './auth-audit.js';
import { authCookieOptions } from './auth-cookie-policy.js';

const publicLoginHelpAssetPattern = /^\/help\/(?:behaviors\/login\.md|images\/login-(?:email|code)-form(?:\.mobile)?\.png)$/;

export default function registerEmailLoginRoutes(app) {
    app.use('*', async (c, next) => await follow(async () => {
        const logger = getLogger();
        try {
            // if they are not logged, sent to a page to gather their email address and send code

            // extract user information from the cookies in the request
            const actsixCookie = getCookie(c, 'actsix');
            if (actsixCookie) {
                const decoded = verifyToken(actsixCookie);
                const authenticated = decoded ? await validateAuthSession(decoded) : null;
                if (authenticated) {
                    if (!['GET', 'HEAD', 'OPTIONS'].includes(c.req.method)) {
                        const origin = c.req.header('origin');
                        const sameOrigin = origin
                            ? origin === new URL(c.req.url).origin
                            : c.req.header('sec-fetch-site') === 'same-origin';
                        if (!sameOrigin) {
                            logger.warn('Rejected cross-origin cookie-authenticated request');
                            return c.text('Forbidden', 403);
                        }
                    }
                    // already logged in
                    c.req.memberId = addContext("memberId", decoded.id);
                    c.req.sessionId = decoded.jti;
                    c.req.role = addContext("role", roleForTags(authenticated.member.tags));
                    logger.info("already logged in, calling next");
                    return await next();
                }
            }

            // Check for JWT in Authorization header (for server-to-server calls)
            const authHeader = (c.req.header('authorization') || '').toString();
            if (authHeader.startsWith('Bearer ')) {
                const token = authHeader.slice(7);
                const decoded = verifyToken(token);
                const authenticated = decoded ? await validateAuthSession(decoded) : null;
                const isServerToken = decoded?.aud === 'actsix-server';
                if (authenticated || isServerToken) {
                    c.req.memberId = addContext("memberId", decoded.id);
                    if (authenticated) c.req.sessionId = decoded.jti;
                    c.req.role = addContext(
                        "role",
                        isServerToken ? decoded.role : roleForTags(authenticated.member.tags)
                    );
                    logger.info("authenticated via Authorization header");
                    return await next();
                }
            }

            // Extract API-key header for scripted generation (fast automation). If provided and matches
            // the configured GENERATION_API_KEY, consider the request authenticated as a script user.
            const generationKey = process.env.GENERATION_API_KEY;
            const xApiKey = c.req.header('x-api-key') || '';

            if (generationKey && xApiKey) {
                const token = xApiKey;
                if (token === generationKey) {
                    // Authenticated as a scripted generator: grant high privileges for seeding
                    const memberId = 'script-generator';
                    const role = 'deacon';
                    // Do not set persistent cookies here; this is for script-based automation only
                    addContext('auth_method', 'generation_api_key');

                    c.req.memberId = addContext("memberId", memberId); // Save memberId as an attribute on the request
                    c.req.role = addContext("role", role); // Save role as an attribute on the request

                    return await next();
                }
            }


            const isHelpContent = c.req.path.startsWith('/help/behaviors/') || c.req.path.startsWith('/help/images/');
            if (isHelpContent && !publicLoginHelpAssetPattern.test(c.req.path)) {
                return c.text('403 Forbidden', 403);
            }

            if(c.req.path === '/signout' || c.req.path === '/site-nav.html' || c.req.path.startsWith('/help') || c.req.path.startsWith("/email") || c.req.path.startsWith("/form") || c.req.path.endsWith(".js") || c.req.path.endsWith(".css") || c.req.path.endsWith(".png") || c.req.path.endsWith(".jpg") || c.req.path.endsWith(".jpeg") || c.req.path.endsWith(".gif") || c.req.path.endsWith(".ico") || c.req.path.endsWith('.md') ) {
                return await next();
            }
            if(c.req.path.endsWith(".html") || c.req.path === "/" ) {
                // otherwise redirect to email login page
                return c.redirect('/email-login.html');
            }
            return c.json({ error: 'Unauthorized access' }, 403);
        } catch (error) {
            logger.error(error, 'Error handling request:');
            return await c.text('500 Internal Server Error', 500);
        }}, (logger) => {
            logger.addContexts({
                requestId: c.req.header('x-request-id') || undefined,
                path: c.req.path, method: c.req.method, url: c.req.url,
                method: c.req.method
            });
        }, () => {
            return { status: c.res.status };
        }
    ));

  app.use('/email*', async (c, next) => {
    addContext('routeType', 'auth');
    return await next();
  });

  app.post('/email-validate', async (c) => {
    const logger = getLogger();
    let email = '';
    let clientIdentifier = requestClientIdentifier(c);
    try {
      const body = await c.req.json();
      email = normalizeEmailAddress(body.email);
      const validationCode = body.validationCode;
      const rateLimit = await allowEmailCodeVerification(email, clientIdentifier);
      if (!rateLimit.allowed) {
        auditAuthEvent('email_code_verification_throttled', {
          subjectHash: authAuditFingerprint(email),
          clientHash: authAuditFingerprint(clientIdentifier)
        });
        c.header('Retry-After', String(rateLimit.retryAfterSeconds));
        return c.text('Too many requests', 429);
      }
      const user = await authenticateUser(email, validationCode);
      if (!user) {
        auditAuthEvent('email_code_verification_failed', {
          subjectHash: authAuditFingerprint(email),
          clientHash: authAuditFingerprint(clientIdentifier)
        });
        return c.text('Invalid email or validation code', 401);
      }
      await clearValidationCodesForMemberId(user._id);
      const token = generateToken(user);
      await recordAuthSession(token, 'email');
      setCookie(c, 'actsix', token, {
        ...authCookieOptions(),
        httpOnly: true,
        maxAge: 361 * 24 * 60 * 60
      });
      auditAuthEvent('email_login_succeeded', {
        memberId: user._id,
        subjectHash: authAuditFingerprint(email),
        clientHash: authAuditFingerprint(clientIdentifier)
      });
      return c.json({ memberId: user._id });
    } catch {
      auditAuthEvent('email_code_verification_failed', {
        subjectHash: authAuditFingerprint(email),
        clientHash: authAuditFingerprint(clientIdentifier),
        reason: 'server_error'
      });
      logger.error('Error during email login');
      return c.text('Internal server error', 500);
    }
  });

  app.post('/email-request-code', async (c) => {
    const logger = getLogger();
    let email = '';
    const clientIdentifier = requestClientIdentifier(c);
    try {
      const body = await c.req.json();
      email = normalizeEmailAddress(body.email);

      const rateLimit = await allowEmailCodeRequest(email, clientIdentifier);
      if (!rateLimit.allowed) {
        auditAuthEvent('email_code_request_throttled', {
          subjectHash: authAuditFingerprint(email),
          clientHash: authAuditFingerprint(clientIdentifier)
        });
        c.header('Retry-After', String(rateLimit.retryAfterSeconds));
        return c.text('Too many requests', 429);
      }
      auditAuthEvent('email_code_requested', {
        subjectHash: authAuditFingerprint(email),
        clientHash: authAuditFingerprint(clientIdentifier)
      });
      
      // first see if the email exists in the members collection
      const member = await findMemberByEmail(email);
      if (!member) {
        return c.json({ message: 'If an eligible account exists, a validation code was sent' });
      }
      
      await generateAndSendValidationCode(member);
      return c.json({ message: 'If an eligible account exists, a validation code was sent' });
    } catch {
      auditAuthEvent('email_code_request_failed', {
        subjectHash: authAuditFingerprint(email),
        clientHash: authAuditFingerprint(clientIdentifier)
      });
      logger.error('Error requesting validation code');
      return c.text('Internal server error', 500);
    }
  });

  const signOutHandler = async (c) => {
    const logger = getLogger();

    if (c.req.sessionId) {
      try {
        const revoked = await revokeAuthSession(c.req.sessionId);
        if (revoked) {
          auditAuthEvent('auth_session_revoked', {
            memberId: c.req.memberId,
            scope: 'current_session',
            reason: 'signout'
          });
        }
      } catch (error) {
        logger.error(error, 'Error revoking active session during sign out');
        return c.text('Unable to sign out', 500);
      }
    }

    try {
      if (c.req.memberId) {
        await clearValidationCodesForMemberId(c.req.memberId);
      }
    } catch (error) {
      logger.error(error, 'Error clearing validation codes during sign out');
    }

    // Clear common auth cookies used across flows.
    const cookieOptions = authCookieOptions();
    deleteCookie(c, 'actsix', cookieOptions);
    deleteCookie(c, 'access_token', cookieOptions);
    deleteCookie(c, 'id_token', cookieOptions);
    deleteCookie(c, 'refresh_token', cookieOptions);

    // Clear client-side cache on logout to prevent cached nav from showing the previous user's links
    const html = `<!DOCTYPE html>
<html>
<head>
  <title>Signing out...</title>
  <script>
    try { localStorage.removeItem('authToken'); } catch (e) {}
    try { localStorage.removeItem('memberId'); } catch (e) {}
    try { sessionStorage.removeItem('actsix.siteNav'); } catch (e) {}
    try { sessionStorage.removeItem('lastNavWasPost'); } catch (e) {}
    window.location.href = '/email-login.html';
  </script>
</head>
<body>Signing out...</body>
</html>`;
    c.header('Content-Type', 'text/html');
    return c.html(html);
  };

  app.get('/signout', signOutHandler);
  app.post('/signout', signOutHandler);
};

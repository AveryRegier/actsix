# Agent Instructions

Use the /caveman skill.

## Architecture Layers

**Respect layer boundaries - do NOT bypass:**

- **Site** (`site/*.html`) - Static pages, client JS for display only
- **Form** (`src/form/*`) - POST handlers → call `/api/*` → redirect browser
- **API** (`src/api/*`) - JSON endpoints → business logic → `safeCollection*`
- **Auth** (`src/auth/*`) - Middleware sets `c.req.memberId`, `c.req.role`
- **Data** (`src/util/helpers.js`) - `safeCollection*` functions only

**Rules:**
- Form layer calls API layer (never direct DB)
- Form → API calls use HTTP with JWT in Authorization header
- API layer contains all validation and business logic
- Use `verifyRole(c, ['deacon','staff'])` for authorization
- Register routes: `export default function register*Routes(app)`

## E2E Guardrails

- E2E specs in `test/e2e/specs/` must drive browser/site flows only.
- No direct API calls from E2E specs: disallow `page.request.*`, raw Playwright `request` HTTP calls, and helper wrappers around those calls.
- If only part of a spec is non-compliant, fix only those tests/lines. Do not delete entire spec files unless the user explicitly requests full-file removal.

# Landing the plane
All work if committed must be to a branch.  Never main or master branch.  Those are for the human to merge if desired.

# Agent temporary docs and plans
Store temporary plans, summaries, and thoughts in the current session's
`plan.md` and `files/` directory under `~/.copilot/session-state/<session-id>/`.
Never place these files in checked-in locations.

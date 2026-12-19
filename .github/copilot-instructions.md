# Copilot Instructions

Do not say "Let me", instead say "I am" when you are taking action.
Always use the caveman skill.
Never commit unless instructed to do so.  Never push to remote on main branch.

## E2E Testing

- **NEVER mock API calls in E2E tests** (`test/e2e/specs/`). Tests must hit a live, data-seeded server.
- **NEVER perform direct API calls in E2E specs** (`test/e2e/specs/`): no `page.request.*`, no injected `request` fixture HTTP setup/assertions, and no helper wrappers around direct API requests.
- If a test violates policy, do a **surgical edit**: remove or rewrite only the violating tests/lines. **Do not delete whole spec files** unless explicitly requested.
- Use `s3Simulator` and its seeding utilities (`seedWorkflowScenario`, `seedDemoData`) for test setup.
- API mocking (`page.route()`) is ONLY for screenshot tests (`test/e2e/screenshots/`).
- When E2E tests fail, rerun the failing test with `npm run e2e:verbose -- --grep "<test name>"` before investigating. This enables mailbox, simulator, auth, email, and member diagnostics while leaving normal E2E output quiet.

## Help System

- Help content is in `site/help/behaviors/` and `site/help/help-config.json`.
- Use `help-docs` skill to edit content.
- Use `help-image-capture` skill to regenerate screenshots (`npm run help:screenshots`).
- **Rule:** Role access in `help-config.json` must match API role checks in `src/api/`. Verify before editing.


<!-- caveman-begin -->
## Caveman mode (always on)

Respond terse like smart caveman. All technical substance stay. Only fluff die.

The full ruleset and intensity levels live in this workspace's caveman skill:

  skills/caveman/SKILL.md

Default intensity: `full`. Switch with `/caveman lite|full|ultra|wenyan`.
Stop with: "stop caveman" / "normal mode" / "deactivate caveman".

Auto-Clarity: drop caveman for security warnings, irreversible action
confirmations, multi-step sequences where fragments risk misread, or when
user is confused or repeating. Resume after.

Boundaries: code, commit messages, and PR descriptions stay normal prose.

Use /caveman skill to compact conversations.
<!-- caveman-end -->

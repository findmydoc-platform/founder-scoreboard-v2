<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

## FounderOps

- Spell `findmydoc` in lowercase and use UTF-8 umlauts in German text.
- For local development, verify the page title is `findmydoc Planning`.
- Keep one-off operational artifacts, reports, plans and private founder drafts or analysis out of Git. Publish private material only on explicit request.
- Deploy only through this repository's GitHub Actions workflows.
- Keep credentials, authorization headers and privileged model access out of browser state, logs, responses, issues and docs.

## Access

- User-accessible database paths must enforce at least the app's role and ownership checks. Deny access when the app has no matching action or permission is unclear.
- Resolve membership and roles through `profiles.auth_user_id = auth.uid()`. Never trust roles from request data, user metadata or the UI.
- Test OAuth and session changes directly. For authorization changes cover allowed and denied calls, including unmapped sessions and the affected role or owner.

## Product boundaries

- Supabase owns planning state. Authorized edits to projected Issues in `findmydoc-platform/management` can flow back through the [webhook](docs/github-webhook-intake.md). File engineering tickets in `findmydoc-platform/founder-scoreboard-v2`.
- Use the [planning hierarchy](docs/planning-hierarchy.md) and [deliverable template](docs/task-template-v2.md). Preserve historical mappings and Focus data without restoring the Execution UI.
- The Decision Log is read-only here. Decisions belong to the CEO. Interactive intake, AI creation and bulk planning remain reserved for the CEO, separate from [scoped API batches](docs/credential-verification.md).
- Reserve [product updates](docs/product-updates.md) for new or substantially expanded UI features. Ask before creating update assets if the benefit is unclear.

## UI

- Follow WCAG 2.2 AA and the WAI-ARIA modal dialog pattern. Aim for 44 px touch targets with at least a 24 px hit area.
- Preserve desktop behavior from 1200 px. Keep controls reachable and horizontal scrolling inside the board, table or strip that needs it.
- Inspect affected breakpoints in the rendered UI. For shell and board changes include the known 1234 px desktop case.

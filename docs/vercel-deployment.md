# GitHub Actions Deployment Workflow

This project deploys only through GitHub Actions workflows. Operators do not run a local manual deploy flow. GitHub Actions owns the deployment workflow directly.

## Target

- GitHub repository: `findmydoc-platform/founder-scoreboard-v2`
- Vercel project: `founder-ops`
- Root directory: `.`
- Current production URL: `https://founder-ops.findmydoc.eu`
- Google Chat app URL: `https://founder-ops.findmydoc.eu/api/google-chat/events`
- GitHub Environments: `preview` and `production`
- Do not assign or move a domain before the user explicitly confirms the final cutover.

## GitHub Environment secrets

Configure these secrets on GitHub Environments, not as repository-level secrets. Production deployment requires them on `production`; the existing preview workflow requires the same set on `preview` if preview deployments are enabled.

```text
VERCEL_TOKEN=
VERCEL_ORG_ID=
VERCEL_PROJECT_ID=
```

Production also requires this GitHub Environment secret for the schema deploy step:

```text
SUPABASE_DB_HOST=
SUPABASE_DB_USER=
SUPABASE_DB_PASSWORD=
```

Use the Supabase shared session pooler on port `5432`: `SUPABASE_DB_HOST` is the pooler host and `SUPABASE_DB_USER` is the pooler user shown under **Connect > Session pooler** in Supabase. The supported pipeline uses this pooler rather than depending on direct-database IPv6 connectivity. These database values are not Vercel runtime environment variables. Keep them only in the GitHub `production` Environment and in local `.env.local` for operator repair work.

Preview validates its Vercel secrets before deployment setup. Documentation-only pull requests omit that setup and do not require deployment secrets. Production steps fail if their required secrets are missing.

## Runtime environment

Runtime app environment variables stay in the Vercel project environment and are pulled by the workflow with `vercel pull`.

Preview and Production must set `REQUIRE_SUPABASE_AUTH=true`. The application fails closed when the variable is missing or invalid; `false` disables authentication only for local `next dev` outside Vercel.
Set `NOTION_DECISION_LOG_TOKEN` and `NOTION_DECISION_LOG_DATA_SOURCE_ID` in both Vercel Preview and Production whenever the Decision Log should be available there.

Set these in Vercel Production:

```text
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=
REQUIRE_SUPABASE_AUTH=true
APP_URL=https://founder-ops.findmydoc.eu
NOTION_DECISION_LOG_TOKEN=
NOTION_DECISION_LOG_DATA_SOURCE_ID=
GITHUB_SYNC_OWNER=findmydoc-platform
GITHUB_SYNC_REPO=management
GITHUB_APP_ID=
GITHUB_APP_CLIENT_ID=
GITHUB_APP_CLIENT_SECRET=
GITHUB_APP_PRIVATE_KEY=
GITHUB_APP_INSTALLATION_ID=
GITHUB_APP_WEBHOOK_SECRET=
CRON_SECRET=
GITHUB_TOKEN_ENCRYPTION_KEY=
GOOGLE_WORKSPACE_CLIENT_ID=
GOOGLE_WORKSPACE_CLIENT_SECRET=
GOOGLE_WORKSPACE_TOKEN_ENCRYPTION_KEY=
GOOGLE_CHAT_WEBHOOK_URL=
GOOGLE_CHAT_SERVICE_ACCOUNT_EMAIL=
GOOGLE_CHAT_PRIVATE_KEY=
GOOGLE_CHAT_DELIVERY_ENABLED=false
FOUNDEROPS_DELIVERY_SECRET=
```

Configure Google Workspace OAuth values only for the environments explicitly approved for their purpose. An isolated Preview may use the approved client after its provider callback and application return URLs are registered. Calendar connections require separately approved Preview configuration. `GOOGLE_WORKSPACE_TOKEN_ENCRYPTION_KEY` is a dedicated base64 value that decodes to exactly 32 bytes and must not reuse `GITHUB_TOKEN_ENCRYPTION_KEY`. Personal Google access and refresh tokens stay encrypted in the service-role-only Supabase vault and never belong in Vercel or Keeper.

Configure operational Chat credentials and activation through [Google Chat operations](google-chat-rollout.md). Runtime notification delivery and the externally dispatched GitHub Actions release publisher use separate admission, secrets and operating procedures. Missing personal DM configuration never falls back to the group webhook.

Application Google login and Workspace reader configuration follow [Google Workspace access](google-workspace-access.md); Calendar OAuth is a separate connection.

Do not configure a shared `GITHUB_SYNC_TOKEN` for production. GitHub issue sync, dependency sync, GitHub comment import, private asset proxying, and issue archival use the configured GitHub App installation token. User-authored comments use the original author's encrypted GitHub App user token; attachments use the uploader's token. Both are stored server-side in Supabase with refresh rotation. Raw GitHub tokens must never be sent to the browser, logged, or returned from API responses.

## GitHub Actions workflow

Workflow: `.github/workflows/dependency-validation.yml`

Every pull request targeting `main` first classifies changed files with the shared `.github/filters/validation.yml` rules. The `Application Validation` and `Migration Integration` jobs still start after successful classification, but omit their work when no changed path requires it. Their summaries state why work was omitted. New commits cancel older validation runs for the same pull request.

| Changed paths | Application validation and Preview | Historical migration tests |
| --- | --- | --- |
| Only `docs/**` or Markdown files | Omitted | Omitted |
| Only `src/**`, `public/**`, `tests/unit/**` or `tests/integration/**` | Required | Omitted |
| Only `package.json` or `pnpm-lock.yaml` | Required | Omitted |
| Database files, scripts, shared test configuration, workflows or other paths | Required | Required |

Each check considers all changed paths, including additions, deletions and renames. A mixed change runs a check if any path requires it. Unknown paths require both checks until an explicit exclusion is added. A path-filter failure fails validation; it does not approve omissions or start a fallback test run.

When required, application validation installs dependencies and Chromium, verifies migration history, runs the complete unit, Storybook and integration test suite, runs lint, and builds the app with its existing credential checks. Package and lockfile changes still receive this validation, including integration tests against the current schema, but omit historical migration tests. The migration job starts a disposable local Supabase stack, runs `test:migrations`, and stops the stack after any attempted startup, including a failed startup.

The required `Dependency Validation` check is a final gate that waits for path classification and both validation jobs. It fails if any of those jobs fails, is cancelled or is unexpectedly skipped. An intentional omission consists of successful jobs with omitted steps. `Migration Integration` therefore blocks this required check whenever its work is required and does not succeed. Dependabot metadata and its artifact remain available to the existing auto-merge workflow.

Workflow: `.github/workflows/deploy-preview.yml`

Preview checks run for internal pull requests targeting `main` and for manual `workflow_dispatch` runs. Fork pull requests retain the existing skipped Preview job. The required check name remains `Deploy Preview`.

For pull requests, the same path filter runs before secret validation and deployment setup. Documentation-only changes complete successfully with an omission summary, without dependency installation, Vercel pulls, backend checks, build or deployment. A filter failure fails the check. Manual runs bypass path filtering and retain the complete deployment flow, including the explicit shared-backend smoke controls.

Preview deployment is optional and requires its own `preview` GitHub Environment secrets and Vercel runtime variables. Missing Vercel secrets fail a required deployment attempt. Fully absent optional Supabase configuration omits the build and deployment steps; partial or inconsistent configuration remains an error under the isolation guard.

GitHub Actions executes the preview flow in this order:

- Pull preview runtime variables with `vercel pull --yes --environment=preview`.
- Build the preview Vercel output from the GitHub Actions preview job.
- Copy tracked project files with `git archive HEAD`, then add the prebuilt output, project metadata, Next.js build metadata, package manifests, and installed `node_modules` into a temporary runner directory that contains no `.git` folder.
- Deploy the prebuilt preview output from that Git-metadata-free runner directory.
- Publish the deployment URL to the workflow summary and the `preview` environment URL.

Workflow: `.github/workflows/deploy-production.yml`

Production deploys start automatically on every push to `main`, which includes merges into `main`. Manual `workflow_dispatch` remains available. A guard job rejects any run that is not on `refs/heads/main` before the protected `production` environment is requested.

GitHub Actions executes the production flow in this order:

- Verify the timestamp migration history and immutable current-schema baseline.
- Assert that the configured Vercel organization and project IDs match the FounderOps production project before contacting Vercel.
- Pull production runtime variables with `vercel pull --yes --environment=production`.
- Build the production Vercel output from the GitHub Actions production job. The Vercel build command is only `pnpm run build`; it does not repeat tests, lint, or policy checks.
- Run `pnpm run deploy:supabase-migrations` on the verified production checkout. The runner refuses a missing baseline ledger or an active GitHub issue sync lock. It checks the exact dry-run set before applying in-order migrations. Out-of-order migrations require a separate release approval.
- Verify the live production database security contract and Auth mapping. Check the exact final ledger, release mode and maintenance evidence again before the production upload.
- Copy tracked project files with `git archive HEAD`, then add the prebuilt output, project metadata, Next.js build metadata, package manifests, and installed `node_modules` into a temporary runner directory that contains no `.git` folder.
- Deploy the prebuilt production output from that Git-metadata-free runner directory.
- Explicitly promote the ready production deployment so the configured production domains receive the deployment. The `--prod` prebuilt upload alone is not treated as the domain cutover contract.
- Treat Vercel's exact `409` response for an already-current production deployment as an idempotent success; unexpected promotion errors still fail the workflow.
- On a healthy app-only deployment, recheck the maintenance fence and reconcile the existing comment outbox idempotently through the protected canonical production endpoint. Do not call the Vercel deployment URL because deployment protection redirects that URL to Vercel SSO.
- Publish the deployment URL to the workflow summary and the `production` environment URL.

`vercel.json` sets `buildCommand` to `pnpm run build`. Vercel still creates the environment-specific `.vercel/output` artifact for the prebuilt deployment, but it does not run the pull-request validation suite again.

`supabase/migrations/20260827064853_current_schema_baseline.sql` is the immutable current-schema baseline. A fresh local database starts from it and then applies later timestamp migrations in order. Production must never replay the baseline over the existing schema.

The production migration ledger is initialized to this baseline and records every later applied migration. The deploy script fails closed when the baseline entry is missing, which prevents the current-schema baseline from being replayed over production.

An out-of-order release requires an authorized administrator to set
`APPROVED_PRODUCTION_MIGRATION_PLAN` on the GitHub `production` environment
before merging. The version 1 JSON manifest contains `pullRequest` (the
number), `base` (previous main SHA), `head` (approved PR head SHA), `tree`
(expected Git merge tree ID), `ledger` (sorted live pre-deploy version
strings), and `pending` (sorted objects with `file` and `sha256`). The
workflow checks the main push, the PR head ref, and the resulting tree. A
squash commit may have a different SHA. The approved path applies only the
listed bytes, under the migration session lock. Existing migration files
cannot be replayed through that path.

Rotate the secret for the next approved release or remove it after successful
deployment. A stale or invalid secret aborts the schema step. A manual dispatch
does not authorize out-of-order SQL. If apply may have completed before the
deployment failed, inspect the live ledger and deployed artifact under the
release procedure before attempting a new run. The approved path cannot
silently replace the observed ledger or reuse the pre-apply approval.

### Production maintenance and recovery evidence

The session pooler user must be the project's Postgres owner. Its project reference must match the canonical project URL in `NEXT_PUBLIC_SUPABASE_URL`. Keep that URL and database credentials in the protected `production` environment. Restrict its deployment branch to `main` and require independent approval for schema releases.

A database operator establishes the external write freeze before the snapshot. Block old and current browser sessions, earlier deployments, API and Skill clients, direct SQL, Data API, service writers and scheduled jobs. Stop GitHub and Google dispatch and drain in-flight work. Retain only verified, deduplicated GitHub journal intake or a recoverable upstream hold. The first deployment requires these external controls because the old runtime predates the database fence. Every later schema change requires the operator to activate the database fence before capture as well.

Record the exact ledger under the freeze. Encrypt the role, schema, private data, Auth and migration archives, store them outside Git and keep the decryption key separately. Back up Storage objects and GitHub Project fields, values and views separately. Restore the same archive with outbound access disabled on an isolated target. Verify every comparison below, keep the signed operator report and digests in private evidence storage, then dispose of plaintext copies and the restore target. Any discrepancy blocks approval.

Include explicit schema and object access control lists (ACLs) and default privileges in the encrypted backup. Record ownership, grantors, grantees, privileges and grant options. A logical dump alone can replace explicit ACLs with implicit defaults. On the isolated target, restore the recorded ACLs and default privileges under the original grantor roles where required. Use authorized role changes without broadening the recorded privileges.

Compare source and restored ownership, explicit ACLs and default privileges for each object and role. Distinguish an absent ACL from an explicit ACL, including an empty one. Check effective privileges through role membership and `PUBLIC`, including schema `USAGE` and grant options. Block approval if any comparison differs. Keep the source unchanged and exclude credentials and ACL exports from logs.

#### Approve a maintenance window

1. After approval to release, hold the deployment job behind the protected environment while the run ID, attempt and exact main SHA are known. Check that the selected commit still represents the approved release.
2. The recovery operator prepares the version 1 JSON manifest below in private storage from the inspected freeze record, live ledger, checkout and verified restore report. Set `PRODUCTION_RECOVERY_MANIFEST` to the exact compact UTF-8 bytes without a trailing newline.
3. A separate release approver checks the original evidence and target independently, signs the exact manifest bytes offline with Ed25519 and sets `PRODUCTION_RECOVERY_SIGNATURE` to the canonical Base64 of the detached signature. The deployment job receives the independent public verification key through `PRODUCTION_RECOVERY_PUBLIC_KEY` in the protected environment. Keep the private key in the operator's separate signing system.
4. Approve only that attempt. Keep the three values in protected production secrets and out of event inputs, checkout, artifacts, build variables, summaries and logs. A migration plan grants only its existing ordering exception.

A security administrator provisions the verification key independently of the manifest and its producer. Restrict key changes to that administrator, audit the fingerprint through a separate channel and require approval for rotation. Block repository or organization fallback values with these names. Protect the workflow and verifier on main with required review. Give the workflow read-only repository access. Use a protected operator account for environment administration. The deployment relies on those controls and the accuracy of the signed freeze and restore results.

Use Node's standard crypto API on the authorized operator systems. The administrator encodes the public key with `publicKey.export({ type: "spki", format: "der" }).toString("base64")`. The approver computes `sign(null, bytes, privateKey).toString("base64")` over the original UTF-8 bytes. The administrator verifies the pair with `verify(null, bytes, publicKey, Buffer.from(signature, "base64"))` before granting the run. Use the same byte sequence from private storage throughout. Pass the approved bytes and signature directly to the protected secret manager. Treat any reserialization or line ending change as new input that requires a fresh signature.

Use strings for identifiers and migration versions. Use UTC timestamps at whole-second precision with a trailing `Z`. Every digest is lowercase hexadecimal SHA-256. Every check listed below must be JSON `true`.

| Object | Required fields |
| --- | --- |
| Root | Numeric `version` 1, `intent` of `apply` or `resume`, `projectRef`, `releaseSha`, `runId`, `attempt`, `ledger`, `pending`, `freeze`, `snapshot`, `restore`. Use the full 40-character commit ID and the GitHub run ID and attempt. |
| Migration binding | `ledger` lists the original sorted live versions from the verified snapshot. `pending` lists every remaining checkout migration in order as an object with `file` and `sha256` of its exact bytes. Keep both lists on a resume. |
| `freeze` | `startedAt`, `checkedAt`, `expiresAt` and checks `legacyRuntime`, `browser`, `apiAndSkill`, `jobs`, `inFlightDrained`, `directDatabase`, `dataApi`, `serviceWriters`, `githubPaused`, `googlePaused`, `journalOnly`. |
| `snapshot` | `id` with 1 to 128 letters, digits, periods, underscores or hyphens, `capturedAt`, `sha256` of the encrypted archive, `storageSha256` and `githubProjectSha256`. |
| `restore` | `snapshotId` and `archiveSha256` copied from the tested archive, `verifiedAt`, `reportSha256` and checks `isolated`, `decrypted`, `roles`, `schema`, `policies`, `sequences`, `rowCounts`, `dataChecksums`, `authBindings`, `encryptedConnections`, `privateTables`, `ledger`, `storage`, `githubProject`, `noDiscrepancies`. |

Size the window from a measured rehearsal. The freeze must precede capture and the isolated restore must finish after capture. Recheck all writers after verification. The runner accepts a freeze check up to one hour old and a window up to eight hours from the start of the freeze. It checks expiry again after the dry run and before application upload. Expiry stops deployment. Both fences stay in place.

#### Recover a failed deployment

Keep the external controls active through any failure, cancellation or retry, including failures before the database guard exists. Inspect the live ledger and the actual application version. A partial application, inconsistent switch or unknown version requires incident investigation. Keep the original encrypted snapshot and journal. Obtain separate authorization for a correction, ledger repair or restore. Secure later journal entries before any restore and compare them against GitHub afterwards.

For an untouched original ledger, renew `apply` evidence. If SQL completed but publication failed, inspect the exact final ledger and frozen database, then issue `resume` evidence for that same commit with the original snapshot, ledger and pending SQL. Update the run and attempt, reconfirm the continuous freeze, refresh its check time and obtain a fresh independent signature. An approved out-of-order retry must still match the original push, manifest and PR. A resume allows publication with all versions recorded and the gate active. It cannot apply any SQL. A release outside the evidence window needs a new verified snapshot and renewed authorization.

#### Reopen after verification

The protected schema job only reads the persistent maintenance row and its operator RPC. The installation migration creates the initial closed row. No deploy job reopens it. A missing, invalid or inconsistent row blocks publication. While maintenance is active the workflow omits both comment endpoints, even on an already-current ledger. A successful health check confirms application readiness for inspection.

While the fence is active, the runtime returns HTTP 503 before starting sessions, callbacks, Skill requests, reconciliation or scheduled jobs. Only the read-only health probe and verified GitHub journal intake remain available. Health does not exercise sign-in. A matching signed redelivery acknowledges the original journal row. The app defers processing to an authorized replay after reopening. Missing credentials, an unavailable RPC, a timeout or an ambiguous result keep the runtime closed.

Inspect queued delivery IDs, original issue and task identities, existing GitHub comment IDs, imported review mappings and uncertain outbound attempts through a separately authorized read-only operator session. Check Google delivery records and signed journal entries before permitting any replay. Confirm the application and Skill versions, access rules, identity links, placement, evidence, retained data and read-only health. Resolve discrepancies before reopening.

Only an authorized database owner may change the single row in `workspace_private.production_maintenance`. Require the expected initial state and exactly one affected row in a transaction. Verify `public.production_maintenance_active()` reports the intended value. Record this separate decision outside Git. Keep external admission and delivery paused. Confirm that old runtimes remain unreachable and no in-flight writer or sender is still active. Clear the manifest, detached signature and any ordering approval from the environment and retain the verification key.

After the owner opens the database, admit only the operator for the Workspace sign-in and Skill checks. Keep Cron, old clients, comment reconciliation, Google and GitHub dispatch and general admission paused. Reconcile any further journal entries by delivery ID and content hash. Test the intended mapped roles and inspect the resulting session and access rules. If a check fails, restore the active fence under operator control and drain any new in-flight work before investigation. Release reconciled work once by durable ID through the existing authenticated workers. Check the original task binding, active job lease, prior provider receipt and final status before widening access. Review uncertain effects at the provider before retrying. Do not retry an uncertain notification or comment automatically.

A healthy app-only deployment requires an exact current ledger, an explicitly open database and cleared manifest and signature. It needs no new restore or operator signature. It rechecks admission before automatic comment reconciliation.

All later schema changes start with `pnpm run db:migration:new <clear_name>` and are committed under `supabase/migrations/`. Add `tests/migrations/<migration-name>.test.mjs` only for data transformations, deletion risk, non-additive structural changes, or authorization boundaries. Ordinary additive changes do not require a migration-specific test. Run `pnpm run verify:migrations`, `pnpm run test:migrations`, and a fresh `pnpm run db:reset` before opening a pull request. Production rollback is forward-only by default: add a corrective migration. Backup restoration and migration-history repair require an explicitly approved incident procedure; the pipeline contains no automatic schema rollback.

Migration-specific tests have the same lifetime as the migration they exercise. Before a validated baseline squash, list the tests that the squash supersedes and explicitly propose removing them with the old migrations. Move durable RLS, permission, or data-integrity behavior into normal integration tests first. The baseline rebuild test remains and changes with the baseline.

Configure all three production database secrets from the values shown under **Connect > Session pooler** in Supabase. To update the password from local `.env.local` without printing it, run from the repository root:

```bash
node --input-type=module -e 'import { readFile } from "node:fs/promises"; import { parseEnvLine } from "./scripts/lib/env.mjs"; const rows = (await readFile(".env.local", "utf8")).split(/\r?\n/).map(parseEnvLine).filter(Boolean); const pair = rows.find(([key]) => key === "SUPABASE_DB_PASSWORD"); if (!pair?.[1]) process.exit(1); process.stdout.write(pair[1]);' | gh secret set SUPABASE_DB_PASSWORD --env production --repo findmydoc-platform/founder-scoreboard-v2
```

## Commit-author deployment errors

For private repositories on the Vercel Hobby plan, Vercel can block deployments when it attributes the deployment to a Git commit author who does not have access to the Vercel team. If this happens, do not rotate `VERCEL_TOKEN`, do not rewrite Git history, and do not introduce a local deploy workaround. The pipeline must keep using GitHub Actions and deploy from the temporary prebuilt artifact directory that intentionally excludes Git metadata.

AI agents handling this repository must inspect the GitHub Actions summary and the deployment inspection fields (`readyStateReason`, `errorMessage`, and `seatBlock`) before proposing changes. A `TEAM_ACCESS_REQUIRED` or commit-author access message is an artifact-staging problem unless the temporary directory is already proven to be Git-metadata-free.

## Observability

Use GitHub Actions job logs and the deployment summary to inspect deployment status. The workflow output URL is the operational source of truth for the deployed environment.

The shared runtime logging contract is documented in [Runtime logging](logging.md). Registered Planning, Task, Workweek, GitHub and notification routes use the same request context and safe proxy/route summaries. Their private transports record actual Supabase Auth, Supabase database, Google Workspace and GitHub HTTP attempts with bounded local phase intervals. Missing proxy data, unknown operations and uninstrumented adapters remain explicit. `RUNTIME_LOG_DETAIL_PERCENT` controls detailed phase retention on the server; the default remains 10 percent. Raising it for a performance measurement series requires a separately approved run. The instrumentation deployment itself does not start such a series.

## Supabase Auth configuration

Configure the provider allowed by the current private Workspace mode. Legacy GitHub login, linking and enforced Google access have different provider/admission requirements; follow [Google Workspace access](google-workspace-access.md) for exact callbacks, verified claims, roster verification, epoch changes and approved cutover/recovery. Do not enable GitHub login unconditionally in Google mode.

Maintain the authoritative `profiles.auth_user_id` binding and valid `profiles.platform_role`. Keep Site URL and return URLs aligned with the approved application origin. [Authentication flow](auth-flow.md) owns server cookie generations, browser recovery and protected-state clearing. GitHub API credentials come from the separate App layer, never browser-supplied OAuth provider tokens.

For supported legacy/linking GitHub sign-in, keep the OAuth App owned by `findmydoc-platform`, not a personal account. Its provider callback is Supabase's `/auth/v1/callback`; the application's `/auth/callback` is a separate allowed return URL. Keep the configured `profiles.github_login` association for GitHub integration identity, not as a substitute for the Auth-user binding. Platform roles remain `ceo`, `founder`, `deputy` and `viewer`.

## GitHub App runtime

Before production GitHub features work, configure the GitHub App owned by `findmydoc-platform`:

- Install the app on `findmydoc-platform/management`.
- Set `GITHUB_APP_ID`, `GITHUB_APP_CLIENT_ID`, `GITHUB_APP_CLIENT_SECRET`, `GITHUB_APP_INSTALLATION_ID`, and either `GITHUB_APP_PRIVATE_KEY` or `GITHUB_APP_PRIVATE_KEY_PATH`.
- Set `GITHUB_TOKEN_ENCRYPTION_KEY` to a base64 value that decodes to exactly 32 bytes.
- Configure the GitHub App user authorization callback URL as `https://founder-ops.findmydoc.eu/api/github-app/callback`.
- Grant the GitHub App read access to organization members so FounderOps can validate the configured team for `@all`. Keep the existing least-privilege Issue and organization Project permissions.
- Set a high-entropy `GITHUB_APP_WEBHOOK_SECRET` and the stable numeric `GITHUB_WEBHOOK_ORGANIZATION_ID` in Vercel Production before the deployment that enables inbound delivery. If either is added after a merge deployment, rerun the protected production workflow on `main` before configuring GitHub. Do not copy the production secret into Preview; preview delivery requires a separate GitHub App or webhook configuration and secret.
- Configure the GitHub App webhook URL as `https://founder-ops.findmydoc.eu/api/github/webhooks`, use `application/json`, keep SSL verification enabled, and subscribe to Issues, Issue comment, Sub-issues, and Issue dependencies events.
- Configure a separate organization webhook at the same URL with the same secret, `application/json`, and SSL verification, and subscribe it only to Projects v2 item events. GitHub does not expose `projects_v2_item` to GitHub App webhooks.
- Add a platform firewall or rate-limit rule for `/api/github/webhooks` before enabling public delivery.
- The webhook endpoint stores only normalized trigger metadata plus a payload hash. Authorized human changes run through FounderOps permissions and are projected back immediately through the GitHub App; denied changes are restored from FounderOps desired state. See `docs/github-webhook-intake.md` for the ownership matrix, locks, activation, and failed-delivery recovery.
- Configure a high-entropy `CRON_SECRET` in Vercel Production. The Vercel Cron Job invokes `GET /api/maintenance/github-webhooks` every five minutes with that bearer credential, recovering retryable and stale post-receipt processing without a manual sync or GitHub Actions workflow.
- Verify that all pending tracked migrations are applied before enabling connection features; vault schema and refresh coordination must match the deployed runtime.

## Planning trash maintenance

Expired planning trash is never purged by a schedule or automatic workflow. The protected `/api/maintenance/planning-trash/github-lifecycle` and `/api/maintenance/planning-trash/purge` endpoints remain available for an explicit operator action.

Both endpoints accept only `x-founderops-maintenance-secret` backed by `FOUNDEROPS_MAINTENANCE_SECRET`. They have no user-session, bearer-token, or Supabase-anon fallback. The server obtains GitHub App credentials internally. Both operations require the explicit service-role client, and physical cleanup remains fail-closed while any matching GitHub lifecycle job is missing or incomplete.

Before a manual production purge, confirm the deployed migration contract, verify the target and maintenance secret, inspect the bounded batch, and obtain explicit approval. Purge does not delete GitHub Issues and retains FounderOps audit records and notification delivery history.

## Verification

Run from the repository root:

```bash
pnpm run verify:migrations
pnpm test
pnpm run lint
pnpm run build
```

`pnpm audit --audit-level=moderate` is an optional manual dependency-security check. It is deliberately not a package wrapper and does not run in pull-request, preview, or production build gates because the advisory result can change without a source change.

If production Supabase env is present locally, also run:

```bash
pnpm run verify:auth
```

## Post-deploy checks

While the maintenance fence is active, limit checks to read-only operator inspection. Run the write checks after an approved reopening.

- Deployment URL opens.
- `/api/health` returns `200` and `status: "ready"` for base Supabase readiness.
- The production workflow reports successful database-security and Auth-mapping verification.
- The configured login provider, linking/admission state and intended mapped accounts work in the actual Workspace mode.
- Reload with a valid session shows either the app or a loading shell, not the login gate.
- GitHub App status stays connected after reload and the central header action reconnects when the encrypted user token is missing, revoked, expired beyond refresh, or mapped to a different GitHub login.
- CEO user can edit tasks.
- Founder user cannot edit CEO-only metadata.
- GitHub avatar images load.
- GitHub Actions job logs show no production errors.

Useful commands are not part of the operator flow anymore; use the GitHub Actions run and summary instead.

## Preview authentication and database isolation

Production and Preview use the same Vercel project with separate environment variables. Preview deployment is optional. If no Supabase endpoint or key is assigned to Preview, the workflow skips its build and deployment. A partial configuration remains an error, including alternative Supabase variable names that the guard cannot validate. To enable deployment, configure an isolated hosted Supabase project and matching legacy anon/service-role JWT keys for Preview. `REQUIRE_SUPABASE_AUTH` must remain `true`. The workflow validates these settings before building and rejects the production project reference configured in `PRODUCTION_SUPABASE_PROJECT_REF`. Update that reference when the production database changes.

Preview Google login enforces the same Workspace group, verified identity, profile binding and session rules as Production. Register the isolated Supabase provider callback in the approved Google client, and the exact protected deployment return URL in the isolated Supabase Auth settings. Configure the existing Workspace reader federation to trust only this Vercel project and its approved environments. Keep deployment protection enabled. Never copy production sessions or integration credentials into a test environment.

Set a trusted HTTPS `APP_URL`, or leave it unset in Preview to use the platform-provided `VERCEL_URL`. Request Host headers cannot select a login return origin. Production still requires its configured `APP_URL`.

Set `NOTION_DECISION_LOG_ENABLED=false` in an isolated test deployment to prevent Notion requests without replacing or deleting existing sensitive credentials. The integration remains enabled by default.


### Explicit shared-backend auth smoke test

A bounded auth smoke test may use the production backend only after explicit operator approval. Dispatch `Deploy Preview` manually on the intended branch with `shared_backend_auth_smoke=true` and `expected_sha` equal to the full checked-out commit SHA. The guard rejects automatic events, missing or mismatched SHAs, disabled authentication, and keys that do not match the selected backend. Normal Preview runs still require an isolated database.

The Vercel project has no connected Git repository, so branch-scoped Vercel variables are unavailable. Store temporary smoke configuration as the `AUTH_SMOKE_ENV_JSON` secret on the GitHub `preview` Environment. Only an explicitly selected manual smoke run reads this secret. The guard checks the exact commit before writing the approved Supabase, Workspace reader, origin, authentication, and integration-disable settings into the runner's build environment and prebuilt runtime. Automatic Preview runs continue to use ordinary Vercel Preview configuration. Set `NOTION_DECISION_LOG_ENABLED=false` and `GOOGLE_CHAT_DELIVERY_ENABLED=false`. Keep deployment protection and existing Workspace membership checks enabled. The callback contains `next` and a per-login `login` query parameter. For a shared-backend smoke run, register the complete generated return URL for the current attempt. A bare `/auth/callback` entry can fail the allowlist match and fall back to the production Site URL. Verify schema compatibility before deployment. This workflow does not apply migrations.

Use an already mapped, Google-linked account. Test login, reload, multiple tabs, explicit session refresh, and local session clearing. The normal logout action is global and must not be used with an active production account during this smoke test. Do not change roles, provider policy, token lifetimes, or planning data. Remove the test deployment, temporary smoke secret, and added callback URL afterward. Report the tested commit and any excluded or blocked checks without recording credentials or token values.

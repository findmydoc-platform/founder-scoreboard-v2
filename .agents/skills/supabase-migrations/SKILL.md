---
name: supabase-migrations
description: Use for creating, reviewing, testing or deploying FounderOps Supabase migrations, squashing the baseline or repairing migration history. Skip general Auth, Storage and schema questions.
---

# FounderOps migrations

- Use a new timestamp migration. Only apply local changes to a disposable database. Production runs through [GitHub Actions](../../../docs/vercel-deployment.md#github-actions-workflow).
- Get explicit approval before dropping tables, schemas or columns, truncating, deleting broadly, overwriting data destructively, disabling RLS, rotating or deleting credentials, or changing the production source of truth. Never expose credentials.
- Match direct calls to the app action, caller, owner and writable fields. Enable RLS on exposed tables. Check grants, policies, views, triggers and function execution together.

## Verify the change

- Follow the [migration checks and test criteria](../../../docs/vercel-deployment.md#migration-changes). For a transition test, load representative rows on the previous schema, apply the migration and verify keys, values and counts.
- For access changes, test allowed and denied calls with the affected roles and unmapped sessions. Run `pnpm run verify:database-security -- --local` on the running local stack. Adjust the relevant guard if the access contract changes.
- Use `verify:auth` only for an authorized identity mapping check against a known target. It reads the configured project.
- Distinguish prepared, locally applied and deployed SQL when reporting changes.

## Baseline squash only

- Preserve required bootstrap data, including Storage buckets. Exclude historical backfills.
- Follow the [recovery procedure](../../../docs/vercel-deployment.md#production-maintenance-and-recovery-evidence). Back up roles, schema, data and ledger separately. Create a SHA-256 manifest and encrypt the archive with `age`. Restore on isolated PostgreSQL 17 and compare normalized schema, row counts, sequences and deterministic checksums. Repair the remote ledger only with explicit approval.
- Immediately remove plaintext dumps and the disposable database after verification. Keep the key separately in the approved recovery vault. Delete the encrypted backup and key 14 days after verified cutover.

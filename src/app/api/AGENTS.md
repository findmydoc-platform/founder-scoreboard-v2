# API routes

- Identify each caller. Authorize the specific action through `authorizeCredentialAction` or validate the external caller's credential. Keep public and local-only entry points explicit.
- Validate input before side effects. Make retries idempotent or lock-protected and persist transitions before reporting success.
- GitHub routes handle HTTP and authorization. Delegate projection to `projectTaskToGitHub`.
- For new or materially changed Planning reads, follow the [read contracts](../../../docs/planning-item-read-contracts.md).

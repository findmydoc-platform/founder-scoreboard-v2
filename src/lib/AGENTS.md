# Server and browser access

- Use the browser session adapter in the client. Authorize server actions through `authorizeCredentialAction`. Keep raw clients, credentials and transports in `credentials/internal/`.
- Follow the [GitHub mutation contract](../../docs/github-api-idempotency.md). After an uncertain write, check the remote state before retrying. Keep task projection in `projectTaskToGitHub`.
- Preserve each [Planning reader's scope](../../docs/planning-item-read-contracts.md), including complete outputs and bounded calls.

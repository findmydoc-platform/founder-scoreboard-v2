# Tests

- Use unit tests for isolated logic, Storybook for rendered interactions and local integration tests for critical flows. Never connect tests to production.
- Assert behavior and public contracts. Avoid tests of instruction text, source fragments or file layout.
- Test permissions and integrity on the current schema with minimal fixtures. See [upgrade checks](../docs/vercel-deployment.md#migration-changes).
- Verify [Planning reads](../docs/planning-item-read-verification.md) against independent expected results and real local SQL.

# Tests

- Use unit tests for isolated logic, Storybook for rendered interactions and local integration tests for critical flows. Never connect tests to production.
- Assert behavior and public contracts. Avoid tests of instruction text, source fragments or file layout.
- Test schema transitions with the ordered migration helpers and [risk criteria](../docs/vercel-deployment.md#migration-changes).
- Verify [Planning reads](../docs/planning-item-read-verification.md) against independent expected results and real local SQL.

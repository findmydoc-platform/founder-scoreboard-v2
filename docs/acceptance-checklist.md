# Manual acceptance checklist

Use these repeatable checks against an identified commit/environment with controlled accounts and disposable planning data. Record results outside the repository. External sends, provider changes and production data changes require their existing operator authorization. A source merge or successful build is not live acceptance.

## Prerequisites and session lifecycle

- Validate migrations, ordinary tests, lint and build through the supported development/CI procedure. Use `verify:auth` for configured profile/role mappings; it does not prove live Directory membership.
- Confirm the environment's actual legacy/linking/Google mode. Use the configured sign-in action; local development creates the seeded session without contacting a provider.
- Reload, reopen the browser and resume after standby. Protected data must not appear before authorization and a valid reload must not flash an incorrect login gate.
- Check `GET /api/health` for base readiness. It is not an integration or full authorization test.
- Exercise session refresh, local clear, account replacement and normal global logout with suitable test accounts. Delayed responses must not restore old cookies or protected data. Temporary failures must not clear a usable local session.
- Inspect an unmapped account and Viewer/Founder/Deputy/CEO access. Temporary administrator correction must expire and must not grant CEO or Initiative approval governance.

See [Authentication flow](auth-flow.md) and [Workspace acceptance/recovery](google-workspace-access.md#acceptance-and-recovery) for linking, epoch, membership-deadline and explicit Bearer checks. Do not use global logout for a shared-backend smoke account with an active production session.

## Planning creation and editing

1. Create each permitted item type using the current hierarchy. Check parentless Initiatives and Deliverables, Initiative approval requirements and the mandatory active Deliverable parent for Sub-Issues.
2. Submit invalid content and simulate a definite server rejection. Keep entered values, visible error/focus and the original creation request ID. Correct and retry.
3. Exercise an unconfirmed creation result. Check the existing operation instead of creating a duplicate. If creation succeeds but approval fails, preserve the created item and explain that partial result.
4. Open the same item from Planning and as a full page. Verify three local tabs, direct children in Overview and type-specific actions. The stored update date and time appear below the title in both views. Child title and "Öffnen" open the same item with keyboard support; free row space remains non-interactive. Sub-Issues are not independent board cards.
5. Save Overview content, a direct status/owner/planning change and multiple Evidence links under the applicable permissions. Cancel Overview and verify that confirmed direct changes remain.
6. Change the item from another test session. Verify revision conflict, preserved draft, current-server comparison and explicit permitted resave. An uncertain save must not be blindly repeated.
7. Navigate, switch tabs, close or reopen full view with a dirty draft. Verify discard/stay behavior and focus restoration.
8. Change Kanban status through direct control and drag/drop where allowed, then reload. In Edge on macOS, verify one native moving card preview and a faded source card. Repeat drags, cancel, leave the board and drop; previews must clear and a successful drop must update the existing item once. Check lock reasons and the authorized completed-item reopen flow.

Use the [Planning Item UI contract](planning-item-ui.md) for exact counts, error placement, unsupported controls, keyboard behavior, scroll ownership and responsive parity. Inspect the relevant repository viewport sizes, focus visibility, modal background lock and absence of page-level horizontal scrolling.

## Comments, blockers, relationships and Review

- Post a comment with an attachment and mention. Once safe recovery capture accepts the text, verify an empty, focused composer at the same viewport position and one ordinary submitted entry below it. Submit another while the first request is unresolved, complete responses out of order and verify stable newest-first submission order. Navigate away and back while both continue.
- Delay GitHub delivery and verify app-storage confirmation completes independently. Lose a response before or after storage, perform an actual same-tab reload and check the authorized submission receipt. Confirm the existing comment without another POST or duplicate side effects. An empty early discussion read or missing receipt must remain unconfirmed.
- Switch tabs, items and detail views with unsent drafts. Each item's draft must return within the session; a full reload must not restore unsent text. Late results must preserve newer writing. Test logout, account replacement, expiry and denied access so protected drafts, recovery capture and stale responses cannot reveal another account's content.
- Confirm an app-storage rejection. Retain the text and failure message at the entry and use "Erneut versuchen" to retry its original identity and submission time. Repeat clicks and attempts, lose a retry response and complete another comment concurrently. Success must replace the same entry without duplicates, reordering or changes to a newer draft. Unknown outcomes offer a receipt check instead of resend. Existing GitHub badges and actions remain unchanged.
- Simulate browser-storage capture failure. Keep the composer text and show its error without starting a POST.
- Report reason, impact and requested help for a blocker. Keep the report distinct from a `blocked_by` relationship and verify the existing status effect.
- Add/remove an authorized dependency. Check direction, inverse deduplication, neutral duplicate suppression, counts, protected endpoints and local rollback after rejection.
- Close a Deliverable without qualifying evidence through the detail control and Kanban drag/drop. Verify the item stays in place and the error identifies the missing evidence. An Issue link alone does not qualify.
- Add a valid link or link a pull request on the Deliverable or an active direct Sub-Issue. Close the Deliverable and verify the activity records the selected URL, source and completion time. Reopen and verify a later closure checks current evidence again.
- Complete a Sub-Issue without evidence. Verify it remains reachable from the parent detail.

## Backlog, Kanban and compatibility

- Create a Deliverable and verify it appears only in Backlog. Move it to the Board, then return an unfinished card to Backlog. Reload and verify status, priority and rank are preserved. Reopen a completed card before returning it.
- Verify a Founder can move their own Deliverables under the assignment rule and cannot move another person's. Verify CEO and Deputy can move permitted cards and manage priority and rank.
- Check that an unapproved or absent Initiative does not prevent an otherwise eligible Deliverable from moving to the Board. Check Initiative approval separately.
- With more than 20 completed cards, verify the initial page, total, further loading and search for an off-page card. Verify no age based removal.
- Withdraw an eligible Initiative with a reason and current approval revision. Verify the resulting planning state, permitted restoration and rejection rollback. Reject withdrawal of a Deliverable, including one with historical proposal data. Verify eligible trashed Deliverables can still be restored.
- Delete only an empty Epic with authorized operational-lead access and a current revision. Reject non-empty, stale and unauthorized deletion.
- Check historical Initiative URLs and retired Execution, Sprint and Review redirects. Legacy Focus storage must not restore visible Execution UI.

## GitHub and Google Chat

- Confirm installation availability separately from the personal author connection. A missing author connection must not block Issue projection.
- Run explicit single/bulk sync on eligible Deliverables/Sub-Issues. Check parent-first processing, explicit creation intent, stable markers, queue/error state and duplicate prevention. Strategic items have no projection.
- Use a Viewer to verify allowed sync/import reads and denied field/comment writes. Deliver authored comments with the original author's connection, even when another actor triggers synchronization. Reconnect and reconcile waiting comments without duplication.
- For separately approved webhook acceptance, verify an authorized structured edit, rejected/locked edit correction, comment refresh, dependency/Sub-Issue change and managed Project field. Inspect durable receipt, final state and Cron recovery under the [webhook contract](github-webhook-intake.md).
- Verify Chat disabled mode, readiness, one controlled digest/DM, missing-DM failure without group fallback, preference opt-out and explicit retry using [Google Chat operations](google-chat-rollout.md). Keep operational messages separate from release publishing.

## Workweek and Decision Log

Check owner-private draft isolation, selected-week/context behavior, stale-context 409, published-only team calendar, range/history completeness and reconnect/refresh/disconnect. Under controlled provider faults, preserve journal-based reconciliation and avoid repeating uncertain mutations. The [credential contract](credential-verification.md) defines owner, permit and provider boundaries.

Decision Log is a mapped-reader Notion view with external source/form/archive links. Check safe unavailable configuration/provider states and reader access. Do not expect an application edit/confirmation action or mutate retired local Decision Log tables.

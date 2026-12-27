# GitHub Webhook Write Contract

FounderOps remains the source of truth and desired state for planning. GitHub is an authorized editing surface for existing projected Issues, not an independent planning database. A signed webhook is therefore a request to run the same FounderOps domain command as the person who caused the GitHub change. The GitHub App is only the actuator that projects the resulting FounderOps state back to GitHub.

The production endpoint is `POST /api/github/webhooks`. It accepts GitHub JSON webhook requests up to 2 MiB and handles Issue, Issue comment, sub-issue, dependency, and Projects v2 item events.

## Processing model

The endpoint performs these steps in order:

1. Verify `X-Hub-Signature-256` against the exact raw request bytes before parsing JSON.
2. Validate `X-GitHub-Delivery`, `X-GitHub-Event`, the configured GitHub App installation or organization identity, repository allowlists, and stable resource identities.
3. Persist content-free trigger metadata and the raw payload hash in a service-only journal. A delivery ID is unique; a replay with a different event or payload hash is a conflict.
4. Schedule the matching processor immediately in the same webhook execution after the durable response has been created. This is not a later manual synchronization step.
5. Reload current GitHub state with the GitHub App installation token and prove that its resource timestamp and action result still match the journaled event. A Project edit whose item observation has been superseded is ignored. The current delivery governs the newer status.
6. Resolve exactly one existing FounderOps item and the human actor by stable numeric GitHub user ID.
7. Run the normal FounderOps domain command with that actor's current role, ownership, parent, and completion permissions.
8. Enqueue and dispatch desired state for an accepted command or a rejected current managed change.

The HTTP response confirms durable receipt, not completion of the post-response processor. Failed processing is retained and retried automatically; it never requires a person to start a separate sync.

The journals never retain Issue title, body, labels, milestone, comment body, authorization headers, signatures, or the full payload. They retain only stable identities, bounded action metadata including the previous and current Project option IDs, timestamps, and `payload_sha256`. Both journal tables are inaccessible to `public`, `anon`, and `authenticated`; only narrow service-role grants and security-definer RPCs can claim and finalize work.

## Identity and authorization

- The webhook `sender.id` must map to exactly one active FounderOps profile through `github_app_user_tokens.github_user_id`. The mutable login is display-only and never authorizes a change.
- A GitHub App or bot sender is an idempotent no-op. App projections cannot authorize themselves through their own webhook.
- An unmapped person, ambiguous item mapping, unsupported value, or denied FounderOps command cannot mutate FounderOps.
- Missing or ambiguous Issue mappings never create a FounderOps item. This contract applies only to Issues already projected by FounderOps.
- A denied or invalid managed change is immediately overwritten with FounderOps desired state through the GitHub App identity.

## Ownership matrix

| GitHub surface | Accepted inbound intent | FounderOps behavior |
| --- | --- | --- |
| Issue title | Exact `[Deliverable]` or `[Sub-Issue]` managed title | Update through the normal item command when authorized; otherwise restore the FounderOps title. |
| Issue body | Exact FounderOps sections plus the matching `founderops-task-id` marker | Update represented brief fields inside the managed region. Preserve surrounding text and headings within a field. FounderOps projects the Evidence list. Retired Definition of Done and Evidence Required headings in legacy bodies do not become active fields. |
| Assignee | Assign one GitHub user with a stable FounderOps mapping | Update owner when authorized. Unassigning or assigning an unmapped user is restored because FounderOps requires a desired owner. |
| Issue state | `closed` or `reopened` | Map to `Erledigt` or the explicit `Erledigt -> Offen` reopen command when the person is authorized. |
| Priority labels | Add `p0-urgent`, `p1-high`, `p2-medium`, or `p3-low` | Update Deliverable priority. Removing a managed priority label is restored from FounderOps. |
| `blocked` label | Add the label | Move to `Blockiert` when authorized. Removing it is restored from FounderOps desired state. |
| Projection-only labels | `task`, `deliverable`, `sub-issue` | Never mutate FounderOps; mismatches are restored. |
| Retired labels | `review:ready`, `changes-requested` | Reconciliation removes these labels from managed Issues. |
| Milestone | Add or remove | GitHub-owned and preserved. No FounderOps command or corrective writeback is produced. |
| Native sub-issue relationship | Add a mapped Sub-Issue below a mapped Deliverable | Reparent through the normal FounderOps command when authorized. FounderOps requires every Sub-Issue to have a parent, so removal is restored. |
| Native dependency | Add or remove a mapped blocked-by relationship | Run the normal relationship command when authorized; otherwise restore both Issues. |
| Issue comment | Create, edit, or delete | Refresh only the external-comment projection. Historical Review mirrors are suppressed by their retained identifiers. Discussion stays open after completion. Pull-request comments are ignored. |
| Project membership | Create, delete, archive, restore, or convert | FounderOps owns membership. Missing or archived managed items are projected back; reorder events are ignored. |

All documented `sub_issues` actions (`parent_issue_added`, `parent_issue_removed`, `sub_issue_added`, and `sub_issue_removed`) and `issue_dependencies` actions (`blocked_by_added`, `blocked_by_removed`, `blocking_added`, and `blocking_removed`) are allowlisted explicitly. Future action names are ignored until the contract is extended deliberately.

Issue actions are likewise limited to `edited`, `assigned`, `unassigned`, `closed`, `reopened`, `labeled`, `unlabeled`, `milestoned`, `demilestoned`, `field_added`, and `field_removed`. Relationship processing reloads both Issue versions plus the child's current parent or blocked-by set before it runs a FounderOps command, so delayed add/remove deliveries cannot authorize a later relationship state.

## Managed Issue fields

GitHub sends organization Issue-field changes as `issues.field_added` and `issues.field_removed`. The journal retains only the bounded field name. The processor reloads the current Issue-field value through GraphQL before applying policy, so webhook payload values never become desired state or stored content.

| Issue field | FounderOps field and validation |
| --- | --- |
| Priority | `Urgent -> P0`, `High -> P1`, `Medium -> P2`. GitHub `Low` is ambiguous between FounderOps P3 and P4 and is restored. |
| Target date | Deliverable deadline. |

Other Issue fields are GitHub-owned and ignored. Removing a managed Issue field is treated as an explicit empty value and is accepted only where the normal FounderOps command permits it; otherwise the desired value is restored.

## Managed Project fields

`projects_v2_item` is accepted only for the configured stable organization and configured FounderOps Project. The current item and field value are reloaded through GraphQL.

| Project field | FounderOps field and validation |
| --- | --- |
| Status | `Backlog` parks a Deliverable and preserves its working status. `Todo`, `In Progress`, `Blocked`, and `Done` put it on the board and set its status. A Sub-Issue changes only its own working status. |
| Workstream | Deliverable workstream. |
| Evidence URL | A single `http` or `https` evidence link. A valid changed URL moves to the front of the current list. Removing the GitHub value leaves the FounderOps list intact and restores its first link. |
| Priority | `Urgent -> P0`, `High -> P1`, `Medium -> P2`. GitHub `Low` is ambiguous between FounderOps P3 and P4 and is restored. |
| Target date | Deliverable deadline. |

Other Project fields and reorder events are GitHub-owned and ignored. A managed value that cannot be represented without guessing is restored from FounderOps.

For a Project status command, the verified payload carries distinct `changes.field_value.from.id` and `.to.id` values from the configured Status field. The `from` option must match the canonical FounderOps status projection, and `to` must match the current value reported by GitHub for the exact project, item, and Issue. The task revision must predate the edit and still match when FounderOps saves the command. A missing transition or a changed task revision triggers reconciliation of the linked Issue. Bot deliveries are ignored.

## Completion

An authorized Deliverable completion requires a current valid link or linked pull request on the Deliverable or a direct active Sub-Issue. FounderOps saves the chosen evidence and its source in the same transaction. A completed Deliverable must be reopened before it can return to Backlog. Sub-Issues can complete without evidence. A rejected command leaves the local state intact and queues correction for the confirmed Issue.

## Delivery states and recovery

Response behavior:

| Condition | Response |
| --- | --- |
| Signed `ping` | `200` |
| New verified delivery persisted | `202` |
| Exact replay already persisted | `200` |
| Signed event or action outside the active contract | `204` |
| Invalid signature, headers, payload, installation, organization, or repository | `4xx` |
| Missing runtime configuration or unavailable storage | `503` |

Processors use leases and finalize each delivery as `processed`, `ignored`, `retry_scheduled`, or `failed`. Generic processing errors use bounded exponential delay and become terminal after five attempts. Corrective projections have their own five-attempt outbox lifecycle; the delivery remains retryable while its projection is pending and becomes terminal with it. A Vercel Cron Job calls `GET /api/maintenance/github-webhooks` every five minutes, drains both queues, and reclaims ready or stale work in batches of at most 25. It is protected by the Vercel `CRON_SECRET` bearer credential. Unresolved terminal failures and a projection dispatch that cannot be finalized durably return `503`; terminal failures include only grouped status reasons, never payload content. An operator may archive an unreplayable terminal delivery with `archived_at` and `archive_reason`: its original failure metadata remains retained and visible in maintenance output, but it is neither reclaimed nor counted as an unhealthy current queue state.

GitHub itself does not automatically redeliver failed HTTP deliveries. Inspect the GitHub App's **Advanced -> Recent deliveries** for transport failures and use **Redeliver** only after the endpoint is healthy. Internal post-receipt failures are recovered from the journal by the Vercel Cron Job unless an operator has explicitly archived the retained terminal delivery; archived rows must not be replayed.

## Activation checklist

1. Merge through the protected production workflow so the additive migration and application deploy together.
2. Set `GITHUB_APP_WEBHOOK_SECRET`, `GITHUB_APP_INSTALLATION_ID`, `GITHUB_WEBHOOK_ORGANIZATION_ID`, and a high-entropy `CRON_SECRET` in Vercel Production. A Vercel environment change requires a new protected deployment.
3. No GitHub Actions secret is required for webhook recovery. Vercel supplies `CRON_SECRET` as the bearer credential for the production Cron invocation.
4. Configure the GitHub App webhook URL as `https://founder-ops.findmydoc.eu/api/github/webhooks`, use `application/json`, keep SSL verification enabled, use the same high-entropy webhook secret, and subscribe to `issues`, `issue_comment`, `sub_issues`, and `issue_dependencies`.
5. Configure a separate organization webhook at the same URL with `application/json`, SSL verification, and the same secret. Subscribe that organization webhook only to `projects_v2_item`; GitHub exposes this event to organization webhooks, not GitHub App webhooks.
6. Grant the GitHub App the existing least-privilege Issue and organization Project access needed for read/write projection calls, plus read access to organization members for `@all` team validation.
7. Keep the App installation restricted to the approved repositories and add a platform firewall or rate-limit rule for `/api/github/webhooks`.
8. Verify a signed `ping`, an authorized structured Issue edit, a locked or unauthorized edit that is corrected, comment create/edit/delete, one managed Project field, one sub-issue change, and one dependency change. Confirm both journal completion and the final FounderOps/GitHub state.
9. Confirm the Vercel Cron Job runs after production deployment and that its invocation reports no projection dispatch failure and zero outstanding or terminal deliveries before relying on the scheduled path.

Preview must not receive the production webhook secret. Preview testing requires a separate GitHub App or webhook configuration, endpoint, organization identity, and secret.

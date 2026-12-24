# FounderOps Planning Items API

The FounderOps Planning Items API exposes the current planning hierarchy through personal tokens. Its source is `tasks`; Epic, Initiative, Deliverable, and Sub-Issue are all planning-item types in that one model.

`/api/team/planning-items/v2/*` is the supported contract. It accepts only current Epic and `parentTaskId` forms. V1 has been removed.

```text
Epic
└── Initiative
    └── Deliverable
        └── Sub-Issue
```

CEO, Deputy, and Founder profiles can read safe planning context and create planning items within their role. Viewer profiles cannot issue or use tokens. Every request is attributed to the profile that issued its personal token.

## Authentication and scopes

Create and revoke personal tokens in **My Profile → API Access**, then send the token as a bearer credential:

```http
Authorization: Bearer fmd_ti_<opaque-token>
```

Every token includes:

- `read:planning-context`
- `write:planning-items:create`

Optional, default-off scopes are issued only when selected while creating the token:

- `write:planning-items:update` — update an existing item, including its directed task dependencies.
- `write:planning-items:delete-empty` — CEO and Deputy only; delete an empty Epic.
- `write:planning-items:github-sync` — request GitHub projection for a Deliverable or Sub-Issue only.

Create, update, delete, and approval commits require a UUID `Idempotency-Key`. Repeating the same canonical request with the same key returns the stored result. Reusing it for different input returns `409 Conflict`.

```http
Idempotency-Key: 5e627de3-8e91-47ba-8c3f-e06ed8e26059
```

## Access metadata

Every response produced after an active personal token has been recognized includes an additive `_meta` object. It identifies the requested operation and mode, the safe token hint, granted and required scopes, any missing scopes, and the remaining token lifetime. `expiresAt` is authoritative; `remainingSeconds` is calculated from the same database timestamp in `evaluatedAt` and is never negative.

```json
{
  "_meta": {
    "operation": "planningItems.update",
    "mode": "preview",
    "access": {
      "evaluatedAt": "2026-08-19T10:00:00Z",
      "decision": "allowed",
      "token": {
        "hint": "…a8F31x",
        "grantedScopes": ["write:planning-items:update"],
        "expiresAt": "2026-09-03T10:00:00Z",
        "remainingSeconds": 1296000
      },
      "requiredScopes": ["write:planning-items:update"],
      "missingScopes": []
    }
  }
}
```

A valid token without all required scopes receives `403 Forbidden`, `code: "INSUFFICIENT_SCOPE"`, `decision: "denied"`, and a `WWW-Authenticate` challenge. Preview or commit execution does not start. Missing credentials receive `401` with `TOKEN_REQUIRED`; unknown, revoked, and expired tokens remain intentionally indistinguishable as `TOKEN_INACTIVE` and expose no token metadata. Token-management endpoints are session-authorized and do not use this bearer-token receipt.

## Endpoints

- `GET /api/team/planning-items/v2/context` — reads non-sensitive canonical planning context.
- `POST /api/team/planning-items/v2/items/preview` — validates one to 30 new items without writing.
- `POST /api/team/planning-items/v2/items` — creates a complete batch atomically.
- `POST /api/team/planning-items/v2/items/{id}/preview` — validates and previews a partial update.
- `PATCH /api/team/planning-items/v2/items/{id}` — commits a partial update.
- `POST /api/team/planning-items/v2/items/{id}/approval` — approves one proposed Initiative.
- `POST /api/team/planning-items/v2/items/{id}/github-sync` — syncs one Deliverable or Sub-Issue.
- `POST /api/team/planning-items/v2/items/{id}/delete/preview` — checks whether one Epic is empty.
- `DELETE /api/team/planning-items/v2/items/{id}` — deletes one empty Epic.
- `GET` and `POST /api/team/planning-items/v2/tokens` — lists or creates the caller’s tokens.
- `DELETE /api/team/planning-items/v2/tokens/{id}` — revokes one active token.

Token management is session-authorized; bearer-token planning operations use the same v2 contract.

## FounderOps skill and planning templates

The FounderOps skill and CLI use the personal v2 API under the caller’s token. Read context and the applicable templates before drafting. Preview creates and updates before committing the explicitly requested operation. Use the current item revision for updates and preserve the idempotency key when checking an uncertain commit. Placement and status follow the same rules as the app; only Initiatives have approval decisions.

## Planning prompt templates

`GET /api/team/planning-items/v2/context` includes the active templates under `context.promptTemplates`. Each entry contains its `kind`, `text`, and `version`. The four kinds are `general`, `initiative`, `deliverable`, and `sub_issue`. Clients use the general template and the template for the requested item type before drafting.

FounderOps evaluates the audience using the personal token's verified profile. The array is empty for profiles outside the audience. The remaining context and its access checks are the same for everyone authorized to read it. The context never includes the configured audience or its member list.

## Approve an Initiative

The personal approval endpoint approves a proposed Initiative. FounderOps checks the token owner's current role on every request. Only CEO and Deputy can approve. Existing tokens use their current scopes without rotation.

Read the exact item and its current `approvalRevision` from context, then send the user's explicitly requested approval as a single-item operation:

```http
POST /api/team/planning-items/v2/items/{id}/approval
Idempotency-Key: 5e627de3-8e91-47ba-8c3f-e06ed8e26059
Content-Type: application/json

{"expectedApprovalRevision": 1}
```

The body accepts only `expectedApprovalRevision`, an integer from 1 through 2147483647. The response includes `ok`, `replayed`, `itemType`, `item`, and `itemLink`. `_meta.operation` is `planningItems.approve`. Both `requiredScopes` and `missingScopes` are empty.

The Initiative must be proposed, have an Epic as parent, and have one Accountable profile and at least one Responsible profile. A stale revision, ineligible state, or reused key with different input returns `409`. Invalid input returns `400`, an unauthorized role returns `403`, and a missing or unsupported item returns `404`. The same key and payload replay the stored result including strategy and RACI.

## Context and canonical references

The v2 context response provides one canonical `items` list plus convenience lists `epics`, `initiatives`, and `tasks` (Deliverables and Sub-Issues). Every list uses the same canonical projection. `parentTaskId` is the hierarchy reference, and Initiative strategy is available only through the nested `strategy` object. The root `dependencies` list exposes only directed blocking relationships whose two endpoints are part of the returned planning context. There is no `milestones` collection, no flat Initiative `goal`, `successCriteria`, or strategy-level `scopeConstraints` alias, and no `relates_to` entry in `dependencies`.

Delivery items expose `evidenceLinks` as the complete ordered current list of manual links and `evidenceLink` as its first entry, or an empty string. `linkedPullRequests` exposes current valid pull request links on their source items. `evidencePresent` on a Deliverable includes qualifying evidence from its direct active Sub-Issues. A Deliverable also exposes its separate `placement` and current work `status`.

Each dependency is normalized independently of its storage direction:

```json
{
  "relationshipId": 123,
  "blockedItemId": "item-a",
  "blockingItemId": "item-b",
  "note": "Optional context"
}
```

V2 rejects the retired `milestone` item type and the `milestoneId` and `packageId` parent fields. Path and parent references must use current planning-item IDs. Create accepts receipt version 3. Update accepts receipt versions 2 and 3, including version 2 parent changes. Earlier receipts return `409 Conflict`.

## Create payload

The collection endpoint has the strict shape `{"items":[...]}`. Canonical `itemType` values are `epic`, `initiative`, `deliverable`, and `sub_issue`.

```json
{
  "items": [
    {
      "itemType": "epic",
      "title": "Market readiness",
      "description": "Prepare the operating model.",
      "ownerId": "profile-id",
      "targetDate": "2026-10-31",
      "status": "Offen"
    },
    {
      "itemType": "initiative",
      "title": "Legal launch readiness",
      "ownerId": "profile-id",
      "parentTaskId": "epic-id",
      "intendedOutcome": "A launch-ready legal foundation.",
      "status": "Offen"
    }
  ]
}
```

Only CEO and Deputy may create Epics and Initiatives. Both require an owner. A Deliverable may omit `parentTaskId` or use an active, non-rejected Initiative. A Sub-Issue requires an active Deliverable that is not completed. Deliverables and Sub-Issues default to the current token profile when `ownerId` is omitted.

A Deliverable starts with `placement: "backlog"` and `status: "Offen"`. A Sub-Issue starts `Offen` under its parent. The brief fields are `description`, `problemStatement`, `intendedOutcome`, `scopeConstraints`, and `acceptanceCriteria`. Send existing manual links in `evidenceLinks`. `fixedDate` stores a Deliverable's explicit Fixtermin. Only CEO and Deputy can assign a Deliverable priority other than `P2`. A batch containing any retired input field fails before creating an item. The commit maps each receipt item to current public fields.

For a pre-Kanban receipt, retry the same supported payload with the original token and key. FounderOps checks the original normalized create input, including item order and GitHub sync options. A valid retry returns the saved batch ID, item IDs and revisions with `replayed: true`. Adding `evidenceLinks` changes the input. The original Deliverable snapshot determines its placement. An `Offen` Deliverable without a sprint maps to `backlog`. All other historical Deliverables map to `board`. A later move leaves this result intact. A historical retry returns the saved sync result even in `wait` mode.

Use `githubSync` only on Deliverables and Sub-Issues. If any item includes `githubSync`, the top-level `githubSyncMode` must be `async` or `wait`.

```json
{
  "items": [
    {
      "itemType": "sub_issue",
      "title": "Confirm the rollout window",
      "parentTaskId": "deliverable-id",
      "githubRepo": "findmydoc-platform/management",
      "githubSync": { "createIfMissing": true }
    }
  ],
  "githubSyncMode": "async"
}
```

## Status, approval, and hierarchy rules

| Type | Working statuses | Approval | Parent rule |
| --- | --- | --- | --- |
| Epic | `Offen`, `In Arbeit`, `Pausiert`, `Blockiert`, `Erledigt` | None | No parent |
| Initiative | `Offen`, `In Arbeit`, `Pausiert`, `Blockiert`, `Erledigt` | `draft`, `proposed`, `approved`, `rejected` | An Epic is required at approval time |
| Deliverable | `Offen`, `In Arbeit`, `Blockiert`, `Erledigt` | None | Optional, active and non-rejected Initiative |
| Sub-Issue | `Offen`, `In Arbeit`, `Blockiert`, `Erledigt` | None | Active Deliverable that is not completed |

A new Initiative starts `proposed`. Deliverable placement is independent of Initiative approval. Changing the parent of an approved Initiative creates a new `proposed` revision and preserves its work status and children. Parent and child working statuses are independent.

## PATCH semantics

PATCH processes only properties present in the request body. Omitted properties do not change. Nullable text, date, and reference fields can be cleared with `null` or a blank string. `expectedUpdatedAt` is required and provides optimistic concurrency; a stale value returns `409 Conflict`. `itemType` is immutable.

```json
{
  "expectedUpdatedAt": "2026-07-30T09:30:00.000Z",
  "parentTaskId": "initiative-id"
}
```

Use `placement: "board"` to move a Deliverable to the Board. Include `status` when also choosing a specific Board column. Use `placement: "backlog"` to move it back and retain its work status. Reopen a completed Deliverable before returning it to the Backlog. A status-only update preserves placement. CEO and Deputy may change status and placement. A Founder needs to be the assignee or, when there is no assignee, the owner.

Moving a Deliverable to `Erledigt` requires a current valid manual link or linked pull request on the Deliverable or one of its active direct Sub-Issues. An automatically generated GitHub Issue reference does not qualify. Sub-Issues can close without evidence. Evidence changes and completion can be part of the same transaction.

```json
{
  "expectedUpdatedAt": "2026-09-17T08:30:00.000Z",
  "status": "Erledigt",
  "evidenceLinks": ["https://example.com/release-notes", "https://example.com/test-results"]
}
```

`evidenceLinks` replaces the complete ordered list of manual HTTP(S) links. It allows up to 20 links of at most 2,048 characters each. Use an empty array to clear the manual list. Copy all current links when adding to the list and send the revision from the same read. The compatibility field `evidenceLink` prepends one URL and preserves existing links. Send one of the two evidence fields. Linked pull requests remain independent.

Preview and commit return `409 Conflict` with `COMPLETION_EVIDENCE_REQUIRED` when current qualifying evidence is missing. Completion records an immutable snapshot of the selected URL, its source item, and the time of closure in the activity feed. When closing a reopened Deliverable, the server checks its current evidence again.

## Directed dependencies

Dependency changes use the existing update preview and commit endpoints and require `write:planning-items:update`. A dependency command must be the only patch field besides `expectedUpdatedAt`. Its direction is relative to the item ID in the request path.

Preview an item that is blocked by another item:

```json
{
  "expectedUpdatedAt": "2026-09-12T09:00:00.000Z",
  "dependency": {
    "operation": "add",
    "direction": "blocked_by",
    "relatedItemId": "item-b",
    "note": "Wait for the rollout decision"
  }
}
```

Use `direction: "blocks"` when the item in the request path blocks `relatedItemId`. Notes are optional and limited to 500 characters. Preview validates and describes the operation without writing. Commit sends the same body to `PATCH /api/team/planning-items/v2/items/{id}` with a UUID `Idempotency-Key`.

Remove a dependency by the `relationshipId` returned by context or a previous response:

```json
{
  "expectedUpdatedAt": "2026-09-12T09:00:00.000Z",
  "dependency": {
    "operation": "remove",
    "relationshipId": 123
  }
}
```

Preview and commit responses include the canonical relationship and whether storage changed:

```json
{
  "dependencyChange": {
    "operation": "add",
    "changed": false,
    "relationship": {
      "relationshipId": 123,
      "blockedItemId": "item-a",
      "blockingItemId": "item-b",
      "note": "Existing context"
    }
  }
}
```

When previewing a new dependency, `relationshipId` is `null` because preview does not reserve or write a database ID. Commit and no-op responses return the stored positive ID.

Adding an existing semantic dependency is a successful no-op, including the inverse `blocked_by`/`blocks` representation. The existing note is preserved, and no audit or GitHub sync effect is emitted. Replaying a committed removal with the same idempotency key returns its stored successful response. A new removal request for an already removed relationship returns `404 Not Found`.

Dependency commands retain the existing relationship rules: CEO and Deputy can manage all allowed relationships; Founder access stays limited to outgoing `blocked_by` relationships for items they own, are assigned to, or manage as the Initiative Accountable. Self-links, missing or trashed endpoints, completed endpoints or parents, stale revisions, and relationships that do not belong to the path item are rejected exactly as in the FounderOps interface.

## GitHub projection

GitHub projection is intentionally unavailable for Epics and Initiatives. The API rejects strategic GitHub commands before writing; no strategic item can create a GitHub queue, outbox entry, sync warning, comment import, or GitHub attachment.

Deliverables and Sub-Issues retain the existing response contract. The Planning commit stores its GitHub projection request durably and atomically with the item and idempotency receipt. `projectionOperationId` identifies the stored request. `wait` processes that stored request before returning; `async` returns `accepted` after the durable commit and only uses request-lifecycle work as a wake-up optimization. GitHub failure never rolls back a successful FounderOps create or update, and replaying the same idempotency key never creates another request.

Update replay validates the stored contract, item, actor permissions, and request hash before processing any queued GitHub projection. A rejected replay does not start GitHub processing. Current receipts return the stored Planning Item and, in `wait` mode, its refreshed projection status. For pre-Kanban Deliverables, a retry with the original `expectedUpdatedAt` returns the recorded revision, status, evidence and placement even after a later move. The same placement rule applies to create and update receipts. The server checks current access to the item before returning the snapshot.

## Empty Epic deletion

The preview and delete endpoints require `write:planning-items:delete-empty`, a CEO or Deputy actor, and `expectedUpdatedAt`.

```json
{
  "expectedUpdatedAt": "2026-07-30T12:00:00.000Z"
}
```

Only an Epic with zero direct Initiative and Deliverable references can be deleted. A non-empty Epic returns `valid: false`, `canDelete: false`, and `EPIC_NOT_EMPTY`. The operation never moves, detaches, or deletes children.

## Current contract

The v2 contract uses canonical Planning Items and rejects retired hierarchy inputs. Historical Initiative links and immutable delete replay receipts remain available for compatibility; they are not active planning write paths.

The OpenAPI document is available at `/founderops-team-planning-items-v2-openapi.json`.


## Lossless content limits

Brief input is trimmed at its outer boundaries, but never truncated. Titles contain 3–240 Unicode codepoints. Emoji count as one codepoint; combining marks count separately. The API does not apply Unicode normalization. Acceptance-criteria arrays are joined with newlines without per-entry truncation.

Epics and Initiatives accept up to 65,536 codepoints in each long-text field independently. Deliverables and Sub-Issues use the same per-field ceiling, plus a limit of 65,536 codepoints for the complete rendered GitHub issue body. That body includes Markdown section headers, list prefixes, resolved mentions, the public source link and the durable task marker. The rendered title, including its item-type prefix, has a separate 256-codepoint limit. A description hidden by a populated problem statement still receives the per-field check.

Preview and commit use the same renderer. Updates validate the merged existing item and patch. Create previews use an ID with the same encoded length as the committed ID; commits derive the real ID from the existing actor, idempotency key and batch index contract. An invalid item rejects the entire create batch before the transaction.

Existing error responses remain compatible. Content failures may additionally include `lengthErrors`, with `field`, `actual`, `maximum`, `excess` and `message`. Create responses include these per item; update responses include them beside the existing errors. Preview reports `valid: false`. Browser forms retain their draft after rejection and show the error beside the editor. Browser field checks share the codepoint rules; the server performs the authoritative rendered-body check using local projection configuration.

Saving does not contact GitHub. The sync path validates the final outgoing payload again, including any preserved external Sub-Issue body. A content overflow returns `github_content_too_long`, HTTP 422, with `retryable: false`, before any GitHub mutation. Sync bookkeeping may record the failure; an already saved FounderOps edit is not rolled back. Changed mention-team availability or external GitHub content can therefore cause a later sync to fail even after local validation succeeded.

Existing database text columns remain unchanged. Previously truncated text cannot be recovered by this change.


## Linked brief previews

Create previews include `items[].linkedBrief` for each Deliverable and Sub-Issue. Update previews include `linkedBrief` beside `resultingItem`, based on the complete resulting brief. Both outputs are present even when no GitHub sync is requested. Epics and Initiatives omit this property.

`linkedBrief` contains exactly `description`, `problemStatement`, `intendedOutcome`, `scopeConstraints`, `acceptanceCriteria`. Every value is Markdown text; empty fields are empty strings. The title is excluded. For example, authored text `other-org/outside-repo#123` produces `[other-org/outside-repo#123](https://github.com/other-org/outside-repo/issues/123)`. Full references may target any GitHub repository without changing the allowed write targets or querying GitHub.

Relative references such as `#123` use the task's full repository after the existing repository policy and defaults have been applied. The reference resolver adds no fallback. If the context is missing or invalid, the token remains text without a new warning. A repository-only Sub-Issue update recalculates links for all five resulting brief fields. The authored brief and its changed fields stay unchanged; full references keep their explicit targets.

Existing Markdown links and reference definitions, complete URLs including query and fragment, inline code, fenced and indented code blocks, escapes, and invalid reference tokens retain their authored bytes. The task view and GitHub issue projection use the same reference resolution as previews. This adds links without introducing general Markdown rendering in the task view.

The authored fields, `currentItem`, `normalizedPatch`, `resultingItem`, and `changedFields` keep their existing meanings. `linkedBrief` is derived output only. It is not accepted as input, persisted, or included in idempotency hashes. Replays retain their existing behavior. The existing final GitHub body limit includes the expanded links, section formatting, source attribution, and mention expansion; text is never truncated.

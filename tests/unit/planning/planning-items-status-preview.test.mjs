import assert from "node:assert/strict";
import { test } from "vitest";
import * as updates from "../../../src/features/planning-items/model/planning-item-update";

const updatedAt = "2026-07-22T09:30:00.000Z";

function taskRow(overrides = {}) {
  return {
    id: "task-1",
    project_id: "findmydoc-founder-execution",
    title: "Status API task",
    task_type: "deliverable",
    status: "In Arbeit",
    approval_status: "approved",
    approval_revision: 1,
    owner: "owner",
    assignee: "owner",
    package_id: "initiative-1",
    parent_task_id: "initiative-1",
    review_status: "not_requested",
    review_owner_profile_id: "reviewer",
    review_requested_at: null,
    review_evidence_exception_note: null,
    score_points: 4,
    score_final: false,
    score_relevant: false,
    github_issue_sync_status: "synced",
    updated_at: updatedAt,
    ...overrides,
  };
}

function supabaseFor(target, overrides = {}) {
  const profiles = overrides.profiles || [
    { id: "ceo", platform_role: "ceo" },
    { id: "deputy", platform_role: "deputy" },
    { id: "owner", platform_role: "founder" },
    { id: "other", platform_role: "founder" },
    { id: "reviewer", platform_role: "founder" },
  ];
  const parents = overrides.parents || [{
    id: "initiative-1",
    project_id: "findmydoc-founder-execution",
    task_type: "initiative",
    parent_task_id: "epic-1",
    approval_status: "approved",
    owner: "owner",
    review_status: "not_requested",
    score_final: false,
  }];
  const rows = {
    profiles,
    active_tasks: parents,
    planning_item_raci_assignments: overrides.raciAssignments || [],
    task_links: overrides.taskLinks === undefined
      ? [{ id: 1, task_id: target.id, type: "evidence", url: "https://example.com/evidence" }]
      : overrides.taskLinks,
  };

  return {
    async rpc(name, parameters) {
      if (name === "update_team_planning_item_with_projection_transaction" && overrides.commit) {
        return overrides.commit(parameters);
      }
      assert.equal(name, "preview_planning_delivery_evidence");
      assert.equal(parameters.p_task_id, target.id);
      const patch = parameters.p_patch;
      if (overrides.previewEvidence) return { data: overrides.previewEvidence(patch), error: null };
      const current = rows.task_links.filter((link) => link.type === "evidence").map((link) => link.url);
      const effective = patch.evidence_links || current;
      return { data: { current, effective, hasEvidence: effective.length > 0 }, error: null };
    },
    from(table) {
      return {
        select(columns) {
          const filters = [];
          const builder = {
            eq(column, value) { filters.push([column, value]); return this; },
            in(column, values) { filters.push([column, values]); return this; },
            order() { return this; },
            returns() { return this; },
            limit(count) { this.limitCount = count; return this; },
            async maybeSingle() {
              if (table === "active_tasks" && columns.includes("problem_statement")) {
                return { data: target, error: null };
              }
              const data = (rows[table] || []).find((row) => filters.every(([column, value]) => row[column] === value));
              return { data: data || null, error: null };
            },
            then(resolve, reject) {
              let data = (rows[table] || []).filter((row) => filters.every(([column, value]) => Array.isArray(value) ? value.includes(row[column]) : row[column] === value));
              if (this.limitCount) data = data.slice(0, this.limitCount);
              return Promise.resolve({ data, error: null }).then(resolve, reject);
            },
          };
          return builder;
        },
      };
    },
  };
}

async function preview(actor, target, nextStatus, options = {}) {
  const parsed = updates.parsePlanningItemPatchPayload({ expectedUpdatedAt: updatedAt, status: nextStatus });
  assert.equal(parsed.ok, true);
  return updates.buildPlanningItemUpdatePreview({
    actor,
    itemId: target.id,
    parsed,
    supabase: supabaseFor(target, options),
  });
}

test.each(["epic", "initiative", "deliverable", "sub_issue"])("prepared %s revision previews and saves the same normalized change", async (itemType) => {
  const writes = [];
  const target = taskRow({ task_type: itemType, parent_task_id: itemType === "epic" ? null : "parent-one" });
  const parentType = { initiative: "epic", deliverable: "initiative", sub_issue: "deliverable" }[itemType];
  const actor = {
    profileId: "ceo", platformRole: "ceo",
    credential: { kind: "planningToken", tokenId: "token-one", scopes: ["write:planning-items:update"] },
  };
  const parsed = updates.parsePlanningItemPatchPayload({ expectedUpdatedAt: updatedAt, title: "  Updated title  " });
  assert.equal(parsed.ok, true);
  const prepared = await updates.prepareTeamPlanningItemRevision({
    actor: { id: actor.profileId, platformRole: actor.platformRole }, tokenId: "token-one", itemId: target.id, parsed,
    supabase: supabaseFor(target, { parents: [taskRow({ id: "parent-one", task_type: parentType })], commit: async (parameters) => {
      writes.push(parameters);
      return { data: { itemType, item: { ...target, title: parameters.p_patch.title } }, error: null };
    } }),
  });
  assert.equal(prepared.ok, true);
  const previewed = await prepared.revision.run({ actor, mode: "preview" });
  assert.equal(previewed.status, "previewed");
  assert.equal(prepared.revision.preview.resultingItem.title, "Updated title");
  assert.deepEqual(writes, []);
  const committed = await prepared.revision.run({ actor, mode: "commit", idempotencyKey: "00000000-0000-4000-8000-000000000307" });
  assert.equal(committed.status, "committed");
  assert.deepEqual(writes[0].p_patch, { title: "Updated title" });
  if (itemType === "deliverable") {
    assert.equal(writes[0].p_request_hash, "b6c5c003b2675f54fb3b4f4de11e20cec57ec545eedfcaaacb44abbf25c6a9e6");
  }
  assert.equal(updates.teamReviseTransactionFromResult(committed).item.title, "Updated title");
});

test.each([
  ["P0004", { code: "forbidden", reason: "planningTokenInactive" }],
  ["P0017", { code: "conflict", reason: "state", details: { deliveryCode: "COMPLETION_EVIDENCE_REQUIRED" } }],
  ["P0019", { code: "conflict", reason: "state", details: { deliveryCode: "COMPLETED_BACKLOG_CONFLICT" } }],
])("prepared revision preserves late persistence failure %s", async (code, expectedError) => {
  const actor = { profileId: "ceo", platformRole: "ceo", credential: { kind: "planningToken", tokenId: "token-one", scopes: ["write:planning-items:update"] } };
  const prepared = await updates.prepareTeamPlanningItemRevision({
    actor: { id: actor.profileId, platformRole: actor.platformRole }, tokenId: "token-one", itemId: "task-1",
    parsed: updates.parsePlanningItemPatchPayload({ expectedUpdatedAt: updatedAt, status: "Erledigt" }),
    supabase: supabaseFor(taskRow(), { commit: async (parameters) => {
      assert.deepEqual(parameters.p_patch, { status: "Erledigt" });
      assert.equal(Object.hasOwn(parameters, "p_evidence_exception_note"), false);
      return { data: null, error: { code } };
    } }),
  });
  assert.equal(prepared.ok, true);
  assert.deepEqual(prepared.revision.preview.errors, []);
  const result = await prepared.revision.run({ actor, mode: "commit", idempotencyKey: "00000000-0000-4000-8000-000000000307" });
  assert.deepEqual(result, { ok: false, error: expectedError });
});

test("prepared initiative revision preserves omitted RACI roles and clears only requested text", async () => {
  const actor = { profileId: "ceo", platformRole: "ceo", credential: { kind: "planningToken", tokenId: "token-one", scopes: ["write:planning-items:update"] } };
  let savedPatch;
  const prepared = await updates.prepareTeamPlanningItemRevision({
    actor: { id: actor.profileId, platformRole: actor.platformRole }, tokenId: "token-one", itemId: "task-1",
    parsed: updates.parsePlanningItemPatchPayload({ expectedUpdatedAt: updatedAt, description: null, responsibleProfileIds: ["other"] }),
    supabase: supabaseFor(taskRow({ task_type: "initiative", description: "Previous", parent_task_id: "epic-1" }), {
      parents: [taskRow({ id: "epic-1", task_type: "epic" })],
      raciAssignments: [
        { task_id: "task-1", profile_id: "ceo", role: "accountable", sort_order: 0 },
        { task_id: "task-1", profile_id: "owner", role: "responsible", sort_order: 0 },
        { task_id: "task-1", profile_id: "reviewer", role: "consulted", sort_order: 0 },
      ],
      commit: async (parameters) => {
        savedPatch = parameters.p_patch;
        return { data: { itemType: "initiative", item: { id: "task-1" } }, error: null };
      },
    }),
  });
  assert.equal(prepared.ok, true);
  assert.deepEqual(prepared.revision.preview.errors, []);
  assert.equal(prepared.revision.preview.resultingItem.description, null);
  assert.equal(prepared.revision.preview.resultingItem.accountableProfileId, "ceo");
  assert.deepEqual(prepared.revision.preview.resultingItem.consultedProfileIds, ["reviewer"]);
  assert.deepEqual(prepared.revision.preview.resultingItem.responsibleProfileIds, ["other"]);
  const result = await prepared.revision.run({ actor, mode: "commit", idempotencyKey: "00000000-0000-4000-8000-000000000307" });
  assert.equal(result.status, "committed");
  assert.equal(savedPatch.description, null);
  assert.equal(Object.hasOwn(savedPatch, "title"), false);
});

test("prepared revision keeps its preview while a later request observes the changed revision", async () => {
  const actor = { profileId: "ceo", platformRole: "ceo", credential: { kind: "planningToken", tokenId: "token-one", scopes: ["write:planning-items:update"] } };
  const target = taskRow();
  const input = { actor: { id: actor.profileId, platformRole: actor.platformRole }, tokenId: "token-one", itemId: target.id, parsed: updates.parsePlanningItemPatchPayload({ expectedUpdatedAt: updatedAt, title: "Updated" }), supabase: supabaseFor(target) };
  const prepared = await updates.prepareTeamPlanningItemRevision(input);
  assert.equal(prepared.ok, true);
  target.updated_at = "2026-07-22T10:00:00.000Z";
  assert.equal((await prepared.revision.run({ actor, mode: "preview" })).status, "previewed");
  const later = await updates.prepareTeamPlanningItemRevision(input);
  assert.equal(later.ok, false);
  assert.equal(later.status, 409);
});

test.each(["actor", "idempotencyKey"])("prepared revision rejects an invalid %s before writing", async (invalidField) => {
  const actor = { profileId: "ceo", platformRole: "ceo", credential: { kind: "planningToken", tokenId: "token-one", scopes: ["write:planning-items:update"] } };
  const prepared = await updates.prepareTeamPlanningItemRevision({
    actor: { id: actor.profileId, platformRole: actor.platformRole }, tokenId: "token-one", itemId: "task-1",
    parsed: updates.parsePlanningItemPatchPayload({ expectedUpdatedAt: updatedAt, title: "Updated" }),
    supabase: supabaseFor(taskRow()),
  });
  assert.equal(prepared.ok, true);
  const result = await prepared.revision.run({ actor: invalidField === "actor" ? { ...actor, profileId: "other" } : actor, mode: "commit" });
  assert.deepEqual(result, { ok: false, error: invalidField === "actor"
    ? { code: "forbidden", reason: "actorMismatch" }
    : { code: "invalidCommand", issues: [{ path: "idempotencyKey", reason: "idempotencyKeyRequired" }] } });
});

test("Planning Item previews compare equivalent timestamp representations semantically", async () => {
  const target = taskRow();
  const parsed = updates.parsePlanningItemPatchPayload({
    expectedUpdatedAt: "2026-07-22T11:30:00.000+02:00",
    status: "In Arbeit",
  });
  assert.equal(parsed.ok, true);
  const result = await updates.buildPlanningItemUpdatePreview({
    actor: { id: "owner", name: "Owner", platformRole: "founder" },
    itemId: target.id,
    parsed,
    supabase: supabaseFor(target),
  });
  assert.equal(result.ok, true);
});

test("the responsible Founder can move an orphaned Deliverable to the board without changing its work status", async () => {
  const target = taskRow({ parent_task_id: null, placement: "backlog", status: "Blockiert" });
  const parsed = updates.parsePlanningItemPatchPayload({ expectedUpdatedAt: updatedAt, placement: "board" });
  assert.equal(parsed.ok, true);
  const result = await updates.buildPlanningItemUpdatePreview({
    actor: { id: "owner", platformRole: "founder" }, itemId: target.id, parsed, supabase: supabaseFor(target),
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.preview.errors, []);
  assert.equal(result.preview.resultingItem.placement, "board");
  assert.equal(result.preview.resultingItem.status, "Blockiert");
  assert.deepEqual(result.preview.dbPatch, { placement: "board" });
});

test("closing previews the ordered replacement evidence links and keeps the current placement", async () => {
  const target = taskRow({ placement: "backlog", evidence_link: "https://example.com/previous" });
  const links = ["https://example.com/new", "https://example.com/second"];
  const parsed = updates.parsePlanningItemPatchPayload({ expectedUpdatedAt: updatedAt, status: "Erledigt", evidenceLinks: links });
  assert.equal(parsed.ok, true);
  const result = await updates.buildPlanningItemUpdatePreview({
    actor: { id: "owner", platformRole: "founder" }, itemId: target.id, parsed,
    supabase: supabaseFor(target, { previewEvidence: (patch) => ({
      current: ["https://example.com/previous"], effective: patch.evidence_links,
      hasEvidence: patch.evidence_links?.[0] === "https://example.com/new",
    }) }),
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.preview.errors, []);
  assert.deepEqual(result.preview.currentItem.evidenceLinks, ["https://example.com/previous"]);
  assert.deepEqual(result.preview.resultingItem.evidenceLinks, links);
  assert.equal(result.preview.resultingItem.placement, "backlog");
  assert.deepEqual(result.preview.dbPatch, { status: "Erledigt", evidence_links: links });
});

test("closing without evidence is a state conflict, even if an old Review exception exists", async () => {
  const result = await preview({ id: "owner", platformRole: "founder" }, taskRow({
    review_evidence_exception_note: "Historical exception",
    github_issue_url: "https://github.com/example/project/issues/42",
  }), "Erledigt", { taskLinks: [] });
  assert.equal(result.ok, false);
  assert.equal(result.status, 409);
  assert.equal(result.code, "COMPLETION_EVIDENCE_REQUIRED");
  assert.match(result.error, /Nachweis-Link/);
});

test("a historical completion needs no new proof but backlog placement is blocked until reopening", async () => {
  const actor = { id: "owner", platformRole: "founder" };
  const target = taskRow({ status: "Erledigt", placement: "board" });
  const existing = await preview(actor, target, "Erledigt", { taskLinks: [] });
  assert.equal(existing.ok, true);
  assert.deepEqual(existing.preview.changedFields, []);
  assert.deepEqual(existing.preview.dbPatch, { status: "Erledigt" });
  const parsed = updates.parsePlanningItemPatchPayload({ expectedUpdatedAt: updatedAt, placement: "backlog", status: "Offen" });
  const blocked = await updates.buildPlanningItemUpdatePreview({ actor, itemId: target.id, parsed, supabase: supabaseFor(target) });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.code, "COMPLETED_BACKLOG_CONFLICT");
});

test.each([
  ["deputy", "deputy", "owner", "owner", true],
  ["founder", "owner", "owner", "other", false],
  ["founder", "owner", "owner", " ", true],
  ["founder", "other", "owner", "other", true],
  ["viewer", "owner", "owner", "owner", false],
])("status access uses current profile role and effective ownership %j", async (platformRole, id, owner, assignee, allowed) => {
  const result = await preview({ id, platformRole }, taskRow({ owner, assignee }), "In Arbeit");
  assert.equal(result.ok, allowed);
  if (!allowed) assert.equal(result.status, 403);
});

test("a Founder needs current Sub-Issue ownership to close it without evidence", async () => {
  const parent = taskRow({ id: "parent-1", approval_status: "proposed" });
  const child = taskRow({ task_type: "sub_issue", parent_task_id: parent.id, approval_status: null, status: "Offen" });
  const options = { parents: [parent], taskLinks: [] };
  const forbidden = await preview({ id: "other", platformRole: "founder" }, child, "Erledigt", options);
  assert.equal(forbidden.status, 403);
  const allowed = await preview({ id: "owner", platformRole: "founder" }, child, "Erledigt", options);
  assert.equal(allowed.ok, true);
  assert.deepEqual(allowed.preview.errors, []);
  assert.equal(allowed.preview.resultingItem.status, "Erledigt");
  assert.equal(Object.hasOwn(allowed.preview.resultingItem, "placement"), false);
});

test.each(["evidenceExceptionNote", "sprintId", "hours", "evidenceRequired", "definitionOfDone", "reviewOwnerProfileId"])("legacy field %s rejects a mixed patch", (field) => {
  const parsed = updates.parsePlanningItemPatchPayload({ expectedUpdatedAt: updatedAt, placement: "board", [field]: "" }, { allowWebhookProjectionFields: true });
  assert.equal(parsed.ok, false);
  assert.match(parsed.error, new RegExp(field));
});

test("Sub-Issue work brief fields are returned, previewed, and persisted without review effects", async () => {
  const parent = taskRow({ id: "parent-1", approval_status: "approved" });
  const subIssue = taskRow({
    task_type: "sub_issue",
    owner: "owner",
    assignee: "owner",
    parent_task_id: "parent-1",
    approval_status: null,
    problem_statement: "Existing problem",
    intended_outcome: "Existing outcome",
    scope_constraints: "Existing scope",
    acceptance_criteria: "Existing acceptance",
  });
  const parsed = updates.parsePlanningItemPatchPayload({
    expectedUpdatedAt: updatedAt,
    description: "Updated context",
    problemStatement: "Updated problem",
    intendedOutcome: "Updated outcome",
    scopeConstraints: "Updated scope",
    acceptanceCriteria: "Updated acceptance",
  });
  assert.equal(parsed.ok, true);

  const result = await updates.buildPlanningItemUpdatePreview({
    actor: { id: "owner", name: "Owner", platformRole: "founder" },
    itemId: subIssue.id,
    parsed,
    supabase: supabaseFor(subIssue, { parents: [parent] }),
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.preview.errors, []);
  assert.deepEqual(result.preview.changedFields, [
    "description",
    "problemStatement",
    "intendedOutcome",
    "scopeConstraints",
    "acceptanceCriteria",
  ]);
  assert.equal(result.preview.currentItem.problemStatement, "Existing problem");
  assert.deepEqual(result.preview.dbPatch, {
    description: "Updated context",
    problem_statement: "Updated problem",
    intended_outcome: "Updated outcome",
    scope_constraints: "Updated scope",
    acceptance_criteria: "Updated acceptance",
  });
});

test("Sub-Issue status preview rejects review states and rewrites legacy review state only on explicit change", async () => {
  const parent = taskRow({ id: "parent-1", approval_status: "approved" });
  const subIssue = taskRow({
    task_type: "sub_issue",
    parent_task_id: "parent-1",
    approval_status: null,
    status: "Review",
    review_status: "requested",
    score_points: 8,
    score_final: true,
  });

  for (const invalidStatus of ["Review", "Nacharbeit"]) {
    const invalid = await preview(
      { id: "ceo", name: "CEO", platformRole: "ceo" },
      subIssue,
      invalidStatus,
      { parents: [parent] },
    );
    assert.equal(invalid.ok, true);
    assert.equal(invalid.preview.errors.some((error) => error.includes("Offen, In Arbeit, Blockiert, Erledigt")), true);
  }

  const normalized = await preview(
    { id: "owner", name: "Owner", platformRole: "founder" },
    subIssue,
    "In Arbeit",
    { parents: [parent] },
  );
  assert.equal(normalized.ok, true);
  assert.deepEqual(normalized.preview.errors, []);
  assert.deepEqual(normalized.preview.changedFields, ["status"]);
  assert.equal(normalized.preview.dbPatch.status, "In Arbeit");
});

test("Update preview validates the full merged brief and retains a long patch", async () => {
  const target = taskRow({ problem_statement: "p".repeat(40_000) });
  const parsed = updates.parsePlanningItemPatchPayload({ expectedUpdatedAt: updatedAt, intendedOutcome: "😀".repeat(30_000) });
  assert.equal(parsed.ok, true);
  const result = await updates.buildPlanningItemUpdatePreview({ actor: { id: "ceo", platformRole: "ceo" }, itemId: target.id, parsed, supabase: supabaseFor(target) });
  assert.equal(result.ok, true);
  assert.equal(Array.from(result.preview.normalizedPatch.intendedOutcome).length, 30_000);
  assert.equal(result.preview.resultingItem.problemStatement.length, 40_000);
  assert.equal(result.preview.lengthErrors[0].field, "githubBody");
  assert.ok(result.preview.errors.length > 0);
});

test("an invalid update preview retains the full input and exposes structured length errors", async () => {
  const target = taskRow();
  const intendedOutcome = "x".repeat(65_537);
  const parsed = updates.parsePlanningItemPatchPayload({ expectedUpdatedAt: updatedAt, intendedOutcome });
  const result = await updates.buildPlanningItemUpdatePreview({ actor: { id: "ceo", platformRole: "ceo" }, itemId: target.id, parsed, supabase: supabaseFor(target) });
  assert.equal(result.ok, true);
  assert.equal(result.preview.normalizedPatch.intendedOutcome?.length, 65_537);
  assert.equal(result.preview.lengthErrors.find((error) => error.field === "intendedOutcome").excess, 1);
});


test("update preview derives full linked brief from resulting item without adding stored changes", async () => {
  const text = "Änderung other-org/outside-repo#123";
  const target = taskRow({ description: text, problem_statement: text, intended_outcome: "Bestehendes Ziel" });
  const parsed = updates.parsePlanningItemPatchPayload({ expectedUpdatedAt: updatedAt, intendedOutcome: "Neues Ziel" });
  const result = await updates.buildPlanningItemUpdatePreview({
    actor: { id: "ceo", platformRole: "ceo" }, itemId: target.id, parsed, supabase: supabaseFor(target),
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.preview.linkedBrief, {
    description: "Änderung [other-org/outside-repo#123](https://github.com/other-org/outside-repo/issues/123)",
    problemStatement: "Änderung [other-org/outside-repo#123](https://github.com/other-org/outside-repo/issues/123)",
    intendedOutcome: "Neues Ziel", scopeConstraints: "", acceptanceCriteria: "",
  });
  assert.equal(result.preview.resultingItem.description, text);
  assert.deepEqual(result.preview.changedFields, ["intendedOutcome"]);
  assert.deepEqual(result.preview.dbPatch, { intended_outcome: "Neues Ziel" });
  assert.equal(result.preview.normalizedPatch.linkedBrief, undefined);
});


test("update preview resolves approved repository references in the complete resulting brief", async () => {
  const text = "Prüfe website#12 und unknown#361";
  const target = taskRow({ github_repo: "findmydoc-platform/management", problem_statement: text });
  const parsed = updates.parsePlanningItemPatchPayload({ expectedUpdatedAt: updatedAt, intendedOutcome: "Management management#361" });
  const result = await updates.buildPlanningItemUpdatePreview({
    actor: { id: "ceo", platformRole: "ceo" }, itemId: target.id, parsed, supabase: supabaseFor(target),
  });
  assert.equal(result.ok, true);
  assert.equal(result.preview.linkedBrief.problemStatement, "Prüfe [website#12](https://github.com/findmydoc-platform/website/issues/12) und unknown#361");
  assert.equal(result.preview.linkedBrief.intendedOutcome, "Management [management#361](https://github.com/findmydoc-platform/management/issues/361)");
  assert.equal(result.preview.resultingItem.problemStatement, text);
  assert.deepEqual(result.preview.changedFields, ["intendedOutcome"]);
  assert.deepEqual(result.preview.dbPatch, { intended_outcome: "Management management#361" });
});

test("repository-only update relinks the complete brief without adding brief changes", async () => {
  const text = "Änderung #123 und other-org/outside-repo#123";
  const target = taskRow({
    task_type: "sub_issue", description: text, problem_statement: text,
    intended_outcome: "Prüfe #124", scope_constraints: "#125", acceptance_criteria: "- [ ] #126",
    github_repo: "findmydoc-platform/management", github_issue_sync_status: "not_synced",
  });
  const options = { parents: [taskRow({ id: "initiative-1" })] };
  const build = (patch) => updates.buildPlanningItemUpdatePreview({ actor: { id: "ceo", platformRole: "ceo" }, itemId: target.id, parsed: updates.parsePlanningItemPatchPayload({ expectedUpdatedAt: updatedAt, ...patch }), supabase: supabaseFor(target, options) });
  const before = await build({ githubRepo: "findmydoc-platform/management" });
  const result = await build({ githubRepo: "findmydoc-platform/website" });
  assert.equal(result.ok, true);
  assert.deepEqual(result.preview.errors, []);
  assert.equal(before.preview.linkedBrief.description, "Änderung [#123](https://github.com/findmydoc-platform/management/issues/123) und [other-org/outside-repo#123](https://github.com/other-org/outside-repo/issues/123)");
  assert.deepEqual(result.preview.linkedBrief, {
    description: "Änderung [#123](https://github.com/findmydoc-platform/website/issues/123) und [other-org/outside-repo#123](https://github.com/other-org/outside-repo/issues/123)",
    problemStatement: "Änderung [#123](https://github.com/findmydoc-platform/website/issues/123) und [other-org/outside-repo#123](https://github.com/other-org/outside-repo/issues/123)",
    intendedOutcome: "Prüfe [#124](https://github.com/findmydoc-platform/website/issues/124)",
    scopeConstraints: "[#125](https://github.com/findmydoc-platform/website/issues/125)",
    acceptanceCriteria: "- [ ] [#126](https://github.com/findmydoc-platform/website/issues/126)",
  });
  assert.equal(result.preview.resultingItem.description, text);
  assert.equal(result.preview.resultingItem.problemStatement, text);
  assert.deepEqual(result.preview.changedFields, ["githubRepo"]);
  assert.deepEqual(result.preview.dbPatch, { github_repo: "findmydoc-platform/website" });
});

test("update preview applies existing missing-repository policy only to derived relative links", async () => {
  const target = taskRow({ github_repo: null, problem_statement: "Änderung #123" });
  const parsed = updates.parsePlanningItemPatchPayload({ expectedUpdatedAt: updatedAt, title: "New title" });
  const result = await updates.buildPlanningItemUpdatePreview({ actor: { id: "ceo", platformRole: "ceo" }, itemId: target.id, parsed, supabase: supabaseFor(target) });
  assert.equal(result.ok, true);
  assert.equal(result.preview.linkedBrief.problemStatement, "Änderung [#123](https://github.com/findmydoc-platform/management/issues/123)");
  assert.equal(result.preview.currentItem.githubRepo, "");
  assert.equal(result.preview.resultingItem.githubRepo, "");
  assert.deepEqual(result.preview.changedFields, ["title"]);
  assert.deepEqual(result.preview.dbPatch, { title: "New title" });
});

test.each(["management", "unknown/repository", "findmydoc-platform/website"])("update preview does not guess relative links for invalid task repository %s", async (githubRepo) => {
  const target = taskRow({ github_repo: githubRepo, problem_statement: "#123 unknown#361 other-org/outside-repo#123" });
  const parsed = updates.parsePlanningItemPatchPayload({ expectedUpdatedAt: updatedAt, title: "New title" });
  const result = await updates.buildPlanningItemUpdatePreview({ actor: { id: "ceo", platformRole: "ceo" }, itemId: target.id, parsed, supabase: supabaseFor(target) });
  assert.equal(result.ok, true);
  assert.equal(result.preview.linkedBrief.problemStatement, "#123 unknown#361 [other-org/outside-repo#123](https://github.com/other-org/outside-repo/issues/123)");
  assert.equal(result.preview.resultingItem.githubRepo, githubRepo);
  assert.deepEqual(result.preview.errors, []);
  assert.deepEqual(result.preview.warnings, []);
});

test("replacing a planning brief preserves removed links in the proposed text and keeps manual evidence", async () => {
  const target = taskRow({ description: "Old [result](https://example.test/report) and https://example.test/design." });
  const parsed = updates.parsePlanningItemPatchPayload({ expectedUpdatedAt: updatedAt, description: "New brief with [design](https://example.test/design)." });
  assert.equal(parsed.ok, true);
  const result = await updates.buildPlanningItemUpdatePreview({
    actor: { id: "owner", platformRole: "founder" }, itemId: target.id, parsed,
    supabase: supabaseFor(target),
  });
  assert.equal(result.ok, true);
  const text = "New brief with [design](https://example.test/design).\n\n<https://example.test/report>";
  assert.equal(result.preview.normalizedPatch.description, text);
  assert.equal(result.preview.resultingItem.description, text);
  assert.deepEqual(result.preview.resultingItem.evidenceLinks, ["https://example.com/evidence"]);
  assert.deepEqual(result.preview.dbPatch, { description: text });
});

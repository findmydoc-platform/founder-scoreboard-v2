import assert from "node:assert/strict";
import { test } from "vitest";
import { importTestModule } from "../../helpers/vitest-module.mjs";

const planningAppModelMock = {
  reviewOwnerForTask: () => "accountable",
  taskAssigneePatch: () => ({}),
};

const slugMock = {
  slugify: (value) => String(value || "").trim().toLowerCase().replace(/\s+/g, "-"),
};

const statusMock = {
  isSubIssueStatus: (status) => ["Offen", "In Arbeit", "Blockiert", "Erledigt"].includes(status),
  isTaskStatusChange: (current, next) => current !== next,
  normalizeStatus: (status) => status,
  taskStatuses: ["Offen", "In Arbeit", "Review", "Nacharbeit", "Blockiert", "Erledigt"],
};

test("Browser sends explicit placement and the full evidence list without retired fields", async () => {
  const { taskUpdateRequestPayload } = await importTestModule("src/features/tasks/model/task-mutation-contract.ts", {
    "@/features/planning/model/planning-app-model": planningAppModelMock,
    "@/lib/slug": slugMock,
  });
  const payload = taskUpdateRequestPayload({
    placement: "board", status: "Erledigt", evidenceLink: "https://example.com/first",
    evidenceLinks: ["https://example.com/first", "https://example.com/second"],
    reviewStatus: "requested", scoreFinal: true, sprintId: "sprint", evidenceRequired: "Text",
  }, "2026-07-06T11:00:00.000Z");
  assert.deepEqual(JSON.parse(JSON.stringify(payload)), {
    expectedUpdatedAt: "2026-07-06T11:00:00.000Z", placement: "board", status: "Erledigt",
    evidenceLinks: ["https://example.com/first", "https://example.com/second"],
  });
});

test("task ownership uses only ownerId on the Browser wire contract", async () => {
  const { taskUpdateRequestPayload } = await importTestModule("src/features/tasks/model/task-mutation-contract.ts", {
    "@/features/planning/model/planning-app-model": planningAppModelMock,
    "@/lib/slug": slugMock,
  });

  const payload = taskUpdateRequestPayload({ assigneeId: "founder-one" }, "2026-07-06T11:00:00.000Z");

  assert.equal(payload.ownerId, "founder-one");
  assert.equal(Object.hasOwn(payload, "assignee"), false);
  assert.equal(Object.hasOwn(payload, "owner"), false);
});

test("normal task updates omit the server-owned GitHub sync status", async () => {
  const { taskUpdateRequestPayload } = await importTestModule("src/features/tasks/model/task-mutation-contract.ts", {
    "@/features/planning/model/planning-app-model": planningAppModelMock,
    "@/lib/slug": slugMock,
  });

  const payload = taskUpdateRequestPayload({
    title: "Updated title",
    githubIssueSyncStatus: "synced",
  }, "2026-07-06T11:00:00.000Z");

  assert.equal(payload.title, "Updated title");
  assert.equal(Object.prototype.hasOwnProperty.call(payload, "githubIssueSyncStatus"), false);
});

test("Browser task mutations serialize fixedDate activity", async () => {
  const { activityMessages, taskUpdateRequestPayload } = await importTestModule("src/features/tasks/model/task-mutation-contract.ts", {
    "@/features/planning/model/planning-app-model": planningAppModelMock,
    "@/lib/slug": slugMock,
  });

  const payload = taskUpdateRequestPayload({ fixedDate: "2026-09-10" }, "2026-08-27T10:00:00.000Z");
  assert.equal(payload.fixedDate, "2026-09-10");
  assert.deepEqual(activityMessages(payload, { fixed_date: "2026-09-09" }), [
    "Fixtermin geändert: 2026-09-09 → 2026-09-10",
  ]);
});

test("task brief fields stay together in the shared update payload", async () => {
  const { taskUpdateRequestPayload } = await importTestModule("src/features/tasks/model/task-mutation-contract.ts", {
    "@/features/planning/model/planning-app-model": planningAppModelMock,
    "@/lib/slug": slugMock,
  });

  const payload = taskUpdateRequestPayload({
    title: "Neuer Titel",
    problemStatement: "Problem",
    intendedOutcome: "Zielbild",
    scopeConstraints: "Umfang",
    acceptanceCriteria: "Kriterium",
  }, "2026-07-12T10:00:00.000Z");

  assert.equal(payload.title, "Neuer Titel");
  assert.equal(payload.problemStatement, "Problem");
  assert.equal(payload.intendedOutcome, "Zielbild");
  assert.equal(payload.scopeConstraints, "Umfang");
  assert.equal(payload.acceptanceCriteria, "Kriterium");
});

test("Sub-Issue context changes preserve stored work brief fields", async () => {
  const { applyTaskBriefUpdateFields, validateTaskTypeUpdateFields } = await importTestModule("src/features/tasks/model/task-route-update-helpers.ts", {
    "@/features/tasks/model/task-mutation-contract": { taskAssignedToProfile: () => true },
    "@/lib/status": statusMock,
  });

  const update = { problem_statement: "Stored problem", intended_outcome: "Stored outcome" };
  applyTaskBriefUpdateFields(update, { description: "Updated context" });
  assert.deepEqual(update, {
    description: "Updated context",
    problem_statement: "Stored problem",
    intended_outcome: "Stored outcome",
  });

  assert.deepEqual(
    validateTaskTypeUpdateFields(
      { task_type: "sub_issue" },
      { expectedUpdatedAt: "2026-07-14T10:00:00.000Z", acceptanceCriteria: "Optional criterion" },
    ),
    { ok: true },
  );
  assert.equal(
    validateTaskTypeUpdateFields(
      { task_type: "sub_issue" },
      { expectedUpdatedAt: "2026-07-14T10:00:00.000Z", evidenceLinks: ["https://example.com"] },
    ).ok,
    false,
  );
});

test("Sub-Issue parent updates keep CAS, activity, and sync state together", async () => {
  const { activityMessages, taskUpdateRequestPayload } = await importTestModule("src/features/tasks/model/task-mutation-contract.ts", {
    "@/features/planning/model/planning-app-model": planningAppModelMock,
    "@/lib/slug": slugMock,
  });
  const { markTaskGitHubSyncDirty } = await importTestModule("src/features/tasks/model/task-route-update-helpers.ts", {
    "@/features/tasks/model/task-mutation-contract": { taskAssignedToProfile: () => true },
    "@/lib/status": statusMock,
  });

  const payload = taskUpdateRequestPayload(
    {
      parentTaskId: "deliverable-next",
    },
    "2026-07-13T08:00:00.000Z",
  );
  assert.equal(payload.expectedUpdatedAt, "2026-07-13T08:00:00.000Z");
  assert.equal(payload.parentTaskId, "deliverable-next");
  assert.deepEqual(activityMessages(payload, { parent_task_id: "deliverable-old", task_type: "sub_issue" }), [
    "Parent-Deliverable geändert: deliverable-old → deliverable-next",
  ]);

  const update = { parent_task_id: "deliverable-next" };
  markTaskGitHubSyncDirty(update);
  assert.equal(update.github_issue_sync_status, "not_synced");
  assert.equal(update.github_issue_sync_error, null);
});

test("parent Deliverable options include Initiative and inactive approval context", async () => {
  const { parentDeliverableOptions } = await importTestModule("src/features/tasks/model/task-form-options.ts", {
    "@/lib/display": {
      initiativeOptionLabel: (initiative) => initiative.title,
      taskAssigneeLabel: () => "Owner",
      taskAssigneeOptions: () => [],
    },
    "@/lib/status": { taskStatuses: ["Offen"] },
  });

  assert.deepEqual(parentDeliverableOptions([
    { id: "approved", title: "Approved work", taskType: "deliverable", parentTaskId: "initiative", approvalStatus: "approved" },
    { id: "proposed", title: "Proposed work", taskType: "deliverable", parentTaskId: "initiative", approvalStatus: "proposed" },
    { id: "child", title: "Child", taskType: "sub_issue", parentTaskId: "initiative", approvalStatus: null },
  ], [{ id: "initiative", title: "Growth" }]), [
    { value: "approved", label: "Approved work · Growth" },
    { value: "proposed", label: "Proposed work · Growth · wartet auf Freigabe" },
  ]);
});

test("Sub-Issue response ignores legacy review fields", async () => {
  const { buildTaskUpdateResponsePatch } = await importTestModule("src/features/tasks/model/task-mutation-contract.ts", {
    "@/features/planning/model/planning-app-model": planningAppModelMock,
    "@/lib/slug": slugMock,
  });

  const patch = buildTaskUpdateResponsePatch("sub-issue", {
    status: "Offen",
    score_final: false,
    review_status: "not_requested",
    review_requested_at: null,
  });

  assert.equal(patch.status, "Offen");
  assert.equal(Object.prototype.hasOwnProperty.call(patch, "scoreFinal"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(patch, "reviewStatus"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(patch, "reviewRequestedAt"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(patch, "reviewOwnerProfileId"), false);
});

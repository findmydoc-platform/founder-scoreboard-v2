import assert from "node:assert/strict";
import { test } from "vitest";
import { importTestModule } from "../../helpers/vitest-module.mjs";

async function loadModel() {
  const storeContract = await importTestModule("src/features/planning-items/model/planning-items-store.ts");
  const runner = await importTestModule("src/features/planning-items/model/planning-items-runner.ts");
  const supabaseStore = await importTestModule("src/features/planning-items/model/planning-items-store-supabase.ts", {
    "server-only": {},
    "./planning-items-store": storeContract,
  });
  const approvalPolicy = await importTestModule("src/lib/approval-decision-policy.ts");
  return importTestModule("src/features/planning-items/model/planning-items-approval.ts", {
    "server-only": {},
    "@/lib/approval-decision-policy": approvalPolicy,
    "@/lib/planning-task-mappers": { mapTaskRow: (row) => ({
      id: row.id,
      title: row.title,
      approvalStatus: row.approval_status,
      approvalRevision: row.approval_revision,
      ownerId: row.owner || "",
      owner: row.owner || "",
      assigneeId: row.assignee || "",
      assignee: row.assignee || "",
      createdById: row.created_by || "",
      createdBy: row.created_by || "",
      decidedById: row.decided_by || "",
      decidedAt: row.decided_at || "",
      decisionNote: row.decision_note || "",
      updatedAt: row.updated_at || "",
    }) },
    "./planning-items-runner": runner,
    "./planning-items-store-supabase": supabaseStore,
  });
}

const actor = { profileId: "ceo", platformRole: "ceo", credential: { kind: "session" } };

function fixture(overrides = {}) {
  const calls = [];
  const task = {
    id: "initiative-one", title: "Initiative", task_type: "initiative", approval_status: "proposed",
    approval_revision: 2, parent_task_id: "epic-one", owner: "owner", assignee: "owner", trashed_at: null,
    review_status: "not_requested", score_final: false,
  };
  const state = {
    task,
    parent: { id: "epic-one", task_type: "epic", approval_status: null, trashed_at: null },
    actorRole: "ceo",
    accountableCount: 1,
    responsibleCount: 1,
    profiles: [{ id: "owner", name: "Owner" }],
    strategy: null,
    raciAssignments: [],
    ...overrides,
  };
  return {
    calls,
    client: {
      async rpc(name, params) {
        calls.push([name, params]);
        if (name === "prepare_planning_approval_command") return { data: state, error: null };
        return { data: { task: {
          ...state.task,
          approval_status: params.p_action === "approve" ? "approved" : params.p_action === "reject" ? "rejected" : "draft",
          approval_revision: 3,
          ...(params.p_action !== "return_to_draft" ? { decided_by: params.p_actor_profile_id, decided_at: "2026-08-12T10:00:00Z" } : {}),
          decision_note: params.p_note,
          updated_at: "2026-08-12T10:00:00.123Z",
        } }, error: null };
      },
    },
  };
}



test("initiative approval shares Preview and Commit policy with one writer", async () => {
  const model = await loadModel();
  const current = fixture();
  const command = model.decidePlanningApprovalCommand("initiative-one", { expectedApprovalRevision: 2, action: "approve", note: "" });
  const planning = model.createPlanningApprovalPlanningItems(current.client);
  const preview = await planning.run({ actor, mode: "preview", command });
  const commit = await planning.run({ actor, mode: "commit", command });
  assert.equal(preview.status, "previewed");
  assert.equal(commit.status, "committed");
  assert.deepEqual(preview.effects.map((effect) => effect.kind), ["activity", "audit"]);
  assert.equal(current.calls.filter(([name]) => name === "mutate_planning_approval_command_transaction").length, 1);
});

test("Initiative approval fails closed for role, revision, Epic, RACI and note boundaries", async () => {
  const model = await loadModel();
  const command = model.decidePlanningApprovalCommand("initiative-one", { expectedApprovalRevision: 2, action: "approve", note: "" });
  const cases = [
    [fixture({ actorRole: "founder" }), command, "forbidden"],
    [fixture(), model.decidePlanningApprovalCommand("initiative-one", { expectedApprovalRevision: 1, action: "approve", note: "" }), "conflict"],
    [fixture({ accountableCount: 0 }), command, "conflict"],
    [fixture({ parent: null }), command, "conflict"],
    [fixture({ task: { id: "initiative-one", title: "Initiative", task_type: "initiative", approval_status: "approved", approval_revision: 2, parent_task_id: "epic-one", owner: "owner", assignee: "owner", trashed_at: null, review_status: "not_requested", score_final: false } }), command, "conflict"],
  ];
  for (const [current, currentCommand, code] of cases) {
    const result = await model.createPlanningApprovalPlanningItems(current.client).run({ actor, mode: "commit", command: currentCommand });
    assert.equal(result.error.code, code);
    assert.equal(current.calls.filter(([name]) => name === "mutate_planning_approval_command_transaction").length, 0);
  }
  const missingNote = await model.createPlanningApprovalPlanningItems(fixture().client).run({
    actor, mode: "commit", command: model.decidePlanningApprovalCommand("initiative-one", { expectedApprovalRevision: 2, action: "reject", note: "" }),
  });
  assert.equal(missingNote.error.code, "invalidCommand");
});

test("approval denies a proposed Deliverable without writing a decision", async () => {
  const model = await loadModel();
  const current = fixture({
    task: { id: "deliverable-one", title: "Deliverable", task_type: "deliverable", approval_status: "proposed", approval_revision: 1, parent_task_id: "initiative-parent" },
    parent: { id: "initiative-parent", task_type: "initiative", approval_status: "approved", trashed_at: null },
  });
  const result = await model.createPlanningApprovalPlanningItems(current.client).run({
    actor, mode: "commit", command: model.decidePlanningApprovalCommand("deliverable-one", { expectedApprovalRevision: 1, action: "approve", note: "" }),
  });
  assert.equal(result.error.code, "notFound");
  assert.equal(current.calls.filter(([name]) => name.startsWith("mutate_")).length, 0);
});

test("Initiative rejection returns the stored decision without delivery lifecycle effects", async () => {
  const model = await loadModel();
  const current = fixture({ actorRole: "deputy" });
  const result = await model.createPlanningApprovalPlanningItems(current.client).run({
    actor: { ...actor, profileId: "deputy", platformRole: "deputy" },
    mode: "commit",
    command: model.decidePlanningApprovalCommand("initiative-one", { expectedApprovalRevision: 2, action: "reject", note: "  Goal needs revision.  " }),
  });
  assert.equal(result.status, "committed");
  const task = model.planningApprovalTaskFromResult(result);
  assert.equal(task.approvalStatus, "rejected");
  assert.equal(task.approvalRevision, 3);
  assert.equal(task.decidedById, "deputy");
  assert.equal(task.decidedAt, "2026-08-12T10:00:00Z");
  assert.equal(task.decisionNote, "Goal needs revision.");
  assert.deepEqual(result.effects.map((effect) => effect.kind), ["activity", "audit"]);
});

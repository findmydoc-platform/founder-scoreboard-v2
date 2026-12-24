import assert from "node:assert/strict";
import { test } from "vitest";
import { importTestModule } from "../../helpers/vitest-module.mjs";

const statusMock = {
  normalizeStatus: (status) => status,
};

function planningTask(overrides = {}) {
  return {
    taskType: "deliverable", placement: "backlog",
    approvalStatus: "approved",
    status: "Offen",
    assigneeId: "ceo",
    ownerId: "ceo",
    parentTaskId: "initiative-1",
    hasInitiative: true,
    sprintId: "",
    ...overrides,
  };
}

async function loadPlanningState() {
  return importTestModule("src/features/backlog/model/backlog-planning-state.ts", {
    "@/lib/status": statusMock,
  });
}

test("planning state separates ready, scheduled, blocked, completed, and unsupported tasks", async () => {
  const { getBacklogPlanningState } = await loadPlanningState();

  assert.deepEqual(getBacklogPlanningState(planningTask()), { kind: "ready", blockingReasons: [] });
  assert.deepEqual(getBacklogPlanningState(planningTask({ sprintId: "sprint-1" })), { kind: "scheduled", blockingReasons: [] });
  assert.deepEqual(getBacklogPlanningState(planningTask({ approvalStatus: "proposed" })), { kind: "blocked", blockingReasons: ["approval"] });
  assert.deepEqual(getBacklogPlanningState(planningTask({ assigneeId: "", ownerId: "" })), { kind: "blocked", blockingReasons: ["owner"] });
  assert.deepEqual(getBacklogPlanningState(planningTask({ hasInitiative: false })), { kind: "blocked", blockingReasons: ["initiative"] });
  assert.deepEqual(getBacklogPlanningState(planningTask({ status: "Erledigt" })), { kind: "completed", blockingReasons: [] });
  assert.deepEqual(getBacklogPlanningState(planningTask({ taskType: "sub_issue" })), { kind: "unsupported", blockingReasons: [] });
});

test("sprint eligibility preserves approval, source-lock, target-lock, reassignment, and removal contracts", async () => {
  const { getBacklogSprintAssignmentEligibility } = await loadPlanningState();
  const target = { id: "sprint-next", scoreLocked: false };

  assert.deepEqual(
    getBacklogSprintAssignmentEligibility(planningTask(), target, { canManage: true }),
    { ok: true, action: "assign", planningState: { kind: "ready", blockingReasons: [] } },
  );
  assert.equal(getBacklogSprintAssignmentEligibility(planningTask({ approvalStatus: "proposed" }), target).reason, "approval");
  assert.equal(getBacklogSprintAssignmentEligibility(planningTask(), target, { canManage: false }).reason, "permission");
  assert.equal(getBacklogSprintAssignmentEligibility(planningTask(), { ...target, scoreLocked: true }).reason, "target_locked");

  const scheduled = planningTask({ sprintId: "sprint-current" });
  assert.equal(getBacklogSprintAssignmentEligibility(scheduled, target).action, "reassign");
  assert.equal(getBacklogSprintAssignmentEligibility(scheduled, target, { sourceSprintLocked: true }).reason, "source_locked");
  assert.equal(getBacklogSprintAssignmentEligibility(scheduled, { id: "sprint-current", scoreLocked: true }).reason, "already_assigned");
  assert.equal(getBacklogSprintAssignmentEligibility(scheduled, null).action, "unassign");
  assert.equal(getBacklogSprintAssignmentEligibility(scheduled, null, { sourceSprintLocked: true }).reason, "source_locked");
});

test("bulk Sprint action state allows mixed no-op assignments and exposes every blocking policy", async () => {
  const { getBacklogBulkSprintAssignmentState } = await loadPlanningState();
  const target = { id: "sprint-next", scoreLocked: false };
  const alreadyAssigned = planningTask({ sprintId: "sprint-next" });
  const assignable = planningTask({ sprintId: "" });

  assert.deepEqual(
    getBacklogBulkSprintAssignmentState([alreadyAssigned, assignable], target, { canManage: true }),
    { disabled: false },
  );
  assert.deepEqual(
    getBacklogBulkSprintAssignmentState([alreadyAssigned], target, { canManage: true }),
    { disabled: true, disabledReason: "Alle ausgewählten Deliverables sind diesem Sprint bereits zugeordnet." },
  );
  assert.equal(
    getBacklogBulkSprintAssignmentState([assignable], target, { canManage: false }).disabledReason,
    "Nur CEO oder Deputy können Aufgaben einem Sprint zuordnen.",
  );
  assert.equal(
    getBacklogBulkSprintAssignmentState([assignable], { ...target, scoreLocked: true }, { canManage: true }).disabledReason,
    "Gelockte Sprints können nicht mehr zugewiesen werden.",
  );
  assert.equal(
    getBacklogBulkSprintAssignmentState(
      [planningTask({ sprintId: "sprint-current" })],
      target,
      { canManage: true, sourceSprintLocked: () => true },
    ).disabledReason,
    "Aufgaben aus einem gelockten Sprint können nicht umgeplant werden.",
  );
  assert.deepEqual(
    getBacklogBulkSprintAssignmentState([assignable], target, { canManage: true, isPending: true }),
    { disabled: true, disabledReason: "Sprint-Zuordnungen werden gerade gespeichert." },
  );
});

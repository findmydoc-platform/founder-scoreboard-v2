import { afterEach, expect, test, vi } from "vitest";
import { importTestModule } from "../../helpers/vitest-module.mjs";
import { planningRouteProtocol } from "../../helpers/planning-route-protocol.mjs";

const { handleBrowserTaskCreate } = await importTestModule("src/features/planning-items/model/planning-items-browser-task-create.ts", { "server-only": {} });
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

const proposal = { id: "created", title: "New proposal", approval_status: "proposed", approval_revision: 1, updated_at: "opaque/created" };
const payload = { creationRequestId: "11111111-1111-4111-8111-111111111111", title: "New proposal", ownerId: "synthetic-profile", githubRepo: "findmydoc-platform/management" };
const epic = { id: "epic", task_type: "epic" };
const initiative = { ...proposal, id: "synthetic-profile-new-proposal-111111111111", task_type: "initiative", parent_task_id: epic.id };
const deliverable = { ...proposal, task_type: "deliverable", placement: "backlog", parent_task_id: initiative.id };

function setup({ parent = initiative, approvalFails = false, ...options } = {}) {
  return planningRouteProtocol({
    role: "ceo",
    snapshot: { eligible: false, active: false, expiresAt: null },
    tables: { tasks: parent, active_tasks: parent, profiles: [] },
    responses: {
      create_planning_task_transaction: { task: deliverable, relation: null, relatedTask: null },
      create_browser_planning_item_transaction_v2: { task: initiative },
      prepare_planning_approval_command: { task: initiative, parent: epic, actorRole: "ceo", profiles: [], accountableCount: 1, responsibleCount: 1 },
      mutate_planning_approval_command_transaction: approvalFails
        ? () => Response.json({ code: "P0001", message: "Changed approval basis" }, { status: 400 })
        : { task: { ...initiative, approval_status: "approved", approval_revision: 2, updated_at: "opaque/approved" } },
    },
    ...options,
  });
}

const createApproval = (protocol, taskType, parentTaskId) => handleBrowserTaskCreate(
  protocol.request("/api/tasks", "POST", { ...payload, taskType, parentTaskId, approveNow: true }),
);

const writeCalls = protocol => protocol.calls.filter(call => [
  "create_planning_task_transaction", "create_browser_planning_item_transaction_v2", "mutate_planning_approval_command_transaction",
].includes(call.name)).map(call => call.name);

test("ordinary Deliverable creation dispatches only its creation", async () => {
  const protocol = setup();
  const response = await handleBrowserTaskCreate(protocol.request("/api/tasks", "POST", {
    ...payload, taskType: "deliverable", parentTaskId: initiative.id,
  }));
  expect(response.status).toBe(200);
  const receipt = await response.json();
  expect(receipt.task).toMatchObject({ id: deliverable.id, approvalStatus: null, placement: "backlog" });
  expect(receipt.task).not.toHaveProperty("sprintId");
  expect(writeCalls(protocol)).toEqual(["create_planning_task_transaction"]);
});

test.each(["ceo", "founder"])("%s cannot create a Deliverable with the retired approval option", async role => {
  const protocol = setup({ role });
  const response = await createApproval(protocol, "deliverable", initiative.id);
  expect(response.status).toBe(400);
  expect(await response.json()).not.toHaveProperty("task");
  expect(writeCalls(protocol)).toEqual([]);
});

test("the CEO retains the confirmed Initiative approval after creation", async () => {
  const protocol = setup({ parent: epic });
  const response = await createApproval(protocol, "initiative", epic.id);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ task: { id: initiative.id, approvalStatus: "approved", updatedAt: "opaque/approved" } });
  expect(writeCalls(protocol)).toEqual(["create_browser_planning_item_transaction_v2", "mutate_planning_approval_command_transaction"]);
});

test("an Initiative approval failure retains the confirmed creation receipt", async () => {
  const protocol = setup({ parent: epic, approvalFails: true });
  const response = await createApproval(protocol, "initiative", epic.id);
  expect(response.status).toBe(400);
  expect(await response.json()).toMatchObject({ ok: false, code: "task_created_approval_failed",
    task: { id: initiative.id, approvalStatus: "proposed", updatedAt: "opaque/created" },
  });
  expect(writeCalls(protocol)).toEqual(["create_browser_planning_item_transaction_v2", "mutate_planning_approval_command_transaction"]);
});

test.each([{ role: "deputy" }, { role: "founder" }, { profile: false }])("Initiative create-and-approve rejects unauthorized sessions: %j", async options => {
  const protocol = setup({ parent: epic, ...options });
  const response = await createApproval(protocol, "initiative", epic.id);
  expect(response.status).toBe(403);
  expect(writeCalls(protocol)).toEqual([]);
});

test("a disallowed repository is rejected before creation", async () => {
  const protocol = setup();
  const response = await handleBrowserTaskCreate(protocol.request("/api/tasks", "POST", { ...payload, githubRepo: "unapproved/example" }));
  expect(response.status).toBe(400);
  expect(writeCalls(protocol)).toEqual([]);
});

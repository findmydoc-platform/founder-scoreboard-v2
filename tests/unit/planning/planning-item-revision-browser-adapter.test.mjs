import assert from "node:assert/strict";
import { afterEach, test, vi } from "vitest";
import { importTestModule } from "../../helpers/vitest-module.mjs";
import { planningRouteProtocol } from "../../helpers/planning-route-protocol.mjs";

const handler = await importTestModule("src/features/planning-items/model/planning-items-browser-task-update.ts", { "server-only": {} });
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
const task = { id: "task", title: "Planning revision", task_type: "deliverable", project_id: "findmydoc-founder-execution", trashed_at: null, status: "In Arbeit", approval_status: "approved", approval_revision: 2, owner: "synthetic-profile", assignee: "synthetic-profile", parent_task_id: null, review_status: "not_requested", review_owner_profile_id: "reviewer", score_final: false, sprint_id: null, score_relevant: false, updated_at: "2026-09-24T10:00:00.000Z" };
function setup(options = {}) {
  return planningRouteProtocol({ tables: { tasks: task, active_tasks: task, profiles: [], sprints: [] }, snapshot: { eligible: false, active: false, expiresAt: null }, responses: { update_browser_planning_task_transaction_v2: { task: { ...task, updated_at: "2026-09-24T11:00:00.000Z" }, activities: [] } }, ...options });
}
function update(protocol, payload = { expectedUpdatedAt: task.updated_at, title: "Changed title" }) {
  return handler.handleBrowserTaskUpdate(protocol.request("/api/tasks/task", "PATCH", payload), { params: Promise.resolve({ id: "task" }) });
}
test("Browser adapter commits the authenticated revision and maps its result", async () => {
  const protocol = setup(), response = await update(protocol), body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.task.id, "task");
  assert.equal(body.task.updatedAt, "2026-09-24T11:00:00.000Z");
  assert.deepEqual(body.activities, []);
  const call = protocol.calls.find(call => call.name === "update_browser_planning_task_transaction_v2");
  assert.equal(call.body.p_task_id, "task");
  assert.equal(call.body.p_actor_profile_id, "synthetic-profile");
  assert.equal(call.body.p_expected_updated_at, task.updated_at);
  assert.equal(call.body.p_task_patch.title, "Changed title");
});
test.each([
  ["22023", 400, "Aufgabenänderung ist ungültig."], ["42501", 403, "Aufgabenänderung ist nicht erlaubt."],
  ["P0002", 404, "Aufgabe wurde nicht gefunden."], ["P0001", 409, "Aufgabe wurde zwischenzeitlich geändert. Bitte neu laden."],
  ["XX000", 500, "Aufgabe konnte nicht gespeichert werden."],
  ["P0017", 409, "Hinterlege einen Nachweis-Link oder verknüpfe einen Pull Request, bevor du diese Aufgabe abschließt.", "COMPLETION_EVIDENCE_REQUIRED"],
  ["P0019", 409, "Öffne diese Aufgabe zuerst wieder, bevor du sie ins Backlog verschiebst.", "COMPLETED_BACKLOG_CONFLICT"],
])("Browser adapter maps transaction %s to HTTP %i", async (code, status, message, responseCode) => {
  const protocol = setup({ responses: { update_browser_planning_task_transaction_v2: () => Response.json({ code, message: code === "P0001" ? "task revision conflict" : "Rejected" }, { status: 400 }) } });
  const response = await update(protocol);
  assert.equal(response.status, status);
  assert.deepEqual(await response.json(), { error: message, ...(responseCode ? { code: responseCode } : {}), ...(code === "P0001" ? { conflictReason: "revision" } : {}) });
});
test("Browser PATCH reports a Sub-Issue's unavailable Deliverable as a state conflict", async () => {
  const subIssue = { ...task, task_type: "sub_issue", parent_task_id: "missing-parent" };
  const protocol = setup({
    tables: { tasks: subIssue },
    responses: {
      update_browser_planning_task_transaction_v2: () => Response.json({
        code: "P0008", message: "Sub-Issue parent must be an active Deliverable",
      }, { status: 400 }),
    },
  });
  const { PATCH } = await importTestModule("src/app/api/tasks/[id]/route.ts", { "server-only": {} });
  const response = await PATCH(
    protocol.request("/api/tasks/task", "PATCH", { expectedUpdatedAt: task.updated_at, status: "Erledigt" }),
    { params: Promise.resolve({ id: task.id }) },
  );
  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), {
    error: "Das übergeordnete Deliverable ist nicht mehr verfügbar. Bitte Kontext erneut laden.",
  });
});
test("Browser adapter preserves structured length errors", async () => {
  const protocol = setup(), response = await update(protocol, { expectedUpdatedAt: task.updated_at, title: "x".repeat(241) }), body = await response.json();
  assert.equal(response.status, 400);
  assert.equal(body.lengthErrors[0].field, "title");
  assert.equal(body.lengthErrors[0].maximum, 240);
  assert.equal(body.lengthErrors[0].actual, 241);
  assert.equal(body.lengthErrors[0].excess, 1);
  assert.equal(body.error, body.lengthErrors[0].message);
  assert.equal(protocol.calls.some(call => call.name.includes("transaction")), false);
});
test("Browser adapter preserves expired administrator codes", async () => {
  const protocol = setup({ role: "viewer", snapshot: { eligible: true, active: true, expiresAt: new Date(Date.now()+3600000).toISOString() } });
  protocol.state.responses.update_administrator_planning_task_transaction_v2 = () => {
    protocol.state.snapshot = { eligible: true, active: false, expiresAt: null };
    return Response.json({ code: "42501", message: "active administrator access required" }, { status: 403 });
  };
  const response = await update(protocol);
  assert.equal(response.status, 403);
  assert.equal((await response.json()).code, "administrator_access_expired");
});
test("Browser adapter stops before revision when authorization fails", async () => {
  const protocol = setup({ profile: false });
  assert.equal((await update(protocol)).status, 403);
  assert.equal(protocol.calls.some(call => call.name.includes("transaction")), false);
});
test.each([[null, 400], [[], 400], [{ unknownField: true }, 400], [{ githubIssueSyncStatus: "synced" }, 403]])("Browser adapter rejects unsupported transport payload %j", async (payload, status) => {
  const protocol = setup();
  assert.equal((await update(protocol, payload)).status, status);
  assert.equal(protocol.calls.some(call => call.name.includes("transaction")), false);
});
test("Browser adapter requires a revision for a separate relationship update", async () => {
  const protocol = setup();
  assert.equal((await update(protocol, { parentTaskId: "parent" })).status, 400);
  assert.equal(protocol.calls.some(call => call.name.includes("transaction")), false);
});

test("Browser saves explicit placement and returns it with the unchanged work status", async () => {
  const protocol = setup({ responses: { update_browser_planning_task_transaction_v2: { task: { ...task, placement: "board", updated_at: "2026-09-24T11:00:00.000Z" }, activities: [] } } });
  const response = await update(protocol, { expectedUpdatedAt: task.updated_at, placement: "board" });
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.task.placement, "board");
  assert.equal(body.task.status, "In Arbeit");
  const call = protocol.calls.find(call => call.name === "update_browser_planning_task_transaction_v2");
  assert.equal(call.body.p_task_patch.placement, "board");
  assert.equal(Object.hasOwn(call.body.p_task_patch, "status"), false);
});


test.each([
  { status: "Review" }, { status: "Nacharbeit" }, { status: "" }, { status: 1 }, { placement: "sprint" },
  { sprintId: "sprint" }, { expectedSprintUpdatedAt: task.updated_at }, { scoreFinal: false },
  { reviewOwnerProfileId: "reviewer" }, { evidenceExceptionNote: "Bypass" }, { selfDodChecked: true },
  { definitionOfDone: "Old field" }, { evidenceRequired: "Old field" },
  { evidenceLink: "https://example.test/first", evidenceLinks: ["https://example.test/second"] },
])("Browser rejects retired or invalid fields atomically even with a valid title %j", async patch => {
  const protocol = setup();
  const response = await update(protocol, { expectedUpdatedAt: task.updated_at, title: "Changed title", ...patch });
  assert.equal(response.status, 400);
  assert.equal(protocol.calls.some(call => call.name.includes("transaction")), false);
});

test("Browser compatibility scalar returns the complete list saved by the transaction", async () => {
  const evidenceLinks = ["https://example.test/first", "https://example.test/retained"];
  const protocol = setup({ responses: { update_browser_planning_task_transaction_v2: { task: { ...task, evidence_links: evidenceLinks }, activities: [] } } });
  const response = await update(protocol, { expectedUpdatedAt: task.updated_at, evidenceLink: evidenceLinks[0] });
  assert.equal(response.status, 200);
  const { task: updated } = await response.json();
  assert.deepEqual(updated.evidenceLinks, evidenceLinks);
  const { body } = protocol.calls.find(call => call.name === "update_browser_planning_task_transaction_v2");
  assert.equal(body.p_task_patch.evidence_link, evidenceLinks[0]);
  assert.equal(Object.hasOwn(body.p_task_patch, "evidence_links"), false);
});

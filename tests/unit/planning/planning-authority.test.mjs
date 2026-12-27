import { emptyBoardSelection } from "../../helpers/empty-board-selection.mjs";
import { createCipheriv } from "node:crypto";
import { afterEach, expect, test, vi } from "vitest";
import { administratorProtocol } from "../../helpers/administrator-protocol.mjs";
import { importTestModule } from "../../helpers/vitest-module.mjs";

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.resetModules(); });

function boardReadResponses(role) {
  return {
    planning_source_version: "42",
    planning_board_publication_context: { profile_id: "synthetic-profile", platform_role: role, source_revision: "42" },
    planning_deliverable_selection: emptyBoardSelection(),
  };
}

test("a mapped viewer reads the planning revision through an action-bound capability", async () => {
  const protocol = administratorProtocol({ role: "viewer" });
  const authFetch = globalThis.fetch;
  vi.stubGlobal("fetch", async (input, init) => {
    const request = new Request(input, init), url = new URL(request.url);
    if (url.pathname === "/rest/v1/rpc/planning_workspace_snapshot") return Response.json({ scope_revision: "42", active_task_count: 7, latest_updated_at: "2026-10-17T08:00:00Z" });
    return authFetch(request);
  });
  const { authorizeCredentialAction } = await importTestModule("src/lib/credentials/index.ts", { "server-only": {} });
  const result = await authorizeCredentialAction({ credential: { kind: "session-request", request: protocol.request() }, action: "planning.revision.read" });
  if (!result.ok) throw new Error(`${result.status}: ${result.error}`);
  const revision = await result.planning.readRevision();
  expect(revision.error).toBeNull();
  expect(revision.count).toBe(7);
  expect(revision.data).toEqual([{ updated_at: "2026-10-17T08:00:00Z" }]);
  expect(result).not.toHaveProperty("supabase");
  expect(result.planning).not.toHaveProperty("rpc");
});

test("the planning board preserves its project and current actor through the public seam", async () => {
  const protocol = administratorProtocol({ role: "founder", responses: boardReadResponses("founder") });
  const authFetch = globalThis.fetch;
  vi.stubGlobal("fetch", async (input, init) => {
    const request = new Request(input, init), url = new URL(request.url);
    if (url.pathname.startsWith("/rest/v1/") && !url.pathname.includes("/rpc/")) {
      if (url.pathname === "/rest/v1/projects") return Response.json({ id: "findmydoc-founder-execution", name: "Planning", range_label: "", review_objection_window_hours: 48 });
      return Response.json([], { headers: { "content-range": "*/0" } });
    }
    return authFetch(request);
  });
  const { authorizeCredentialAction } = await importTestModule("src/lib/credentials/index.ts", { "server-only": {} });
  const permission = await authorizeCredentialAction({ credential: { kind: "session-request", request: protocol.request() }, action: "planning.board.read" });
  expect(permission.ok).toBe(true);
  const result = await permission.planning.loadBoard();
  expect(result).toMatchObject({ status: "ready", model: { project: { name: "Planning" }, items: [], relationships: [] } });
});

test("a read grant cannot change its bound operation after authorization", async () => {
  const protocol = administratorProtocol({ role: "viewer" });
  const { authorizeCredentialAction } = await importTestModule("src/lib/credentials/index.ts", { "server-only": {} });
  const authFetch = globalThis.fetch;
  vi.stubGlobal("fetch", async (input, init) => {
    const request = new Request(input, init), url = new URL(request.url);
    if (url.pathname.startsWith("/rest/v1/") && !url.pathname.includes("/rpc/")) return url.pathname === "/rest/v1/projects"
      ? Response.json({ id: "findmydoc-founder-execution", name: "Planning" }) : Response.json([], { headers: { "content-range": "*/0" } });
    return authFetch(request);
  });
  const input = { credential: { kind: "session-request", request: protocol.request() }, action: "planning.revision.read" };
  const permission = await authorizeCredentialAction(input);
  expect(permission.ok).toBe(true);
  input.action = "planning.board.read";
  expect(await permission.planning.loadBoard()).toEqual({ status: "forbidden" });
});

test.each([
  "planning.review.request", "planning.review.decide", "planning.review.withdraw", "planning.review.reopen",
  "planning.sprint.commitment.write", "planning.sprint.update", "planning.sprint.plan", "planning.sprint.lock",
  "planning.sprint.review-window", "planning.sprint.objection.create", "planning.sprint.objection.process",
  "planning.sprint.read", "planning.review.basis.read", "planning.sprint.completion.read", "planning.attendance.read",
  "planning.sprint.assign", "planning.attendance.write", "planning.change", "constructor",
])("credential admission rejects retired or unknown action %s before dispatch", async action => {
  const protocol = administratorProtocol({ role: "ceo" });
  const { authorizeCredentialAction } = await importTestModule("src/lib/credentials/index.ts", { "server-only": {} });
  const result = await authorizeCredentialAction({ credential: { kind: "session-request", request: protocol.request() }, action, targetId: "bound-item" });
  expect(result).toMatchObject({ ok: false, status: 403 });
  expect(protocol.calls).toEqual([]);
});

test("a task correction grant carries no retired review mutation", async () => {
  const protocol = administratorProtocol({ role: "ceo" });
  const { authorizeCredentialAction } = await importTestModule("src/lib/credentials/index.ts", { "server-only": {} });
  const permission = await authorizeCredentialAction({ credential: { kind: "session-request", request: protocol.request() }, action: "planning.task.update", targetId: "bound-item" });
  expect(permission.ok).toBe(true);
  expect(permission.planning).not.toHaveProperty("runReview");
});

test.each([
  ["planning.backlog.read", "loadBacklog", "ready"],

  ["planning.task.read", "loadDetail", "notFound"],
])("%s retains its fixed read and denies unmapped sessions", async (action, method, status) => {
  const protocol = administratorProtocol({ role: "viewer" });
  const authFetch = globalThis.fetch;
  vi.stubGlobal("fetch", async (input, init) => {
    const request = new Request(input, init), url = new URL(request.url);
    if (url.pathname.startsWith("/rest/v1/") && !url.pathname.includes("/rpc/")) {
      if (url.pathname === "/rest/v1/projects") return Response.json({ id: "findmydoc-founder-execution", name: "Planning", review_objection_window_hours: 48 });
      return Response.json(request.headers.get("accept")?.includes("object") ? null : []);
    }
    return authFetch(request);
  });
  const { authorizeCredentialAction } = await importTestModule("src/lib/credentials/index.ts", { "server-only": {} });
  const input = { credential: { kind: "session-request", request: protocol.request() }, action, targetId: "missing-task" };
  const permission = await authorizeCredentialAction(input);
  expect(permission.ok).toBe(true);
  expect(await permission.planning[method]()).toMatchObject({ status });
  protocol.state.profile = false;
  expect(await authorizeCredentialAction(input)).toMatchObject({ ok: false, status: 403 });
  expect(await permission.planning[method]()).toMatchObject({ status: "forbidden" });
});

test("temporary task correction expires at its actual deadline without borrowing a planning role", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.setSystemTime(new Date("2026-10-17T08:00:00Z"));
    const protocol = administratorProtocol({ role: "viewer", snapshot: { eligible: true, active: true, expiresAt: "2026-10-17T08:01:00Z" } });
    const { authorizeCredentialAction } = await importTestModule("src/lib/credentials/index.ts", { "server-only": {} });
    const input = { credential: { kind: "session-request", request: protocol.request() }, action: "planning.task.update", targetId: "own-task" };
    const permission = await authorizeCredentialAction(input);
    expect(permission.ok).toBe(true);
    expect(permission.authority.capabilities.operationalCorrection).toBe(true);
    vi.setSystemTime(new Date("2026-10-17T08:01:00Z"));
    expect(await permission.planning.revise({ expectedUpdatedAt: "2026-10-17T07:00:00Z", title: "Changed title" })).toMatchObject({ ok: false, error: { kind: "forbidden", code: "administrator_access_expired" } });
    expect(await authorizeCredentialAction(input)).toMatchObject({ ok: false, status: 403, code: "administrator_access_expired" });
  } finally { vi.useRealTimers(); }
});

test("an owner adds only the bound dependency and keeps foreign-owner restrictions", async () => {
  const source = { id: "dependency-source", task_type: "deliverable", updated_at: "2026-10-17T08:00:00Z", owner: "synthetic-profile", assignee: "synthetic-profile", status: "Offen" };
  const related = { id: "dependency-target", task_type: "deliverable", status: "Offen" };
  const protocol = administratorProtocol({ snapshot: { eligible: false, active: false }, responses: {
    prepare_planning_relationship_command: { source, related, actorName: "Synthetic Founder" },
    mutate_planning_relationship_transaction_v2: { relation: { id: 1, task_id: source.id, related_task_id: related.id, relation_type: "blocked_by", note: "Dependency", created_by: "synthetic-profile", created_at: "2026-10-17T08:01:00Z" } },
  } });
  const { authorizeCredentialAction } = await importTestModule("src/lib/credentials/index.ts", { "server-only": {} });
  const input = { credential: { kind: "session-request", request: protocol.request() }, action: "planning.relationship.add", targetId: source.id };
  const permission = await authorizeCredentialAction(input);
  expect(permission.ok).toBe(true);
  const call = { command: { kind: "actOnItem", action: { kind: "addRelationship", itemId: source.id, relatedItemId: related.id, relation: "blocked_by", note: "Dependency", expectedRevision: source.updated_at } } };
  expect(await permission.planning.runRelationship(call, [])).toMatchObject({ ok: true, status: "committed" });
  expect(await permission.planning.runRelationship({ command: { kind: "actOnItem", action: { kind: "removeRelationship", itemId: source.id, relationshipId: 1 } } }, [])).toMatchObject({ ok: false, error: { code: "forbidden" } });
  protocol.state.responses.prepare_planning_relationship_command = { source: { ...source, owner: "foreign-owner", assignee: "foreign-owner" }, related, actorName: "Synthetic Founder" };
  expect(await permission.planning.runRelationship(call, [])).toMatchObject({ ok: false, error: { code: "forbidden" } });
});

test("empty Epic deletion remains operational-lead-only and bound to its issued target", async () => {
  const protocol = administratorProtocol({ role: "founder" });
  const { authorizeCredentialAction } = await importTestModule("src/lib/credentials/index.ts", { "server-only": {} });
  const input = { credential: { kind: "session-request", request: protocol.request() }, action: "planning.task.delete", targetId: "empty-epic" };
  expect(await authorizeCredentialAction(input)).toMatchObject({ ok: false, status: 403 });
  protocol.state.role = "deputy";
  const permission = await authorizeCredentialAction(input);
  expect(permission.ok).toBe(true);
  expect(await permission.planning.runDelete({ command: { kind: "actOnItem", action: { kind: "deleteEmptyEpic", itemId: "foreign-epic", expectedRevision: "2026-10-17T08:00:00Z" } } })).toMatchObject({ ok: false, error: { code: "forbidden" } });
});

test("a founder creates a proposal as the bound actor and cannot approve it through creation", async () => {
  const protocol = administratorProtocol({ responses: {
    create_planning_task_transaction: body => {
      expect(body.p_actor_profile_id).toBe("synthetic-profile");
      expect(body.p_task_insert.created_by).toBe("synthetic-profile");
      return Response.json({ task: { ...body.p_task_insert, approval_status: "proposed" } });
    },
  } });
  const { authorizeCredentialAction } = await importTestModule("src/lib/credentials/index.ts", { "server-only": {} });
  const { planningItemCreateCommand } = await importTestModule("src/features/planning-items/model/planning-items-create.ts", { "server-only": {} });
  const permission = await authorizeCredentialAction({ credential: { kind: "session-request", request: protocol.request() }, action: "planning.task.create" });
  expect(permission.ok).toBe(true);
  const writer = { kind: "delivery", params: { taskInsert: { id: "new-proposal", title: "Synthetic proposal", task_type: "deliverable", created_by: "forged-profile" }, relationType: null, relatedTaskId: null, relationNote: null, activityMessage: "Deliverable vorgeschlagen", relationActivityMessage: null, notifications: [], approveNow: false } };
  expect(await permission.planning.runCreate(writer, { command: planningItemCreateCommand([{ itemType: "deliverable", title: "Synthetic proposal", ownerId: "synthetic-profile" }], "synthetic-profile") })).toMatchObject({ ok: true, status: "committed" });
  expect(await permission.planning.runCreateApproval({ command: { kind: "actOnItem", action: { kind: "decideApproval", itemId: "new-proposal", decision: "approve" } } })).toMatchObject({ ok: false, error: { code: "forbidden" } });
  const { POST } = await importTestModule("src/app/api/tasks/route.ts", { "server-only": {} });
  const response = await POST(protocol.request("/api/tasks", "POST", { title: "Synthetic proposal" }));
  expect(response.status).toBe(400);
  expect(await response.json()).toMatchObject({ error: "Erstellungsanfrage ist ungültig. Bitte Dialog neu öffnen." });
});

test("backlog ordering keeps its operational decision and its selected neighbor", async () => {
  const revision = "2026-10-17T08:00:00Z";
  const source = { id: "move-source", placement: "backlog", project_id: "findmydoc-founder-execution", task_type: "deliverable", status: "Offen", sort_order: 20, updated_at: revision };
  const target = { ...source, id: "move-target", sort_order: 10 };
  const protocol = administratorProtocol({ role: "deputy", responses: { move_backlog_task_transaction: [{ id: source.id, sortOrder: 10, updatedAt: revision }, { id: target.id, sortOrder: 20, updatedAt: revision }] } });
  const authFetch = globalThis.fetch;
  vi.stubGlobal("fetch", async (input, init) => {
    const request = new Request(input, init), url = new URL(request.url);
    if (url.pathname === "/rest/v1/tasks" || url.pathname === "/rest/v1/active_tasks") return Response.json([target, source]);
    return authFetch(request);
  });
  const { authorizeCredentialAction } = await importTestModule("src/lib/credentials/index.ts", { "server-only": {} });
  const input = { credential: { kind: "session-request", request: protocol.request() }, action: "planning.backlog.move", targetId: source.id, targetIds: [target.id] };
  const permission = await authorizeCredentialAction(input);
  expect(permission.ok).toBe(true);
  const call = { command: { kind: "actOnItem", action: { kind: "moveBacklog", itemId: source.id, expectedRevision: revision, before: { itemId: target.id, expectedRevision: revision } } } };
  expect(await permission.planning.runBacklogMove(call)).toMatchObject({ ok: true, status: "committed" });
  expect(await permission.planning.runBacklogMove({ command: { ...call.command, action: { ...call.command.action, before: { itemId: "foreign-neighbor", expectedRevision: revision } } } })).toMatchObject({ ok: false, error: { code: "forbidden" } });
  protocol.state.role = "founder";
  const founder = await authorizeCredentialAction(input);
  expect(founder.ok).toBe(true);
  expect(await founder.planning.runBacklogMove(call)).toMatchObject({ ok: false, error: { code: "forbidden" } });
});

test("a mapped CEO cannot use the approval route for a Deliverable", async () => {
  const task = { id: "approval-target", task_type: "deliverable", title: "Deliverable", approval_status: "proposed", approval_revision: 1 };
  const protocol = administratorProtocol({ role: "ceo", responses: {
    prepare_planning_approval_command: { task, actorRole: "ceo", profiles: [] },
    mutate_planning_approval_command_transaction: { task: { ...task, approval_status: "rejected", approval_revision: 2 } },
  } });
  const authFetch = globalThis.fetch;
  vi.stubGlobal("fetch", async (input, init) => {
    const request = new Request(input, init);
    if (new URL(request.url).pathname === "/rest/v1/tasks") return Response.json({ task_type: "deliverable" });
    return authFetch(request);
  });
  const { POST } = await importTestModule("src/app/api/tasks/[id]/approval/route.ts", { "server-only": {} });
  const response = await POST(protocol.request("/api/tasks/approval-target/approval", "POST", { expectedRevision: 1, action: "reject", note: "Needs revision" }), { params: Promise.resolve({ id: task.id }) });
  expect(response.status).toBe(404);
  expect(protocol.calls.some(call => call.name === "mutate_planning_approval_command_transaction")).toBe(false);
});

test("approval uses the observed item kind and the existing operational decision", async () => {
  const task = { id: "approval-target", task_type: "initiative", title: "Proposal", approval_status: "proposed", approval_revision: 1, updated_at: "2026-10-17T08:00:00Z" };
  const protocol = administratorProtocol({ role: "deputy", responses: {
    prepare_planning_approval_command: { task, actorRole: "deputy", profiles: [] },
    mutate_planning_approval_command_transaction: { task: { ...task, approval_status: "rejected", approval_revision: 2 } },
  } });
  const authFetch = globalThis.fetch;
  vi.stubGlobal("fetch", async (input, init) => {
    const request = new Request(input, init), url = new URL(request.url);
    if (url.pathname === "/rest/v1/tasks") return Response.json({ task_type: "initiative" });
    return authFetch(request);
  });
  const { authorizeCredentialAction } = await importTestModule("src/lib/credentials/index.ts", { "server-only": {} });
  const input = { credential: { kind: "session-request", request: protocol.request() }, action: "planning.approval.decide", targetId: task.id };
  const permission = await authorizeCredentialAction(input);
  expect(permission.ok).toBe(true);
  expect(await permission.planning.readItemKind()).toMatchObject({ data: { task_type: "initiative" }, error: null });
  const call = { command: { kind: "actOnItem", action: { kind: "decideApproval", itemId: task.id, expectedApprovalRevision: 1, decision: "rejected", note: "Needs revision" } } };
  expect(await permission.planning.runApproval(call)).toMatchObject({ ok: true, status: "committed" });
  const { POST } = await importTestModule("src/app/api/tasks/[id]/approval/route.ts", { "server-only": {} });
  const response = await POST(protocol.request("/api/tasks/approval-target/approval", "POST", { expectedRevision: 1, action: "reject", note: "Needs revision" }), { params: Promise.resolve({ id: task.id }) });
  expect(response.status).toBe(200);
});

test("trash withdrawal keeps proposer ownership and binds the following lifecycle to its commit", async () => {
  const task = { id: "withdraw-target", task_type: "initiative", approval_status: "proposed", approval_revision: 1, proposed_by: "synthetic-profile", trash_revision: 0 };
  const transaction = { rootType: "initiative", rootId: task.id, affectedTaskIds: [task.id], trashRevision: 1, item: task, eventIds: [] };
  const protocol = administratorProtocol({ responses: {
    prepare_planning_trash_command: { task, actorRole: "founder", affectedTaskIds: [task.id] },
    mutate_planning_trash_command_transaction: transaction,
    claim_planning_github_lifecycle_jobs_for_root: [],
  } });
  const authFetch = globalThis.fetch;
  vi.stubGlobal("fetch", async (input, init) => {
    const request = new Request(input, init), url = new URL(request.url);
    if (url.pathname === "/rest/v1/tasks") return Response.json({ task_type: "initiative" });
    if (url.pathname === "/rest/v1/planning_github_lifecycle_outbox") return Response.json([]);
    return authFetch(request);
  });
  const { authorizeCredentialAction } = await importTestModule("src/lib/credentials/index.ts", { "server-only": {} });
  const input = { credential: { kind: "session-request", request: protocol.request() }, action: "planning.trash.withdraw", targetId: task.id };
  const permission = await authorizeCredentialAction(input);
  expect(permission.ok).toBe(true);
  await permission.planning.readItemKind();
  const call = { command: { kind: "actOnItem", action: { kind: "withdraw", itemId: task.id, expectedApprovalRevision: 1, reason: "Revise proposal" } } };
  const result = await permission.planning.runTrash("initiative", call);
  expect(result).toMatchObject({ ok: true, status: "committed" });
  result.changes.find(change => change.field === "planningTrash").after.rootId = "foreign-root";
  await permission.planning.trashLifecycle();
  expect(protocol.calls.find(call => call.name === "claim_planning_github_lifecycle_jobs_for_root").body.p_root_id).toBe(task.id);
  protocol.state.responses.prepare_planning_trash_command = { task: { ...task, proposed_by: "foreign-proposer" }, actorRole: "founder", affectedTaskIds: [task.id] };
  expect(await permission.planning.runTrash("initiative", call)).toMatchObject({ ok: false, error: { code: "forbidden" } });
  expect(await authorizeCredentialAction({ ...input, action: "planning.trash.restore" })).toMatchObject({ ok: false, status: 403 });
});


test("legacy Focus capabilities bind task ownership, entry and operation", async () => {
  const protocol = administratorProtocol({ role: "founder" });
  const authFetch = globalThis.fetch;
  const writes = [];
  let owner = "synthetic-profile";
  vi.stubGlobal("fetch", async (input, init) => {
    const request = new Request(input, init), url = new URL(request.url);
    if (url.pathname === "/rest/v1/active_tasks") return Response.json({ id: "focus-task", assignee: owner });
    if (url.pathname === "/rest/v1/task_focus_items") {
      if (request.method === "POST") { const body = await request.json(); writes.push(body); return Response.json({ ...body, id: 1 }); }
      return Response.json([]);
    }
    return authFetch(request);
  });
  const { authorizeCredentialAction } = await importTestModule("src/lib/credentials/index.ts", { "server-only": {} });
  const permission = await authorizeCredentialAction({ credential: { kind: "session-request", request: protocol.request() }, action: "planning.focus.write", targetId: "focus-task" });
  expect(permission.ok).toBe(true);
  const values = { profileId: "foreign", focusDate: "2026-10-17", position: 1, nextStep: "Evidence", status: "planned" };
  expect(await permission.planning.writeFocus(values)).toMatchObject({ error: { code: "42501" } });
  expect(await permission.planning.writeFocus({ ...values, profileId: "synthetic-profile" })).toMatchObject({ error: null, data: { task_id: "focus-task" } });
  expect(writes[0].profile_id).toBe("synthetic-profile");
  expect(await permission.planning.deleteFocus()).toMatchObject({ error: { code: "42501" } });
  owner = "foreign";
  expect(await permission.planning.writeFocus({ ...values, profileId: "synthetic-profile" })).toMatchObject({ error: { code: "42501" } });
  protocol.state.role = "viewer";
  expect(await authorizeCredentialAction({ credential: { kind: "session-request", request: protocol.request() }, action: "planning.focus.write", targetId: "focus-task" })).toMatchObject({ ok: false, status: 403 });
});


test("task comments bind their author, item and committed delivery IDs", async () => {
  const values = { comment: "Evidence is ready", submissionId: "00000000-0000-4000-8000-000000000008", submittedAt: "2026-11-07T00:00:00.000Z", mentions: [], recipients: [] };
  const protocol = administratorProtocol({ role: "founder", responses: { create_task_comment_submission: { comment: { id: 8, task_id: "comment-task", profile_id: "synthetic-profile", comment: values.comment } } } });
  const authFetch = globalThis.fetch;
  vi.stubGlobal("fetch", async (input, init) => {
    const request = new Request(input, init), url = new URL(request.url);
    if (url.pathname === "/rest/v1/tasks") return Response.json({ id: "comment-task", task_type: "epic", title: "Comment task" });
    if (url.pathname === "/rest/v1/profiles") return Response.json([{ id: "synthetic-profile", name: "Founder", platform_role: "founder" }]);
    if (url.pathname === "/rest/v1/task_comment_github_deliveries") {
      expect(url.searchParams.get("task_comment_id")).toBe("eq.8");
      return Response.json(null);
    }
    return authFetch(request);
  });
  const { authorizeCredentialAction } = await importTestModule("src/lib/credentials/index.ts", { "server-only": {} });
  const grant = await authorizeCredentialAction({ credential: { kind: "session-request", request: protocol.request() }, action: "planning.comment.create", targetId: "comment-task" });
  expect(grant.ok).toBe(true);
  expect(await grant.planning.writeComment(values)).toMatchObject({ data: { comment: { id: 8 } } });
  expect(protocol.calls.find(call => call.name === "create_task_comment_submission").body).toEqual({ p_submission_id: values.submissionId, p_submitted_at: values.submittedAt, p_task_id: "comment-task", p_profile_id: "synthetic-profile", p_comment: "Evidence is ready", p_deliver_to_github: false, p_mention_recipient_profile_ids: [], p_comment_recipient_profile_ids: [] });
  expect(await grant.planning.writeComment({ ...values, comment: "Evidence", recipients: ["foreign"] })).toMatchObject({ error: { code: "42501" } });
  expect(await grant.planning.readCommentDelivery(8)).toMatchObject({ data: null, error: null });
  expect(await grant.planning.readCommentDelivery(999)).toMatchObject({ error: { code: "42501" } });
  expect(await grant.planning.writeBlocker({ reason: "Foreign operation", impact: "", needsHelpFrom: "", notifications: [], mentions: [] }, {})).toMatchObject({ error: { code: "42501" } });
  protocol.state.role = "viewer";
  expect(await authorizeCredentialAction({ credential: { kind: "session-request", request: protocol.request() }, action: "planning.comment.create", targetId: "comment-task" })).toMatchObject({ ok: false, status: 403 });
});


test("blocker HTTP workflow requires the effective Owner and retains the completed-state restriction", async () => {
  const task = { id: "blocked-task", title: "Blocked", assignee: "synthetic-profile", owner: "synthetic-profile", status: "In Arbeit", task_type: "deliverable", review_status: "not_requested", score_final: false };
  const protocol = administratorProtocol({ role: "founder", responses: { report_task_blocker_transaction_v2: { blocker: { id: 2, task_id: task.id, profile_id: "synthetic-profile", reason: "Missing dependency", status: "open" } } } });
  const authFetch = globalThis.fetch;
  vi.stubGlobal("fetch", async (input, init) => {
    const request = new Request(input, init), url = new URL(request.url);
    if (url.pathname === "/rest/v1/tasks") return Response.json(task);
    if (url.pathname === "/rest/v1/profiles") return Response.json([{ id: "synthetic-profile", name: "Founder", platform_role: "founder" }]);
    return authFetch(request);
  });
  const { POST } = await importTestModule("src/app/api/tasks/[id]/blockers/route.ts", { "server-only": {} });
  const run = () => POST(protocol.request("/api/tasks/blocked-task/blockers", "POST", { reason: "Missing dependency" }), { params: Promise.resolve({ id: task.id }) });
  expect((await run()).status).toBe(200);
  expect(protocol.calls.find(call => call.name === "report_task_blocker_transaction_v2").body).toMatchObject({ p_task_id: task.id, p_actor_profile_id: "synthetic-profile" });
  task.assignee = "foreign";
  expect((await run()).status).toBe(403);
  task.assignee = "synthetic-profile"; task.review_status = "requested"; task.status = "In Arbeit";
  expect((await run()).status).toBe(200);
  task.status = "Erledigt";
  expect((await run()).status).toBe(403);
  expect(protocol.calls.filter(call => call.name === "report_task_blocker_transaction_v2")).toHaveLength(2);
});


test("attachment bookkeeping requires an authorized bound task before provider effects", async () => {
  const protocol = administratorProtocol({ role: "founder" });
  const authFetch = globalThis.fetch;
  const audits = [];
  let owner = "synthetic-profile";
  vi.stubGlobal("fetch", async (input, init) => {
    const request = new Request(input, init), url = new URL(request.url);
    if (url.pathname === "/rest/v1/tasks") return request.method === "GET" ? Response.json({ id: "attachment-task", task_type: "deliverable", status: "In Arbeit", assignee: owner, review_status: "not_requested" }) : new Response(null, { status: 204 });
    if (url.pathname === "/rest/v1/audit_log") { const body = await request.json(); audits.push(body); return Response.json({ id: 9, ...body }); }
    return authFetch(request);
  });
  const { authorizeCredentialAction } = await importTestModule("src/lib/credentials/index.ts", { "server-only": {} });
  const acquire = () => authorizeCredentialAction({ credential: { kind: "session-request", request: protocol.request() }, action: "planning.attachment.write", targetId: "attachment-task" });
  const grant = await acquire();
  expect(grant.ok).toBe(true);
  expect(await grant.planning.recordAttachment({})).toMatchObject({ error: { code: "42501" } });
  expect(await grant.planning.readCollaborationTask()).toMatchObject({ data: { id: "attachment-task" } });
  expect(await grant.planning.recordAttachment({ actor_profile_id: "foreign", entity_id: "foreign" })).toMatchObject({ error: { code: "42501" } });
  owner = "foreign";
  const foreign = await acquire();
  await foreign.planning.readCollaborationTask();
  expect(await foreign.planning.recordAttachment({})).toMatchObject({ error: { code: "42501" } });
  expect(audits).toHaveLength(0);
});


test("GitHub comment import keeps viewer read access and binds the imported task", async () => {
  const protocol = administratorProtocol({ role: "viewer", responses: { import_github_task_comments_with_mentions: { imported: 1 } } });
  const authFetch = globalThis.fetch;
  const writes = [];
  vi.stubGlobal("fetch", async (input, init) => {
    const request = new Request(input, init), url = new URL(request.url);
    if (url.pathname === "/rest/v1/tasks") { if (request.method !== "GET") writes.push(await request.json()); return Response.json({ id: "import-task", task_type: "deliverable", assignee: "other", status: "In Arbeit" }); }
    return authFetch(request);
  });
  const { authorizeCredentialAction } = await importTestModule("src/lib/credentials/index.ts", { "server-only": {} });
  const permission = await authorizeCredentialAction({ credential: { kind: "session-request", request: protocol.request() }, action: "planning.github-comments.import", targetId: "import-task" });
  expect(permission.ok).toBe(true);
  expect(await permission.planning.importExternalComments([{ externalId: "7", body: "Evidence" }])).toMatchObject({ data: { imported: 1 } });
  expect(protocol.calls.find(call => call.name === "import_github_task_comments_with_mentions").body.p_task_id).toBe("import-task");
  expect(await permission.planning.updateImportedEvidence("https://example.test/evidence")).toMatchObject({ error: { code: "42501" } });
  expect(writes).toHaveLength(0);
  expect(await permission.planning.readProjectionKind()).toMatchObject({ error: { code: "42501" } });
  protocol.state.profile = false;
  expect(await permission.planning.importExternalComments([])).toMatchObject({ error: { code: "42501" } });
});


test("server rendered planning uses the same real cookie-bound read policy", async () => {
  const protocol = administratorProtocol({ role: "viewer", responses: boardReadResponses("viewer") });
  const authFetch = globalThis.fetch;
  vi.stubGlobal("fetch", async (input, init) => {
    const request = new Request(input, init), url = new URL(request.url);
    if (url.pathname.startsWith("/rest/v1/") && !url.pathname.includes("/rpc/")) return url.pathname === "/rest/v1/projects"
      ? Response.json({ id: "findmydoc-founder-execution", name: "Planning" }) : Response.json([], { headers: { "content-range": "*/0" } });
    return authFetch(request);
  });
  const jar = protocol.cookieJar();
  const { authorizeCredentialAction } = await importTestModule("src/lib/credentials/index.ts", { "server-only": {}, "next/headers": { cookies: async () => jar, headers: async () => new Headers({ host: "localhost" }) } });
  const rendered = await authorizeCredentialAction({ credential: { kind: "server-cookies" }, action: "planning.board.read" });
  expect(rendered.ok).toBe(true);
  expect(await rendered.planning.loadBoard()).toMatchObject({ status: "ready", model: { items: [] } });
  expect(await authorizeCredentialAction({ credential: { kind: "server-cookies" }, action: "planning.task.create" })).toMatchObject({ ok: false, status: 403 });
  protocol.state.profile = false;
  expect(await authorizeCredentialAction({ credential: { kind: "server-cookies" }, action: "planning.board.read" })).toMatchObject({ ok: false, status: 403 });
});


test("workweek operations keep the actual owner and selected version behind fixed capabilities", async () => {
  const protocol = administratorProtocol({ role: "viewer" });
  const authFetch = globalThis.fetch;
  let owner = "synthetic-profile";
  vi.stubGlobal("fetch", async (input, init) => {
    const request = new Request(input, init), url = new URL(request.url);
    if (url.pathname === "/rest/v1/team_workweek_google_conflicts") {
      expect(url.searchParams.get("owner_profile_id")).toBe("eq.synthetic-profile");
      return Response.json(null);
    }
    if (url.pathname === "/rest/v1/team_workweek_versions") {
      expect(url.searchParams.get("id")).toBe("eq.bound-version");
      expect(url.searchParams.get("owner_profile_id")).toBe("eq.synthetic-profile");
      return Response.json(owner === "synthetic-profile" ? { id: "bound-version", owner_profile_id: owner, origin: "google_reconciliation" } : null);
    }
    return authFetch(request);
  });
  const { authorizeCredentialAction } = await importTestModule("src/lib/credentials/index.ts", { "server-only": {} });
  const read = await authorizeCredentialAction({ credential: { kind: "session-request", request: protocol.request() }, action: "workweek.conflict.read" });
  expect(read.ok).toBe(true);
  expect(await read.planning.readWorkweekConflict()).toBeNull();
  await expect(read.planning.publishWorkweek()).rejects.toMatchObject({ code: "forbidden" });
  const input = { credential: { kind: "session-request", request: protocol.request() }, action: "workweek.publish", targetId: "bound-version" };
  const publish = await authorizeCredentialAction(input);
  expect(publish.ok).toBe(true);
  input.targetId = "foreign-version";
  expect(await publish.planning.detectWorkweekConflict()).toEqual({ state: "clear" });
  owner = "foreign";
  await expect(publish.planning.detectWorkweekConflict()).rejects.toMatchObject({ code: "not_found" });
  protocol.state.profile = false;
  expect(await authorizeCredentialAction({ credential: { kind: "session-request", request: protocol.request() }, action: "workweek.reconcile" })).toMatchObject({ ok: false, status: 403 });
});


test("a planning resource cannot reuse a changed service credential configuration", async () => {
  const protocol = administratorProtocol({ role: "viewer" });
  const authFetch = globalThis.fetch;
  let reads = 0;
  vi.stubGlobal("fetch", async (input, init) => {
    const request = new Request(input, init);
    if (new URL(request.url).pathname === "/rest/v1/active_tasks") { reads += 1; return Response.json([]); }
    return authFetch(request);
  });
  const { authorizeCredentialAction } = await importTestModule("src/lib/credentials/index.ts", { "server-only": {} });
  const grant = await authorizeCredentialAction({ credential: { kind: "session-request", request: protocol.request() }, action: "planning.revision.read" });
  expect(grant.ok).toBe(true);
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "synthetic-replacement-service");
  expect(await grant.planning.readRevision()).toMatchObject({ data: null, error: { code: "workspace_access_unavailable" } });
  expect(reads).toBe(0);
});


test("confirmed workweek writes retain bound journal accounting after profile loss", async () => {
  const effect = { id: "effect-one", calendarId: "primary", googleEventId: "fopssynthetic", generation: 1, state: "pending", confirmedEtag: null,
    payload: { id: "fopssynthetic", summary: "Workweek", start: { dateTime: "2099-01-12T09:00:00Z", timeZone: "Europe/Berlin" },
      end: { dateTime: "2099-01-12T17:00:00Z", timeZone: "Europe/Berlin" }, extendedProperties: { private: { founderopsWorkweekEffectId: "effect-one" } } } };
  const publication = { id: "publication-one", sourceVersionId: "bound-version", ownerProfileId: "synthetic-profile", effectiveFrom: "2099-01-12", timezone: "Europe/Berlin",
    status: "preparing", syncState: "pending", publicationRevision: 1, publishedAt: null, lastSyncAt: null, effects: [effect],
    activationMode: "immediate", effectiveAt: "2099-01-12T09:00:00Z", attemptGeneration: 1, writeJournalVersion: 1 };
  const protocol = administratorProtocol({ role: "viewer", responses: {
    prepare_team_workweek_publication: body => { expect(body.p_version_id).toBe("bound-version"); return Response.json(publication); },
    claim_team_workweek_provider_operation: body => { expect(body).toMatchObject({ p_publication_id: publication.id, p_generation: 1 }); return Response.json({ state: "claimed", id: "claim-one" }); },
    dispatch_google_calendar_mutation: body => { expect(body).toMatchObject({p_owner_profile_id:"synthetic-profile",p_operation_id:"claim-one",p_target_id:effect.id,p_event_id:effect.googleEventId,p_method:"POST"});return Response.json(true); },
    record_team_workweek_provider_write: body => { expect(body).toMatchObject({ p_operation_id: "claim-one", p_effect_id: effect.id }); return Response.json(null); },
    confirm_team_workweek_effect: body => { expect(body).toMatchObject({ p_effect_id: effect.id, p_generation: 1 }); return Response.json(null); },
    finish_team_workweek_provider_operation: body => { expect(body.p_operation_id).toBe("claim-one"); return Response.json({ state: "settled" }); },
  } });
  const encryptionKey = Buffer.alloc(32, 1), iv = Buffer.alloc(12, 2);
  const encrypt = value => { const cipher = createCipheriv("aes-256-gcm", encryptionKey, iv); const bytes = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]); return ["v1", iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), bytes.toString("base64url")].join("."); };
  vi.stubEnv("GOOGLE_WORKSPACE_CLIENT_ID", "synthetic-calendar-client"); vi.stubEnv("GOOGLE_WORKSPACE_CLIENT_SECRET", "synthetic-secret"); vi.stubEnv("GOOGLE_WORKSPACE_TOKEN_ENCRYPTION_KEY", encryptionKey.toString("base64"));
  const connection = { connection_id: "connection-one", credential_version: 0, encrypted_access_token: encrypt("synthetic-calendar"), encrypted_refresh_token: encrypt("synthetic-refresh"),
    access_token_expires_at: new Date(Date.now() + 3600000).toISOString(), refresh_token_expires_at: new Date(Date.now() + 7200000).toISOString(),
    oauth_scopes: ["https://www.googleapis.com/auth/calendar.events.owned"], token_type: "Bearer", primary_calendar_id: "primary", revoked_at: null };
  const authFetch = globalThis.fetch;
  let providerWrites = 0;
  vi.stubGlobal("fetch", async (input, init) => {
    const request = new Request(input, init), url = new URL(request.url);
    if (url.hostname === "www.googleapis.com") {
      if (request.method === "GET") return Response.json({ message: "Not found" }, { status: 404 });
      expect(request.method).toBe("POST"); providerWrites += 1; protocol.state.profile = false;
      return Response.json({ ...effect.payload, etag: "confirmed-etag" });
    }
    if (url.pathname === "/rest/v1/team_workweek_versions") return Response.json({ id: "bound-version", owner_profile_id: "synthetic-profile", origin: "google_reconciliation" });
    if (url.pathname === "/rest/v1/google_workspace_disconnect_operations") return Response.json([]);
    if (url.pathname === "/rest/v1/google_workspace_connections") return Response.json(connection);
    if (url.pathname.endsWith("/rpc/use_google_calendar_connection")) return Response.json(true);
    return authFetch(request);
  });
  const { authorizeCredentialAction } = await importTestModule("src/lib/credentials/index.ts", { "server-only": {} });
  const grant = await authorizeCredentialAction({ credential: { kind: "session-request", request: protocol.request() }, action: "workweek.publish", targetId: "bound-version" });
  expect(grant.ok).toBe(true);
  expect(grant.planning).not.toHaveProperty("bookkeeping");
  expect(await grant.planning.detectWorkweekConflict()).toMatchObject({ state: "clear" });
  await expect(grant.planning.publishWorkweek()).rejects.toMatchObject({ completionPending: true });
  expect(providerWrites).toBe(1);
  expect(protocol.calls.filter(call => call.name === "record_team_workweek_provider_write").map(call => call.body.p_state)).toEqual(["settled"]);
  expect(protocol.calls.some(call=>call.name==="dispatch_google_calendar_mutation")).toBe(true);
  expect(protocol.calls.some(call => call.name === "confirm_team_workweek_effect")).toBe(true);
  expect(protocol.calls.some(call => call.name === "finish_team_workweek_provider_operation")).toBe(true);
  await expect(grant.planning.publishWorkweek()).rejects.toMatchObject({ code: "forbidden" });
  expect(providerWrites).toBe(1);
});


test.each(["unmapped", "expired"])("a shared header cache warmed by another actor cannot bypass %s authority", async reason => {
  const values = new Map();
  const cache = { unstable_cache: (load, key) => async () => { const id = key.join(":"); if (!values.has(id)) values.set(id, await load()); return values.get(id); } };
  const first = administratorProtocol({ userId: "actor-first", profileId: "profile-first", role: "viewer" });
  const configureData = () => {
    const authFetch = globalThis.fetch;
    vi.stubGlobal("fetch", async (input, init) => {
      const request = new Request(input, init), url = new URL(request.url);
      if (url.pathname.startsWith("/rest/v1/") && !url.pathname.includes("/rpc/")) return Response.json([]);
      return authFetch(request);
    });
  };
  configureData();
  const { authorizeCredentialAction } = await importTestModule("src/lib/credentials/index.ts", { "server-only": {}, "next/cache": cache });
  const warmed = await authorizeCredentialAction({ credential: { kind: "session-request", request: first.request() }, action: "planning.header.read" });
  expect(warmed.ok).toBe(true);
  expect(await warmed.planning.loadHeader(["quickLinks"])).toMatchObject({ ok: true, headerData: { quickLinks: { state: "ready" } } });
  expect(values.size).toBe(1);
  const second = administratorProtocol({ userId: "actor-second", profileId: "profile-second", role: "viewer" });
  configureData();
  const held = await authorizeCredentialAction({ credential: { kind: "session-request", request: second.request() }, action: "planning.header.read" });
  expect(held.ok).toBe(true);
  try {
    if (reason === "unmapped") second.state.profile = false;
    else { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(Date.now() + 3_600_001); }
    expect(await held.planning.loadHeader(["quickLinks"])).toMatchObject({ ok: false });
    expect(values.size).toBe(1);
  } finally { vi.useRealTimers(); }
});

test("ordinary planning data outages retain the safe HTTP unavailable response", async () => {
  const protocol = administratorProtocol({ role: "viewer", responses: boardReadResponses("viewer") });
  const authFetch = globalThis.fetch;
  let selectionReads = 0;
  vi.stubGlobal("fetch", async (input, init) => {
    const request = new Request(input, init), url = new URL(request.url);
    if (url.pathname === "/rest/v1/rpc/planning_deliverable_selection") { selectionReads += 1; return Response.json({ code: "storage_unavailable", message: "Private upstream detail" }, { status: 503 }); }
    if (url.pathname.startsWith("/rest/v1/") && !url.pathname.includes("/rpc/")) return Response.json([], { headers: { "content-range": "*/0" } });
    return authFetch(request);
  });
  const { GET } = await importTestModule("src/app/api/planning-board-data/route.ts", { "server-only": {} });
  const response = await GET(protocol.request("/api/planning-board-data"));
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ error: "Planung konnte nicht geladen werden." });
  expect(selectionReads).toBe(1);
});


test("local simulation keeps the existing host gate and cannot run on a deployed host", async () => {
  const protocol = administratorProtocol({ origin: "http://localhost:19000" });
  vi.stubEnv("REQUIRE_SUPABASE_AUTH", "false");
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("VERCEL", "");
  vi.stubEnv("ENABLE_LOCAL_LOGIN", "true");
  const authFetch = globalThis.fetch;
  let reads = 0;
  vi.stubGlobal("fetch", async (input, init) => {
    const request = new Request(input, init);
    if (new URL(request.url).pathname === "/rest/v1/rpc/planning_workspace_snapshot") { reads++; return Response.json({ scope_revision: "42", active_task_count: 0, latest_updated_at: null }); }
    return authFetch(request);
  });
  const { authorizeCredentialAction } = await importTestModule("src/lib/credentials/index.ts", { "server-only": {} });
  const local = await authorizeCredentialAction({ credential: { kind: "session-request", request: protocol.request("/api/planning-revision", "GET", undefined, { host: "localhost" }) }, action: "planning.revision.read" });
  expect(local.ok).toBe(true);
  expect(await local.planning.readRevision()).toMatchObject({ error: null });
  expect(local.profile).toBeNull();
  const denied = await authorizeCredentialAction({ credential: { kind: "session-request", request: protocol.request("/api/planning-revision", "GET", undefined, { host: "app.example.test" }) }, action: "planning.revision.read" });
  expect(denied).toMatchObject({ ok: false, status: 403 });
  expect(reads).toBe(1);
});

test("selected Backlog rejects a replaced service binding before any privileged read", async () => {
  const protocol = administratorProtocol({ role: "viewer" });
  const { DEFAULT_BACKLOG_FILTERS } = await importTestModule("src/features/backlog/model/backlog-view-model.ts");
  const { authorizeCredentialAction } = await importTestModule("src/lib/credentials/index.ts", { "server-only": {} });
  const grant = await authorizeCredentialAction({ credential: { kind: "session-request", request: protocol.request() }, action: "planning.backlog.read" });
  expect(grant.ok).toBe(true);
  const deadline = grant.readAuthority.deadline;
  const scope = { view: "backlog", filters: DEFAULT_BACKLOG_FILTERS, limit: 20 };
  const fetch = vi.spyOn(globalThis, "fetch");
  const maintenance = await import("@/lib/credentials/internal/maintenance-rpc");
  const check = vi.spyOn(maintenance, "maintenanceFetch").mockResolvedValue(Response.json(null, { status: 401 }));
  try {
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "synthetic-replacement");
    expect(await grant.planning.loadBacklog(scope)).toEqual({ status: "unavailable" });
    expect(check).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllEnvs();
    check.mockRestore();
    fetch.mockRestore();
  }
  expect(grant.readAuthority.deadline).toBe(deadline);
});

test("held workweek read cannot dispatch a new resource request after its original deadline", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    const protocol = administratorProtocol();
    const authFetch = globalThis.fetch;
    let reads = 0;
    vi.stubGlobal("fetch", async (input, init) => {
      const request = new Request(input, init);
      if (new URL(request.url).pathname === "/rest/v1/team_workweek_google_conflicts") { reads++; return Response.json(null); }
      return authFetch(request);
    });
    const { authorizeCredentialAction } = await importTestModule("src/lib/credentials/index.ts", { "server-only": {} });
    const grant = await authorizeCredentialAction({ credential: { kind: "session-request", request: protocol.request() }, action: "workweek.conflict.read" });
    expect(grant.ok).toBe(true);
    vi.setSystemTime(Date.now() + 3_600_001);
    await expect(grant.planning.readWorkweekConflict()).rejects.toBeDefined();
    expect(reads).toBe(0);
    expect(protocol.calls.some(call => call.name.startsWith("prepare_team_workweek"))).toBe(false);
  } finally { vi.useRealTimers(); }
});


test("administrator task correction retains named expiry across the final user-data binding await", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    const deadline = Date.now() + 10_000;
    const protocol = administratorProtocol({ role: "founder", snapshot: { eligible: true, active: true, expiresAt: new Date(deadline).toISOString() } });
    const authFetch = globalThis.fetch;
    let expireOnBinding = false;
    let resourceCalls = 0;
    let bindingsAfterExpiry = 0;
    vi.stubGlobal("fetch", async (input, init) => {
      const request = new Request(input, init), url = new URL(request.url);
      if (url.pathname === "/rest/v1/active_tasks") { resourceCalls++; return Response.json({ id: "admin-task", task_type: "deliverable", trashed_at: null }); }
      if (url.pathname.endsWith("/administrator_access_snapshot")) {
        const response = await authFetch(request);
        expireOnBinding = true;
        return response;
      }
      const binding = url.pathname.endsWith("/workspace_access_context");
      if (binding && Date.now() >= deadline) bindingsAfterExpiry++;
      if (binding && expireOnBinding) {
        expireOnBinding = false;
        const response = await authFetch(request);
        vi.setSystemTime(deadline + 1);
        return response;
      }
      return authFetch(request);
    });
    const { authorizeCredentialAction } = await importTestModule("src/lib/credentials/index.ts", { "server-only": {} });
    const grant = await authorizeCredentialAction({ credential: { kind: "session-request", request: protocol.request() }, action: "planning.task.update", targetId: "admin-task" });
    expect(grant.ok).toBe(true);
    expireOnBinding = false;
    const result = await grant.planning.revise({ expectedUpdatedAt: "2026-10-17T08:00:00Z", title: "Correction" });
    expect(result).toMatchObject({ ok: false, error: { kind: "forbidden", code: "administrator_access_expired" } });
    expect(bindingsAfterExpiry).toBe(0);
    expect(resourceCalls).toBe(0);
    expect(protocol.calls.some(call => call.name.includes("transaction"))).toBe(false);
  } finally { vi.useRealTimers(); }
});

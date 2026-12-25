import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { importTestModule } from "../helpers/vitest-module.mjs";
import { withPlanningCredentialDatabase } from "./helpers/planning-credential-database";

const context = (id: string) => ({ params: Promise.resolve({ id }) });

it.each(["legacy", "linking"] as const)("Planning %s reads and corrections retain actual owner, revision, permit and administrator boundaries", mode => withPlanningCredentialDatabase(async f => {
  const own = `${f.prefix}-own`, foreign = `${f.prefix}-foreign`;
  await f.db.query(`insert into public.tasks(id,project_id,title,task_type,status,priority,approval_status,assignee,owner,review_status,score_final,parent_task_id)
    values($1,'findmydoc-founder-execution','Own planning task','deliverable','In Arbeit','P2','approved',$3,$3,'not_requested',false,$5),
    ($2,'findmydoc-founder-execution','Foreign planning task','deliverable','In Arbeit','P2','approved',$4,$4,'not_requested',false,$5)`, [own, foreign, f.actors.founder.profileId, f.actors.other.profileId, f.initiativeId]);
  const revision = async (id: string) => (await f.db.query("select to_jsonb(updated_at)#>>'{}' as updated_at from public.tasks where id=$1", [id])).rows[0].updated_at as string;
  const before = await revision(own);
  const { GET } = await importTestModule("src/app/api/planning-revision/route.ts", { "server-only": {} });
  expect((await GET(f.request("viewer", "/api/planning-revision"))).status).toBe(200);
  expect((await GET(f.request("unmapped", "/api/planning-revision"))).status).toBe(403);
  const route = await importTestModule("src/app/api/tasks/[id]/route.ts", { "server-only": {} });
  const update = (actor: "founder" | "other" | "viewer" | "administrator", id: string, expectedUpdatedAt: string, title: string) => route.PATCH(f.request(actor, `/api/tasks/${id}`, "PATCH", { expectedUpdatedAt, title }), context(id));
  expect((await update("founder", own, before, "Owner revision saved")).status).toBe(200);
  expect((await f.db.query("select title from public.tasks where id=$1", [own])).rows[0].title).toBe("Owner revision saved");
  expect((await update("founder", own, before, "Stale overwrite")).status).toBe(409);
  expect((await update("other", own, await revision(own), "Foreign overwrite")).status).toBe(403);
  expect((await update("viewer", own, await revision(own), "Viewer overwrite")).status).toBe(403);
  expect((await update("administrator", foreign, await revision(foreign), "Administrator correction")).status).toBe(200);

  const { authorizeCredentialAction } = await importTestModule("src/lib/credentials/index.ts", { "server-only": {} });
  const held = await authorizeCredentialAction({ credential: { kind: "session-request", request: f.request("administrator", `/api/tasks/${foreign}`) }, action: "planning.task.update", targetId: foreign });
  expect(held.ok).toBe(true);
  await f.db.query("update public.administrator_access_grants set active_until=now()-interval '1 second' where profile_id=$1", [f.actors.administrator.profileId]);
  if (!held.ok) throw new Error("Expected administrator correction capability");
  expect(await held.planning.revise({ expectedUpdatedAt: await revision(foreign), title: "Expired overwrite" })).toMatchObject({ ok: false, error: { kind: "forbidden", code: "administrator_access_expired" } });
  expect((await f.db.query("select title from public.tasks where id=$1", [foreign])).rows[0].title).toBe("Administrator correction");
  const correction = f.observed.filter(request => request.path.endsWith("/update_administrator_planning_task_transaction_v2"));
  expect(correction).toHaveLength(1);
  expect(correction[0]).toMatchObject({ actor: "administrator", method: "POST", permit: mode === "linking" });
  if (mode === "linking") {
    const direct = await f.nativeFetch(`${f.local.API_URL}/rest/v1/active_tasks?select=id&id=eq.${own}`, { headers: { apikey: f.local.ANON_KEY, authorization: `Bearer ${f.actors.founder.token}` } });
    expect(direct.status).toBe(403);
    expect(f.observed.some(request => request.actor === "founder" && request.path.endsWith("/current_authenticated_profile") && request.permit)).toBe(true);
  }
  await f.db.query("delete from auth.sessions where id=$1", [f.actors.founder.sessionId]);
  expect((await update("founder", own, await revision(own), "Revoked overwrite")).status).toBe(401);
}, mode), 30_000);

it("creation keeps the bound actor, approval is Initiative-only, and trash retains ownership checks", () => withPlanningCredentialDatabase(async f => {
  const create = await importTestModule("src/app/api/tasks/route.ts", { "server-only": {} });
  const payload = { creationRequestId: randomUUID(), taskType: "deliverable", title: "Synthetic ordinary proposal", parentTaskId: f.initiativeId, ownerId: f.actors.founder.profileId,
    description: "A synthetic brief with retained free text.", problemStatement: "A testable planning boundary needs evidence.", intendedOutcome: "The assigned founder can create work.", scopeConstraints: "Synthetic acceptance fixture only.", acceptanceCriteria: "The stored actor remains authoritative.", fixedDate: "2027-01-15" };
  expect((await create.POST(f.request("viewer", "/api/tasks", "POST", payload))).status).toBe(403);
  for (const retiredFields of [
    { evidenceRequired: "An isolated transaction assertion.", definitionOfDone: "The owner and role controls pass." },
    { hours: 0 },
    { approveNow: false },
    { sprintId: "" },
  ]) {
    expect((await create.POST(f.request("founder", "/api/tasks", "POST", { ...payload, ...retiredFields }))).status).toBe(400);
    expect((await f.db.query("select id from public.tasks where creation_request_id=$1", [payload.creationRequestId])).rows).toEqual([]);
  }
  const response = await create.POST(f.request("founder", "/api/tasks", "POST", payload));
  const body = await response.json();
  expect(response.status, body.error).toBe(200);
  const id = body.task.id as string;
  expect(id.startsWith(f.prefix)).toBe(true);
  expect(body.task).toMatchObject({ status: "Offen", placement: "backlog", parentTaskId: f.initiativeId, fixedDate: payload.fixedDate });
  expect((await f.db.query("select created_by, description, acceptance_criteria from public.tasks where id=$1", [id])).rows[0]).toEqual({
    created_by: f.actors.founder.profileId, description: payload.description, acceptance_criteria: payload.acceptanceCriteria,
  });
  const approval = await importTestModule("src/app/api/tasks/[id]/approval/route.ts", { "server-only": {} });
  expect((await approval.POST(f.request("founder", `/api/tasks/${id}/approval`, "POST", { action: "approve", expectedRevision: 1 }), context(id))).status).toBe(403);
  expect((await approval.POST(f.request("ceo", `/api/tasks/${id}/approval`, "POST", { action: "approve", expectedRevision: 1 }), context(id))).status).toBe(404);

  const initiativeId = `${f.prefix}-proposed-initiative`;
  const epicId = (await f.db.query("select parent_task_id from public.tasks where id=$1", [f.initiativeId])).rows[0].parent_task_id;
  await f.db.query(`insert into public.tasks(id,project_id,title,task_type,status,priority,parent_task_id,approval_status,approval_revision)
    values($1,'findmydoc-founder-execution','Initiative proposal','initiative','Offen','P2',$2,'proposed',1)`, [initiativeId, epicId]);
  await f.db.query(`insert into public.planning_item_raci_assignments(task_id,profile_id,role,sort_order)
    values($1,$2,'accountable',0),($1,$3,'responsible',1)`, [initiativeId, f.actors.ceo.profileId, f.actors.founder.profileId]);
  const approve = (actor: "founder" | "ceo", payload: Record<string, unknown>) => approval.POST(
    f.request(actor, `/api/tasks/${initiativeId}/approval`, "POST", payload), context(initiativeId),
  );
  expect((await approve("founder", { action: "approve", expectedRevision: 1 })).status).toBe(403);
  expect((await approve("ceo", { action: "approve", expectedRevision: 1 })).status).toBe(200);
  const initiative = (await f.db.query("select approval_status, approval_revision from public.tasks where id=$1", [initiativeId])).rows[0];
  expect(initiative.approval_status).toBe("approved");
  expect((await approve("ceo", { action: "return_to_draft", expectedRevision: initiative.approval_revision, note: "An approved proposal cannot re-enter this decision transaction." })).status).toBe(409);

  const withdrawableId = `${f.prefix}-withdrawable`;
  await f.db.query(`insert into public.tasks(id,project_id,title,task_type,status,priority,parent_task_id,approval_status,proposed_by,approval_revision)
    values($1,'findmydoc-founder-execution','Historical withdrawal candidate','initiative','Offen','P2',$2,'proposed',$3,1)`, [withdrawableId, epicId, f.actors.founder.profileId]);
  const withdraw = await importTestModule("src/app/api/tasks/[id]/withdraw/route.ts", { "server-only": {} });
  for (const actor of ["founder", "ceo"] as const) {
    const retired = await withdraw.POST(f.request(actor, '/api/tasks/' + id + '/withdraw', "POST", {
      expectedRevision: 1, reason: "A historical proposal must remain active.",
    }), context(id));
    expect(retired.status).toBe(409);
  }
  expect((await f.db.query("select trashed_at from public.tasks where id=$1", [id])).rows[0].trashed_at).toBeNull();
  const approved = (await f.db.query("select approval_revision from public.tasks where id=$1", [withdrawableId])).rows[0].approval_revision;
  expect((await withdraw.POST(f.request("other", `/api/tasks/${withdrawableId}/withdraw`, "POST", { expectedRevision: approved, reason: "Foreign owner must not withdraw this proposal." }), context(withdrawableId))).status).toBe(403);
  expect((await withdraw.POST(f.request("founder", `/api/tasks/${withdrawableId}/withdraw`, "POST", { expectedRevision: approved, reason: "Withdraw the isolated test proposal." }), context(withdrawableId))).status).toBe(200);
  const trashed = (await f.db.query("select trashed_at,trash_revision from public.tasks where id=$1", [withdrawableId])).rows[0];
  expect(trashed.trashed_at).not.toBeNull();
  const restore = await importTestModule("src/app/api/tasks/[id]/restore/route.ts", { "server-only": {} });
  expect((await restore.POST(f.request("founder", `/api/tasks/${withdrawableId}/restore`, "POST", { expectedTrashRevision: trashed.trash_revision }), context(withdrawableId))).status).toBe(403);
  expect((await restore.POST(f.request("deputy", `/api/tasks/${withdrawableId}/restore`, "POST", { expectedTrashRevision: trashed.trash_revision }), context(withdrawableId))).status).toBe(200);
  expect((await f.db.query("select trashed_at from public.tasks where id=$1", [withdrawableId])).rows[0].trashed_at).toBeNull();
  const epicPayload = { creationRequestId: randomUUID(), taskType: "epic", title: "Synthetic strategic Epic" };
  expect((await create.POST(f.request("founder", "/api/tasks", "POST", epicPayload))).status).toBe(403);
  const epicResponse = await create.POST(f.request("deputy", "/api/tasks", "POST", epicPayload));
  expect(epicResponse.status).toBe(200);
  const epic = (await epicResponse.json()).task;
  const taskRoute = await importTestModule("src/app/api/tasks/[id]/route.ts", { "server-only": {} });
  const deletion = { expectedUpdatedAt: epic.updatedAt };
  expect((await taskRoute.DELETE(f.request("founder", `/api/tasks/${epic.id}`, "DELETE", deletion), context(epic.id))).status).toBe(403);
  expect((await taskRoute.DELETE(f.request("deputy", `/api/tasks/${epic.id}`, "DELETE", deletion), context(epic.id))).status).toBe(200);
  expect((await f.db.query("select count(*)::int as count from public.tasks where id=$1", [epic.id])).rows[0].count).toBe(0);
}), 30_000);

it("relationships and comments preserve actor and item binding while old Review payloads fail", () => withPlanningCredentialDatabase(async f => {
  const own = `${f.prefix}-review`, related = `${f.prefix}-related`;
  await f.db.query(`insert into public.tasks(id,project_id,title,task_type,status,priority,approval_status,assignee,owner,review_owner_profile_id,evidence_link,parent_task_id)
    values($1,'findmydoc-founder-execution','Owner review','deliverable','In Arbeit','P2','approved',$3,$3,$4,'https://example.test/evidence',$5),
    ($2,'findmydoc-founder-execution','Related task','deliverable','In Arbeit','P2','approved',$4,$4,$3,null,$5)`, [own, related, f.actors.founder.profileId, f.actors.other.profileId, f.initiativeId]);
  const revision = async () => (await f.db.query("select to_jsonb(updated_at)#>>'{}' as updated_at from public.tasks where id=$1", [own])).rows[0].updated_at;
  const relationships = await importTestModule("src/app/api/tasks/[id]/relationships/route.ts", { "server-only": {} });
  const relationPayload = { relationType: "blocked_by", relatedTaskId: related, note: "Owned dependency", expectedUpdatedAt: await revision() };
  expect((await relationships.POST(f.request("other", `/api/tasks/${own}/relationships`, "POST", relationPayload), context(own))).status).toBe(403);
  expect((await relationships.POST(f.request("founder", `/api/tasks/${own}/relationships`, "POST", relationPayload), context(own))).status).toBe(200);
  const update = await importTestModule("src/app/api/tasks/[id]/route.ts", { "server-only": {} });
  const reviewPayload = { expectedUpdatedAt: await revision(), status: "Review", reviewStatus: "requested", evidenceLinks: ["https://example.test/evidence"] };
  expect((await update.PATCH(f.request("founder", `/api/tasks/${own}`, "PATCH", reviewPayload), context(own))).status).toBe(400);
  expect((await f.db.query("select status,review_status from public.tasks where id=$1", [own])).rows[0]).toEqual({ status: "In Arbeit", review_status: "not_requested" });
  const next = await import("next/server");
  const comments = await importTestModule("src/app/api/tasks/[id]/comments/route.ts", { "server-only": {}, "next/server": { ...next, after: () => undefined } });
  expect((await comments.POST(f.request("viewer", `/api/tasks/${own}/comments`, "POST", { comment: "Viewer must not publish a comment." }), context(own))).status).toBe(403);
  const comment = await comments.POST(f.request("founder", `/api/tasks/${own}/comments`, "POST", { comment: "Synthetic owner collaboration evidence." }), context(own));
  expect(comment.status).toBe(200);
  const stored = (await f.db.query("select task_id,profile_id,comment from public.task_comments where id=$1", [(await comment.json()).comment.id])).rows[0];
  expect(stored).toEqual({ task_id: own, profile_id: f.actors.founder.profileId, comment: "Synthetic owner collaboration evidence." });
}), 30_000);

it("legacy Focus operations preserve effective ownership", () => withPlanningCredentialDatabase(async f => {
  const task = `${f.prefix}-focus`;
  await f.db.query("insert into public.tasks(id,project_id,title,task_type,status,priority,approval_status,assignee,owner,parent_task_id) values($1,'findmydoc-founder-execution','Owner focus','deliverable','In Arbeit','P2','approved',$2,$2,$3)", [task, f.actors.founder.profileId, f.initiativeId]);
  const focus = await importTestModule("src/app/api/focus/route.ts", { "server-only": {} });
  expect((await focus.POST(f.request("other", "/api/focus", "POST", { taskId: task }))).status).toBe(403);
  const focused = await focus.POST(f.request("founder", "/api/focus", "POST", { taskId: task, position: 1 }));
  expect(focused.status).toBe(200);
  const focusId = (await focused.json()).focusItem.id;
  expect((await focus.DELETE(f.request("other", `/api/focus?id=${focusId}`, "DELETE"))).status).toBe(403);
  expect((await focus.DELETE(f.request("founder", `/api/focus?id=${focusId}`, "DELETE"))).status).toBe(200);
}), 30_000);

it("browser creation returns and persists ordered evidence through retry and brief edits", () => withPlanningCredentialDatabase(async fixture => {
  const create = await importTestModule("src/app/api/tasks/route.ts", { "server-only": {} });
  const detail = await importTestModule("src/app/api/tasks/[id]/detail-data/route.ts", { "server-only": {} });
  const update = await importTestModule("src/app/api/tasks/[id]/route.ts", { "server-only": {} });
  const evidenceLinks = ["https://example.test/second", "https://example.test/first"];
  const payload = {
    creationRequestId: randomUUID(), taskType: "deliverable", title: "Synthetic backlog task with evidence",
    description: "See the [source](https://example.test/source).", evidenceLinks,
  };
  const post = (body: typeof payload) => create.POST(fixture.request("founder", "/api/tasks", "POST", body));
  const response = await post(payload);
  const body = await response.json();
  expect(response.status, body.error).toBe(200);
  const { id } = body.task;
  const savedFields = { id, status: "Offen", placement: "backlog", evidenceLinks, evidenceLink: evidenceLinks[0] };
  expect(body.task).toMatchObject(savedFields);
  const replay = await post(payload);
  expect(replay.status).toBe(200);
  expect((await replay.json()).task).toMatchObject(savedFields);
  const changedRequest = await post({ ...payload, evidenceLinks: [evidenceLinks[1], evidenceLinks[0]] });
  expect(changedRequest.status).toBe(409);

  const read = async () => {
    const response = await detail.GET(fixture.request("founder", `/api/tasks/${id}/detail-data?area=target`), context(id));
    expect(response.status).toBe(200);
    return (await response.json()).taskDetail.item;
  };
  const current = await read();
  expect(current).toMatchObject({ ...savedFields, description: payload.description });
  const relabeled = await update.PATCH(fixture.request("founder", `/api/tasks/${id}`, "PATCH", {
    expectedUpdatedAt: current.updatedAt, description: "Revised brief.",
  }), context(id));
  expect(relabeled.status).toBe(200);
  expect(await read()).toMatchObject({ ...savedFields, description: "Revised brief.\n\n<https://example.test/source>" });
}), 30_000);

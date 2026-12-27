import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { expect, it } from "vitest";
import { applyMigration, resetLocalDatabaseTo, withLocalDatabase } from "./helpers/migration-test-harness.mjs";

const migration = resolve("supabase/migrations/20261224060511_guard_kanban_planning_lifecycle.sql");
const projectId = "findmydoc-founder-execution";

it("constrains delivery creation, hierarchy, rank and approval without rewriting live or historical tasks", { timeout: 120000 }, async () => {
  await resetLocalDatabaseTo("20261224055737");
  await withLocalDatabase(async db => {
    for (const [id, role] of [["lead", "ceo"], ["founder", "founder"], ["deputy", "deputy"], ["accountable", "founder"], ["viewer", "viewer"]]) {
      const uid = randomUUID();
      await db.query("insert into auth.users(id) values ($1)", [uid]);
      await db.query("insert into public.profiles(id,name,platform_role,auth_user_id) values ($1,$1,$2,$3)", [id, role, uid]);
    }
    await db.query("insert into public.projects(id,name) values ($1,'FounderOps')", [projectId]);
    await db.query(`insert into public.tasks(id,project_id,title,task_type,status,priority,parent_task_id,approval_status,owner,assignee,placement,sort_order)
      values ('epic',$1,'Epic','epic','Offen',null,null,null,'lead','lead',null,1),
        ('proposed',$1,'Proposed','initiative','Offen','P2','epic','proposed','lead','lead',null,2),
        ('rejected',$1,'Rejected','initiative','Offen','P2','epic','rejected','lead','lead',null,3),
        ('active',$1,'Active','deliverable','Blockiert','P2','proposed','proposed','founder','founder','backlog',7),
        ('board',$1,'Board','deliverable','In Arbeit','P1','proposed','approved','founder','founder','board',8),
        ('historical',$1,'Historical','deliverable','Erledigt','P2','proposed','approved','founder','founder','board',9),
        ('legacy-initiative',$1,'Legacy Initiative','initiative','Offen','P2','epic','proposed','lead','lead',null,10),
        ('legacy-approval',$1,'Legacy approval','deliverable','Offen','P2','legacy-initiative','proposed','founder','founder','board',11)`, [projectId]);
    await db.query(`insert into public.planning_item_raci_assignments(task_id,profile_id,role)
      values ('legacy-initiative','lead','accountable'),('legacy-initiative','founder','responsible')`);
    const approvalToken = randomUUID();
    await db.query(`insert into public.team_task_intake_tokens(id,profile_id,label,token_hash,token_hint,expires_at)
      values ($1,'lead','Synthetic approvals',$2,'fixture',now()+interval '1 day')`, [approvalToken, "e".repeat(64)]);
    const initiativeKey = randomUUID();
    const deliverableKey = randomUUID();
    const personalApproval = async (id, key) => (await db.query(`select public.approve_team_planning_item_transaction(
      $1,'lead',$2,1,$3) as result`, [approvalToken, id, key])).rows[0].result;
    const initiativeApproval = await personalApproval("legacy-initiative", initiativeKey);
    await expect(personalApproval("legacy-approval", deliverableKey)).resolves.toMatchObject({
      replayed: false, task: { task_type: "deliverable", approval_status: "approved" },
    });
    const revision = async id => (await db.query("select updated_at::text from public.active_tasks where id = $1", [id])).rows[0].updated_at;
    await db.query("update public.tasks set review_status='requested' where id='active'");
    const fixture = (await db.query("select * from public.tasks order by id")).rows;
    await applyMigration(db, migration);
    expect((await db.query("select * from public.tasks order by id")).rows).toEqual(fixture);
    await expect(personalApproval("legacy-initiative", initiativeKey)).resolves.toEqual({ ...initiativeApproval, replayed: true });
    await expect(personalApproval("legacy-approval", deliverableKey)).rejects.toMatchObject({ code: "P0002" });
    expect((await db.query("select * from public.tasks order by id")).rows).toEqual(fixture);

    const create = async (id, patch = {}, actor = "founder") => (await db.query(
      `select public.create_planning_task_transaction($1::jsonb,p_actor_profile_id=>$2) as result`, [JSON.stringify({
        id, creation_request_id: id, project_id: projectId, title: "Synthetic task", task_type: "deliverable",
        status: "Offen", priority: "P2", owner: "founder", assignee: "founder", ...patch,
      }), actor])).rows[0].result;
    await expect(create("invalid", { status: "Erledigt" })).rejects.toMatchObject({ code: "22023" });
    await expect(create("forged", { placement: "board" })).rejects.toMatchObject({ code: "22023" });
    await expect(create("retired", { definition_of_done: "Retired" })).rejects.toMatchObject({ code: "22023" });
    await expect(create("read-only", {}, "viewer")).rejects.toMatchObject({ code: "P0006" });
    await expect(create("rejected-child", { parent_task_id: "rejected" })).rejects.toMatchObject({ code: "23514" });
    await expect(create("open")).resolves.toMatchObject({ task: { status: "Offen", placement: "backlog", parent_task_id: null } });
    await expect(create("child", { task_type: "sub_issue", parent_task_id: "active" })).resolves.toMatchObject({
      task: { status: "Offen", placement: null, parent_task_id: "active" },
    });

    const reparent = async (id, kind, parent, actor) => (await db.query(`select public.mutate_planning_reparent_command_transaction(
      $1,$2,$3,$4,$5,$6) as result`, [id, kind, await revision(id), parent, parent ? await revision(parent) : null, actor])).rows[0].result;
    await expect(reparent("board", "deliverable", "rejected", "lead")).rejects.toMatchObject({ code: "23514" });
    await expect(reparent("board", "deliverable", null, "founder")).rejects.toMatchObject({ code: "P0006" });
    await expect(reparent("board", "deliverable", null, "lead")).resolves.toMatchObject({
      task: { parent_task_id: null, status: "In Arbeit", placement: "board", approval_status: "approved", sort_order: 8 },
    });
    await expect(reparent("child", "sub_issue", "open", "founder")).resolves.toMatchObject({ task: { parent_task_id: "open" } });

    const move = async (source, target, actor) => db.query(`select public.move_backlog_task_transaction($1,$2,'before',$3,$4,$5)`,
      [source, target, await revision(source), await revision(target), actor]);
    await expect(move("open", "active", "founder")).rejects.toMatchObject({ code: "P0004" });
    await expect(move("open", "board", "lead")).rejects.toMatchObject({ code: "P0003" });
    await move("open", "active", "deputy");
    expect((await db.query("select id from public.active_tasks where placement='backlog' order by sort_order,id")).rows)
      .toEqual([{ id: "open" }, { id: "active" }]);
    expect((await db.query("select sort_order from public.tasks where id='board'")).rows).toEqual([{ sort_order: 8 }]);

    const approve = (id, kind, actor, action = "approve", revision = 1) => db.query(
      "select public.mutate_planning_approval_command_transaction($1,$2,$3,$4,$5,null)", [id, kind, revision, action, actor]);
    await expect(approve("active", "deliverable", "lead")).rejects.toMatchObject({ code: "22023" });
    await expect(approve("proposed", "initiative", "founder")).rejects.toMatchObject({ code: "P0006" });
    await expect(approve("proposed", "initiative", "lead")).rejects.toMatchObject({ code: "23514" });
    await db.query(`insert into public.planning_item_raci_assignments(task_id,profile_id,role)
      values ('proposed','accountable','accountable'),('proposed','founder','responsible')`);
    await approve("proposed", "initiative", "deputy");
    await expect(approve("proposed", "initiative", "lead")).rejects.toMatchObject({ code: "P0001" });
    expect((await db.query("select approval_status from public.tasks where id='proposed'")).rows).toEqual([{ approval_status: "approved" }]);
    expect((await db.query("select status,placement from public.tasks where id='active'")).rows).toEqual([{ status: "Blockiert", placement: "backlog" }]);

    const relate = async (target, actor) => (await db.query(`select public.mutate_planning_relationship_transaction(
      'add','active',$1,'blocked_by',null,null,$2,$3) as result`, [target, await revision("active"), actor])).rows[0].result;
    await expect(relate("open", "viewer")).rejects.toMatchObject({ code: "P0006" });
    await expect(relate("historical", "founder")).rejects.toMatchObject({ code: "P0016" });
    await expect(relate("open", "founder")).resolves.toMatchObject({ relation: { task_id: "active", related_task_id: "open", relation_type: "blocked_by" } });

    const dependencyToken = randomUUID();
    const dependencyKey = randomUUID();
    const dependencyRevision = await revision("active");
    await db.query(`insert into public.team_task_intake_tokens(id,profile_id,label,token_hash,token_hint,expires_at,scopes)
      values ($1,'accountable','Synthetic',$2,'fixture',now()+interval '1 day',array['read:planning-context','write:planning-items:create','write:planning-items:update'])`,
      [dependencyToken, "c".repeat(64)]);
    const dependency = async () => (await db.query(`select public.mutate_team_planning_dependency_transaction(
      $1,$2,$3,'add','active','board','blocked_by',null,null,$4,'accountable') as result`,
      [dependencyToken, dependencyKey, "d".repeat(64), dependencyRevision])).rows[0].result;
    await expect(dependency()).resolves.toMatchObject({ commandKind: "dependency", replayed: false });
    await expect(dependency()).resolves.toMatchObject({ commandKind: "dependency", replayed: true });
    await db.query("update public.planning_item_raci_assignments set profile_id='lead' where task_id='proposed' and role='accountable'");
    await expect(dependency()).rejects.toMatchObject({ code: "P0006" });

    const token = randomUUID();
    const key = randomUUID();
    const priorRevision = await revision("active");
    const operationId = `team-update:${token}:${key}`;
    await db.query(`insert into public.team_task_intake_tokens(id,profile_id,label,token_hash,token_hint,expires_at,scopes)
      values ($1,'founder','Synthetic',$2,'fixture',now()+interval '1 day',array['read:planning-context','write:planning-items:create','write:planning-items:update'])`,
      [token, "a".repeat(64)]);
    const reviseWithProjection = async patch => (await db.query(`select public.update_team_planning_item_with_projection_transaction(
      $1,'founder','deliverable','active',$2,$3,$4,$5::jsonb,p_projection_command=>'{"createIfMissing":true}') as result`,
      [token, priorRevision, key, "b".repeat(64), JSON.stringify(patch)])).rows[0].result;
    const placement = { placement: "board", status: "In Arbeit" };
    await expect(reviseWithProjection(placement)).rejects.toMatchObject({ code: "P0005" });
    expect(await revision("active")).toBe(priorRevision);
    await db.query("update public.team_task_intake_tokens set scopes=scopes||array['write:planning-items:github-sync'] where id=$1", [token]);
    const persisted = await reviseWithProjection(placement);
    expect(persisted).toMatchObject({ item: { placement: "board", status: "In Arbeit", approval_status: "proposed" },
      githubSync: { status: "accepted" }, projectionOperationId: operationId, replayed: false });
    const lockToken = randomUUID();
    const { rows: [job] } = await db.query("select * from public.claim_planning_github_projection_requests($1,1,120,$2)", [lockToken, operationId]);
    const { rows: [{ result: pending }] } = await db.query("select public.begin_github_issue_sync_transaction_v2('active',$1) as result",
      [persisted.item.updated_at]);
    const { rows: [{ result: projected }] } = await db.query(`select public.finalize_github_issue_sync_with_pull_requests_v1(
      'active',$1,'findmydoc-platform/management',42,'https://github.com/findmydoc-platform/management/issues/42',now(),'Projected','[]') as result`, [pending.updated_at]);
    await db.query("select public.finalize_planning_github_projection_request($1,$2,true,$3)", [job.id, lockToken, {
      status: "synced", baseTaskRevision: persisted.item.updated_at, taskRevision: projected.updated_at,
    }]);
    await expect(reviseWithProjection({})).resolves.toEqual({ ...persisted, replayed: true, githubSync: { status: "synced" } });
    expect((await db.query("select count(*)::int as quantity from public.planning_github_projection_outbox where planning_operation_id=$1", [operationId])).rows)
      .toEqual([{ quantity: 1 }]);
    await db.query(`select public.update_browser_planning_task_transaction_v2('active',$1,'{"placement":"backlog"}',
      false,null,false,null,'{}','[]','founder')`, [projected.updated_at]);
    await expect(reviseWithProjection({})).rejects.toMatchObject({ code: "P0001" });
  });
});

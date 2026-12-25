import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { resolve } from "node:path";
import { expect, it } from "vitest";
import { applyMigration, resetLocalDatabaseTo, withLocalDatabase } from "./helpers/migration-test-harness.mjs";

const migration = resolve("supabase/migrations/20261224055737_guard_kanban_task_revisions.sql");
const browserRpc = `select public.update_browser_planning_task_transaction_v2(
  $1, $2, $3::jsonb, false, null, false, null, '{}', '[]', $4
) as result`;
const personalRpc = `select public.update_team_planning_item_with_projection_transaction(
  $1, $2, 'deliverable', $3, $4, $5, $6, $7::jsonb
) as result`;
const proof = "https://example.test/completion";
const pullRequest = "https://github.com/example/project/pull/42";

async function runAs(client, role, subject, operation) {
  await client.query("begin");
  try {
    await client.query(`set local role ${role}`);
    await client.query("select set_config('request.jwt.claims', $1, true), set_config('founderops.workspace_admitted', 'true', true)",
      [JSON.stringify({ role, sub: subject })]);
    return await operation();
  } finally {
    await client.query("rollback");
  }
}

async function waitForLock(client, blockedPid) {
  for (let attempt = 0; attempt < 75; attempt++) {
    const { rows: [{ blocked }] } = await client.query("select pg_backend_pid() = any(pg_blocking_pids($1)) as blocked", [blockedPid]);
    if (blocked) return;
    await delay(20);
  }
  throw new Error("Concurrent command did not wait for the fixture transaction");
}

it("guards status, placement and effective evidence through browser and Personal Planning RPCs", { timeout: 120000 }, async () => {
  await resetLocalDatabaseTo("20261224054442");
  await withLocalDatabase(async db => {
    const subjects = {};
    for (const [id, role] of [["assigned", "founder"], ["owner", "founder"], ["lead", "ceo"], ["delegate", "deputy"], ["read-only", "viewer"], ["unmapped", null]]) {
      subjects[id] = randomUUID();
      await db.query("insert into auth.users(id) values ($1)", [subjects[id]]);
      if (role) await db.query("insert into public.profiles(id,name,platform_role,auth_user_id) values ($1,$1,$2,$3)", [id, role, subjects[id]]);
    }
    await db.query("insert into public.projects(id,name) values ('findmydoc-founder-execution','FounderOps')");
    await db.query(`insert into public.tasks(id,project_id,title,task_type,status,priority,sort_order,owner,assignee)
      values ('delivery','findmydoc-founder-execution','Delivery','deliverable','Offen','P2',17,'owner','assigned'),
        ('fallback','findmydoc-founder-execution','Fallback','deliverable','Offen','P2',18,'owner',null),
        ('initiative','findmydoc-founder-execution','Initiative','initiative','Offen','P2',19,'owner',null)`);
    await db.query(`update public.tasks set approval_status='approved',parent_task_id='initiative' where id='delivery'`);
    const token = randomUUID();
    await db.query(`insert into public.team_task_intake_tokens(id,profile_id,label,token_hash,token_hint,expires_at,scopes)
      values ($1,'assigned','Synthetic',$2,'fixture',now()+interval '1 day',array['read:planning-context','write:planning-items:create','write:planning-items:update'])`, [token, "a".repeat(64)]);
    await applyMigration(db, migration);

    const queryResult = async (client, sql, args) => (await client.query(sql, args)).rows[0].result;
    const task = async (id = "delivery") => (await db.query(`select status,placement,priority,sort_order,updated_at::text,evidence_link
      from public.active_tasks where id=$1`, [id])).rows[0];
    const activities = async () => (await db.query(`select after_data->'completionEvidence' as evidence, created_at from public.audit_log
      where entity_id='delivery' and action='planning_item.completed' order by id`)).rows;
    const browser = async (patch, actor = "assigned", revision = undefined, id = "delivery", client = db) =>
      queryResult(client, browserRpc, [id, revision ?? (await task(id)).updated_at, JSON.stringify(patch), actor]);
    const initial = await task();
    for (const actor of ["owner", "read-only", "unmapped"]) {
      await expect(browser({ placement: "board" }, actor)).rejects.toMatchObject({ code: "P0006" });
    }
    await expect(browser({ priority: "P1" })).rejects.toMatchObject({ code: "P0006" });
    await expect(browser({ placement: "board" }, "owner", undefined, "fallback")).resolves.toMatchObject({ task: { placement: "board" } });
    await expect(browser({ placement: "board" }, "delegate")).resolves.toMatchObject({ task: { placement: "board", status: "Offen" } });
    await expect(browser({ status: "Blockiert" }, "assigned", initial.updated_at)).rejects.toMatchObject({ code: "P0001" });
    await browser({ status: "Blockiert" });
    await browser({ placement: "backlog" });
    expect(await task()).toMatchObject({ placement: "backlog", status: "Blockiert", priority: "P2", sort_order: 17 });
    await expect(browser({ placement: "backlog", status: "Erledigt" })).rejects.toMatchObject({ code: "P0019" });
    await expect(browser({ placement: "board", status: "Erledigt" })).rejects.toMatchObject({ code: "P0017" });
    expect(await task()).toMatchObject({ placement: "backlog", status: "Blockiert" });
    expect(await activities()).toEqual([]);

    await db.query(`insert into public.tasks(id,project_id,title,task_type,status,priority,owner,assignee,parent_task_id)
      values ('child','findmydoc-founder-execution','Child','sub_issue','Offen','P2','assigned','assigned','delivery')`);
    await expect(browser({ status: "Erledigt" }, "assigned", undefined, "child")).resolves.toMatchObject({ task: { status: "Erledigt" } });
    await db.query(`insert into public.task_links(task_id,type,label,url,metadata)
      values ('child','github_pull_request','PR',$1,'{"repository":"example/project","number":42,"status":"merged"}')`, [pullRequest]);
    await browser({ placement: "board", status: "Erledigt" });
    const first = await activities();
    expect(first).toMatchObject([{ evidence: { url: pullRequest, sourceTaskId: "child", sourceKind: "sub_issue" }, created_at: expect.any(Date) }]);
    await expect(browser({ placement: "backlog", status: "Offen" })).rejects.toMatchObject({ code: "P0019" });
    await browser({ status: "Erledigt" });
    await db.query("delete from public.task_links where task_id='child'");
    expect(await activities()).toEqual(first);
    await browser({ status: "Offen" });
    await expect(browser({ status: "Erledigt", evidence_links: [] })).rejects.toMatchObject({ code: "P0017" });

    const revision = (await task()).updated_at;
    const key = randomUUID();
    const links = [proof, "https://example.test/also-kept"];
    const personal = (requestKey = key, hash = "b".repeat(64)) => queryResult(db, personalRpc,
      [token, "assigned", "delivery", revision, requestKey, hash, JSON.stringify({ status: "Erledigt", evidence_links: links })]);
    const completed = await personal();
    expect(completed).toMatchObject({ replayed: false, item: { status: "Erledigt", evidence_link: proof, evidence_links: links } });
    expect(await personal()).toEqual({ ...completed, replayed: true });
    await expect(personal(key, "c".repeat(64))).rejects.toMatchObject({ code: "P0003" });
    await expect(personal(randomUUID())).rejects.toMatchObject({ code: "P0001" });
    expect(await activities()).toMatchObject([...first, { evidence: { url: proof, sourceTaskId: "delivery", sourceKind: "deliverable" } }]);
    await browser({ status: "Offen" });
    await expect(personal()).rejects.toMatchObject({ code: "P0001" });
    await expect(browser({ status: "Erledigt", evidence_links: [] })).rejects.toMatchObject({ code: "P0017" });
    const preview = (patch) => queryResult(db, "select public.preview_planning_delivery_evidence('delivery',$1::jsonb) as result", [JSON.stringify(patch)]);
    await expect(preview({ evidence_links: [] })).resolves.toEqual({ current: links, effective: [], hasEvidence: false });
    await expect(preview({ evidence_links: [proof] })).resolves.toEqual({ current: links, effective: [proof], hasEvidence: true });
    await expect(preview({ evidence_links: ["https://"] })).rejects.toMatchObject({ code: "22023" });
    expect(await task()).toMatchObject({ status: "Offen", evidence_link: proof });
    await browser({ placement: "backlog" });
    const newLink = "https://example.test/added";
    const appended = [newLink, ...links];
    await expect(preview({ evidence_link: newLink })).resolves.toEqual({ current: links, effective: appended, hasEvidence: true });
    await expect(browser({ evidence_link: newLink, placement: "board", status: "In Arbeit" })).resolves.toMatchObject({
      task: { placement: "board", status: "In Arbeit", evidence_link: newLink, evidence_links: appended },
    });

    const duplicate = "https://example.test/ALSO-KEPT";
    const deduplicated = [duplicate, newLink, proof];
    for (let attempt = 0; attempt < 2; attempt++) {
      await expect(browser({ evidence_link: duplicate })).resolves.toMatchObject({ task: { evidence_links: deduplicated } });
    }
    const readManualLinks = async () => (await db.query("select url from public.task_links where task_id='delivery' and type='evidence' order by position,id"))
      .rows.map(row => row.url);
    expect(await readManualLinks()).toEqual(deduplicated);

    const fullList = Array.from({ length: 20 }, (_, index) => `https://example.test/evidence/${index + 1}`);
    await browser({ evidence_links: fullList });
    await browser({ placement: "backlog" });
    const beforeOverflow = await task();
    await expect(preview({ evidence_link: newLink })).rejects.toMatchObject({ code: "22023" });
    await expect(browser({ evidence_link: newLink, placement: "board", status: "Erledigt" })).rejects.toMatchObject({ code: "22023" });
    expect(await task()).toEqual(beforeOverflow);
    expect(await readManualLinks()).toEqual(fullList);
    expect(await activities()).toHaveLength(2);
    const movedExistingLink = [fullList[1], fullList[0], ...fullList.slice(2)];
    await expect(browser({ evidence_link: fullList[1] })).resolves.toMatchObject({ task: { evidence_links: movedExistingLink } });
    expect(await readManualLinks()).toEqual(movedExistingLink);

    await browser({ evidence_links: [], status: "Offen" });
    await db.query(`insert into public.task_links(task_id,type,label,url,metadata)
      values ('child','github_pull_request','PR',$1,'{"repository":"example/project","number":42,"status":"merged"}')`, [pullRequest]);
    await withLocalDatabase(async concurrent => {
      const version = (await task()).updated_at;
      await db.query("begin");
      try {
        await db.query("delete from public.task_links where task_id='child'");
        const closure = expect(browser({ status: "Erledigt" }, "assigned", version, "delivery", concurrent))
          .rejects.toMatchObject({ code: "P0017" });
        await waitForLock(db, concurrent.processID);
        await db.query("commit");
        await closure;
      } finally {
        await db.query("rollback");
      }
      const fallbackVersion = (await task("fallback")).updated_at;
      await db.query("begin");
      try {
        await browser({ assignee: "assigned" }, "lead", fallbackVersion, "fallback");
        const previousOwner = expect(browser({ placement: "backlog" }, "owner", fallbackVersion, "fallback", concurrent))
          .rejects.toMatchObject({ code: "P0006" });
        await waitForLock(db, concurrent.processID);
        await db.query("commit");
        await previousOwner;
      } finally {
        await db.query("rollback");
      }
      await expect(browser({ placement: "backlog" }, "assigned", fallbackVersion, "fallback", concurrent))
        .rejects.toMatchObject({ code: "P0001" });
    });
    expect(await task()).toMatchObject({ status: "Offen", evidence_link: null });
    expect(await activities()).toHaveLength(2);

    await db.query("begin");
    try {
      await db.query(`create function pg_temp.reject_completion() returns trigger language plpgsql as $$
        begin raise exception using errcode = 'P0099', message = 'synthetic audit write failure'; end; $$;
        create trigger reject_completion before insert on public.audit_log for each row
        when (new.action = 'planning_item.completed') execute function pg_temp.reject_completion();
        savepoint before_close;`);
      await expect(browser({ status: "Erledigt", evidence_links: [proof] })).rejects.toMatchObject({ code: "P0099" });
      await db.query("rollback to savepoint before_close");
      expect(await task()).toMatchObject({ status: "Offen", evidence_link: null });
      expect(await preview({})).toEqual({ current: [], effective: [], hasEvidence: false });
      expect(await activities()).toHaveLength(2);
    } finally {
      await db.query("rollback");
    }

    await db.query(`insert into public.administrator_access_grants(profile_id,eligible,active_until)
      values ('owner',true,now()+interval '1 hour')`);
    const correctedRevision = (await task()).updated_at;
    const correct = (actor, patch) => runAs(db, "authenticated", subjects[actor], () => queryResult(db,
      `select public.update_administrator_planning_task_transaction_v2('delivery',$1,$2::jsonb,false,null,false,null,'{}','[]') as result`,
      [correctedRevision, JSON.stringify(patch)]));
    await expect(correct("unmapped", { description: "Correction" })).rejects.toMatchObject({ code: "42501" });
    await expect(correct("owner", { description: "Correction" })).resolves.toMatchObject({ task: { description: "Correction" } });
    for (const patch of [{ placement: "backlog" }, { status: "Erledigt" }, { priority: "P1" }]) {
      await expect(correct("owner", patch)).rejects.toMatchObject({ code: "P0006" });
    }

    for (const actor of ["assigned", "lead", "delegate", "read-only", "unmapped"]) {
      await expect(runAs(db, "authenticated", subjects[actor], () => browser({ placement: "board" }, "assigned", revision)))
        .rejects.toMatchObject({ code: "42501" });
      await expect(runAs(db, "authenticated", subjects[actor], () => db.query("update public.tasks set placement='board' where id='delivery'")))
        .rejects.toMatchObject({ code: "42501" });
      await expect(runAs(db, "authenticated", subjects[actor], () => db.query(`insert into public.task_links(task_id,type,label,url)
        values ('delivery','evidence','Forged',$1)`, [proof]))).rejects.toMatchObject({ code: "42501" });
      await expect(runAs(db, "authenticated", subjects[actor], () => db.query(`insert into public.audit_log(entity_type,entity_id,action)
        values ('task','delivery','planning_item.completed')`))).rejects.toMatchObject({ code: "42501" });
    }
  });
});

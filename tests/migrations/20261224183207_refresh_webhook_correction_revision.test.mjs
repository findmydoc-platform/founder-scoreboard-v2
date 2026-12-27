import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { expect, it } from "vitest";
import { applyMigration, resetLocalDatabaseTo, withLocalDatabase } from "./helpers/migration-test-harness.mjs";

const migration = resolve("supabase/migrations/20261224183207_refresh_webhook_correction_revision.sql");
const repository = "findmydoc-platform/management";

const issue = { repository, number: 42, url: `https://github.com/${repository}/issues/42`, recovered: false, recreated: false };
const success = { status: "synced", code: "github_sync_succeeded", issue, warnings: ["Synthetic projection warning"] };

it("keeps historical correction targets fenced and only refreshes the same verified Issue", { timeout: 120000 }, async () => {
  await resetLocalDatabaseTo("20261224101444");
  await withLocalDatabase(async db => {
    await db.query("insert into public.projects(id,name) values ('findmydoc-founder-execution','FounderOps')");
    const uid = randomUUID();
    await db.query("insert into auth.users(id) values ($1)", [uid]);
    await db.query("insert into public.profiles(id,name,platform_role,auth_user_id) values ('founder','Synthetic','founder',$1)", [uid]);
    await db.query(`insert into public.tasks(id,project_id,title,task_type,status,priority,owner,assignee,placement,github_repo,github_issue_number,github_issue_url)
      values ('item','findmydoc-founder-execution','Synthetic Deliverable','deliverable','Offen','P2','founder','founder','backlog',$1,$2,$3)`, [repository, 42, `https://github.com/${repository}/issues/42`]);
    const enqueue = async deliveryId => {
      const deliveryLock = randomUUID();
      await db.query(`insert into public.github_planning_webhook_deliveries(delivery_id,event_name,action,organization_id,organization_login,
        project_node_id,project_item_node_id,project_item_updated_at,project_content_node_id,project_content_type,project_field_node_id,
        payload_sha256,status,locked_at,lock_token) values ($3,'projects_v2_item','edited',1,'synthetic',
        'project','item',now(),'issue','Issue','status',$1,'processing',now(),$2)`, ["c".repeat(64), deliveryLock, deliveryId]);
      return (await db.query("select * from public.enqueue_github_webhook_planning_projection($1,$2,'item',$3,42)", [deliveryId, deliveryLock, repository])).rows[0];
    };
    const claim = async (job, lock = randomUUID()) => (await db.query("select * from public.claim_planning_github_projection_requests($1,1,120,$2)",
      [lock, job.planning_operation_id])).rows[0];
    const expire = job => db.query("update public.planning_github_projection_outbox set lease_expires_at=now()-interval '1 second' where id=$1", [job.id]);
    const edit = async number => (await db.query(`update public.tasks set title=title||' edited', updated_at=clock_timestamp(),
      github_issue_number=$1, github_issue_url=$2 where id='item' returning updated_at::text as revision`,
    [number, `https://github.com/${repository}/issues/${number}`])).rows[0].revision;
    const persist = (job, lock, expected, target = issue) => db.query(`select public.finalize_claimed_github_issue_sync_v1(
      'item',$1,$2,$3,$4,now(),'GitHub-Sync ausgeführt: Synthetic issue','[]',$5,$6,$1,$7)`,
    [expected, repository, target.number, target.url, job.id, lock, { ...success, issue: target }]);
    const historical = await enqueue("historical");
    await applyMigration(db, migration);
    for (const role of ["anon", "authenticated", "service_role"]) {
      expect((await db.query(`select
        has_function_privilege($1,'workspace_private.bind_webhook_projection_revision()','EXECUTE') as invoke,
        has_table_privilege($1,'public.planning_github_projection_outbox','UPDATE') as mutate,
        has_function_privilege($1,'public.claim_planning_github_projection_requests(uuid,integer,integer,text)','EXECUTE') as claim`, [role])).rows)
        .toEqual([{ invoke: false, mutate: false, claim: role === "service_role" }]);
    }
    await edit(42);
    expect((await claim(historical)).source_revision_token).toBe(historical.source_revision_token);
    const clear = job => db.query("delete from public.planning_github_projection_outbox where id=$1", [job.id]);
    await clear(historical);

    const current = await enqueue("current");
    const fresh = await edit(42);
    expect(fresh).not.toBe(current.source_revision_token);
    expect((await claim(current)).source_revision_token).toBe(fresh);
    await expire(current);
    const changed = await edit(43);
    expect(changed).not.toBe(fresh);
    const relinkLock = randomUUID();
    expect((await claim(current, relinkLock)).source_revision_token).toBe(fresh);
    await expect(persist(current, relinkLock, changed, { ...issue, number: 43, url: `https://github.com/${repository}/issues/43` }))
      .rejects.toMatchObject({ code: "P0001" });
    await clear(current);

    await edit(42);
    const staged = await enqueue("staged");
    const lock = randomUUID();
    await claim(staged, lock);
    await db.query("select public.begin_github_issue_sync_transaction_v2('item',$1)", [staged.source_revision_token]);
    await persist(staged, lock, staged.source_revision_token);
    await edit(42);
    await expire(staged);
    const reclaimed = await claim(staged);
    expect(reclaimed.source_revision_token).toBe(staged.source_revision_token);
    expect(reclaimed.persisted_projection_result.result).toEqual(success);
  });
});

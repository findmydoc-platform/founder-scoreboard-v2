import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { expect, it } from "vitest";
import { applyMigration, resetLocalDatabaseTo, withLocalDatabase } from "./helpers/migration-test-harness.mjs";

const migration = resolve("supabase/migrations/20261224065926_stage_claimed_github_projection.sql");
const repository = "findmydoc-platform/management";
const issue = { repository, number: 42, url: `https://github.com/${repository}/issues/42`, recovered: false, recreated: false };
const success = { status: "synced", code: "github_sync_succeeded", issue, warnings: ["Synthetic projection warning"] };
const failure = { status: "failed", code: "github_sync_failed", error: "Synthetic provider failure", retryable: true };

it("binds durable GitHub projection results to their claim and exact Planning revision", { timeout: 120000 }, async () => {
  await resetLocalDatabaseTo("20261224065612");
  await withLocalDatabase(async db => {
    const token = randomUUID();
    const key = randomUUID();
    const operationId = `team-update:${token}:${key}`;
    await db.query("insert into public.projects(id,name) values ('findmydoc-founder-execution','FounderOps')");
    for (const id of ["founder", "other"]) {
      const uid = randomUUID();
      await db.query("insert into auth.users(id) values ($1)", [uid]);
      await db.query("insert into public.profiles(id,name,platform_role,auth_user_id) values ($1,$1,'founder',$2)", [id, uid]);
    }
    await db.query(`insert into public.team_task_intake_tokens(id,profile_id,label,token_hash,token_hint,expires_at,scopes)
      values ($1,'founder','Synthetic projection token',$2,'fixture',now()+interval '1 day',
        array['read:planning-context','write:planning-items:create','write:planning-items:update','write:planning-items:github-sync'])`, [token, "e".repeat(64)]);
    await db.query(`insert into public.tasks(id,project_id,title,task_type,status,priority,owner,assignee,placement,github_repo,github_issue_number,github_issue_url)
      values ('item','findmydoc-founder-execution','Synthetic Deliverable','deliverable','Offen','P2','founder','founder','backlog',$1,$2,$3),
        ('duplicate','findmydoc-founder-execution','Duplicate mapping','deliverable','Offen','P2','other','other','backlog',$1,$2,$3)`, [repository, issue.number, issue.url]);
    const queryResult = async (sql, args) => (await db.query(sql, args)).rows[0].result;
    const revision = id => queryResult("select updated_at::text as result from public.tasks where id=$1", [id]);
    const priorRevision = await revision("item");
    const revise = () => queryResult(`select public.update_team_planning_item_with_projection_transaction(
      $1,'founder','deliverable','item',$2,$3,$4,'{"placement":"board","status":"In Arbeit"}',p_projection_command=>'{"createIfMissing":false}') as result`,
      [token, priorRevision, key, "d".repeat(64)]);
    const saved = await revise();
    const base = saved.item.updated_at;
    await applyMigration(db, migration);
    const replay = () => revise();
    const begin = expected => queryResult("select public.begin_github_issue_sync_transaction_v2('item',$1) as result", [expected]);
    const fail = expected => queryResult("select public.fail_github_issue_sync_transaction_cas('item',$1,$2,'GitHub-Sync fehlgeschlagen: Synthetic provider failure') as result", [expected, failure.error]);
    const claim = async (lock, operation = operationId) => (await db.query("select * from public.claim_planning_github_projection_requests($1,1,120,$2)", [lock, operation])).rows[0];
    const persist = (request, lock, expected = base, id = "item", result = success) => queryResult(`select public.finalize_claimed_github_issue_sync_v1(
      $1,$2,$3,$4,$5,now(),'GitHub-Sync ausgeführt: Synthetic issue','[]',$6,$7,$2,$8) as result`, [id, expected, result.issue.repository, result.issue.number, result.issue.url, request, lock, result]);
    const finish = (request, lock, result = failure, succeeded = false) => queryResult("select public.finalize_planning_github_projection_request($1,$2,$3,$4,$5) as result", [request, lock, succeeded, result, result.error ?? null]);

    const lock1 = randomUUID();
    const first = await claim(lock1);
    for (const role of ["anon", "authenticated"]) {
      await db.query(`set role ${role}`);
      try {
        await expect(fail(base)).rejects.toMatchObject({ code: "42501" });
        await expect(persist(first.id, lock1)).rejects.toMatchObject({ code: "42501" });
        await expect(db.query("select persisted_projection_result from public.planning_github_projection_outbox")).rejects.toMatchObject({ code: "42501" });
      } finally {
        await db.query("reset role");
      }
    }

    await expect(replay()).resolves.toEqual({ ...saved, replayed: true });
    await expect(begin(base)).resolves.toMatchObject({ updated_at: base, github_issue_sync_status: "pending" });
    await expect(replay()).resolves.toEqual({ ...saved, replayed: true });
    await expect(fail(base)).resolves.toMatchObject({ updated_at: base, github_issue_sync_status: "failed" });
    await expect(fail(base)).resolves.toMatchObject({ updated_at: base, github_issue_sync_status: "failed" });
    await expect(finish(first.id, lock1)).resolves.toMatchObject({ status: "retry_scheduled", result: failure });
    await expect(replay()).resolves.toEqual({ ...saved, replayed: true, githubSync: failure });

    await db.query("update public.planning_github_projection_outbox set available_at=now() where id=$1", [first.id]);
    const oldLock = randomUUID();
    expect((await claim(oldLock)).id).toBe(first.id);
    await begin(base);
    await db.query("update public.planning_github_projection_outbox set lease_expires_at=now()-interval '1 second' where id=$1", [first.id]);
    await expect(persist(first.id, oldLock)).rejects.toMatchObject({ code: "P0001" });
    const currentLock = randomUUID();
    expect((await claim(currentLock)).id).toBe(first.id);
    await expect(persist(first.id, oldLock)).rejects.toMatchObject({ code: "P0001" });
    await expect(persist(first.id, currentLock, base, "duplicate")).rejects.toMatchObject({ code: "P0001" });

    await db.query("set role service_role");
    let persisted;
    try {
      await expect(db.query("select public.fail_github_issue_sync_transaction('item','stale','stale')")).rejects.toMatchObject({ code: "42501" });
      persisted = await persist(first.id, currentLock);
    } finally {
      await db.query("reset role");
    }
    expect(persisted).toMatchObject({ id: "item", github_issue_number: issue.number, github_issue_sync_status: "synced" });
    expect(persisted.updated_at).not.toBe(base);
    await expect(fail(base)).rejects.toMatchObject({ code: "P0001" });
    await expect(replay()).resolves.toEqual({ ...saved, replayed: true, githubSync: success });
    await expect(persist(first.id, currentLock)).rejects.toMatchObject({ code: "P0001" });

    await db.query("update public.planning_github_projection_outbox set lease_expires_at=now()-interval '1 second' where id=$1", [first.id]);
    const recoveryLock = randomUUID();
    expect(await claim(recoveryLock)).toMatchObject({ id: first.id, persisted_projection_result: { result: success, revision: {
      baseTaskRevision: base, taskRevision: persisted.updated_at,
    } } });
    await expect(finish(first.id, currentLock)).rejects.toMatchObject({ code: "P0001" });
    const finished = await finish(first.id, recoveryLock);
    expect(finished).toMatchObject({ status: "completed", result: success });
    expect(finished).not.toHaveProperty("persisted_projection_result");
    expect(await claim(randomUUID())).toBeUndefined();
    await expect(replay()).resolves.toEqual({ ...saved, replayed: true, githubSync: success });
    expect((await db.query("select message from public.task_activity where task_id='item' and message like 'GitHub-Sync %' order by id")).rows)
      .toEqual([{ message: "GitHub-Sync fehlgeschlagen: Synthetic provider failure" }, { message: "GitHub-Sync ausgeführt: Synthetic issue" }]);
    await db.query("update public.team_task_intake_tokens set scopes=array_remove(scopes,'write:planning-items:github-sync') where id=$1", [token]);
    await expect(replay()).rejects.toMatchObject({ code: "P0005" });
    await db.query("update public.team_task_intake_tokens set scopes=scopes||array['write:planning-items:github-sync'], revoked_at=now() where id=$1", [token]);
    await expect(replay()).rejects.toMatchObject({ code: "P0004" });
    await db.query("update public.team_task_intake_tokens set revoked_at=null where id=$1", [token]);

    const deliveryLock = randomUUID();
    await db.query(`insert into public.github_planning_webhook_deliveries(delivery_id,event_name,action,organization_id,organization_login,
      project_node_id,project_item_node_id,project_item_updated_at,project_content_node_id,project_content_type,project_field_node_id,
      payload_sha256,status,locked_at,lock_token) values ('synthetic-project','projects_v2_item','edited',1,'synthetic',
      'project','item',now(),'issue','Issue','status',$1,'processing',now(),$2)`, ["c".repeat(64), deliveryLock]);
    const correction = () => queryResult("select to_jsonb(public.enqueue_github_webhook_planning_projection('synthetic-project',$1,'item',$2,$3)) as result", [deliveryLock, repository, issue.number]);
    await expect(correction()).rejects.toMatchObject({ code: "P0003" });
    await db.query("update public.tasks set github_issue_number=null, github_issue_url=null where id='duplicate'");
    const correctionJob = await correction();
    const correctionLock = randomUUID();
    expect((await claim(correctionLock, correctionJob.planning_operation_id)).id).toBe(correctionJob.id);
    const relinkedIssue = { ...issue, number: 43, url: `https://github.com/${repository}/issues/43` };
    const relinked = await queryResult(`update public.tasks set github_issue_number=$1, github_issue_url=$2, updated_at=clock_timestamp()
      where id='item' returning to_jsonb(tasks) as result`, [relinkedIssue.number, relinkedIssue.url]);
    await begin(relinked.updated_at);
    await expect(persist(correctionJob.id, correctionLock, relinked.updated_at, "item", { ...success, issue: relinkedIssue })).rejects.toMatchObject({ code: "P0001" });
    expect(await queryResult("select updated_at = $1::timestamptz as result from public.tasks where id='item'", [relinked.updated_at])).toBe(true);
    await expect(replay()).rejects.toMatchObject({ code: "P0001" });
  });
});

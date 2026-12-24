import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { expect, it } from "vitest";
import { applyMigration, resetLocalDatabaseTo, withLocalDatabase } from "./helpers/migration-test-harness.mjs";

const migration = resolve("supabase/migrations/20261224084832_reconcile_kanban_notification_lifecycle.sql");

it("retires invalid reservations without replaying history or disturbing live reminders", { timeout: 120000 }, async () => {
  await resetLocalDatabaseTo("20261224065926");
  await withLocalDatabase(async db => {
    const users = { lead: randomUUID(), founder: randomUUID(), viewer: randomUUID(), unmapped: randomUUID() };
    const session = randomUUID();
    await db.query("insert into auth.users(id) select unnest($1::uuid[])", [Object.values(users)]);
    await db.query("insert into auth.sessions(id,user_id,created_at) values ($1,$2,now())", [session, users.lead]);
    await db.query(`insert into public.profiles(id,name,platform_role,auth_user_id)
      values ('lead','Lead','ceo',$1),('founder','Founder','founder',$2),('viewer','Viewer','viewer',$3)`,
      [users.lead, users.founder, users.viewer]);
    await db.query("insert into public.projects(id,name) values ('findmydoc-founder-execution','Kanban')");
    await db.query(`insert into public.tasks(id,project_id,title,task_type,status,priority,parent_task_id,approval_status,owner,assignee,proposed_by)
      values ('epic','findmydoc-founder-execution','Epic','epic','Offen',null,null,null,'lead','lead',null),
        ('proposal','findmydoc-founder-execution','Proposal','initiative','Offen','P2','epic','proposed','founder','founder','founder'),
        ('delivery','findmydoc-founder-execution','Delivery','deliverable','Offen','P2','proposal','proposed','lead','lead','founder')`);

    await db.query(`insert into public.notification_preferences(profile_id,event_type,enabled) values
      ('founder','task.proposed',false),('viewer','task.proposed',true),('lead','task.proposed',false),('lead','initiative.proposed',true)`);
    await applyMigration(db, resolve("supabase/migrations/20261224083818_align_kanban_team_and_profile_settings.sql"));
    await applyMigration(db, resolve("supabase/migrations/20261224084433_guard_production_maintenance.sql"));
    const reminder = (await db.query("insert into public.founder_events(title,starts_at,audience_mode,reminder_days_before) values('Live reminder',now()+interval '2 hours','all',1) returning id")).rows[0].id;
    const insert = async (type, entity = "task", id = "delivery", status = "pending", recipient = "lead", key = null) =>
      Number((await db.query(`insert into public.notification_events(type,entity_type,entity_id,status,recipient_profile_id,dedupe_key,title,actor_profile_id)
        values($1,$2,$3,$4,$5,$6,'Existing message',case when $1='initiative.proposed' then 'founder' end) returning id`, [type,entity,id,status,recipient,key])).rows[0].id);
    const retired = [];
    for (const type of ["task.review_requested","task.review_completed","sprint.task_carried_over","sprint.review_due",
      "meeting.attendance_updated","score.objection","task.proposed","planning_item.rejected","planning_item.returned"]) {
      retired.push(await insert(type));
    }
    retired.push(await insert("task.mention","meeting"), await insert("task.review_requested","google_chat_test"));
    const proposal = await insert("task.proposed","task","proposal","pending",null,"task.proposed:task:proposal:revision:1");
    const duplicate = await insert("task.proposed","task","proposal","pending",null,"task.proposed:task:proposal:space:2026-01-03");
    retired.push(duplicate);
    await db.query(`insert into public.tasks(id,project_id,title,task_type,status,priority,parent_task_id,approval_status,proposed_by)
      values ('already-sent','findmydoc-founder-execution','Existing','initiative','Offen','P2','epic','proposed','founder')`);
    const sentProposal = await insert("task.proposed","task","already-sent","sent",null,"task.proposed:task:already-sent:revision:1");
    const mention = await insert("task.mention");
    const receipt = await insert("task.mention");
    const upcoming = await insert("event.upcoming","founder_event",String(reminder));
    const release = await insert("platform_release.published","platform_release","v1");
    const ambiguous = await insert("task.proposed","task","proposal","pending",null,"task.proposed:task:proposal:revision:999");
    retired.push(ambiguous);
    const unverified = await insert("planning_item.rejected","task","delivery","pending",null,"planning_item.rejected:task:delivery:revision:1");
    retired.push(unverified);
    const historical = [sentProposal,await insert("task.review_completed","task","delivery","sent"),
      await insert("sprint.review_due","sprint","old","failed"),await insert("task.review_rework","task","delivery","dismissed")];
    await db.query("update public.notification_events set seen_at=now() where id=any($1)", [[retired[0],mention]]);
    await db.query("update public.notification_events set dismissed_at=now() where id=$1", [historical[3]]);
    await db.query("insert into public.notification_deliveries(event_id,status,payload) values ($1,'sent','{}'),($2,'failed','{}'),($3,'sent','{}')", [historical[1],historical[2],receipt]);
    const oldToken = randomUUID();
    await db.query(`insert into public.notification_delivery_claims(event_id,claim_token,claim_authority,expires_at)
      select unnest($1::bigint[]),$2,'pipeline',now()+interval '5 minutes'`, [[retired[0],mention],oldToken]);
    const history = async () => (await db.query("select * from public.notification_events where id=any($1) order by id",[historical])).rows;
    const receipts = async () => (await db.query("select * from public.notification_deliveries order by id")).rows;
    const evidence = await receipts(), before = await history();
    const snapshot = async () => (await db.query("select * from public.notification_events order by id")).rows;
    const original = await snapshot();
    await applyMigration(db, migration);
    expect(await history()).toEqual(before);
    expect(await receipts()).toEqual(evidence);
    const cutover = await snapshot();
    expect(cutover.map(row => row.id)).toEqual(original.map(row => row.id));
    for (const id of retired) {
      expect(cutover.find(row => Number(row.id) === id)).toMatchObject({
        status: "resolved", resolution_reason: "notification_retired", resolved_at: expect.any(Date),
        seen_at: original.find(row => Number(row.id) === id).seen_at,
      });
    }
    expect(cutover.find(row => Number(row.id) === proposal)).toMatchObject({
      type: "initiative.proposed", entity_type: "initiative", dedupe_key: "initiative.proposed:initiative:proposal:revision:1",
      status: "pending", actor_profile_id: "founder", recipient_profile_id: null,
    });
    expect((await db.query("select event_id, claim_token from public.notification_delivery_claims")).rows)
      .toEqual([{ event_id: String(mention), claim_token: oldToken }]);
    expect((await db.query("select profile_id,enabled from public.notification_preferences where event_type='initiative.proposed' order by profile_id")).rows)
      .toEqual([{ profile_id: "founder", enabled: false }, { profile_id: "lead", enabled: true }]);
    await applyMigration(db, migration);
    expect(await snapshot()).toEqual(cutover);
    expect(await receipts()).toEqual(evidence);
    await expect(insert("task.review_requested")).rejects.toMatchObject({ code: "22023" });
    await expect(insert("planning_item.returned")).rejects.toMatchObject({ code: "22023" });
    await expect(db.query("update public.notification_events set status='pending' where id=$1",[retired[0]])).rejects.toMatchObject({ code: "22023" });

    await expect(insert("task.mention","sprint")).rejects.toMatchObject({ code: "22023" });
    await expect(insert("initiative.proposed","initiative","delivery","pending",null,"initiative.proposed:initiative:delivery:revision:1"))
      .rejects.toMatchObject({ code: "22023" });
    const read = async (area, actor = users.lead, profile = "lead", role = "ceo", limit = 20) => {
      const sql = area === "count"
        ? "select public.notification_count_fast_path($1,$2,$3,$4,now()+interval '2 minutes') as result"
        : "select public.notification_content_fast_path($1,$2,$3,$4,now()+interval '2 minutes',$5,$6) as result";
      const params = [actor,session,profile,role];
      return (await db.query(sql,area === "count" ? params : [...params,area,limit])).rows[0].result;
    };
    expect(await read("count",users.unmapped)).toEqual({ status: "forbidden" });
    expect(await read("preview",users.lead,"viewer","viewer")).toEqual({ status: "forbidden" });
    expect(await read("count")).toMatchObject({ status: "ready", unread_count: 4 });
    const inbox = await read("inbox");
    expect(inbox.rows.map(row => Number(row.id))).toEqual([release,upcoming,receipt,mention,proposal]);
    expect((await read("preview")).rows.map(row => Number(row.id))).toEqual([release,upcoming,receipt,proposal]);
    await db.query("update public.notification_events set created_at=now()+interval '1 minute' where id=$1",[retired[0]]);
    expect((await read("inbox",users.lead,"lead","ceo",1)).rows.map(row => Number(row.id))).toEqual([release,upcoming]);
    await db.query("update public.notification_events set status='dismissed',dismissed_at=now() where id=$1",[receipt]);
    expect(await read("count")).toMatchObject({ status: "ready", unread_count: 3 });
    await db.query("update public.tasks set fixed_date=(now() at time zone 'Europe/Berlin')::date where id='delivery'");
    await insert("task.deadline_overdue");
    expect(await read("count")).toMatchObject({ status: "ready", unread_count: 4 });
    await db.query("update public.tasks set fixed_date=null where id='delivery'");
    expect(await read("count")).toMatchObject({ status: "needs_reconcile" });
    await db.query("update public.notification_events set status='resolved',resolved_at=now(),resolution_reason='deadline_changed' where type='task.deadline_overdue'");

    const reserve = async (ids, mode = null, recipient = null, user = null) => {
      const role = user ? "authenticated" : "service_role";
      await db.query("begin");
      try {
        await db.query("select set_config('request.jwt.claims',$1,true),set_config('request.jwt.claim.sub',$2,true)", [JSON.stringify({ role, sub: user }), user || ""]);
        await db.query(`set local role ${role}`);
        const result = await db.query("select public.claim_notification_delivery($1,20,$2,$3) as claim",[ids,mode,recipient]);
        await db.query("commit");
        return result.rows[0].claim;
      } catch (error) {
        await db.query("rollback");
        throw error;
      }
    };
    expect((await reserve([...retired,mention,receipt,release])).eventIds).toEqual([]);
    const ordinary = await reserve([upcoming,proposal]);
    expect(ordinary.eventIds).toEqual([proposal,upcoming]);
    await db.query("update public.notification_delivery_claims set claimed_at=now()-interval '2 hours',expires_at=now()-interval '1 hour' where event_id=$1",[upcoming]);
    expect((await reserve([upcoming])).eventIds).toEqual([upcoming]);
    expect((await reserve([proposal])).eventIds).toEqual([]);
    for (const user of Object.values(users)) {
      await expect(reserve(null,"direct_dm","founder",user)).rejects.toMatchObject({ code: "42501" });
    }
    await db.query("insert into public.administrator_access_grants(profile_id,eligible,active_until) values ('lead',true,now()+interval '10 minutes')");
    for (const mode of ["direct_dm","webhook_digest"]) {
      const target = mode === "direct_dm" ? "founder" : null;
      const claim = await reserve([upcoming],mode,target,users.lead);
      expect(claim.eventIds).toHaveLength(1);
      const [id] = claim.eventIds;
      expect((await db.query("select type,entity_type,recipient_profile_id,actor_profile_id from public.notification_events where id=$1",[id])).rows[0])
        .toEqual({ type: "google_chat.test", entity_type: "google_chat_test", recipient_profile_id: target, actor_profile_id: "lead" });
      await db.query("begin");
      try {
        await db.query("select set_config('request.jwt.claims','{\"role\":\"service_role\"}',true)");
        await db.query("set local role service_role");
        await db.query("select public.release_notification_delivery_claim($1)",[claim.claimToken]);
        await db.query("commit");
      } catch (error) {
        await db.query("rollback");
        throw error;
      }
      expect((await reserve([id])).eventIds).toEqual([]);
    }
    expect(await read("count")).toMatchObject({ status: "ready", unread_count: 3 });
    expect((await read("inbox")).rows.some(row => row.entity_type === "google_chat_test")).toBe(false);

    await db.query(`insert into public.notification_events(type,entity_type,entity_id,actor_profile_id,dedupe_key,title)
      values ('initiative.proposed','initiative','already-sent','founder','initiative.proposed:initiative:already-sent:revision:1','Replay')`);
    expect((await db.query("select id from public.notification_events where entity_id='already-sent'")).rows).toEqual([{ id: String(sentProposal) }]);
    const unsupported = await insert("future.reference");
    expect(await read("count")).toMatchObject({ status: "needs_reconcile" });
    expect((await reserve([unsupported])).eventIds).toEqual([]);
    await db.query("update public.notification_events set status='dismissed', dismissed_at=now() where id=$1",[unsupported]);
    const decide = async (id, actor = "lead", action = "approve", revision = 1) =>
      (await db.query("select public.mutate_planning_approval_command_transaction($1,'initiative',$2,$3,$4,'Decision') as result",
        [id,revision,action,actor])).rows[0].result;
    const reserveMessage = async (id, revision) => insert("initiative.proposed","initiative",id,"pending",null,`initiative.proposed:initiative:${id}:revision:${revision}`);
    const decisions = async id => (await db.query(`select type,actor_profile_id,recipient_profile_id,dedupe_key,status
      from public.notification_events where entity_id=$1 and entity_type='initiative' order by id`,[id])).rows;
    await db.query("insert into public.planning_item_raci_assignments(task_id,profile_id,role) values ('proposal','lead','accountable'),('proposal','founder','responsible')");
    await expect(decide("proposal","founder")).rejects.toMatchObject({ code: "P0006" });
    await expect(decide("proposal","lead","approve",3)).rejects.toMatchObject({ code: "P0001" });
    await expect(decide("delivery")).rejects.toMatchObject({ code: "22023" });
    expect(await decisions("proposal")).toHaveLength(1);
    expect((await decide("proposal")).task.approval_status).toBe("approved");
    await expect(decide("proposal")).rejects.toMatchObject({ code: "P0001" });
    expect(await decisions("proposal")).toEqual([
      expect.objectContaining({ type: "initiative.proposed", status: "resolved" }),
      { type: "planning_item.approved", actor_profile_id: "lead", recipient_profile_id: "founder",
        dedupe_key: "planning_item.approved:initiative:proposal:revision:2", status: "pending" },
    ]);
    await expect(reserveMessage("proposal",1)).rejects.toMatchObject({ code: "22023" });
    for (const [action,type] of [["return_to_draft","planning_item.returned"],["reject","planning_item.rejected"]]) {
      await db.query(`insert into public.tasks(id,project_id,title,task_type,status,priority,parent_task_id,approval_status,proposed_by)
        values ($1,'findmydoc-founder-execution',$1,'initiative','Offen','P2','epic','proposed','founder')`,[action]);
      await reserveMessage(action,1);
      await decide(action,"lead",action);
      expect(await decisions(action)).toEqual([
        expect.objectContaining({ type: "initiative.proposed", status: "resolved" }),
        { type, actor_profile_id: "lead", recipient_profile_id: "founder",
          dedupe_key: `${type}:initiative:${action}:revision:2`, status: "pending" },
      ]);
    }
    await db.query(`insert into public.tasks(id,project_id,title,task_type,status,priority,parent_task_id,approval_status,proposed_by)
      values ('personal','findmydoc-founder-execution','Personal','initiative','Offen','P1','epic','proposed','founder')`);
    await db.query("insert into public.planning_item_raci_assignments(task_id,profile_id,role) values ('personal','lead','accountable'),('personal','founder','responsible')");
    const token = randomUUID(), key = randomUUID();
    await db.query(`insert into public.team_task_intake_tokens(id,profile_id,label,token_hash,token_hint,expires_at)
      values ($1,'lead','Synthetic approvals',$2,'fixture',now()+interval '1 day')`,[token,"a".repeat(64)]);
    const personal = () => db.query("select public.approve_team_planning_item_transaction($1,'lead','personal',1,$2) as result",[token,key]);
    expect((await personal()).rows[0].result.replayed).toBe(false);
    expect((await personal()).rows[0].result.replayed).toBe(true);
    expect(await decisions("personal")).toHaveLength(1);
  });
});

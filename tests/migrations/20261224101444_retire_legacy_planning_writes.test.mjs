import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { expect, it } from "vitest";
import { applyMigration, resetLocalDatabaseTo, withLocalDatabase } from "./helpers/migration-test-harness.mjs";

const migration = resolve("supabase/migrations/20261224101444_retire_legacy_planning_writes.sql");

it("archives workflow authority without rewriting stored Reviews, scores, links, placement or trash", { timeout: 120_000 }, async () => {
  await resetLocalDatabaseTo("20261224091419");
  await withLocalDatabase(async db => {
    const founder = randomUUID();
    const deputy = randomUUID();
    await db.query("insert into auth.users(id) values ($1),($2)", [founder, deputy]);
    await db.query(`insert into public.profiles(id,name,platform_role,auth_user_id,weekly_capacity)
      values ('writer','Synthetic owner','founder',$1,18),('lead','Synthetic lead','deputy',$2,20)`, [founder, deputy]);
    await db.query(`insert into public.projects(id,name,review_objection_window_hours)
      values ('findmydoc-founder-execution','Synthetic planning',34)`);
    await db.query(`insert into public.sprints(id,project_id,name,status,start_date,end_date)
      values ('historical','findmydoc-founder-execution','Historical','active','2026-12-01','2026-12-14')`);
    await db.query(`insert into public.tasks(id,project_id,title,task_type,status,priority,approval_status,placement,
        assignee,owner,sort_order,sprint_id,review_status,score_points,score_final,estimate_hours,fixed_date)
      values ('parent','findmydoc-founder-execution','Parent','deliverable','In Arbeit','P1','approved','board',
        'writer','writer',7,'historical','accepted',3,true,11,'2026-12-31'),
        ('independent','findmydoc-founder-execution','Other','deliverable','Offen','P2','proposed','backlog',
        'writer','writer',9,null,'not_requested',0,false,2,null)`);
    await db.query(`insert into public.task_links(task_id,type,label,url) values
      ('parent','evidence','Saved evidence','https://example.com/retained')`);
    await db.query(`insert into public.task_reviews(task_id,reviewer_profile_id,decision,comment)
      values ('parent','writer','partial','Previously submitted text')`);
    await db.query("select set_config('founderops.trash_lifecycle_write','on',false)");
    await db.query(`update public.tasks set trashed_at=now(),trashed_by='writer',trash_reason='Archived',trash_cause='withdrawn',
      trash_root_type='deliverable',trash_root_id=id,trash_revision=3,purge_after=now()+interval '90 days' where id='independent'`);
    await db.query("select set_config('founderops.trash_lifecycle_write','off',false)");
    const history = async () => (await db.query(`select
      (select jsonb_agg(t order by id) from public.tasks t) as tasks,
      (select jsonb_agg(t order by id) from public.sprints t) as sprints,
      (select jsonb_agg(t order by id) from public.task_links t) as links,
      (select jsonb_agg(t order by id) from public.task_reviews t) as reviews,
      (select jsonb_agg(t order by task_review_id) from public.task_review_github_deliveries t) as deliveries,
      (select jsonb_agg(t order by id) from public.task_comments t) as comments,
      (select jsonb_agg(t order by id) from public.projects t) as projects,
      (select jsonb_agg(t order by id) from public.profiles t) as profiles`)).rows[0];
    const before = await history();
    expect(before.reviews).toHaveLength(1);
    expect(before.deliveries).toHaveLength(1);
    for (let pass = 0; pass < 2; pass++) {
      await applyMigration(db, migration);
      expect(await history()).toEqual(before);
    }

    await db.query("set role service_role");
    try {
      const prepared = (await db.query("select public.prepare_planning_trash_command('independent','deliverable','lead') as state")).rows[0].state;
      expect(prepared.task).toMatchObject({ task_type: "deliverable", trash_revision: 3 });
      expect(prepared.task).not.toHaveProperty("approval_status");
      const restored = (await db.query("select public.mutate_planning_trash_command_transaction('restore','deliverable','independent',3,'lead') as result")).rows[0].result;
      expect(restored.item).toMatchObject({ trashed_at: null, placement: "backlog", title: "Other" });
      for (const field of ["sprint_id","estimate_hours","review_status","approval_status","approval_revision"]) {
        expect(restored.item).not.toHaveProperty(field);
      }
    } finally {
      await db.query("reset role");
    }
    const after = await history();
    expect(after.tasks.find(row => row.id === "parent")).toEqual(before.tasks.find(row => row.id === "parent"));
    expect(after.tasks.find(row => row.id === "independent")).toMatchObject({ estimate_hours: 2, sort_order: 9, approval_status: "proposed" });
    expect(after.reviews).toEqual(before.reviews);
    expect(after.links).toEqual(before.links);
    expect(after.deliveries).toEqual(before.deliveries);
  });
});

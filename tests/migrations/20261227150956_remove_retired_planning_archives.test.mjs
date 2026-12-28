import { expect, it } from "vitest";
import { applyMigration, resetLocalDatabaseTo, withLocalDatabase } from "./helpers/migration-test-harness.mjs";

const migration = "supabase/migrations/20261227150956_remove_retired_planning_archives.sql";
const previous = "20261227150114";

it("requires a closed workspace and complete imports before removing the retired planning data", async () => {
  await resetLocalDatabaseTo(previous);
  await withLocalDatabase(async db => {
    await db.query("update workspace_private.production_maintenance set active=false where singleton");
    await expect(applyMigration(db, migration)).rejects.toThrow("requires active maintenance");
    await db.query("update workspace_private.production_maintenance set active=true where singleton");

    await db.query(`insert into public.profiles(id,name,platform_role,weekly_capacity) values ('owner','Synthetic owner','founder',17);
      insert into public.projects(id,name,review_objection_window_hours) values ('findmydoc-founder-execution','Planning',36);
      insert into public.sprints(id,project_id,name) values ('history','findmydoc-founder-execution','History');
      insert into public.sprint_commitments(sprint_id,profile_id) values ('history','owner');
      insert into public.meetings(sprint_id,title,meeting_at) values ('history','Archived meeting',now());
      insert into public.meeting_attendance(meeting_id,profile_id) select id,'owner' from public.meetings;
      insert into public.founder_sprint_scores(sprint_id,profile_id) values ('history','owner');
      insert into public.founder_strike_state(profile_id,last_evaluated_sprint_id) values ('owner','history');
      insert into public.strike_events(profile_id,sprint_id,event_type) values ('owner','history','fulfilled_no_change');
      insert into public.score_objections(sprint_id,profile_id,comment,founder_sprint_score_id)
        select 'history','owner','Archived objection',id from public.founder_sprint_scores;
      insert into public.tasks(id,project_id,title,task_type,status,priority,approval_status,placement,
        owner,sprint_id,original_sprint_id,carried_from_sprint_id,score_relevant,github_repo,github_issue_number)
      values ('item','findmydoc-founder-execution','Card','deliverable','Offen','P2','approved','board',
        'owner','history','history','history',true,'findmydoc-platform/management',101);
      insert into public.task_focus_items(task_id,profile_id) values ('item','owner');
      insert into public.task_links(task_id,type,label,url) values ('item','evidence','Evidence','https://example.test/evidence');
      insert into public.task_reviews(task_id,sprint_id,reviewer_profile_id,decision,comment)
        values ('item','history','owner','accepted','Nachweis geprüft');
      insert into public.task_review_github_deliveries(task_review_id,task_id,author_profile_id,status,github_issue_number,github_comment_id,github_comment_url)
        select id,task_id,reviewer_profile_id,'delivered',101,202,'https://github.com/findmydoc-platform/management/issues/101#issuecomment-202'
        from public.task_reviews;
      insert into public.task_external_comments(task_id,external_id,author_login,body,html_url,created_at)
        select task_id,'202','synthetic-author','Copied review',github_comment_url,now() from public.task_review_github_deliveries;
      insert into public.task_comments(task_id,profile_id,comment,created_at,github_delivery_applicable)
        select task_id,reviewer_profile_id,comment,created_at,false from public.task_reviews`);
    await expect(applyMigration(db, migration)).rejects.toThrow("Incomplete Planning review import");
    await db.query(`insert into public.task_review_comment_imports(task_review_id, task_id, task_comment_id, github_issue_number, github_comment_id, github_comment_url)
      select delivery.task_review_id,delivery.task_id,comment_copy.id,101,909,delivery.github_comment_url
      from public.task_review_github_deliveries delivery join public.task_comments comment_copy using (task_id)`);
    await expect(applyMigration(db, migration)).rejects.toThrow("Incomplete Planning review import");
    await db.query("update public.task_review_comment_imports set github_comment_id=202");
    await db.query("create view public.synthetic_history_dependency as select id from public.meetings");
    await expect(applyMigration(db, migration)).rejects.toMatchObject({ code: "2BP01" });
    await db.query("drop view public.synthetic_history_dependency");
    expect((await db.query("select id from public.sprints")).rows).toEqual([{ id: "history" }]);
    expect((await db.query("select id from public.active_tasks")).rows).toEqual([{ id: "item" }]);

    const snapshot = async () => (await db.query(`select
      (select jsonb_agg(t order by id) from public.task_links t) as links,
      (select jsonb_agg(t order by id) from public.task_focus_items t) as focus,
      (select jsonb_agg(t order by id) from public.task_comments t) as comments,
      (select jsonb_agg(t order by id) from public.task_external_comments t) as external,
      (select jsonb_agg(t order by task_review_id) from public.task_review_comment_imports t) as imports,
      (select jsonb_agg(t order by id) from public.audit_log t) as audit,
      (select jsonb_agg(t order by id) from public.notification_events t) as notifications,
      (select jsonb_agg(t order by id) from public.planning_visible_external_comments t) as discussion,
      (select jsonb_agg(t order by id) from (select id,placement,status,owner,updated_at,trash_revision from public.active_tasks) t) as cards`)).rows[0];
    const before = await snapshot();
    expect(before.discussion).toBeNull();
    expect(before.imports).toHaveLength(1);
    expect(before.comments).toHaveLength(1);
    await applyMigration(db, migration);
    expect(await snapshot()).toEqual(before);
    expect((await db.query("select to_regclass('public.sprints') as sprint, to_regclass('public.task_reviews') as review")).rows)
      .toEqual([{ sprint: null, review: null }]);
  });
}, 120_000);

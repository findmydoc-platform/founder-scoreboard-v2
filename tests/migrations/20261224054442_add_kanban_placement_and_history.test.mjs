import { resolve } from "node:path";
import { expect, it } from "vitest";
import {
  applyMigration,
  resetLocalDatabaseTo,
  withLocalDatabase,
} from "./helpers/migration-test-harness.mjs";

const previousVersion = "20261122143658";
const migrationFile = resolve(
  process.cwd(),
  "supabase/migrations/20261224054442_add_kanban_placement_and_history.sql",
);
const founderOpsProject = "findmydoc-founder-execution";

async function runAs(client, role, subject, operation) {
  await client.query("begin");
  try {
    await client.query(`set local role ${role}`);
    await client.query(
      "select set_config('request.jwt.claims', $1, true), set_config('founderops.workspace_admitted', 'true', true)",
      [JSON.stringify({ role, sub: subject })],
    );
    return await operation();
  } finally {
    await client.query("rollback");
  }
}

it("classifies existing Deliverables, preserves comments and publishes only trusted completion evidence", async () => {
  await resetLocalDatabaseTo(previousVersion);
  await withLocalDatabase(async (client) => {
    const apply = () => applyMigration(client, migrationFile);
    const query = (sql, params) => client.query(sql, params);
    const roles = ["ceo", "founder", "deputy", "viewer", "unmapped"];
    const subjects = new Map();
    for (const role of roles) {
      const { rows: [{ id }] } = await query("insert into auth.users (id) values (gen_random_uuid()) returning id");
      subjects.set(role, id);
      if (role !== "unmapped") {
        await query("insert into public.profiles (id, name, platform_role, auth_user_id) values ($1, $1, $2, $3)",
          [`migration-${role}`, role, id]);
      }
    }
    await query("insert into public.projects (id, name) values ($1, 'FounderOps'), ('other-project', 'Other')", [founderOpsProject]);
    await query(`
      insert into public.sprints (id, project_id, name, status, start_date, end_date) values
        ('sprint-valid', $1, 'Sprint', 'active', '2026-12-01', '2026-12-14'),
        ('sprint-other', 'other-project', 'Other sprint', 'active', '2026-12-01', '2026-12-14');
    `, [founderOpsProject]);
    await query(`
      insert into public.tasks (id, project_id, title, task_type, status, priority, approval_status, target_date)
      values ('epic', $1, 'Epic', 'epic', 'Offen', null, null, '2027-01-03'),
        ('initiative', $1, 'Proposed initiative', 'initiative', 'Offen', 'P2', 'proposed', '2027-01-08')
    `, [founderOpsProject]);
    await query(`
      update public.tasks set parent_task_id = 'epic' where id = 'initiative';
      select set_config('app.planning_hierarchy_backfill', 'true', false);
    `);
    await query(`
      insert into public.tasks (
        id, project_id, title, task_type, status, approval_status, parent_task_id,
        sprint_id, review_status, priority, sort_order, owner, assignee, fixed_date,
        score_points, score_final, review_evidence_exception_note, review_evidence_exception_confirmed_at
      )
      select fixture.id, $1, fixture.id, 'deliverable', fixture.status, fixture.approval_status,
        fixture.parent_id, fixture.sprint_id, fixture.review_status, 'P2', 17,
        'migration-founder', 'migration-deputy', '2027-01-15', 3, true,
        case when fixture.id = 'review' then 'Legacy exception' end,
        case when fixture.id = 'review' then '2026-12-14 08:15:00+00'::timestamptz end
      from (values
        ('open-orphan', 'Offen', 'proposed', null, null, 'not_requested'),
        ('open-scheduled', 'Offen', 'approved', 'initiative', 'sprint-valid', 'not_requested'),
        ('working', 'In Arbeit', 'proposed', 'initiative', null, 'not_requested'),
        ('blocked', 'Blockiert', 'approved', null, null, 'not_requested'),
        ('review', 'Review', 'approved', 'initiative', 'sprint-valid', 'requested'),
        ('rework', 'Nacharbeit', 'approved', 'initiative', 'sprint-valid', 'changes_requested'),
        ('historical-done', 'Erledigt', 'approved', 'initiative', 'sprint-valid', 'accepted'),
        ('trash-open', 'Offen', 'approved', 'initiative', 'sprint-valid', 'not_requested'),
        ('trash-review', 'Review', 'approved', 'initiative', 'sprint-valid', 'requested'),
        ('trash-rework', 'Nacharbeit', 'approved', 'initiative', 'sprint-valid', 'changes_requested'),
        ('trash-done', 'Erledigt', 'approved', 'initiative', 'sprint-valid', 'accepted')
      ) as fixture(id, status, approval_status, parent_id, sprint_id, review_status);
    `, [founderOpsProject]);
    await query(`
      insert into public.tasks (id, project_id, title, task_type, status, priority, parent_task_id, github_repo)
      values ('child', $1, 'Child', 'sub_issue', 'Blockiert', 'P2', 'working', 'findmydoc-platform/management');
    `, [founderOpsProject]);
    await query(`
      select set_config('app.planning_hierarchy_backfill', 'false', false);
      select set_config('founderops.trash_lifecycle_write', 'on', false);
      update public.tasks set trashed_at = '2026-12-20 07:00:00+00', trashed_by = 'migration-ceo',
        trash_cause = 'withdrawn', trash_reason = 'Previously withdrawn', trash_root_type = 'deliverable',
        trash_root_id = id, purge_after = '2026-12-20 07:00:00+00'::timestamptz + interval '90 days', trash_revision = 1
      where id like 'trash-%';
      select set_config('founderops.trash_lifecycle_write', 'off', false);
      insert into public.task_links (task_id, type, label, url, position, metadata)
      values ('working', 'evidence', 'Evidence', 'https://example.test/record', 3, '{"preserved":true}'),
        ('child', 'github_pull_request', 'Pull request', 'https://github.com/findmydoc-platform/management/pull/42', 5,
         '{"repository":"findmydoc-platform/management","number":42,"state":"merged"}');
    `);

    const capturedReviews = await query(`
      insert into public.task_reviews (task_id, reviewer_profile_id, decision, comment, created_at)
      values ('review', 'migration-founder', 'partial', '  Kommentar mit Umlaut und @all.  ', '2026-12-12 10:11:12+00'),
        ('rework', 'migration-ceo', 'changes_requested', 'Ergänzung', '2026-12-13 09:00:00+00'),
        ('blocked', 'migration-founder', 'accepted', null, '2026-12-11 13:15:00+00'),
        ('historical-done', 'migration-ceo', 'accepted', E' \t\n ', '2026-12-10 12:00:00+00')
      returning id, task_id, reviewer_profile_id, comment, created_at;
    `);
    await query(`
      update public.task_review_github_deliveries set status = 'delivered', github_issue_number = 22,
        github_comment_id = case task_id when 'review' then 4101 else 4102 end,
        github_comment_url = 'https://github.com/findmydoc-platform/management/issues/22#issuecomment-' ||
          case task_id when 'review' then '4101' else '4102' end,
        delivered_at = '2026-12-15 09:00:00+00'
      where task_id in ('review', 'blocked');
      delete from public.task_review_github_deliveries where task_id = 'rework';
      insert into public.task_comments (task_id, profile_id, comment) values ('review', 'migration-founder', 'Existing comment');
    `);
    const preservedTasks = () => query("select to_jsonb(task) - array['status','placement'] as data from public.tasks task order by id");
    const captureLinks = () => query("select * from public.task_links order by id");
    const beforeTasks = (await preservedTasks()).rows;
    const beforeLinks = (await captureLinks()).rows;
    const beforeNotifications = (await query("select count(*) from public.notification_events")).rows;

    for (const invalidSprint of ["", "not-found", "sprint-other"]) {
      await query("update public.tasks set sprint_id = $1 where id = 'open-scheduled'", [invalidSprint]);
      await expect(apply()).rejects.toMatchObject({ message: expect.stringMatching(/invalid legacy sprint/i) });
    }
    await query("update public.tasks set sprint_id = 'sprint-valid' where id = 'open-scheduled'");
    await apply();

    const classify = () => query("select id, status, placement from public.active_tasks order by id");
    expect((await classify()).rows).toEqual([
      { id: "blocked", status: "Blockiert", placement: "board" },
      { id: "child", status: "Blockiert", placement: null },
      { id: "epic", status: "Offen", placement: null },
      { id: "historical-done", status: "Erledigt", placement: "board" },
      { id: "initiative", status: "Offen", placement: null },
      { id: "open-orphan", status: "Offen", placement: "backlog" },
      { id: "open-scheduled", status: "Offen", placement: "board" },
      { id: "review", status: "In Arbeit", placement: "board" },
      { id: "rework", status: "In Arbeit", placement: "board" },
      { id: "working", status: "In Arbeit", placement: "board" },
    ]);
    expect((await preservedTasks()).rows).toEqual(beforeTasks);
    expect((await captureLinks()).rows).toEqual(beforeLinks);
    expect((await query("select id, status, placement from public.tasks where trashed_at is not null order by id")).rows).toEqual([
      { id: "trash-done", status: "Erledigt", placement: null },
      { id: "trash-open", status: "Offen", placement: null },
      { id: "trash-review", status: "Review", placement: null },
      { id: "trash-rework", status: "Nacharbeit", placement: null },
    ]);
    expect((await query(`
      select id, sprint_id, approval_status, review_status, score_points, fixed_date::text
      from public.active_tasks where id = 'review'
    `)).rows).toEqual([{
      id: "review", sprint_id: "sprint-valid", approval_status: "approved",
      review_status: "requested", score_points: 3, fixed_date: "2027-01-15",
    }]);
    expect((await query("select id from public.task_audit_timeline where action = 'planning_item.completed'")).rowCount).toBe(0);

    const importedComments = () => query(`
      select task_id, profile_id, comment, created_at, github_delivery_applicable
      from public.task_comments where not github_delivery_applicable order by id
    `);
    expect((await importedComments()).rows).toEqual(capturedReviews.rows.slice(0, 2).map((review) => ({
      task_id: review.task_id,
      profile_id: review.reviewer_profile_id,
      comment: review.comment,
      created_at: review.created_at,
      github_delivery_applicable: false,
    })));
    const mappings = () => query(`
      select task_review_id, task_id, task_comment_id, github_issue_number, github_comment_id
      from public.task_review_comment_imports order by task_review_id
    `);
    const initialMappings = (await mappings()).rows;
    expect(initialMappings).toEqual(capturedReviews.rows.map((review, index) => ({
      task_review_id: review.id,
      task_id: review.task_id,
      task_comment_id: index < 2 ? expect.any(String) : null,
      github_issue_number: index === 0 || index === 2 ? 22 : null,
      github_comment_id: index === 0 ? "4101" : index === 2 ? "4102" : null,
    })));
    expect((await query("select status, status_reason from public.task_review_github_deliveries where task_id = 'historical-done'")).rows).toEqual([
      { status: "failed", status_reason: "retired_review_without_comment" },
    ]);
    expect((await query("select * from public.claim_task_review_github_deliveries('test-claim', 'historical-done')")).rows).toEqual([]);
    expect((await query("select count(*) from public.task_comment_github_deliveries")).rows).toEqual([{ count: "0" }]);
    expect((await query("select count(*) from public.notification_events")).rows).toEqual(beforeNotifications);

    await query("update public.tasks set placement = 'backlog' where id = 'working'");
    const beforeReplay = (await classify()).rows;
    await apply();
    expect((await classify()).rows).toEqual(beforeReplay);
    expect((await mappings()).rows).toEqual(initialMappings);
    expect((await importedComments()).rowCount).toBe(2);
    expect((await query("select count(*) from public.task_comments")).rows).toEqual([{ count: "3" }]);

    const created = await query(`
      insert into public.tasks (id, project_id, title, task_type, status, priority)
      values ('new-deliverable', $1, 'Fresh deliverable', 'deliverable', 'Offen', 'P2'),
        ('new-initiative', $1, 'Fresh initiative', 'initiative', 'Offen', 'P2')
      returning id, placement;
    `, [founderOpsProject]);
    expect(created.rows).toEqual([
      { id: "new-deliverable", placement: "backlog" },
      { id: "new-initiative", placement: null },
    ]);
    await expect(query("update public.tasks set placement = 'board' where id = 'child'")).rejects.toMatchObject({ code: "23514" });
    await expect(query("update public.tasks set placement = null where id = 'working'")).rejects.toMatchObject({ code: "23514" });

    await query(`
      select set_config('founderops.trash_lifecycle_write', 'on', false);
      update public.tasks set trashed_at = '2026-12-22 07:00:00+00', trashed_by = 'migration-ceo',
        trash_cause = 'withdrawn', trash_reason = 'Newly withdrawn', trash_root_type = 'deliverable',
        trash_root_id = id, purge_after = '2026-12-22 07:00:00+00'::timestamptz + interval '90 days', trash_revision = 1
      where id = 'working';
      select set_config('founderops.trash_lifecycle_write', 'off', false);
    `);
    for (const [id, status, placement] of [
      ["trash-open", "Offen", "backlog"],
      ["trash-review", "In Arbeit", "board"],
      ["trash-rework", "In Arbeit", "board"],
      ["trash-done", "Erledigt", "board"],
      ["working", "In Arbeit", "backlog"],
    ]) {
      await query("select public.restore_planning_item_transaction('deliverable', $1, 1, 'migration-ceo')", [id]);
      expect((await query("select status, placement from public.active_tasks where id = $1", [id])).rows).toEqual([{ status, placement }]);
    }

    const completionEvidence = {
      url: "https://github.com/findmydoc-platform/management/pull/42",
      sourceTaskId: "child",
      sourceKind: "sub_issue",
    };
    const insertActivity = (action) => query(`
      insert into public.audit_log (entity_type, entity_id, action, actor_profile_id, after_data, created_at)
      values ('task', 'working', $1, 'migration-founder', $2, '2026-12-22 12:00:00+00')
    `, [action, { completionEvidence }]);
    const readCompletion = () => query(`
      select action, payload, created_at from public.task_audit_timeline
      where task_id = 'working' and action = 'planning_item.completed'
    `);
    for (const role of roles) {
      await expect(runAs(client, "authenticated", subjects.get(role),
        () => insertActivity("planning_item.completed"))).rejects.toMatchObject({ code: "42501" });
      await expect(runAs(client, "authenticated", subjects.get(role),
        mappings)).rejects.toMatchObject({ code: "42501" });
      await expect(runAs(client, "authenticated", subjects.get(role),
        readCompletion)).rejects.toMatchObject({ code: "42501" });
    }
    await runAs(client, "authenticated", subjects.get("founder"), async () => {
      await insertActivity("task.attachment_uploaded");
      await query("set local role service_role");
      const { rows } = await query("select payload from public.task_audit_timeline where task_id = 'working' and action = 'task.attachment_uploaded'");
      expect(rows).toEqual([{ payload: {} }]);
    });

    await query("set role service_role");
    try {
      expect((await mappings()).rows).toEqual(initialMappings);
      await insertActivity("planning_item.completed");
      await expect(query("update public.audit_log set after_data = '{}' where action = 'planning_item.completed'")).rejects.toMatchObject({ code: "42501" });
      await expect(query("delete from public.audit_log where action = 'planning_item.completed'")).rejects.toMatchObject({ code: "42501" });
      await query("delete from public.task_links where task_id = 'child'");
      expect((await readCompletion()).rows).toEqual([{
        action: "planning_item.completed",
        payload: { completionEvidence },
        created_at: new Date("2026-12-22T12:00:00Z"),
      }]);
    } finally {
      await query("reset role");
    }
    for (const role of roles) {
      const { rows } = await runAs(client, "authenticated", subjects.get(role), () => query(`
        select after_data from public.audit_log where action = 'planning_item.completed' and entity_id = 'working'
      `));
      expect(rows).toEqual(role === "unmapped" ? [] : [{ after_data: { completionEvidence } }]);
    }
    await expect(runAs(client, "anon", undefined, readCompletion)).rejects.toMatchObject({ code: "42501" });
  });
});

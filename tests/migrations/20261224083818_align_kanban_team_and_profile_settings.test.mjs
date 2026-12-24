import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { expect, it } from "vitest";
import { applyMigration, resetLocalDatabaseTo, withLocalDatabase } from "./helpers/migration-test-harness.mjs";

const migration = resolve("supabase/migrations/20261224083818_align_kanban_team_and_profile_settings.sql");

it("keeps complete task counts and profile editing authority while preserving historical settings", { timeout: 120000 }, async () => {
  await resetLocalDatabaseTo("20261224065926");
  await withLocalDatabase(async db => {
    const users = { ceo: randomUUID(), founder: randomUUID(), deputy: randomUUID(), viewer: randomUUID(), unmapped: randomUUID() };
    await db.query("insert into auth.users(id) select unnest($1::uuid[])", [Object.values(users)]);
    for (const [role, uid] of Object.entries(users)) {
      if (role !== "unmapped") await db.query("insert into public.profiles(id,name,platform_role,auth_user_id,weekly_capacity) values ($1,$1,$1,$2,27)", [role, uid]);
    }
    await db.query("insert into public.team_workweek_versions(id,owner_profile_id,effective_from) values ('71000000-0000-4000-8000-000000000001','founder',date_trunc('week',now())::date)");
    await db.query("insert into public.team_workweek_windows(id,version_id,weekday,start_minute,end_minute) values (7201,'71000000-0000-4000-8000-000000000001',1,540,720)");
    const workweek = async () => (await db.query("select * from public.team_workweek_versions v join public.team_workweek_windows w on w.version_id=v.id where v.owner_profile_id='founder'")).rows;
    const original = await workweek();
    const legacy = { default_workspace: "planning", default_task_view: "table", planning_filters: { quick: ["review"], initiativeId: "selected" }, expanded_item_ids: ["historic"] };
    await db.query("insert into public.profile_ui_preferences(profile_id,default_workspace,default_task_view,planning_filters,expanded_item_ids) values ('founder','planning','table',$1,$2)", [legacy.planning_filters, legacy.expanded_item_ids]);
    await db.query("insert into public.projects(id,name) values ('findmydoc-founder-execution','Kanban')");
    await db.query(`insert into public.tasks(id,project_id,title,task_type,status,priority,owner,assignee,placement)
      values ('backlog','findmydoc-founder-execution','Backlog','deliverable','Offen','P0','founder',null,'backlog'),
        ('board','findmydoc-founder-execution','Board','deliverable','Blockiert','P2','founder','founder','board'),
        ('assigned','findmydoc-founder-execution','Assigned','deliverable','Offen','P1','founder','deputy','board'),
        ('unassigned','findmydoc-founder-execution','Unassigned','deliverable','Offen','P1',null,null,'backlog'),
        ('completed','findmydoc-founder-execution','Completed','deliverable','Erledigt','P1','founder',null,'board'),
        ('trash','findmydoc-founder-execution','Trash','deliverable','Offen','P0','founder',null,'backlog')`);
    await db.query(`select set_config('founderops.trash_lifecycle_write','on',false);
      update public.tasks set trashed_at=now(),trashed_by='founder',trash_reason='Duplicate',trash_cause='withdrawn',
        trash_root_type='deliverable',trash_root_id=id,purge_after=now()+interval '90 days',trash_revision=1 where id='trash';
      select set_config('founderops.trash_lifecycle_write','off',false)`);
    const asRole = async (role, user, sql, params = []) => {
      await db.query("begin");
      try {
        await db.query("select set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claims',$2,true)", [user ?? "", JSON.stringify({ role, sub: user })]);
        await db.query(`set local role ${role}`);
        const result = await db.query(sql, params);
        await db.query("commit");
        return result.rows[0]?.result;
      } catch (error) {
        await db.query("rollback");
        throw error;
      }
    };
    const metrics = (actor = users.founder, role = "service_role") => asRole(role, actor,
      "select public.planning_team_metrics('founder',$1,'2026-12-24T00:00:00Z') as result", [actor]);
    await applyMigration(db, migration);
    expect((await metrics()).metrics_by_profile_id).toEqual({
      founder: { openTasks: 2, highPriorityTasks: 1 },
      deputy: { openTasks: 1, highPriorityTasks: 1 },
      viewer: { openTasks: 0, highPriorityTasks: 0 },
      ceo: { openTasks: 0, highPriorityTasks: 0 },
    });
    expect(await metrics(users.unmapped)).toEqual({ status: "forbidden" });
    for (const role of ["authenticated", "anon"]) {
      await expect(metrics(users.founder, role)).rejects.toMatchObject({ code: "42501" });
    }

    expect(await workweek()).toEqual(original);
    const govern = (patch, user = users.ceo, id = "founder") => asRole("authenticated", user,
      "select public.update_profile_governance_transaction($1,$2) as result", [id, patch]);
    for (const user of [users.unmapped, users.deputy, users.founder, users.viewer]) {
      await expect(govern({ org_role: "Lead" }, user)).rejects.toMatchObject({ code: "42501" });
    }
    await expect(asRole("authenticated", users.founder, "select weekly_capacity from public.profiles")).rejects.toMatchObject({ code: "42501" });
    await expect(asRole("authenticated", users.ceo, "update public.profiles set weekly_capacity=42")).rejects.toMatchObject({ code: "42501" });
    expect(await asRole("authenticated", users.founder, "select name as result from public.profiles where id='ceo'")).toBe("ceo");
    for (const patch of [{ weekly_capacity: 32 }, { org_role: "Lead", weekly_capacity: 40 },
      { org_role: "Lead", _expected: { org_role: null, weekly_capacity: 27 } }]) {
      await expect(govern(patch)).rejects.toMatchObject({ code: "22023" });
    }
    expect((await db.query("select count(*)::int as count from public.audit_log where action='profile.governance.update'")).rows[0].count).toBe(0);
    const saved = await govern({ org_role: "Lead", _expected: { org_role: null } });
    expect(saved.profile).toMatchObject({ id: "founder", org_role: "Lead" });
    expect(saved.profile).not.toHaveProperty("weekly_capacity");
    await expect(govern({ org_role: "Other", _expected: { org_role: null } })).rejects.toMatchObject({ code: "P0004" });
    await expect(govern({ platform_role: "founder" }, users.ceo, "ceo")).rejects.toMatchObject({ code: "23514" });
    await govern({ platform_role: "ceo", _expected: { platform_role: "founder" } });
    await expect(govern({ org_role: "Former CEO" })).rejects.toMatchObject({ code: "42501" });
    expect((await db.query("select id from public.profiles where platform_role='ceo'")).rows).toEqual([{ id: "founder" }]);
    expect((await db.query("select weekly_capacity from public.profiles where id='founder'")).rows[0].weekly_capacity).toBe(27);
    expect((await db.query("select id from public.audit_log where before_data ? 'weekly_capacity' or after_data ? 'weekly_capacity'")).rows).toEqual([]);

    expect(await workweek()).toEqual(original);
    const settings = (patch, ui = null, events = {}, role = "service_role", user = null) => asRole(role, user,
      "select public.update_profile_settings_transaction('founder',$1,$2,$3) as result", [patch, ui, events]);
    for (const user of Object.values(users)) {
      await expect(settings({}, null, {}, "authenticated", user)).rejects.toMatchObject({ code: "42501" });
    }
    await expect(settings({}, null, {}, "anon")).rejects.toMatchObject({ code: "42501" });
    const envelope = { ...legacy, default_task_view: "board", planning_filters: { quick: ["mine", "blocked"], initiativeId: "selected" } };
    const edit = { _expected: { profile: {}, ui: legacy, events: { "task.mention": null } } };
    const events = { "task.mention": false };
    await expect(settings({ weekly_capacity: 28 })).rejects.toMatchObject({ code: "22023" });
    for (const next of [
      legacy, { ...envelope, expanded_item_ids: [] }, { ...envelope, default_workspace: "sprint" },
      { ...envelope, planning_filters: { sprintId: "legacy" } }, { ...envelope, planning_filters: { quick: ["mine", "review"] } },
    ]) {
      await expect(settings(edit, next, events)).rejects.toMatchObject({ code: "22023" });
    }
    for (const event of ["task.review_requested", "task.proposed", "platform_release.published", "google_chat.test", "task.comment"]) {
      await expect(settings({ focus: "Roll back" }, null, { [event]: true })).rejects.toMatchObject({ code: "22023" });
    }
    expect((await db.query("select default_task_view,planning_filters,expanded_item_ids from public.profile_ui_preferences")).rows)
      .toEqual([{ default_task_view: "table", planning_filters: legacy.planning_filters, expanded_item_ids: ["historic"] }]);
    const receipt = await settings(edit, envelope, events);
    expect(receipt.profile).not.toHaveProperty("weekly_capacity");
    expect(receipt.profile.focus).toBeNull();
    expect(await workweek()).toEqual(original);
    expect(receipt.ui_preference).toMatchObject(envelope);
    expect(receipt.notification_preferences).toEqual([expect.objectContaining({ profile_id: "founder", event_type: "task.mention", enabled: false })]);
    await expect(settings(edit, envelope, events)).rejects.toMatchObject({ code: "P0004" });
    await expect(settings({ _expected: { profile: {}, events: { "task.mention": true } } }, null, events)).rejects.toMatchObject({ code: "P0004" });
    await expect(asRole("authenticated", users.viewer, "insert into public.notification_preferences(profile_id,event_type) values ('founder','event.upcoming')"))
      .rejects.toMatchObject({ code: "42501" });
    await expect(asRole("service_role", null, "insert into public.notification_preferences(profile_id,event_type) values ('founder','sprint.review_due')"))
      .rejects.toMatchObject({ code: "22023" });
    expect((await db.query("select before_data,after_data->'profile' as profile from public.audit_log where action='profile.self_service.update'")).rows[0])
      .toEqual({ before_data: receipt.profile, profile: receipt.profile });
  });
});

import { expect, it } from "vitest";
import { resolve } from "node:path";
import { applyMigration, resetLocalDatabaseTo, withLocalDatabase } from "./helpers/migration-test-harness.mjs";

const migration = resolve("supabase/migrations/20261224091419_narrow_active_kanban_reads.sql");

it("publishes only current Kanban fields and keeps direct read boundaries across migration", async () => {
  await resetLocalDatabaseTo("20261224084832");
  await withLocalDatabase(async db => {
    await db.query("insert into public.projects(id,name) values ('findmydoc-founder-execution','Kanban')");
    await db.query("insert into public.profiles(id,name,platform_role) values ('founder','Founder','founder')");
    await db.query(`insert into public.tasks(id,project_id,title,task_type,status,priority,owner,placement,estimate_hours,definition_of_done)
      values ('board','findmydoc-founder-execution','Card','deliverable','Offen','P2','founder','board',3,'Historical'),
             ('backlog','findmydoc-founder-execution','Parked','deliverable','Blockiert','P2','founder','backlog',7,'Historical')`);
    const original = async () => (await db.query("select id,placement,status,estimate_hours,definition_of_done,updated_at from public.tasks order by id")).rows;
    const before = await original();
    await applyMigration(db, migration);
    expect(await original()).toEqual(before);
    const revision = async () => (await db.query("select public.planning_source_version() result")).rows[0].result;
    const initial = await revision();
    await db.query("insert into public.task_notes(task_id,note) values('backlog','Prioritized note')");
    expect(await revision()).not.toBe(initial);
    const selection = async (actor = "founder") => (await db.query(
      `select public.planning_deliverable_selection($1,'{"view":"board"}') result`, [actor])).rows[0].result;
    const board = await selection();
    expect(board.card_ids).toEqual(["board"]);
    expect(board.workspace_revision.activeTaskCount).toBe(2);
    expect(board.level_totals).toEqual({ deliverable: 1 });
    const directIds = async ids => (await db.query(
      "select public.planning_deliverable_column('founder',$1,public.planning_source_version(),statement_timestamp()) result", [ids])).rows[0].result;
    expect(await directIds(["board", "backlog"])).toEqual({ status: "staleContinuation" });
    expect(await directIds(["board", "board"])).toEqual({ status: "staleContinuation" });
    expect(board).not.toHaveProperty("sprints");
    expect(board.rows[0]).toMatchObject({ id: "board", placement: "board", approval_status: null });
    expect(board.rows[0]).not.toHaveProperty("estimate_hours");
    expect(board.profiles[0]).not.toHaveProperty("weekly_capacity");
    expect(Object.keys(board.project).sort()).toEqual(["id", "name", "range_label"]);
    const backlog = (await db.query("select public.planning_backlog_selection('founder','{}') result")).rows[0].result;
    expect(backlog.item_ids).toEqual(["backlog"]);
    expect(backlog).not.toHaveProperty("hydrated_sprints");
    expect(backlog.hydrated_items[0]).toMatchObject({ placement: "backlog", task_dependencies: [], task_notes: { note: "Prioritized note" } });
    expect(backlog.hydrated_items[0]).not.toHaveProperty("definition_of_done");
    const support = (await db.query("select public.planning_backlog_support('founder','sprints',current_date) result")).rows[0].result;
    expect(support).toEqual({ status: "unavailable" });
    const direct = async (role, query) => {
      await db.query("begin");
      try {
        await db.query(`set local role ${role}`);
        return await db.query(query);
      } finally {
        await db.query("rollback");
      }
    };
    for (const role of ["anon", "authenticated"]) {
      await expect(direct(role, "select public.planning_deliverable_selection('founder','{}')")).rejects.toMatchObject({ code: "42501" });
      await expect(direct(role, "select public.planning_backlog_selection('founder','{}')")).rejects.toMatchObject({ code: "42501" });
      await expect(direct(role, "select definition_of_done from public.active_tasks")).rejects.toMatchObject({ code: "42501" });
      await expect(direct(role, "select estimate_hours from public.tasks")).rejects.toMatchObject({ code: "42501" });
      await expect(direct(role, "select review_objection_window_hours from public.projects")).rejects.toMatchObject({ code: "42501" });
    }
    expect((await direct("authenticated", "select title,placement from public.tasks")).rows).toEqual([]);
    await expect(direct("authenticated", "select title from public.active_tasks")).rejects.toMatchObject({ code: "42501" });
    const service = await direct("service_role", "select public.planning_deliverable_selection('founder','{}') result");
    expect(service.rows[0].result.card_ids).toEqual(["board"]);
    await expect(direct("service_role", "select public.planning_structure_controls('founder')")).rejects.toMatchObject({ code: "42501" });
    expect(await selection("unmapped")).toEqual({ status: "forbidden" });
  });
});

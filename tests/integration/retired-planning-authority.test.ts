import { expect, test } from "vitest";
import { verifyRetiredPlanning } from "../../scripts/lib/database-security/retired-planning.mjs";
import { withIsolatedLocalDatabase } from "./helpers/local-database";

const historicalTables = [
  "sprints", "sprint_commitments", "meetings", "meeting_attendance",
  "founder_sprint_scores", "founder_strike_state", "strike_events", "score_objections",
  "task_reviews", "task_review_github_deliveries",
];

test("retired planning storage is absent and internal writers stay inaccessible through the Data API", () =>
  withIsolatedLocalDatabase(async db => {
    const rows = await db.query(`select relname from pg_class where relnamespace='public'::regnamespace
      and (relname=any($1::text[]) or relname=any($2::text[]))`, [historicalTables, historicalTables.map(name => name + "_id_seq")]);
    expect(rows.rows).toEqual([]);
    const columns = await db.query(`select table_name,column_name from information_schema.columns
      where table_schema='public' and table_name in ('tasks','active_tasks','profiles','projects')
        and column_name ~ '^(sprint_|review_|estimate_hours|definition_of_done|evidence_required|dod_template_version|score_|original_sprint_id|carried_from_|carryover_|self_|start_date|end_date|deadline|weekly_capacity)'`);
    expect(columns.rows).toEqual([]);
    const routines = await db.query(`select proc.oid::regprocedure::text as signature from pg_proc proc
      where proc.pronamespace in ('public'::regnamespace,'workspace_private'::regnamespace)
        and (proc.proname ~ '(^|_)(sprint|review|score|meeting|attendance|strike)(_|$)'
          or proc.proname in ('planning_table_risks','planning_structure_selection','planning_structure_controls','planning_gantt_selection'))`);
    expect(routines.rows).toEqual([]);
    for (const role of ["anon", "authenticated", "service_role"]) {
      const commands = await db.query(`select proc.oid::regprocedure::text as callable
          from pg_proc proc where proc.pronamespace in ('public'::regnamespace,'workspace_private'::regnamespace)
          and has_function_privilege($1,proc.oid,'EXECUTE')
          and proc.proname in ('withdraw_planning_item_transaction','trash_planning_item_tree_transaction',
            'restore_planning_item_transaction','create_task_transaction','update_task_transaction',
            'replace_task_evidence_links','update_team_planning_item_transaction',
            'create_planning_item_transaction','update_planning_item_transaction')`, [role]);
      expect(commands.rows, role).toEqual([]);
      const readers = await db.query(`select relname, has_table_privilege($1,oid,'SELECT') as allowed,
          has_table_privilege($1,oid,'INSERT,UPDATE,DELETE') as writable,reloptions from pg_class
        where relnamespace='public'::regnamespace and relname in ('active_tasks','planning_visible_external_comments')`, [role]);
      expect(readers.rows).toHaveLength(2);
      for (const reader of readers.rows) expect(reader).toMatchObject({
        allowed: role === "service_role", writable: false, reloptions: ["security_invoker=true"],
      });
    }
  }));

test("the deployment verifier rejects recreated archives, fields, commands and exposed internal helpers", () =>
  withIsolatedLocalDatabase(async db => {
    const failures: string[] = [];
    await verifyRetiredPlanning(db, failures);
    expect(failures).toEqual([]);
    await db.query("create table public.sprints(id text)");
    await db.query("alter table public.profiles add column weekly_capacity integer");
    await db.query("create function public.has_valid_planning_review_evidence(text) returns boolean language sql as 'select true'");
    await db.query("grant execute on function public.trash_planning_item_tree_transaction(text,text,integer,text,text,text,text,text) to service_role");
    await verifyRetiredPlanning(db, failures);
    for (const name of ["sprints", "weekly_capacity", "has_valid_planning_review_evidence", "trash_planning_item_tree_transaction"]) {
      expect(failures).toContainEqual(expect.stringContaining(name));
    }
  }));

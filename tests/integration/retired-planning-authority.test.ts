import { expect, test } from "vitest";
import { verifyArchivedPlanning } from "../../scripts/lib/database-security/retired-planning.mjs";
import { captureDatabaseError, withIsolatedLocalDatabase } from "./helpers/local-database";

const historicalTables = [
  "sprints", "sprint_commitments", "meetings", "meeting_attendance",
  "founder_sprint_scores", "founder_strike_state", "strike_events", "score_objections",
  "task_reviews", "task_review_github_deliveries",
];

test("archived workflows have no table, column, sequence or inherited RPC access for Data API roles", () =>
  withIsolatedLocalDatabase(async db => {
    const rows = await db.query(`select relation.relname as name, relation.relrowsecurity as rls,
        exists(select 1 from pg_policy policy where policy.polrelid=relation.oid
          and policy.polpermissive and policy.polroles <> array['postgres'::regrole::oid]) as admitting_policy
      from pg_class relation where relation.relnamespace='public'::regnamespace
        and relation.relname=any($1::text[]) order by relation.relname`, [historicalTables]);
    expect(rows.rows).toEqual([...historicalTables].sort().map(name => ({ name, rls: true, admitting_policy: false })));

    for (const role of ["anon", "authenticated", "service_role"]) {
      const grants = await db.query(`select relation.relname from pg_class relation
          where relation.relnamespace='public'::regnamespace and relation.relname=any($1::text[])
          and (has_table_privilege($2,relation.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
            or has_any_column_privilege($2,relation.oid,'SELECT,INSERT,UPDATE,REFERENCES'))`, [historicalTables, role]);
      expect(grants.rows, role).toEqual([]);
      const sequenceGrants = await db.query(`select relation.relname from pg_class relation
          join pg_depend dep on dep.objid=relation.oid and dep.classid='pg_class'::regclass
          join pg_class source on dep.refobjid=source.oid and dep.refclassid='pg_class'::regclass
          where relation.relkind='S' and source.relnamespace='public'::regnamespace
          and source.relname=any($1::text[]) and case when relation.relkind='S' then has_sequence_privilege($2,relation.oid,'SELECT,USAGE,UPDATE') else false end`,
        [historicalTables, role]);
      expect(sequenceGrants.rows, role).toEqual([]);
      const commands = await db.query(`select proc.oid::regprocedure::text as callable
          from pg_proc proc where proc.pronamespace in ('public'::regnamespace,'workspace_private'::regnamespace)
          and has_function_privilege($1,proc.oid,'EXECUTE')
          and (proc.proname ~ '(^|_)(sprint|review|score|attendance)(_|$)'
            or proc.proname in ('withdraw_planning_item_transaction','trash_planning_item_tree_transaction',
              'restore_planning_item_transaction','create_task_transaction','update_task_transaction',
              'replace_task_evidence_links','reparent_planning_item_transaction','update_team_planning_item_transaction',
              'create_planning_item_transaction','update_planning_item_transaction'))`, [role]);
      expect(commands.rows, role).toEqual([]);
      await db.query(`set local role ${role}`);
      for (const command of [
        "select id from public.sprints limit 0",
        "delete from public.meetings where false",
        "insert into public.task_reviews default values",
        "update public.tasks set sprint_id=null where false",
        "update public.active_tasks set estimate_hours=1 where false",
        "update public.profiles set weekly_capacity=42 where false",
        "update public.projects set review_objection_window_hours=24 where false",
        "select public.claim_task_review_github_deliveries(null,null,null,1,1)",
      ]) {
        expect(await captureDatabaseError(db, () => db.query(command)), role + " " + command)
          .toMatchObject({ code: "42501" });
      }
      await db.query("reset role");
    }
  }));

test("the deployment verifier fails closed on even a single re-granted column or stale operation", () =>
  withIsolatedLocalDatabase(async db => {
    const failures: string[] = [];
    await verifyArchivedPlanning(db, failures);
    expect(failures).toEqual([]);
    await db.query("grant select(id) on public.sprints to authenticated");
    await db.query("grant execute on function public.has_valid_planning_review_evidence(text) to service_role");
    await verifyArchivedPlanning(db, failures);
    expect(failures).toContainEqual(expect.stringContaining("sprints"));
    expect(failures).toContainEqual(expect.stringContaining("has_valid_planning_review_evidence"));
  }));

import { addRows } from "./failures.mjs";

const archivedTables = Object.freeze([
  "sprints", "sprint_commitments", "meetings", "meeting_attendance",
  "founder_sprint_scores", "founder_strike_state", "strike_events", "score_objections",
  "task_reviews", "task_review_github_deliveries",
]);

const retiredCommands = Object.freeze([
  "create_browser_planning_item_transaction", "create_planning_item_transaction", "create_task_transaction",
  "create_team_planning_items_transaction", "create_team_planning_items_token",
  "create_team_task_intake_token", "revoke_team_task_intake_token", "authenticate_team_task_intake_token",
  "delete_empty_epic_transaction",
  "mutate_administrator_planning_relationship_transaction", "mutate_planning_relationship_transaction",
  "replace_planning_item_raci_assignments", "replace_task_evidence_links",
  "reparent_planning_item_transaction", "update_planning_item_transaction", "update_team_planning_item_transaction",
  "update_administration_github_project_transaction", "update_founderops_github_project_transaction",
  "update_administrator_planning_item_transaction", "update_browser_planning_item_transaction",
  "trash_planning_item_tree_transaction", "restore_planning_item_transaction", "withdraw_planning_item_transaction",
  "prepare_task_deletion_transaction", "finalize_task_deletion_transaction", "cancel_task_deletion_transaction",
  "begin_github_issue_sync_transaction", "finalize_github_issue_sync_transaction", "finalize_github_issue_sync_transaction_v2",
]);

export async function verifyArchivedPlanning(client, failures) {
  const exposed = await client.query(`select archived.name
    from unnest($1::text[]) as archived(name)
    left join pg_class source on source.oid=to_regclass('public.'||archived.name)
    where source.relkind is distinct from 'r' or not source.relrowsecurity
      or exists(select 1 from pg_policy policy where policy.polrelid=source.oid
        and policy.polpermissive and policy.polroles <> array['postgres'::regrole::oid])
      or exists(select 1 from pg_roles principal where principal.rolname in ('anon','authenticated','service_role')
        and (has_table_privilege(principal.oid,source.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
          or has_any_column_privilege(principal.oid,source.oid,'SELECT,INSERT,UPDATE,REFERENCES')
          or exists(select 1 from pg_depend link join pg_class seq on seq.oid=link.objid and seq.relkind='S'
            where link.classid='pg_class'::regclass and link.refclassid='pg_class'::regclass
              and link.refobjid=source.oid and case when seq.relkind='S' then has_sequence_privilege(principal.oid,seq.oid,'USAGE,SELECT,UPDATE') else false end)))
    order by archived.name`, [archivedTables]);
  addRows(failures, "Archived Planning relation missing or exposed", exposed.rows, ["name"]);

  const routines = await client.query(`select proc.oid::regprocedure::text as signature
    from pg_proc proc
    where proc.pronamespace in ('public'::regnamespace,'workspace_private'::regnamespace)
      and (proc.proname ~ '(^|_)(sprint|review|score|meeting|attendance|strike)(_|$)'
        or proc.proname=any($1::text[]) or proc.proname like '%_without_completed_gu%')
      and exists(select 1 from pg_roles principal where principal.rolname in ('anon','authenticated','service_role')
        and has_function_privilege(principal.oid,proc.oid,'EXECUTE'))`, [retiredCommands]);
  addRows(failures, "Retired Planning commands remain executable", routines.rows, ["signature"]);

  const triggers = await client.query(`select trigger_row.tgname from pg_trigger trigger_row
    join pg_class source on source.oid=trigger_row.tgrelid
    join pg_proc routine on routine.oid=trigger_row.tgfoid
    where source.relnamespace='public'::regnamespace and not trigger_row.tgisinternal
      and trigger_row.tgenabled <> 'D'
      and (source.relname=any($1::text[]) or routine.proname ~ '(^|_)(sprint|review|score|meeting|attendance|strike)(_|$)')`, [archivedTables]);
  addRows(failures, "Retired Planning trigger remains active", triggers.rows, ["tgname"]);

  const writes = await client.query(`select relation.relname as table_name, attribute.attname as field
    from pg_class relation join pg_attribute attribute on attribute.attrelid=relation.oid
    where relation.relnamespace='public'::regnamespace and relation.relname in ('profiles','projects','tasks','active_tasks')
      and attribute.attnum>0 and not attribute.attisdropped
      and attribute.attname ~ '^(sprint_|review_|estimate_hours|definition_of_done|evidence_required|dod_template_version|score_|original_sprint_id|carried_from_|carryover_|self_|start_date|end_date|deadline|weekly_capacity)'
      and exists(select 1 from pg_roles principal where principal.rolname in ('anon','authenticated','service_role')
        and has_column_privilege(principal.oid,relation.oid,attribute.attnum,'INSERT,UPDATE,REFERENCES'))`);
  addRows(failures, "Retired Planning fields remain writable", writes.rows, ["table_name", "field"]);
}

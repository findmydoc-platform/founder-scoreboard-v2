import { addRows } from "./failures.mjs";

const removedTables = Object.freeze([
  "sprints", "sprint_commitments", "meetings", "meeting_attendance",
  "founder_sprint_scores", "founder_strike_state", "strike_events", "score_objections",
  "task_reviews", "task_review_github_deliveries",
]);

const removedCommands = Object.freeze([
  "planning_structure_controls", "planning_structure_selection", "planning_gantt_selection", "planning_table_risks",
  "reparent_planning_item_transaction", "update_planning_task_transaction", "update_administrator_planning_task_transaction",
  "update_browser_planning_task_transaction", "update_team_planning_item_transaction_without_completed_guard",
  "mutate_planning_relationship_transaction_without_completed_guar",
  "mutate_planning_reparent_command_transaction_without_completed_",
  "update_browser_planning_task_transaction_without_completed_guar",
]);

const internalCommands = Object.freeze([
  "create_browser_planning_item_transaction", "create_planning_item_transaction", "create_task_transaction",
  "create_team_planning_items_transaction", "create_team_planning_items_token",
  "create_team_task_intake_token", "revoke_team_task_intake_token", "authenticate_team_task_intake_token",
  "delete_empty_epic_transaction", "update_backlog_order_transaction", "fail_github_issue_sync_transaction",
  "mutate_administrator_planning_relationship_transaction", "mutate_planning_relationship_transaction",
  "replace_planning_item_raci_assignments", "replace_task_evidence_links",
  "update_task_transaction", "update_planning_item_transaction", "update_team_planning_item_transaction",
  "update_administration_github_project_transaction", "update_founderops_github_project_transaction",
  "update_administrator_planning_item_transaction", "update_browser_planning_item_transaction",
  "trash_planning_item_tree_transaction", "restore_planning_item_transaction", "withdraw_planning_item_transaction",
  "prepare_task_deletion_transaction", "finalize_task_deletion_transaction", "cancel_task_deletion_transaction",
  "begin_github_issue_sync_transaction", "finalize_github_issue_sync_transaction", "finalize_github_issue_sync_transaction_v2",
]);

export async function verifyRetiredPlanning(client, failures) {
  const relations = await client.query(`select relname from pg_class where relnamespace = 'public'::regnamespace
    and relname = any($1::text[])`, [[...removedTables, ...removedTables.map(name => name + "_id_seq")]]);
  addRows(failures, "Retired Planning relation still present", relations.rows, ["relname"]);

  const routines = await client.query(`select proc.oid::regprocedure::text as signature
    from pg_proc proc
    where proc.pronamespace in ('public'::regnamespace, 'workspace_private'::regnamespace)
      and (proc.proname ~ '(^|_)(sprint|review|score|meeting|attendance|strike)(_|$)'
        or proc.proname = any($1::text[]))`, [removedCommands]);
  addRows(failures, "Retired Planning routine still present", routines.rows, ["signature"]);

  const exposed = await client.query(`select proc.oid::regprocedure::text as signature
    from pg_proc proc
    where proc.pronamespace in ('public'::regnamespace, 'workspace_private'::regnamespace)
      and (proc.proname = any($1::text[]) or proc.proname like '%_without_completed_gu%')
      and exists(select 1 from pg_roles principal where principal.rolname in ('anon','authenticated','service_role')
        and has_function_privilege(principal.oid,proc.oid,'EXECUTE'))`, [internalCommands]);
  addRows(failures, "Internal Planning command exposed", exposed.rows, ["signature"]);

  const columns = await client.query(`select relation.relname as table_name, attribute.attname as field
    from pg_class relation join pg_attribute attribute on attribute.attrelid=relation.oid
    where relation.relnamespace='public'::regnamespace and relation.relname in ('profiles','projects','tasks','active_tasks')
      and attribute.attnum>0 and not attribute.attisdropped
      and attribute.attname ~ '^(sprint_|review_|estimate_hours|definition_of_done|evidence_required|dod_template_version|score_|original_sprint_id|carried_from_|carryover_|self_|start_date|end_date|deadline|weekly_capacity)'`);
  addRows(failures, "Retired Planning field still present", columns.rows, ["table_name", "field"]);
}

-- Destructive upgrade. Production requires the approved, restore-tested
-- recovery archive for this exact migration and a closed maintenance gate.
do $$
begin
  perform 1 from workspace_private.production_maintenance where singleton and active for update;
  if not found then
    raise exception 'Planning archive cleanup requires active maintenance';
  end if;
  lock table public.tasks, public.task_reviews, public.task_review_github_deliveries,
    public.task_review_comment_imports, public.task_comments in share row exclusive mode;

  -- Never drop the last copy of a Review comment or a delivered GitHub
  -- identity. An unresolved import needs operator reconciliation first.
  if exists (
    select 1 from public.task_reviews review
    left join public.task_review_comment_imports receipt
      on receipt.task_review_id = review.id and receipt.task_id = review.task_id
    left join public.task_comments comment_copy
      on comment_copy.id = receipt.task_comment_id and comment_copy.task_id = review.task_id
    where receipt.task_review_id is null or (
      review.comment ~ '[^[:space:]]' and (
        comment_copy.id is null or comment_copy.comment is distinct from review.comment
        or comment_copy.profile_id is distinct from review.reviewer_profile_id
        or comment_copy.created_at is distinct from review.created_at
        or comment_copy.github_delivery_applicable is distinct from false
      )
    )
  ) or exists (
    select 1 from public.task_review_github_deliveries delivery
    left join public.task_review_comment_imports receipt
      on receipt.task_review_id = delivery.task_review_id and receipt.task_id = delivery.task_id
    where delivery.status = 'delivered' and (
      receipt.task_review_id is null
      or (receipt.github_issue_number, receipt.github_comment_id, receipt.github_comment_url)
        is distinct from (delivery.github_issue_number, delivery.github_comment_id, delivery.github_comment_url)
    )
  ) then
    raise exception 'Incomplete Planning review import';
  end if;
end;
$$;

-- RESTRICT is intentional. An unexpected dependent object aborts the upgrade.
drop view public.planning_visible_external_comments restrict;
drop view public.active_tasks restrict;

alter table public.tasks
  drop column start_date restrict,
  drop column end_date restrict,
  drop column deadline restrict,
  drop column estimate_hours restrict,
  drop column definition_of_done restrict,
  drop column sprint_id restrict,
  drop column review_status restrict,
  drop column score_points restrict,
  drop column score_final restrict,
  drop column score_relevant restrict,
  drop column original_sprint_id restrict,
  drop column carried_from_task_id restrict,
  drop column carried_from_sprint_id restrict,
  drop column carryover_reason restrict,
  drop column carryover_count restrict,
  drop column sprint_outcome restrict,
  drop column self_dod_checked restrict,
  drop column self_evidence_checked restrict,
  drop column self_documented_checked restrict,
  drop column self_blockers_checked restrict,
  drop column evidence_required restrict,
  drop column dod_template_version restrict,
  drop column review_owner_profile_id restrict,
  drop column review_requested_at restrict,
  drop column review_evidence_exception_note restrict,
  drop column review_evidence_exception_confirmed_at restrict;
alter table public.profiles drop column weekly_capacity restrict;
alter table public.projects drop column review_objection_window_hours restrict;

drop table
  public.task_review_github_deliveries,
  public.task_reviews,
  public.score_objections,
  public.strike_events,
  public.founder_strike_state,
  public.founder_sprint_scores,
  public.meeting_attendance,
  public.meetings,
  public.sprint_commitments,
  public.sprints restrict;

-- Include the disabled delivery trigger function, obsolete overloads and
-- the private command helpers whose only callers were retired with them.
drop function public.assign_backlog_tasks_to_sprint_transaction(jsonb, text, text, text, text) restrict;
drop function public.claim_task_review_github_deliveries(text, text, text, integer, integer) restrict;
drop function public.commit_sprint_completion_basis(text, timestamptz, jsonb, text[], jsonb, jsonb, jsonb, jsonb, jsonb, jsonb, text, text, text, uuid, uuid, timestamptz, timestamptz, text) restrict;
drop function public.create_score_objection_transaction(text, text, text, text, text) restrict;
drop function public.create_sprint_plan_transaction(jsonb, jsonb, jsonb, text, text, text) restrict;
drop function public.create_sprint_plan_with_review_window_transaction(text, jsonb, jsonb, jsonb, text, text, text) restrict;
drop function public.decide_planning_review_from_basis(text, timestamptz, text, uuid, uuid, text, timestamptz, text, timestamptz, text, text, text, jsonb, integer, text[], jsonb, text[], jsonb, text, text) restrict;
drop function public.enforce_task_review_evidence_gate() restrict;
drop function public.enqueue_task_review_github_delivery() restrict;
drop function public.finalize_task_review_github_delivery(bigint, text, text, text, integer, bigint, text, text, timestamptz) restrict;
drop function public.has_valid_planning_review_evidence(text) restrict;
drop function public.has_valid_planning_review_evidence(text, text) restrict;
drop function public.lock_sprint_transaction(text, timestamptz, jsonb, text[], jsonb, jsonb, jsonb, jsonb, jsonb, jsonb, text, text, text) restrict;
drop function public.lock_sprint_with_review_window_transaction(text, timestamptz, jsonb, text[], jsonb, jsonb, jsonb, jsonb, jsonb, jsonb, text, text, text) restrict;
drop function public.mutate_planning_relationship_transaction_without_completed_guar(text, text, text, text, bigint, text, timestamptz, text, text, text) restrict;
drop function public.mutate_planning_reparent_command_transaction_without_completed_(text, text, timestamptz, text, timestamptz, text) restrict;
drop function public.mutate_planning_review_command_transaction(text, text, timestamptz, text, text, text, text, jsonb, integer, text, text[], jsonb, jsonb, text, text) restrict;
drop function public.mutate_planning_review_command_transaction_v2(text, text, timestamptz, text, text, text, text, jsonb, integer, text, jsonb, text, text[], jsonb, jsonb, text, text) restrict;
drop function public.mutate_planning_review_command_transaction_v3(text, text, timestamptz, text, text, text, text, jsonb, integer, text, jsonb, text, text[], jsonb, text[], jsonb, text, text) restrict;
drop function public.mutate_planning_review_command_transaction_without_completed_gu(text, text, timestamptz, text, text, text, text, jsonb, integer, text, text[], jsonb, jsonb, text, text) restrict;
drop function public.planning_deliverable_review_basis(text, text, uuid, uuid, text, timestamptz) restrict;
drop function public.planning_gantt_selection(text, uuid, jsonb, timestamptz) restrict;
drop function public.planning_sprint_assessment_publication_context(text) restrict;
drop function public.planning_sprint_assessment_snapshot(text, text, uuid, uuid, text, timestamptz) restrict;
drop function public.planning_sprint_assignment_and_selected_matches(text, uuid, uuid, text, timestamptz, text, jsonb, text, timestamptz, timestamptz, timestamptz) restrict;
drop function public.planning_sprint_completion_publication_context(text) restrict;
drop function public.planning_sprint_completion_snapshot(text, text, uuid, uuid, timestamptz) restrict;
drop function public.planning_sprint_selected_matches(text, uuid, uuid, text, timestamptz, text, jsonb, text, timestamptz) restrict;
drop function public.planning_sprint_task_scope(text, uuid, uuid, text, timestamptz, text, text, jsonb, integer, text, timestamptz) restrict;
drop function public.planning_structure_controls(text) restrict;
drop function public.planning_structure_selection(text, integer, integer, text, timestamptz, timestamptz) restrict;
drop function public.planning_table_risks(text, text[], text, timestamptz, timestamptz) restrict;
drop function public.prepare_planning_review_command(text, text, text) restrict;
drop function public.process_score_objection_transaction(text, bigint, text, text, text, text, integer, integer, integer, text, text, text, text) restrict;
drop function public.process_score_objection_with_basis_transaction(text, bigint, text, text, text, text, integer, integer, integer, text, text, text, text, jsonb, jsonb) restrict;
drop function public.reparent_planning_item_transaction(text, timestamptz, text, text) restrict;
drop function public.resolve_score_objection_transaction(text, bigint, text, text, text, text, integer, integer, integer, text, text, text) restrict;
drop function public.review_task_transaction(text, text, timestamptz, jsonb, text, text, integer, text, jsonb, text, jsonb, jsonb, text, text) restrict;
drop function public.transition_task_review_transaction(text, timestamptz, text, text, text, text, jsonb, jsonb, text, text) restrict;
drop function public.update_administrator_planning_task_transaction(text, timestamptz, jsonb, boolean, text, boolean, text, text[], jsonb) restrict;
drop function public.update_browser_planning_task_transaction(text, timestamptz, jsonb, boolean, text, boolean, text, text[], jsonb, text) restrict;
drop function public.update_browser_planning_task_transaction_without_completed_guar(text, timestamptz, jsonb, boolean, text, boolean, text, text[], jsonb, text) restrict;
drop function public.update_founderops_review_window_transaction(text, integer, integer, text, text, text) restrict;
drop function public.update_planning_task_transaction(text, timestamptz, jsonb, boolean, text, boolean, text, text[], jsonb, text) restrict;
drop function public.update_sprint_schedule_transaction(text, timestamptz, jsonb, text, text, text) restrict;
drop function public.update_team_planning_item_transaction_without_completed_guard(uuid, text, text, text, timestamptz, uuid, text, jsonb, jsonb, jsonb, text, text) restrict;
drop function public.update_team_planning_item_with_review_evidence_transaction_v1(uuid, text, text, text, timestamptz, uuid, text, jsonb, jsonb, jsonb, jsonb, text, text, text) restrict;
drop function workspace_private.advance_external_sprint_completion_revision() restrict;
drop function workspace_private.advance_planning_sprint_support_revision() restrict;
drop function workspace_private.planning_sprint_task_selection(text, uuid, uuid, text, timestamptz, text, text, jsonb, integer, text, timestamptz, boolean) restrict;

create view public.active_tasks with (security_invoker = true) as
select
  id, project_id, title, description, status, priority, owner, assignee, workstream, sort_order,
  evidence_link, issue_number, issue_url, watched, updated_at, github_repo, github_issue_number,
  github_issue_url, github_issue_sync_status, github_issue_last_synced_at, github_issue_sync_error,
  task_type, parent_task_id, problem_statement, intended_outcome, scope_constraints, acceptance_criteria,
  created_by, intake_source, intake_status, intake_decided_by, intake_decided_at, intake_decision_note,
  creation_request_id, creation_request_payload, approval_status, approval_revision, proposed_by,
  proposed_at, decided_by, decided_at, decision_note, trashed_at, trashed_by, trash_reason, trash_cause,
  purge_after, trash_root_type, trash_root_id, trash_revision, target_date, created_at, fixed_date, placement
from public.tasks
where trashed_at is null;
revoke all on table public.active_tasks from public, anon, authenticated, service_role;
grant select on table public.active_tasks to service_role;

-- Discussion, manual sync and Planning context share this server-only view.
-- A GitHub receipt wins over copied markers. Only an unconfirmed receipt can
-- use a marker within the same safe integer range as the webhook parser.
create or replace view public.planning_visible_external_comments with (security_invoker = true) as
select external.id,external.task_id,external.source,external.external_id,external.author_login,
  external.author_avatar_url,external.body,external.html_url,external.created_at,external.imported_at
from public.task_external_comments external
where external.source<>'github' or not exists (
  select 1
  from public.task_review_comment_imports imported
  join public.active_tasks task on task.id=imported.task_id and task.project_id='findmydoc-founder-execution'
  cross join lateral (
    select regexp_match(external.html_url,
      '^https://github[.]com/([^/?#]+/[^/?#]+)/issues/([1-9][0-9]*)#issuecomment-([1-9][0-9]*)$', 'i') as comment_url,
      regexp_match(coalesce(nullif(task.github_issue_url,''),task.issue_url),
        '^https://github[.]com/([^/?#]+/[^/?#]+)/issues/([1-9][0-9]*)/?$', 'i') as issue_url
  ) parts
  where imported.task_id=external.task_id
    and parts.comment_url[3]=external.external_id
    and lower(parts.comment_url[1])=lower(coalesce(nullif(task.github_repo,''),parts.issue_url[1]))
    and parts.comment_url[2]=coalesce(nullif(task.github_issue_number,0)::text,nullif(task.issue_number,''),parts.issue_url[2])
    and (imported.github_issue_number is null or imported.github_issue_number::text=parts.comment_url[2])
    and (nullif(imported.github_comment_url,'') is null
      or lower(regexp_replace(imported.github_comment_url,'^[[:space:]]+|[[:space:]]+$','','g'))=lower(external.html_url))
    and (
      imported.github_comment_id::text=external.external_id
      or (
        imported.github_comment_id is null
        and imported.task_review_id between 1 and 9007199254740991
        and imported.task_review_id::text=ltrim((regexp_match(external.body,'<!--[[:space:]]*fmd-review-id:([0-9]+)[[:space:]]*-->'))[1],'0')
      )
    )
);
revoke all on table public.planning_visible_external_comments from public, anon, authenticated, service_role;
grant select on table public.planning_visible_external_comments to service_role;

-- Only the separate root update records an approval decision.
CREATE OR REPLACE FUNCTION public.trash_planning_item_tree_transaction(p_root_type text, p_root_id text, p_expected_revision integer, p_actor_profile_id text, p_reason text, p_cause text, p_request_ip text DEFAULT NULL::text, p_user_agent text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor_role text;
  v_reason text := nullif(trim(coalesce(p_reason, '')), '');
  v_root public.tasks%rowtype;
  v_updated_root public.tasks%rowtype;
  v_task_ids text[] := array[]::text[];
  v_trash_revision integer;
  v_trashed_at timestamptz := clock_timestamp();
begin
  if p_root_type is distinct from 'initiative'
     or nullif(trim(coalesce(p_root_id, '')), '') is null
     or p_expected_revision is null
     or p_expected_revision < 1
     or p_cause is null or p_cause not in ('withdrawn', 'rejected')
     or v_reason is null
     or char_length(v_reason) > 2000 then
    raise exception using errcode = '22023', message = 'planning trash input is invalid';
  end if;

  v_actor_role := workspace_private.kanban_revision_role(p_actor_profile_id);

  select * into v_root
  from public.tasks
  where id = p_root_id and project_id = 'findmydoc-founder-execution'
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'planning item not found';
  end if;
  if v_root.task_type <> p_root_type then
    raise exception using errcode = '22023', message = 'planning trash root type is invalid';
  end if;
  if v_root.trashed_at is not null then
    raise exception using errcode = 'P0003', message = 'planning item is already trashed';
  end if;
  if v_root.approval_revision <> p_expected_revision then
    raise exception using errcode = 'P0001', message = 'planning approval revision changed';
  end if;
  if p_cause = 'withdrawn' then
    if v_root.approval_status is null or v_root.approval_status not in ('draft', 'proposed') then
      raise exception using errcode = 'P0003', message = 'only draft or proposed planning items may be withdrawn';
    end if;
    if v_actor_role not in ('ceo', 'deputy')
       and coalesce(v_root.proposed_by, '') <> p_actor_profile_id then
      raise exception using errcode = 'P0006', message = 'planning item withdrawal requires proposer or operational lead';
    end if;
  else
    if v_root.approval_status is distinct from 'proposed' then
      raise exception using errcode = 'P0003', message = 'only proposed planning items may be rejected';
    end if;
    if v_actor_role not in ('ceo', 'deputy') then
      raise exception using errcode = 'P0006', message = 'only ceo or deputy may reject planning items';
    end if;
  end if;

  with recursive planning_tree as (
    select task.id
    from public.tasks task
    where task.id = p_root_id
    union all
    select child.id
    from public.tasks child
    join planning_tree parent on child.parent_task_id = parent.id
    where child.trashed_at is null
  )
  select coalesce(array_agg(id order by id), array[]::text[])
  into v_task_ids
  from planning_tree;

  perform id
  from public.tasks
  where id = any(v_task_ids)
  order by id
  for update;

  if exists(select 1 from public.tasks where id = any(v_task_ids)
             and (project_id is distinct from v_root.project_id or trashed_at is not null)) then
     raise exception using errcode = 'P0003', message = 'planning descendants changed';
   end if;
   v_trash_revision := v_root.trash_revision + 1;
  perform set_config('founderops.trash_lifecycle_write', 'on', true);

  update public.tasks
  set trashed_at = v_trashed_at,
      trashed_by = p_actor_profile_id,
      trash_reason = v_reason,
      trash_cause = p_cause,
      purge_after = v_trashed_at + interval '90 days',
      trash_root_type = p_root_type,
      trash_root_id = p_root_id,
      trash_revision = v_trash_revision,
      updated_at = clock_timestamp()
  where id = any(v_task_ids)
    and trashed_at is null
    and id <> p_root_id;

  update public.tasks
  set approval_status = case when p_cause = 'rejected' then 'rejected' else approval_status end,
      approval_revision = case when p_cause = 'rejected' then approval_revision + 1 else approval_revision end,
      decided_by = case when p_cause = 'rejected' then p_actor_profile_id else decided_by end,
      decided_at = case when p_cause = 'rejected' then v_trashed_at else decided_at end,
      decision_note = case when p_cause = 'rejected' then v_reason else decision_note end,

      trashed_at = v_trashed_at,
      trashed_by = p_actor_profile_id,
      trash_reason = v_reason,
      trash_cause = p_cause,
      purge_after = v_trashed_at + interval '90 days',
      trash_root_type = p_root_type,
      trash_root_id = p_root_id,
      trash_revision = v_trash_revision,
      updated_at = clock_timestamp()
  where id = p_root_id
  returning * into v_updated_root;

  insert into public.planning_github_lifecycle_outbox (
    root_type, root_id, root_trash_revision, task_id, github_repo,
    github_issue_number, action, source_type, source_revision, reason,
    status, status_reason, last_error
  )
  select
    p_root_type,
    p_root_id,
    v_trash_revision,
    task.id,
    issue_reference.normalized_repo,
    issue_reference.normalized_issue_number,
    'close_not_planned',
    p_cause,
    v_trash_revision,
    v_reason,
    case when issue_reference.reference_status = 'invalid' then 'failed' else 'pending' end,
    case when issue_reference.reference_status = 'invalid' then 'invalid_issue_reference' end,
    case when issue_reference.reference_status = 'invalid' then issue_reference.error_message end
  from public.tasks task
  cross join lateral public.normalize_planning_github_issue_reference(
    task.task_type,
    task.github_repo,
    task.github_issue_number,
    task.issue_number,
    task.github_issue_url,
    task.issue_url
  ) issue_reference
  where task.id = any(v_task_ids)
    and task.task_type in ('deliverable', 'sub_issue')
  on conflict (root_type, root_id, root_trash_revision, task_id, action) do nothing;

  perform set_config('founderops.trash_lifecycle_write', 'off', true);
  insert into public.task_activity (task_id, message)
  values (
    p_root_id,
    case p_cause
      when 'rejected' then 'Initiative abgelehnt und in den Papierkorb verschoben'
      else 'Initiative zurückgezogen'
    end || ' · Begründung: ' || v_reason
  );
  insert into public.audit_log (
    actor_profile_id, action, entity_type, entity_id, before_data, after_data, request_ip, user_agent
  ) values (
    p_actor_profile_id,
    case when p_cause = 'rejected' then 'planning_item.rejected' else 'planning_item.withdrawn' end,
    'task',
    p_root_id,
    jsonb_build_object('approvalStatus', v_root.approval_status, 'approvalRevision', v_root.approval_revision),
    jsonb_build_object('trashRevision', v_trash_revision, 'affectedTaskIds', to_jsonb(v_task_ids)),
    p_request_ip,
    p_user_agent
  );

  return jsonb_build_object(
    'rootType', p_root_type,
    'rootId', p_root_id,
    'affectedTaskIds', to_jsonb(v_task_ids),
    'trashRevision', v_trash_revision,
    'item', workspace_private.planning_write_item(v_updated_root),
    'eventIds', '[]'::jsonb
  );
end;
$function$;

-- The profile no longer carries an archived capacity field.
CREATE OR REPLACE FUNCTION public.update_profile_settings_transaction(p_profile_id text, p_profile_patch jsonb DEFAULT '{}'::jsonb, p_ui_preferences jsonb DEFAULT NULL::jsonb, p_notification_events jsonb DEFAULT '{}'::jsonb, p_request_ip text DEFAULT NULL::text, p_user_agent text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_patch jsonb := coalesce(p_profile_patch, '{}'::jsonb);
  v_filters jsonb;
  v_expanded_ids jsonb;
  v_before jsonb;
  v_profile jsonb;
  v_ui_preference jsonb := null;
  v_preferences jsonb;
  v_expected jsonb := v_patch -> '_expected';
  v_ui_before jsonb;
  v_event_before jsonb;
  v_event record;
  v_count integer;
begin
  if jsonb_typeof(v_patch) <> 'object' then
    raise exception using errcode = '22023', message = 'profile patch must be a JSON object';
  end if;

  v_patch := v_patch - '_expected';
  if exists (select 1 from jsonb_object_keys(v_patch) key
    where key not in ('focus','profile_color','profile_color_duplicate_mode','notifications_enabled')) then
    raise exception using errcode = '22023', message = 'unsupported profile field';
  end if;
  if p_ui_preferences is not null and v_expected is null then
    raise exception using errcode = '22023', message = 'UI editing basis required';
  end if;
  if v_expected is not null and (
    jsonb_typeof(v_expected) <> 'object'
    or exists (select 1 from jsonb_object_keys(v_expected) key where key not in ('profile', 'ui', 'events'))
    or jsonb_typeof(v_expected -> 'profile') is distinct from 'object'
    or jsonb_typeof(coalesce(v_expected -> 'events', '{}'::jsonb)) <> 'object'
    or exists (select 1 from jsonb_object_keys(v_expected -> 'profile') key where key not in ('focus', 'profile_color', 'notifications_enabled') or not v_patch ? key)
    or exists (select 1 from jsonb_object_keys(v_patch - 'profile_color_duplicate_mode') key where not (v_expected -> 'profile') ? key)
    or exists (select 1 from jsonb_object_keys(coalesce(v_expected -> 'events', '{}'::jsonb)) key where not coalesce(p_notification_events, '{}'::jsonb) ? key)
    or exists (select 1 from jsonb_object_keys(coalesce(p_notification_events, '{}'::jsonb)) key where not coalesce(v_expected -> 'events', '{}'::jsonb) ? key)
  ) then
    raise exception using errcode = '22023', message = 'invalid profile editing basis';
  end if;

  lock table public.profiles in row exclusive mode;

  select to_jsonb(profile)
  into v_before
  from public.profiles as profile
  where profile.id = p_profile_id
  for update;

  if v_before is null then
    raise exception using errcode = 'P0002', message = 'profile not found';
  end if;

  if v_expected is not null then
    if exists (select 1 from jsonb_each(v_expected -> 'profile') field where v_before -> field.key is distinct from field.value) then
      raise exception using errcode = 'P0004', message = 'profile editing basis changed';
    end if;
    if p_ui_preferences is not null then
      if not v_expected ? 'ui' or (v_expected -> 'ui' <> 'null'::jsonb and (
        jsonb_typeof(v_expected -> 'ui') <> 'object'
        or (select count(*) from jsonb_object_keys(v_expected -> 'ui')) <> 4
        or not (v_expected -> 'ui') ?& array['default_workspace', 'default_task_view', 'planning_filters', 'expanded_item_ids']
      )) then
        raise exception using errcode = '22023', message = 'invalid UI editing basis';
      end if;
      select jsonb_build_object('default_workspace', preference.default_workspace, 'default_task_view', preference.default_task_view,
        'planning_filters', preference.planning_filters, 'expanded_item_ids', to_jsonb(preference.expanded_item_ids))
      into v_ui_before from public.profile_ui_preferences preference where preference.profile_id = p_profile_id for update;
      if coalesce(v_ui_before, 'null'::jsonb) is distinct from v_expected -> 'ui' then
        raise exception using errcode = 'P0004', message = 'UI editing basis changed';
      end if;
    elsif v_expected ? 'ui' then
      raise exception using errcode = '22023', message = 'unexpected UI editing basis';
    end if;
    for v_event in select key, value from jsonb_each(coalesce(v_expected -> 'events', '{}'::jsonb)) order by key loop
      if jsonb_typeof(v_event.value) not in ('boolean', 'null') then
        raise exception using errcode = '22023', message = 'invalid notification editing basis';
      end if;
      select to_jsonb(preference.enabled) into v_event_before from public.notification_preferences preference
        where preference.profile_id = p_profile_id and preference.channel = 'google_chat' and preference.event_type = v_event.key for update;
      if coalesce(v_event_before, 'null'::jsonb) is distinct from v_event.value then
        raise exception using errcode = 'P0004', message = 'notification editing basis changed';
      end if;
    end loop;
  end if;

  if v_patch ? 'profile_color' then
    if not v_patch ? 'profile_color_duplicate_mode'
       or jsonb_typeof(v_patch -> 'profile_color_duplicate_mode') <> 'boolean' then
      raise exception using errcode = '22023', message = 'profile color duplicate mode is required';
    end if;
    perform public.apply_profile_color_change(
      p_profile_id,
      v_patch ->> 'profile_color',
      (v_patch ->> 'profile_color_duplicate_mode')::boolean
    );
  elsif v_patch ? 'profile_color_duplicate_mode' then
    raise exception using errcode = '22023', message = 'profile color duplicate mode requires a color change';
  end if;

  update public.profiles as profile
  set focus = case when v_patch ? 'focus' then nullif(v_patch ->> 'focus', '') else profile.focus end,
      notifications_enabled = case when v_patch ? 'notifications_enabled' then (v_patch ->> 'notifications_enabled')::boolean else profile.notifications_enabled end
  where profile.id = p_profile_id
  returning to_jsonb(profile) into v_profile;

  if p_ui_preferences is not null then
    if jsonb_typeof(p_ui_preferences) <> 'object'
      or p_ui_preferences - array['default_workspace','default_task_view','planning_filters','expanded_item_ids'] <> '{}'::jsonb then
      raise exception using errcode = '22023', message = 'UI preferences must be a JSON object';
    end if;

    v_filters := coalesce(p_ui_preferences -> 'planning_filters', '{}'::jsonb);
    -- Only the new values are canonical. Compare historical JSON verbatim above.
    if p_ui_preferences->>'default_workspace' not in ('planning','backlog','events','tools','team','notifications','profile')
      or p_ui_preferences->>'default_task_view' is distinct from 'board'
      or jsonb_typeof(v_filters) is distinct from 'object'
      or (v_filters - array['query','assignee','status','priority','initiativeId','quick',
        'workstream','risk','targetFrom','targetTo']) <> '{}'::jsonb
      or v_filters->>'status' not in ('Alle','Offen','In Arbeit','Blockiert','Erledigt')
      or (v_filters ? 'quick' and jsonb_typeof(v_filters -> 'quick') <> 'array')
      or not (v_filters -> 'quick' <@ '["mine","open","critical","blocked","high"]'::jsonb)
    then
      raise exception using errcode = '22023', message = 'Unsupported Planning preference';
    end if;

    v_expanded_ids := coalesce(p_ui_preferences -> 'expanded_item_ids', '[]'::jsonb);
    if jsonb_typeof(v_expanded_ids) <> 'array' or
      v_expanded_ids is distinct from coalesce(v_expected #> '{ui,expanded_item_ids}', '[]'::jsonb) then
      raise exception using errcode = '22023', message = 'Expanded Planning item IDs must be an array';
    end if;

    insert into public.profile_ui_preferences as preference (
      profile_id,
      default_workspace,
      default_task_view,
      planning_filters,
      expanded_item_ids,
      updated_at
    )
    values (
      p_profile_id,
      p_ui_preferences ->> 'default_workspace',
      p_ui_preferences ->> 'default_task_view',
      v_filters,
      '{}'::text[],
      now()
    )
    on conflict (profile_id) do update
      set default_workspace = excluded.default_workspace,
          default_task_view = excluded.default_task_view,
          planning_filters = excluded.planning_filters,
          updated_at = excluded.updated_at
      where v_expected is null or (
        v_expected -> 'ui' <> 'null'::jsonb
        and jsonb_build_object('default_workspace', preference.default_workspace, 'default_task_view', preference.default_task_view,
          'planning_filters', preference.planning_filters, 'expanded_item_ids', to_jsonb(preference.expanded_item_ids)) = v_expected -> 'ui'
      )
    returning jsonb_build_object(
      'profile_id', preference.profile_id,
      'default_workspace', preference.default_workspace,
      'default_task_view', preference.default_task_view,
      'planning_filters', preference.planning_filters,
      'expanded_item_ids', to_jsonb(preference.expanded_item_ids),
      'created_at', preference.created_at,
      'updated_at', preference.updated_at
    ) into v_ui_preference;
    if v_ui_preference is null then
      raise exception using errcode = 'P0004', message = 'UI editing basis changed';
    end if;
  end if;

  if v_expected is null then
    v_preferences := public.upsert_profile_notification_preferences(p_profile_id, p_notification_events);
  else
    if jsonb_typeof(coalesce(p_notification_events, '{}'::jsonb)) <> 'object' or exists (
      select 1 from jsonb_each(coalesce(p_notification_events, '{}'::jsonb)) event where jsonb_typeof(event.value) <> 'boolean'
    ) then
      raise exception using errcode = '22023', message = 'notification event values must be boolean';
    end if;
    insert into public.notification_preferences as preference (profile_id, channel, event_type, enabled, updated_at)
      select p_profile_id, 'google_chat', event.key, (event.value #>> '{}')::boolean, now()
      from jsonb_each(coalesce(p_notification_events, '{}'::jsonb)) event
      on conflict (profile_id, channel, event_type) do update set enabled = excluded.enabled, updated_at = excluded.updated_at
      where v_expected -> 'events' -> preference.event_type <> 'null'::jsonb
        and to_jsonb(preference.enabled) = v_expected -> 'events' -> preference.event_type;
    get diagnostics v_count = row_count;
    if v_count <> (select count(*) from jsonb_each(coalesce(p_notification_events, '{}'::jsonb))) then
      raise exception using errcode = 'P0004', message = 'notification editing basis changed';
    end if;
    select coalesce(jsonb_agg(to_jsonb(preference) order by preference.event_type), '[]'::jsonb) into v_preferences
      from public.notification_preferences preference where preference.profile_id = p_profile_id and preference.channel = 'google_chat'
      and preference.event_type in (select key from jsonb_each(coalesce(p_notification_events, '{}'::jsonb)));
  end if;

  insert into public.audit_log (
    actor_profile_id,
    action,
    entity_type,
    entity_id,
    before_data,
    after_data,
    request_ip,
    user_agent
  )
  values (
    p_profile_id,
    'profile.self_service.update',
    'profile',
    p_profile_id,
    v_before,
    jsonb_build_object(
      'profile', v_profile,
      'ui_preference', v_ui_preference,
      'notification_events', coalesce(p_notification_events, '{}'::jsonb)
    ),
    p_request_ip,
    p_user_agent
  );

  return jsonb_build_object(
    'profile', v_profile,
    'ui_preference', v_ui_preference,
    'notification_preferences', v_preferences
  );
end;
$function$;

-- Enqueue the projection without materializing an unused outbox row.
CREATE OR REPLACE FUNCTION public.create_team_planning_items_with_projection_transaction(p_token_id uuid, p_profile_id text, p_idempotency_key uuid, p_request_hash text, p_items jsonb, p_projection_commands jsonb DEFAULT '[]'::jsonb, p_request_ip text DEFAULT NULL::text, p_user_agent text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_result jsonb;
  v_items jsonb;
  v_command jsonb;
  v_operation_id text := 'team-create:' || p_token_id::text || ':' || p_idempotency_key::text;
  v_index integer;
begin
  if jsonb_typeof(coalesce(p_projection_commands, '[]'::jsonb)) <> 'array'
     or jsonb_array_length(coalesce(p_projection_commands, '[]'::jsonb)) not in (0, jsonb_array_length(p_items)) then
    raise exception using errcode = '22023', message = 'planning github projection commands are invalid';
  end if;
  v_result := public.create_team_planning_items_transaction(
    p_token_id, p_profile_id, p_idempotency_key, p_request_hash, p_items,
    p_request_ip, p_user_agent
  );
  v_items := v_result->'items';
  if not coalesce((v_result->>'replayed')::boolean, false) then
    for v_command, v_index in
      select value, ordinality::integer - 1
      from jsonb_array_elements(coalesce(p_projection_commands, '[]'::jsonb)) with ordinality
    loop
      if jsonb_typeof(v_command) = 'object' then
        perform public.enqueue_planning_github_projection_request(
          v_operation_id,
          v_items->v_index->'item'->>'id',
          p_profile_id,
          coalesce((v_command->>'createIfMissing')::boolean, false),
          'team_create', p_token_id, p_idempotency_key, v_index
        );
        v_items := jsonb_set(v_items, array[v_index::text, 'githubSync'],
          jsonb_build_object('status', 'accepted'), true);
      end if;
    end loop;
    update public.team_task_intake_batches
    set response_tasks = v_items
    where token_id = p_token_id and idempotency_key = p_idempotency_key;
    v_result := jsonb_set(v_result, '{items}', v_items, true);
  end if;
  return v_result || jsonb_build_object('projectionOperationId', v_operation_id);
end;
$function$;

-- Keep the shared parent lock and eligibility check.
CREATE OR REPLACE FUNCTION public.enqueue_planning_github_projection_request(p_planning_operation_id text, p_task_id text, p_actor_profile_id text, p_create_if_missing boolean, p_receipt_kind text DEFAULT NULL::text, p_receipt_token_id uuid DEFAULT NULL::uuid, p_receipt_idempotency_key uuid DEFAULT NULL::uuid, p_receipt_item_index integer DEFAULT NULL::integer)
 RETURNS planning_github_projection_outbox
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_task public.tasks%rowtype;
  v_request public.planning_github_projection_outbox%rowtype;
begin
  if nullif(trim(coalesce(p_planning_operation_id, '')), '') is null
     or nullif(trim(coalesce(p_task_id, '')), '') is null
     or nullif(trim(coalesce(p_actor_profile_id, '')), '') is null
     or p_create_if_missing is null then
    raise exception using errcode = '22023', message = 'planning github projection input is invalid';
  end if;

  select * into v_task from public.tasks
  where id = p_task_id and project_id = 'findmydoc-founder-execution' and trashed_at is null
  for share;
  if not found then
    raise exception using errcode = 'P0002', message = 'planning github projection task was not found';
  end if;
  if v_task.task_type not in ('deliverable', 'sub_issue') then
    raise exception using errcode = 'P0014', message = 'planning github projection target is not eligible';
  end if;
  if v_task.task_type = 'sub_issue' then
    perform 1 from public.tasks
    where id = v_task.parent_task_id and project_id = v_task.project_id and task_type = 'deliverable' and trashed_at is null
    for share;
    if not found then
      raise exception using errcode = 'P0014', message = 'planning github projection requires an active Deliverable parent';
    end if;
  end if;
  if not p_create_if_missing
     and v_task.github_issue_number is null
     and coalesce(trim(v_task.issue_number), '') !~ '^[1-9][0-9]*$' then
    raise exception using errcode = 'P0015', message = 'planning github projection requires an existing issue';
  end if;

  insert into public.planning_github_projection_outbox (
    planning_operation_id, task_id, actor_profile_id, source_revision_token,
    create_if_missing, receipt_kind, receipt_token_id, receipt_idempotency_key,
    receipt_item_index
  ) values (
    p_planning_operation_id, p_task_id, p_actor_profile_id, v_task.updated_at::text,
    p_create_if_missing, p_receipt_kind, p_receipt_token_id,
    p_receipt_idempotency_key, p_receipt_item_index
  )
  on conflict (planning_operation_id, task_id) do nothing
  returning * into v_request;

  if v_request.id is null then
    select * into v_request from public.planning_github_projection_outbox
    where planning_operation_id = p_planning_operation_id and task_id = p_task_id;
    if v_request.actor_profile_id is distinct from p_actor_profile_id
       or v_request.create_if_missing is distinct from p_create_if_missing then
      raise exception using errcode = 'P0003', message = 'planning github projection idempotency conflict';
    end if;
  end if;
  return v_request;
end;
$function$;

-- Count projections without building a second ordered array.
CREATE OR REPLACE FUNCTION public.purge_expired_planning_trash_batch(p_limit integer DEFAULT 25, p_dry_run boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_limit integer := greatest(1, least(coalesce(p_limit, 25), 25));
  v_scan_limit integer := least(greatest(1, coalesce(p_limit, 25)) * 4, 100);
  v_candidate record;
  v_root public.tasks%rowtype;
  v_item_ids text[];
  v_item_count integer;
  v_projection_count integer;
  v_completed_count integer;
  v_resolved_count integer;
  v_purged_roots integer := 0;
  v_purged_tasks integer := 0;
  v_resolved_notifications integer := 0;
  v_eligible_roots integer := 0;
  v_eligible_tasks integer := 0;
  v_blocked_expired_roots integer := 0;
  v_locked_roots integer := 0;
  v_has_more boolean := false;
begin
  if not pg_try_advisory_xact_lock(hashtextextended('planning-trash-purge', 0)) then
    return jsonb_build_object('busy', true, 'dryRun', coalesce(p_dry_run, false),
      'eligibleRoots', 0, 'eligibleTasks', 0, 'purgedRoots', 0, 'purgedTasks', 0,
      'resolvedNotifications', 0, 'blockedExpiredRoots', 0, 'hasMore', true);
  end if;
  perform set_config('founderops.trash_lifecycle_write', 'on', true);

  for v_candidate in
    select item.task_type as root_type, item.id as root_id, item.trash_revision, item.purge_after
    from public.tasks item
    where item.task_type in ('initiative', 'deliverable')
      and item.trashed_at is not null
      and item.trash_root_type = item.task_type
      and item.trash_root_id = item.id
      and item.purge_after <= now()
    order by item.purge_after, item.task_type, item.id
    limit v_scan_limit
  loop
    exit when v_locked_roots >= v_limit;
    if not public.planning_trash_root_is_purge_eligible(
      v_candidate.root_type, v_candidate.root_id, v_candidate.trash_revision
    ) then continue; end if;

    select * into v_root from public.tasks
    where id = v_candidate.root_id and task_type = v_candidate.root_type
      and trashed_at is not null and trash_root_type = v_candidate.root_type
      and trash_root_id = v_candidate.root_id and trash_revision = v_candidate.trash_revision
      and purge_after <= now()
    for update skip locked;
    if v_root.id is null then continue; end if;
    v_locked_roots := v_locked_roots + 1;

    select coalesce(array_agg(item.id order by item.id), '{}'::text[]), count(*)::integer,
      count(*) filter (where item.task_type in ('deliverable', 'sub_issue'))::integer
    into v_item_ids, v_item_count, v_projection_count
    from public.tasks item
    where item.trashed_at is not null and item.trash_root_type = v_candidate.root_type
      and item.trash_root_id = v_candidate.root_id and item.trash_revision = v_candidate.trash_revision;
    perform id from public.tasks where id = any(v_item_ids) order by id for update;
    if not public.planning_trash_root_is_purge_eligible(
      v_candidate.root_type, v_candidate.root_id, v_candidate.trash_revision
    ) then continue; end if;

    select count(*) filter (
      where lifecycle.status = 'completed'
        and ((lifecycle.github_issue_number is null and lifecycle.status_reason = 'issue_missing')
          or (lifecycle.github_issue_number is not null and lifecycle.status_reason = 'delivered'))
    )::integer
    into v_completed_count
    from public.planning_github_lifecycle_outbox lifecycle
    where lifecycle.root_type = v_candidate.root_type and lifecycle.root_id = v_candidate.root_id
      and lifecycle.root_trash_revision = v_candidate.trash_revision
      and lifecycle.action = 'close_not_planned';
    if v_completed_count <> v_projection_count then continue; end if;

    if coalesce(p_dry_run, false) then
      v_eligible_roots := v_eligible_roots + 1;
      v_eligible_tasks := v_eligible_tasks + v_item_count;
      continue;
    end if;

    update public.notification_events notification
    set status = 'resolved', resolved_at = coalesce(notification.resolved_at, now()),
        resolution_reason = coalesce(notification.resolution_reason, 'source_purged')
    where notification.status in ('pending', 'sent', 'failed')
      and ((notification.entity_type = 'initiative' and notification.entity_id = v_candidate.root_id)
        or (notification.entity_type = 'task' and notification.entity_id = any(v_item_ids)));
    get diagnostics v_resolved_count = row_count;
    v_resolved_notifications := v_resolved_notifications + v_resolved_count;

    if v_candidate.root_type = 'initiative' then
      update public.profile_ui_preferences preference
      set expanded_item_ids = array_remove(preference.expanded_item_ids, v_candidate.root_id),
          planning_filters = case
            when preference.planning_filters->>'initiativeId' = v_candidate.root_id
              then jsonb_set(preference.planning_filters, '{initiativeId}', '"Alle"'::jsonb, true)
            else preference.planning_filters
          end,
          updated_at = now()
      where v_candidate.root_id = any(preference.expanded_item_ids)
         or preference.planning_filters->>'initiativeId' = v_candidate.root_id;
    end if;

    insert into public.audit_log (action, entity_type, entity_id, before_data, after_data)
    values ('planning_trash.purge', v_candidate.root_type, v_candidate.root_id,
      jsonb_build_object('trashCause', v_root.trash_cause, 'trashedAt', v_root.trashed_at,
        'purgeAfter', v_root.purge_after, 'trashRevision', v_candidate.trash_revision),
      jsonb_build_object('purgedAt', now(), 'taskCount', v_item_count,
        'completedGitHubLifecycleJobs', v_completed_count, 'resolvedNotifications', v_resolved_count));

    delete from public.planning_github_lifecycle_outbox lifecycle
    where lifecycle.root_type = v_candidate.root_type and lifecycle.root_id = v_candidate.root_id
      and lifecycle.root_trash_revision = v_candidate.trash_revision;
    delete from public.tasks item
    where item.id = any(v_item_ids) and item.trashed_at is not null
      and item.trash_root_type = v_candidate.root_type and item.trash_root_id = v_candidate.root_id
      and item.trash_revision = v_candidate.trash_revision;
    v_purged_roots := v_purged_roots + 1;
    v_purged_tasks := v_purged_tasks + v_item_count;
  end loop;

  select exists (
    select 1 from public.tasks item
    where item.task_type in ('initiative', 'deliverable') and item.trashed_at is not null
      and item.trash_root_type = item.task_type and item.trash_root_id = item.id and item.purge_after <= now()
  ) into v_has_more;
  select count(*)::integer into v_blocked_expired_roots
  from (
    select item.task_type, item.id, item.trash_revision
    from public.tasks item
    where item.task_type in ('initiative', 'deliverable') and item.trashed_at is not null
      and item.trash_root_type = item.task_type and item.trash_root_id = item.id and item.purge_after <= now()
    order by item.purge_after, item.task_type, item.id limit v_scan_limit
  ) candidate
  where not public.planning_trash_root_is_purge_eligible(candidate.task_type, candidate.id, candidate.trash_revision);
  perform set_config('founderops.trash_lifecycle_write', 'off', true);
  return jsonb_build_object('busy', false, 'dryRun', coalesce(p_dry_run, false),
    'eligibleRoots', v_eligible_roots, 'eligibleTasks', v_eligible_tasks,
    'purgedRoots', v_purged_roots, 'purgedTasks', v_purged_tasks,
    'resolvedNotifications', v_resolved_notifications,
    'blockedExpiredRoots', v_blocked_expired_roots, 'hasMore', v_has_more);
exception when others then
  perform set_config('founderops.trash_lifecycle_write', 'off', true);
  raise;
end;
$function$;

-- Withdraw and rejection belong to Initiatives. Restore still accepts archived
 -- Deliverable roots, but never opens a new approval cycle for their descendants.
 -- Keep physical records and historical assignments unchanged during cutover.
 create or replace function workspace_private.planning_write_item(item public.tasks)
 returns jsonb language sql stable strict set search_path = ''
 as $$
   select to_jsonb(current_item)
     || case when item.task_type = 'initiative' then jsonb_build_object(
       'approval_status',item.approval_status,'approval_revision',item.approval_revision,
       'proposed_by',item.proposed_by,'proposed_at',item.proposed_at,'decided_by',item.decided_by,
       'decided_at',item.decided_at,'decision_note',item.decision_note) else '{}'::jsonb end
   from (select item.id,item.project_id,item.title,item.description,item.status,item.priority,item.owner,item.assignee,
     item.created_by,item.sort_order,item.task_type,item.parent_task_id,item.placement,item.workstream,item.target_date,
     item.fixed_date,item.problem_statement,item.intended_outcome,item.scope_constraints,item.acceptance_criteria,
     item.evidence_link,item.issue_number,item.issue_url,item.watched,item.github_repo,item.github_issue_number,
     item.github_issue_url,item.github_issue_sync_status,item.github_issue_last_synced_at,item.github_issue_sync_error,
     item.trashed_at,item.trashed_by,item.trash_reason,item.trash_cause,item.purge_after,item.trash_root_type,
     item.trash_root_id,item.trash_revision,item.created_at,item.updated_at) current_item;
 $$;
 revoke all on function workspace_private.planning_write_item(public.tasks) from public, anon, authenticated, service_role;

-- The old CHECK still accepts its storage default. No installed writer sets
 -- this field, and operator-owned history keeps its existing value.
 alter table public.tasks alter column score_relevant set default false;
CREATE OR REPLACE FUNCTION "public"."normalize_task_approval_state"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    set search_path = ''
as $$
declare
  v_actor_profile_id text := nullif(current_setting('app.actor_profile_id', true), '');
  v_backfill boolean := coalesce(current_setting('app.planning_hierarchy_backfill', true), 'false') = 'true';
  v_parent public.tasks%rowtype;
begin
  if new.task_type = 'epic' then
    if new.parent_task_id is not null then
      raise exception using errcode = '23514', message = 'epic cannot have a parent';
    end if;
    new.priority := null;
    new.approval_status := null;
    new.github_repo := null;
    new.github_issue_number := null;
    new.github_issue_url := null;
    new.github_issue_sync_status := 'not_applicable';
    new.github_issue_last_synced_at := null;
    new.github_issue_sync_error := null;
    return new;
  end if;

  if new.task_type = 'initiative' then
    if new.parent_task_id is not null then
      select * into v_parent from public.tasks where id = new.parent_task_id;
      if not found or v_parent.task_type <> 'epic' then
        raise exception using errcode = '23514', message = 'initiative parent must be an epic';
      end if;
      if new.trashed_at is null and v_parent.trashed_at is not null then
        raise exception using errcode = '23514', message = 'active initiative parent cannot be trashed';
      end if;
    end if;
    new.approval_status := coalesce(new.approval_status, 'proposed');
    new.github_repo := null;
    new.github_issue_number := null;
    new.github_issue_url := null;
    new.github_issue_sync_status := 'not_applicable';
    new.github_issue_last_synced_at := null;
    new.github_issue_sync_error := null;
    if tg_op = 'UPDATE' and old.task_type = 'initiative' and not v_backfill
       and new.parent_task_id is distinct from old.parent_task_id
       and old.approval_status = 'approved' then
      new.approval_status := 'proposed';
      new.approval_revision := old.approval_revision + 1;
      new.proposed_by := v_actor_profile_id;
      new.proposed_at := now();
      new.decided_by := null;
      new.decided_at := null;
      new.decision_note := null;
    end if;
    return new;
  end if;

  if new.task_type = 'sub_issue' then
    if new.parent_task_id is null then
      raise exception using errcode = '23514', message = 'sub-issue requires a parent deliverable';
    end if;
    select * into v_parent from public.tasks where id = new.parent_task_id;
    if not found or v_parent.task_type <> 'deliverable' then
      raise exception using errcode = '23514', message = 'sub-issue parent must be a deliverable';
    end if;
    if new.trashed_at is null and v_parent.trashed_at is not null then
      raise exception using errcode = '23514', message = 'active sub-issue parent cannot be trashed';
    end if;
    new.approval_status := null;
    return new;
  end if;

  if new.task_type <> 'deliverable' then
    raise exception using errcode = '23514', message = 'unsupported task type';
  end if;
  if new.parent_task_id is not null then
    select * into v_parent from public.tasks where id = new.parent_task_id;
    if not found or v_parent.task_type <> 'initiative' then
      raise exception using errcode = '23514', message = 'deliverable parent must be an initiative';
    end if;
    if new.trashed_at is null and v_parent.trashed_at is not null then
      raise exception using errcode = '23514', message = 'active deliverable parent cannot be trashed';
    end if;
  end if;
  new.github_repo := 'findmydoc-platform/management';
  return new;
end;
$$;

CREATE OR REPLACE FUNCTION "public"."trash_planning_item_tree_transaction"("p_root_type" "text", "p_root_id" "text", "p_expected_revision" integer, "p_actor_profile_id" "text", "p_reason" "text", "p_cause" "text", "p_request_ip" "text" DEFAULT NULL::"text", "p_user_agent" "text" DEFAULT NULL::"text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    set search_path = ''
as $$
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
  set approval_status = case
        when id = p_root_id and p_cause = 'rejected' then 'rejected'
        else approval_status
      end,
      approval_revision = case
        when id = p_root_id and p_cause = 'rejected' then approval_revision + 1
        else approval_revision
      end,
      decided_by = case when id = p_root_id and p_cause = 'rejected' then p_actor_profile_id else decided_by end,
      decided_at = case when id = p_root_id and p_cause = 'rejected' then v_trashed_at else decided_at end,
      decision_note = case when id = p_root_id and p_cause = 'rejected' then v_reason else decision_note end,







      trashed_at = v_trashed_at,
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
$$;

CREATE OR REPLACE FUNCTION "public"."restore_planning_item_transaction"("p_root_type" "text", "p_root_id" "text", "p_expected_trash_revision" integer, "p_actor_profile_id" "text", "p_request_ip" "text" DEFAULT NULL::"text", "p_user_agent" "text" DEFAULT NULL::"text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    set search_path = ''
as $$
declare
  v_actor_role text;
  v_root public.tasks%rowtype;
  v_parent public.tasks%rowtype;
  v_updated_root public.tasks%rowtype;
  v_task_ids text[] := array[]::text[];
  v_task_id text;
begin
  if p_root_type is null or p_root_type not in ('initiative', 'deliverable')
     or nullif(trim(coalesce(p_root_id, '')), '') is null
     or p_expected_trash_revision is null
     or p_expected_trash_revision < 1 then
    raise exception using errcode = '22023', message = 'planning restore input is invalid';
  end if;
  v_actor_role := workspace_private.kanban_revision_role(p_actor_profile_id);
  if v_actor_role is null or v_actor_role not in ('ceo', 'deputy') then
    raise exception using errcode = 'P0006', message = 'planning restore requires operational lead';
  end if;

  select * into v_root from public.tasks where id = p_root_id and project_id = 'findmydoc-founder-execution' for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'planning item not found';
  end if;
  if v_root.task_type <> p_root_type
     or v_root.trashed_at is null
     or v_root.trash_root_type <> p_root_type
     or v_root.trash_root_id <> p_root_id then
    raise exception using errcode = 'P0003', message = 'planning item is not a trash root';
  end if;
  if v_root.trash_revision <> p_expected_trash_revision then
    raise exception using errcode = 'P0001', message = 'planning trash revision changed';
  end if;
  if v_root.parent_task_id is not null then
    select * into v_parent from public.tasks where id = v_root.parent_task_id and project_id = v_root.project_id for share;
    if not found or v_parent.trashed_at is not null then
      raise exception using errcode = 'P0003', message = 'parent planning item must be restored first';
    end if;
  end if;

  select coalesce(array_agg(id order by
    case task_type when 'initiative' then 0 when 'deliverable' then 1 else 2 end,
    id
  ), array[]::text[])
  into v_task_ids
  from public.tasks
  where trash_root_type = p_root_type
    and trash_root_id = p_root_id
    and trash_revision = p_expected_trash_revision
    and trashed_at is not null;
  perform id from public.tasks where id = any(v_task_ids) order by id for update;
  if exists(select 1 from public.tasks where id = any(v_task_ids)
             and (project_id is distinct from v_root.project_id or trashed_at is null
               or trash_root_type is distinct from p_root_type or trash_root_id is distinct from p_root_id
               or trash_revision is distinct from p_expected_trash_revision)) then
     raise exception using errcode = 'P0003', message = 'planning trash descendants changed';
   end if;
   perform set_config('founderops.trash_lifecycle_write', 'on', true);

  foreach v_task_id in array v_task_ids loop
    update public.tasks
    set approval_status = case when task_type = 'initiative' then 'proposed' else approval_status end,
        approval_revision = case when task_type = 'initiative' then approval_revision + 1 else approval_revision end,
        proposed_by = case when task_type = 'initiative' then p_actor_profile_id else proposed_by end,
        proposed_at = case when task_type = 'initiative' then clock_timestamp() else proposed_at end,
        decided_by = case when task_type = 'initiative' then null else decided_by end,
        decided_at = case when task_type = 'initiative' then null else decided_at end,
        decision_note = case when task_type = 'initiative' then null else decision_note end,







        trashed_at = null,
        trashed_by = null,
        trash_reason = null,
        trash_cause = null,
        purge_after = null,
        trash_root_type = null,
        trash_root_id = null,
        updated_at = clock_timestamp()
    where id = v_task_id;
  end loop;

  select * into v_updated_root from public.tasks where id = p_root_id;
  insert into public.planning_github_lifecycle_outbox (
    root_type, root_id, root_trash_revision, task_id, github_repo,
    github_issue_number, action, source_type, source_revision, reason,
    status, status_reason, last_error
  )
  select
    p_root_type,
    p_root_id,
    p_expected_trash_revision,
    task.id,
    closed.github_repo,
    closed.github_issue_number,
    'reopen',
    'approval',
    p_expected_trash_revision,
    null,
    case when closed.github_issue_number is null then 'failed' else 'pending' end,
    case when closed.github_issue_number is null then 'missing_close_target' end,
    case when closed.github_issue_number is null then 'No durable close target is available for the restored planning item.' end
  from public.tasks task
  left join lateral (
    select prior.github_repo, prior.github_issue_number
    from public.planning_github_lifecycle_outbox prior
    where prior.task_id = task.id
      and prior.action = 'close_not_planned'
      and prior.root_type = p_root_type
      and prior.root_id = p_root_id
      and prior.root_trash_revision = p_expected_trash_revision
    order by prior.created_at desc, prior.id desc
    limit 1
  ) closed on true
  where task.id = any(v_task_ids)
    and task.task_type in ('deliverable', 'sub_issue')
  on conflict (root_type, root_id, root_trash_revision, task_id, action) do nothing;

  perform set_config('founderops.trash_lifecycle_write', 'off', true);
  insert into public.task_activity (task_id, message)
  values (p_root_id, case when p_root_type = 'initiative' then 'Initiative aus dem Papierkorb wiederhergestellt · erneut vorgeschlagen' else 'Deliverable aus dem Papierkorb wiederhergestellt' end);
  insert into public.audit_log (
    actor_profile_id, action, entity_type, entity_id, before_data, after_data, request_ip, user_agent
  ) values (
    p_actor_profile_id,
    'planning_item.restored',
    'task',
    p_root_id,
    jsonb_build_object('trashRevision', p_expected_trash_revision),
    jsonb_build_object('affectedTaskIds', to_jsonb(v_task_ids))
       || case when p_root_type = 'initiative' then jsonb_build_object('approvalStatus',v_updated_root.approval_status)
               else '{}'::jsonb end,
    p_request_ip,
    p_user_agent
  );
  return jsonb_build_object(
    'rootType', p_root_type,
    'rootId', p_root_id,
    'affectedTaskIds', to_jsonb(v_task_ids),
    'trashRevision', p_expected_trash_revision,
    'item', workspace_private.planning_write_item(v_updated_root),
    'eventIds', '[]'::jsonb
  );
end;
$$;

CREATE OR REPLACE FUNCTION "public"."mutate_planning_trash_command_transaction"("p_action" "text", "p_root_type" "text", "p_root_id" "text", "p_expected_revision" integer, "p_actor_profile_id" "text", "p_reason" "text" DEFAULT NULL::"text", "p_request_ip" "text" DEFAULT NULL::"text", "p_user_agent" "text" DEFAULT NULL::"text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    set search_path = ''
as $$
declare
  v_root public.tasks%rowtype;
begin
  if p_action is null or p_action not in ('withdraw', 'restore')
     or p_root_type is null or p_root_type not in ('initiative', 'deliverable') then
    raise exception using errcode = '22023', message = 'planning trash action is invalid';
  end if;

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

  if p_action = 'withdraw' then
     if v_root.task_type <> 'initiative' then
       raise exception using errcode = 'P0003', message = 'only an Initiative can be withdrawn';
     end if;
    return public.withdraw_planning_item_transaction(
      p_root_type,
      p_root_id,
      p_expected_revision,
      p_actor_profile_id,
      p_reason,
      p_request_ip,
      p_user_agent
    );
  end if;
  if p_action = 'restore' then
    if nullif(trim(coalesce(p_reason, '')), '') is not null then
      raise exception using errcode = '22023', message = 'planning restore reason is invalid';
    end if;
    return public.restore_planning_item_transaction(
      p_root_type,
      p_root_id,
      p_expected_revision,
      p_actor_profile_id,
      p_request_ip,
      p_user_agent
    );
  end if;
  raise exception using errcode = '22023', message = 'planning trash action is invalid';
end;
$$;

CREATE OR REPLACE FUNCTION "public"."prepare_planning_trash_command"("p_item_id" "text", "p_expected_kind" "text", "p_actor_profile_id" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    set search_path = ''
as $$
declare
  v_task public.tasks%rowtype;
  v_parent public.tasks%rowtype;
  v_actor_role text;
  v_item_id text := nullif(trim(coalesce(p_item_id, '')), '');
  v_affected_task_ids text[] := array[]::text[];
begin
  if v_item_id is null
     or p_expected_kind is null or p_expected_kind not in ('initiative', 'deliverable')
     or nullif(trim(coalesce(p_actor_profile_id, '')), '') is null then
    raise exception using errcode = '22023', message = 'planning trash preparation input is invalid';
  end if;

  select platform_role into v_actor_role from public.profiles where id = p_actor_profile_id
     and auth_user_id is not null and platform_role in ('ceo','deputy','founder');
   if not found then
     raise exception using errcode = 'P0006', message = 'planning trash actor is not allowed';
   end if;
   select * into v_task from public.tasks where id = v_item_id and project_id = 'findmydoc-founder-execution';
  if v_task.id is not null and v_task.parent_task_id is not null then
    select * into v_parent from public.tasks where id = v_task.parent_task_id and project_id = v_task.project_id;
  end if;


  if v_task.id is not null then
    if v_task.trashed_at is null then
      with recursive planning_tree as (
        select task.id
        from public.tasks task
        where task.id = v_task.id
        union all
        select child.id
        from public.tasks child
        join planning_tree parent on child.parent_task_id = parent.id
        where child.trashed_at is null and child.project_id = v_task.project_id
      )
      select coalesce(array_agg(id order by id), array[]::text[])
      into v_affected_task_ids
      from planning_tree;
    else
      select coalesce(array_agg(id order by id), array[]::text[])
      into v_affected_task_ids
      from public.tasks
      where project_id = v_task.project_id and trash_root_type = v_task.trash_root_type
        and trash_root_id = v_task.trash_root_id
        and trash_revision = v_task.trash_revision
        and trashed_at is not null;
    end if;
  end if;

  return jsonb_build_object(
    'task', case when v_task.id is null then null else workspace_private.planning_write_item(v_task) end,
    'parent', case when v_parent.id is null then null else workspace_private.planning_write_item(v_parent) end,
    'actorRole', coalesce(v_actor_role, ''),
    'affectedTaskIds', to_jsonb(v_affected_task_ids)
  );
end;
$$;


 -- The preparation endpoint is advisory. Revision, ownership and completed
 -- parent checks remain in the relationship transaction under row locks.

CREATE OR REPLACE FUNCTION "public"."prepare_planning_relationship_command"("p_task_id" "text", "p_related_task_id" "text", "p_relation_id" bigint, "p_relation_type" "text", "p_actor_profile_id" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    set search_path = ''
as $$
declare
  v_source public.tasks%rowtype;
  v_related public.tasks%rowtype;
  v_relation public.task_relationship_edges%rowtype;
  v_existing public.task_relationship_edges%rowtype;
  v_actor_name text;
  v_initiative_id text;
  v_initiative public.tasks%rowtype;
  v_accountable_profile_id text;
  v_other_task_id text;
begin
  if nullif(trim(coalesce(p_task_id, '')), '') is null
     or nullif(trim(coalesce(p_actor_profile_id, '')), '') is null then
    raise exception using errcode = '22023', message = 'planning relationship preparation input is invalid';
  end if;

  select name into v_actor_name
  from public.profiles
  where id = p_actor_profile_id;

  select * into v_source
  from public.tasks
  where id = p_task_id;

  if p_relation_id is not null then
    select * into v_relation
    from public.task_relationship_edges
    where id = p_relation_id;
    if found then
      v_other_task_id := case
        when v_relation.task_id = p_task_id then v_relation.related_task_id
        when v_relation.related_task_id = p_task_id then v_relation.task_id
        else null
      end;
    end if;
  else
    v_other_task_id := nullif(trim(coalesce(p_related_task_id, '')), '');
  end if;

  if v_other_task_id is not null then
    select * into v_related
    from public.tasks
    where id = v_other_task_id;
  end if;

  if p_relation_id is null and v_source.id is not null and v_related.id is not null then
    select * into v_existing
    from public.task_relationship_edges
    where task_id = v_source.id
      and related_task_id = v_related.id
      and relation_type = p_relation_type
    order by id
    limit 1;
  end if;

  if v_source.task_type = 'initiative' then
    v_initiative_id := v_source.id;
  elsif v_source.task_type = 'deliverable' then
    v_initiative_id := v_source.parent_task_id;
  elsif v_source.task_type = 'sub_issue' and v_source.parent_task_id is not null then
    select parent_task_id into v_initiative_id
    from public.tasks
    where id = v_source.parent_task_id and task_type = 'deliverable';
  end if;

  if v_initiative_id is not null then
    select * into v_initiative
    from public.tasks
    where id = v_initiative_id and task_type = 'initiative' and trashed_at is null;
    select profile_id into v_accountable_profile_id
    from public.planning_item_raci_assignments
    where task_id = v_initiative_id and role = 'accountable'
    order by sort_order, profile_id
    limit 1;
  end if;

  return jsonb_build_object(
    'source', case when v_source.id is null then null else workspace_private.planning_write_item(v_source) end,
    'related', case when v_related.id is null then null else workspace_private.planning_write_item(v_related) end,
    'relation', case when v_relation.id is null then null else to_jsonb(v_relation) end,
    'existingRelation', case when v_existing.id is null then null else to_jsonb(v_existing) end,
    'actorName', coalesce(v_actor_name, ''),
    'initiative', case when v_initiative.id is null then null else jsonb_build_object(
      'id', v_initiative.id,
      'ownerId', coalesce(v_initiative.owner, ''),
      'accountableProfileId', coalesce(v_accountable_profile_id, v_initiative.owner, '')
    ) end
  );
end;
$$;

CREATE OR REPLACE FUNCTION "public"."create_planning_item_transaction"("p_item" "jsonb", "p_strategy" "jsonb" DEFAULT NULL::"jsonb", "p_raci_assignments" "jsonb" DEFAULT '[]'::"jsonb", "p_actor_profile_id" "text" DEFAULT NULL::"text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    set search_path = ''
as $$
declare
  v_type text := lower(nullif(trim(coalesce(p_item->>'task_type', '')), ''));
  v_id text := nullif(trim(coalesce(p_item->>'id', '')), '');
  v_project_id text := nullif(trim(coalesce(p_item->>'project_id', '')), '');
  v_title text := nullif(trim(coalesce(p_item->>'title', '')), '');
  v_owner text := nullif(trim(coalesce(p_item->>'owner', p_item->>'assignee', '')), '');
  v_parent_task_id text := nullif(trim(coalesce(p_item->>'parent_task_id', '')), '');
  v_status text := nullif(trim(coalesce(p_item->>'status', '')), '');
  v_priority text := nullif(trim(coalesce(p_item->>'priority', '')), '');
  v_parent public.tasks%rowtype;
  v_task public.tasks%rowtype;
  v_strategy jsonb := coalesce(p_strategy, '{}'::jsonb);
begin
  perform set_config('app.actor_profile_id', coalesce(p_actor_profile_id, ''), true);

  if v_type not in ('epic', 'initiative')
     or v_id is null
     or v_project_id is null
     or v_title is null
     or v_owner is null
     or v_status is null then
    raise exception using errcode = '22023', message = 'planning item create input is invalid';
  end if;
  if exists (select 1 from public.tasks where id = v_id) then
    raise exception using errcode = '23505', message = 'planning item id already exists';
  end if;
  if not exists (select 1 from public.profiles where id = v_owner) then
    raise exception using errcode = '23503', message = 'planning item owner was not found';
  end if;
  if v_type = 'epic' and v_parent_task_id is not null then
    raise exception using errcode = '23514', message = 'epic cannot have a parent';
  end if;
  if v_type = 'initiative' and v_parent_task_id is not null then
    select * into v_parent from public.tasks where id = v_parent_task_id and trashed_at is null for share;
    if not found or v_parent.task_type <> 'epic' then
      raise exception using errcode = '23514', message = 'initiative parent must be an active epic';
    end if;
  end if;
  if v_type = 'initiative' and v_priority is null then
    v_priority := 'P2';
  end if;
  if jsonb_typeof(v_strategy) <> 'object' then
    raise exception using errcode = '22023', message = 'planning strategy must be an object';
  end if;

  insert into public.tasks (
    id, project_id, title, description, status, priority, owner, assignee,
    sort_order, target_date, task_type, parent_task_id, approval_status,
    approval_revision, proposed_by, proposed_at, github_issue_sync_status,
    created_by
  ) values (
    v_id,
    v_project_id,
    v_title,
    nullif(trim(coalesce(p_item->>'description', '')), ''),
    v_status,
    case when v_type = 'epic' then null else v_priority end,
    v_owner,
    v_owner,
    coalesce((p_item->>'sort_order')::integer, 0),
    nullif(trim(coalesce(p_item->>'target_date', '')), '')::date,
    v_type,
    v_parent_task_id,
    case when v_type = 'initiative' then 'proposed' else null end,
    1,
    case when v_type = 'initiative' then nullif(p_actor_profile_id, '') else null end,
    case when v_type = 'initiative' then now() else null end,
    'not_applicable',
    nullif(p_actor_profile_id, '')
  ) returning * into v_task;

  if v_type = 'initiative' then
    insert into public.planning_item_strategy (task_id, goal, success_criteria, scope_constraints)
    values (
      v_id,
      coalesce(v_strategy->>'goal', ''),
      coalesce(v_strategy->>'successCriteria', ''),
      coalesce(v_strategy->>'scopeConstraints', '')
    );
    perform public.replace_planning_item_raci_assignments(v_id, p_raci_assignments);
  end if;

  insert into public.task_activity (task_id, message)
  values (v_id, case when v_type = 'epic' then 'Epic erstellt' else 'Initiative vorgeschlagen' end);
  insert into public.audit_log (actor_profile_id, action, entity_type, entity_id, after_data)
  values (
    nullif(p_actor_profile_id, ''),
    'planning_item.created',
    'task',
    v_id,
    jsonb_build_object('taskType', v_type, 'parentTaskId', v_parent_task_id)
  );

  return jsonb_build_object('task', workspace_private.planning_write_item(v_task));
end;
$$;

CREATE OR REPLACE FUNCTION "public"."create_task_transaction"("p_task_insert" "jsonb", "p_relation_type" "text" DEFAULT NULL::"text", "p_related_task_id" "text" DEFAULT NULL::"text", "p_relation_note" "text" DEFAULT NULL::"text", "p_activity_message" "text" DEFAULT 'Task created'::"text", "p_relation_activity_message" "text" DEFAULT NULL::"text", "p_notifications" "jsonb" DEFAULT '[]'::"jsonb", "p_actor_profile_id" "text" DEFAULT NULL::"text", "p_request_ip" "text" DEFAULT NULL::"text", "p_user_agent" "text" DEFAULT NULL::"text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    set search_path = ''
as $_$
declare
  v_insert jsonb := coalesce(p_task_insert, '{}'::jsonb);
  v_allowed_columns constant text[] := array[
    'acceptance_criteria',
    'assignee',
    'created_by',
    'creation_request_id',
    'fixed_date',
    'description',
    'evidence_link',
    'evidence_links',
    'github_issue_number',
    'github_issue_url',
    'github_repo',
    'github_issue_sync_status',
    'id',
    'intended_outcome',
    'issue_number',
    'issue_url',
    'milestone_id',
    'owner',
    'package_id',
    'parent_task_id',
    'priority',
    'problem_statement',
    'project_id',
    'scope_constraints',
    'sort_order',
    'status',
    'task_type',
    'title',
    'workstream'
  ];
  v_task_id text := nullif(trim(v_insert->>'id'), '');
  v_creation_request_id text := nullif(trim(v_insert->>'creation_request_id'), '');
  v_request_payload jsonb;
  v_request_fingerprint jsonb;
  v_saved_fingerprint jsonb;
  v_columns text;
  v_values text;
  v_task jsonb;
  v_relation jsonb := null;
  v_related_task jsonb := null;
  v_activities jsonb := '[]'::jsonb;
begin
  if jsonb_typeof(v_insert) <> 'object' or v_task_id is null or v_creation_request_id is null then
    raise exception using errcode = '22023', message = 'task insert, task id, and creation request id are required';
  end if;

  if exists (
    select 1
    from jsonb_object_keys(v_insert) as insert_key
    where not (insert_key = any(v_allowed_columns))
  ) then
    raise exception using errcode = '22023', message = 'task insert contains unsupported columns';
  end if;

  if jsonb_typeof(coalesce(p_notifications, '[]'::jsonb)) <> 'array' then
    raise exception using errcode = '22023', message = 'task notifications must be a JSON array';
  end if;

  v_request_payload := jsonb_build_object(
    'task', v_insert - 'sort_order',
    'relation', jsonb_build_object(
      'type', nullif(trim(coalesce(p_relation_type, '')), ''),
      'relatedTaskId', nullif(trim(coalesce(p_related_task_id, '')), ''),
      'note', nullif(trim(coalesce(p_relation_note, '')), '')
    )
  );
  v_request_fingerprint := to_jsonb(md5(v_request_payload::text));

  perform pg_advisory_xact_lock(hashtextextended('task-create:' || v_creation_request_id, 0));
  select workspace_private.planning_write_item(task), task.creation_request_payload into v_task, v_saved_fingerprint
  from public.tasks as task
  where task.creation_request_id = v_creation_request_id
  for share;

  if v_task is not null then
    if v_saved_fingerprint is distinct from v_request_fingerprint then
      raise exception using errcode = 'P0003', message = 'creation request id was reused with different task data';
    end if;

    select to_jsonb(relation) into v_relation
    from public.task_relationship_edges as relation
    where relation.task_id = v_task->>'id'
    order by relation.id
    limit 1;

    if v_relation is not null then
      select jsonb_build_object(
        'id', related.id,
        'githubIssueSyncStatus', related.github_issue_sync_status,
        'githubIssueSyncError', coalesce(related.github_issue_sync_error, ''),
        'updatedAt', related.updated_at
      )
      into v_related_task
      from public.tasks as related
      where related.id = v_relation->>'related_task_id';
    end if;

    return jsonb_build_object(
      'task', v_task,
      'relation', v_relation,
      'relatedTask', v_related_task,
      'activities', '[]'::jsonb,
      'replayed', true
    );
  end if;

  if nullif(trim(coalesce(p_related_task_id, '')), '') is not null then
    if p_related_task_id = v_task_id then
      raise exception using errcode = '22023', message = 'task cannot relate to itself';
    end if;
    if p_relation_type not in ('blocked_by', 'blocks', 'relates_to') then
      raise exception using errcode = '22023', message = 'task relation type is invalid';
    end if;
    if not exists (select 1 from public.tasks where id = p_related_task_id) then
      raise exception using errcode = 'P0002', message = 'related task not found';
    end if;
  elsif nullif(trim(coalesce(p_relation_type, '')), '') is not null then
    raise exception using errcode = '22023', message = 'related task id is required';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('tasks:sort-order', 0));
  if v_insert ? 'evidence_links' then
    v_insert := (v_insert - 'evidence_links') || jsonb_build_object('evidence_link', v_insert->'evidence_links'->>0);
  end if;
  v_insert := v_insert || jsonb_build_object(
    'sort_order', coalesce((select max(sort_order) from public.tasks), 0) + 1,
    'creation_request_payload', v_request_fingerprint
  );

  select
    string_agg(format('%I', insert_key), ', ' order by insert_key),
    string_agg(
      format('(jsonb_populate_record(null::public.tasks, $1)).%I', insert_key),
      ', '
      order by insert_key
    )
  into v_columns, v_values
  from jsonb_object_keys(v_insert) as insert_key;

  execute format(
    'insert into public.tasks (%s) select %s returning workspace_private.planning_write_item(tasks)',
    v_columns,
    v_values
  )
  into v_task
  using v_insert;

  if nullif(trim(coalesce(p_related_task_id, '')), '') is not null then
    insert into public.task_relationship_edges (
      task_id,
      related_task_id,
      relation_type,
      note,
      created_by
    )
    values (
      v_task_id,
      p_related_task_id,
      p_relation_type,
      nullif(trim(coalesce(p_relation_note, '')), ''),
      p_actor_profile_id
    )
    returning to_jsonb(task_relationship_edges) into v_relation;

    update public.tasks as related
    set github_issue_sync_status = 'not_synced',
        github_issue_sync_error = null,
        updated_at = clock_timestamp()
    where id = p_related_task_id
    returning jsonb_build_object(
      'id', related.id,
      'githubIssueSyncStatus', related.github_issue_sync_status,
      'githubIssueSyncError', coalesce(related.github_issue_sync_error, ''),
      'updatedAt', related.updated_at
    ) into v_related_task;
  end if;

  with inserted as (
    insert into public.task_activity (task_id, message)
    select v_task_id, message
    from unnest(array[p_activity_message, p_relation_activity_message]) as message
    where nullif(trim(coalesce(message, '')), '') is not null
    returning id, task_id, message, created_at
  )
  select coalesce(jsonb_agg(to_jsonb(inserted) order by inserted.id), '[]'::jsonb)
  into v_activities
  from inserted;

  insert into public.notification_events (
    type,
    actor_profile_id,
    recipient_profile_id,
    entity_type,
    entity_id,
    title,
    body
  )
  select
    notification.type,
    notification.actor_profile_id,
    notification.recipient_profile_id,
    notification.entity_type,
    notification.entity_id,
    notification.title,
    notification.body
  from jsonb_to_recordset(coalesce(p_notifications, '[]'::jsonb)) as notification(
    type text,
    actor_profile_id text,
    recipient_profile_id text,
    entity_type text,
    entity_id text,
    title text,
    body text
  );

  insert into public.audit_log (
    actor_profile_id,
    action,
    entity_type,
    entity_id,
    after_data,
    request_ip,
    user_agent
  )
  values (
    p_actor_profile_id,
    'task.create',
    'task',
    v_task_id,
    v_insert,
    p_request_ip,
    p_user_agent
  );

  if v_relation is not null then
    insert into public.audit_log (
      actor_profile_id,
      action,
      entity_type,
      entity_id,
      after_data,
      request_ip,
      user_agent
    )
    values (
      p_actor_profile_id,
      'task.relationship_created',
      'task',
      v_task_id,
      v_relation,
      p_request_ip,
      p_user_agent
    );
  end if;

  return jsonb_build_object(
    'task', v_task,
    'relation', v_relation,
    'relatedTask', v_related_task,
    'activities', v_activities,
    'replayed', false
  );
end;
$_$;

CREATE OR REPLACE FUNCTION "public"."update_task_transaction"("p_task_id" "text", "p_expected_updated_at" timestamp with time zone, "p_task_patch" "jsonb" DEFAULT '{}'::"jsonb", "p_note_present" boolean DEFAULT false, "p_note" "text" DEFAULT NULL::"text", "p_dependency_present" boolean DEFAULT false, "p_dependency_note" "text" DEFAULT NULL::"text", "p_activity_messages" "text"[] DEFAULT '{}'::"text"[], "p_notifications" "jsonb" DEFAULT '[]'::"jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    set search_path = ''
as $_$
declare
  v_patch jsonb := coalesce(p_task_patch, '{}'::jsonb);
  v_allowed_columns constant text[] := array[
    'acceptance_criteria',
    'assignee',
    'description',
    'fixed_date',
    'evidence_link',
    'github_issue_sync_error',
    'github_issue_sync_status',
    'github_repo',
    'intended_outcome',
    'milestone_id',
    'owner',
    'package_id',
    'placement',
    'priority',
    'problem_statement',
    'scope_constraints',
    'status',
    'task_type',
    'title',
    'workstream'
  ];
  v_assignments text;
  v_task jsonb;
  v_activities jsonb := '[]'::jsonb;
begin
  if p_expected_updated_at is null then
    raise exception using errcode = '22023', message = 'expected task update timestamp is required';
  end if;

  if jsonb_typeof(v_patch) <> 'object' then
    raise exception using errcode = '22023', message = 'task patch must be a JSON object';
  end if;

  if exists (
    select 1
    from jsonb_object_keys(v_patch) as patch_key
    where not (patch_key = any(v_allowed_columns))
  ) then
    raise exception using errcode = '22023', message = 'task patch contains unsupported columns';
  end if;

  if jsonb_typeof(coalesce(p_notifications, '[]'::jsonb)) <> 'array' then
    raise exception using errcode = '22023', message = 'task notifications must be a JSON array';
  end if;

  if exists (select 1 from jsonb_object_keys(v_patch)) then
    select string_agg(
      format(
        '%1$I = (jsonb_populate_record(null::public.tasks, to_jsonb(task) || $1)).%1$I',
        patch_key
      ),
      ', '
      order by patch_key
    )
    into v_assignments
    from jsonb_object_keys(v_patch) as patch_key;

    execute format(
      'update public.tasks as task set %s, updated_at = clock_timestamp() where task.id = $2 and task.updated_at = $3 returning workspace_private.planning_write_item(task)',
      v_assignments
    )
    into v_task
    using v_patch, p_task_id, p_expected_updated_at;
  else
    update public.tasks as task
    set updated_at = clock_timestamp()
    where task.id = p_task_id
      and task.updated_at = p_expected_updated_at
    returning workspace_private.planning_write_item(task) into v_task;
  end if;

  if v_task is null then
    if exists (select 1 from public.tasks where id = p_task_id) then
      raise exception using errcode = 'P0001', message = 'task was changed concurrently';
    end if;
    raise exception using errcode = 'P0002', message = 'task not found';
  end if;

  if p_note_present then
    insert into public.task_notes (task_id, note, updated_at)
    values (p_task_id, coalesce(p_note, ''), now())
    on conflict (task_id) do update
      set note = excluded.note,
          updated_at = excluded.updated_at;
  end if;

  if p_dependency_present then
    delete from public.task_dependencies where task_id = p_task_id;
    if nullif(trim(coalesce(p_dependency_note, '')), '') is not null then
      insert into public.task_dependencies (task_id, note)
      values (p_task_id, left(trim(p_dependency_note), 2000));
    end if;
  end if;

  with inserted as (
    insert into public.task_activity (task_id, message)
    select p_task_id, message
    from unnest(coalesce(p_activity_messages, '{}')) as message
    where nullif(trim(message), '') is not null
    returning id, task_id, message, created_at
  )
  select coalesce(jsonb_agg(to_jsonb(inserted) order by inserted.id), '[]'::jsonb)
  into v_activities
  from inserted;

  insert into public.notification_events (
    type,
    actor_profile_id,
    recipient_profile_id,
    entity_type,
    entity_id,
    title,
    body
  )
  select
    notification.type,
    notification.actor_profile_id,
    notification.recipient_profile_id,
    notification.entity_type,
    notification.entity_id,
    notification.title,
    notification.body
  from jsonb_to_recordset(coalesce(p_notifications, '[]'::jsonb)) as notification(
    type text,
    actor_profile_id text,
    recipient_profile_id text,
    entity_type text,
    entity_id text,
    title text,
    body text
  );

  return jsonb_build_object(
    'task', v_task,
    'activities', v_activities
  );
end;
$_$;

-- Restrict active response rows without copying the body of each admitted
 -- writer. Rewrite only the named row conversions in the effective definitions,
 -- retaining their authorization, search paths, locks, CAS and receipt fences.
 do $cutover$
 declare
   target record;
   ddl text;
   updated text;
 begin
   for target in select p.oid, replacement.name, replacement.variables
     from (values
       ('prepare_planning_reparent_command',array['v_task','v_parent','v_old_parent']),
       ('prepare_planning_approval_command',array['v_task','v_parent']),
       ('decide_planning_item_approval_transaction',array['v_task']),
       ('mutate_planning_reparent_command_transaction',array['v_task','v_changed']),
       ('update_planning_item_transaction',array['v_updated_task']),
       ('prepare_empty_epic_delete',array['v_epic']),
       ('delete_empty_epic_transaction',array['v_deleted']),
       ('delete_team_planning_item_transaction',array['v_deleted','v_epic']),
       ('begin_github_issue_sync_transaction_v2',array['tasks']),
       ('fail_github_issue_sync_transaction_cas',array['v_task']),
       ('finalize_github_issue_sync_with_pull_requests_v1',array['tasks']),
       ('update_team_planning_item_transaction',array['v_task']),
       ('apply_kanban_revision',array['p_task'])
     ) replacement(name,variables)
     join pg_proc p on p.proname=replacement.name
       and p.pronamespace=case when replacement.name='apply_kanban_revision' then 'workspace_private'::regnamespace
                               else 'public'::regnamespace end
   loop
     ddl := pg_get_functiondef(target.oid);
     updated := regexp_replace(ddl, 'to_jsonb\(('||array_to_string(target.variables,'|')||')\)',
                                    'workspace_private.planning_write_item(\1)', 'g');
     if updated = ddl and position('workspace_private.planning_write_item(' in ddl) = 0 then
       raise exception 'Unexpected Planning write result in %', target.oid::regprocedure;
     end if;
     if updated <> ddl then execute updated; end if;
   end loop;
 end;
 $cutover$;


 -- The operator retains the quarantined history and its relational constraints.
 -- Data API roles, including the team server role, have no table or sequence path.
 do $archive$
 declare
   archive regclass;
   column_list text;
   archive_policy record;
   sequence_name regclass;
 begin
   foreach archive in array array[
     'public.sprints'::regclass, 'public.sprint_commitments'::regclass,
     'public.meetings'::regclass, 'public.meeting_attendance'::regclass,
     'public.founder_sprint_scores'::regclass, 'public.founder_strike_state'::regclass,
     'public.strike_events'::regclass, 'public.score_objections'::regclass,
     'public.task_reviews'::regclass, 'public.task_review_github_deliveries'::regclass
   ] loop
     execute format('alter table %s enable row level security', archive);
     execute format('revoke all privileges on table %s from public, anon, authenticated, service_role', archive);
     select string_agg(quote_ident(attname),', ' order by attnum) into column_list
       from pg_attribute where attrelid=archive and attnum>0 and not attisdropped;
     execute format('revoke all privileges (%s) on table %s from public, anon, authenticated, service_role',column_list,archive);
     for archive_policy in select polname from pg_policy where polrelid=archive and polpermissive loop
       -- Keep the old definitions outside every client role for the compatibility period.
       execute format('alter policy %I on %s to postgres', archive_policy.polname, archive);
     end loop;
     for sequence_name in select seq.oid::regclass
       from pg_depend link join pg_class seq on seq.oid=link.objid and seq.relkind='S'
       where link.classid='pg_class'::regclass and link.refclassid='pg_class'::regclass
         and link.refobjid=archive and link.deptype in ('a','i')
     loop
       execute format('revoke all privileges on sequence %s from public, anon, authenticated, service_role', sequence_name);
     end loop;
   end loop;
 end;
 $archive$;

 alter table public.sprints disable trigger planning_source_revision;
alter table public.sprint_commitments disable trigger planning_source_revision;
alter table public.task_review_github_deliveries disable trigger detail_area_revision;
alter table public.task_reviews disable trigger task_reviews_enqueue_github_delivery;
 alter table public.task_reviews disable trigger detail_area_revision;

 -- Table-wide privileges supersede column revokes. Keep the existing service
 -- capability for comment/attachment sync markers, with no task workflow DML.
 revoke insert, update, delete, truncate, references, trigger, maintain
   on public.tasks, public.active_tasks, public.profiles, public.projects from public, anon, authenticated, service_role;
 grant update(github_issue_sync_status,github_issue_sync_error) on public.tasks to service_role;
 -- Active server credential functions take row locks using SELECT FOR UPDATE.
-- No service writer for a calendar or GitHub credential can change a platform role.
revoke update(id,name,range_label) on public.projects from public, anon, authenticated;
grant update(google_calendar_last_synced_at) on public.profiles to service_role;

 -- Historical workflows are not public RPCs. Also make nested helpers owner-only.
 -- Definer wrappers continue to exercise their own actor- and request-bound checks.
 do $authority$
 declare
   command regprocedure;
 begin
   for command in select p.oid::regprocedure
     from pg_proc p join pg_namespace n on n.oid=p.pronamespace
     where n.nspname in ('public','workspace_private') and p.prokind='f'
       and (p.proname ~ '(^|_)(sprint|review|score|meeting|attendance|strike)(_|$)'
         or p.proname in (
           'assign_backlog_tasks_to_sprint_transaction','prepare_planning_review_command',
           'create_browser_planning_item_transaction','create_planning_item_transaction','create_task_transaction',
           'create_team_planning_items_transaction','create_team_planning_items_token',
           'create_team_task_intake_token','revoke_team_task_intake_token','authenticate_team_task_intake_token',
           'delete_empty_epic_transaction',
           'mutate_administrator_planning_relationship_transaction','mutate_planning_relationship_transaction',
           'replace_planning_item_raci_assignments','replace_task_evidence_links',
           'reparent_planning_item_transaction','update_planning_item_transaction','update_team_planning_item_transaction',
           'update_administration_github_project_transaction','update_founderops_github_project_transaction',
           'update_administrator_planning_item_transaction','update_browser_planning_item_transaction',
           'trash_planning_item_tree_transaction','restore_planning_item_transaction','withdraw_planning_item_transaction',
           'prepare_task_deletion_transaction','finalize_task_deletion_transaction','cancel_task_deletion_transaction',
           'begin_github_issue_sync_transaction','finalize_github_issue_sync_transaction','finalize_github_issue_sync_transaction_v2',
           'guard_planning_trash_mutation','enforce_task_review_evidence_gate',
           'update_task_transaction','update_planning_task_transaction','update_browser_planning_task_transaction',
           'update_administrator_planning_task_transaction','update_backlog_order_transaction',
           'fail_github_issue_sync_transaction','report_task_blocker_transaction'
         ) or p.proname like '%_without_completed_gu%')
   loop
     execute format('revoke execute on function %s from public, anon, authenticated, service_role', command);
   end loop;
 end;
 $authority$;

 revoke execute on function public.prepare_planning_trash_command(text,text,text),
   public.mutate_planning_trash_command_transaction(text,text,text,integer,text,text,text,text)
   from public, anon, authenticated;
 grant execute on function public.prepare_planning_trash_command(text,text,text),
   public.mutate_planning_trash_command_transaction(text,text,text,integer,text,text,text,text)
   to service_role;


-- Decisions are still current and Initiative-bound by the P7 notification migration.
revoke execute on function public.decide_planning_item_approval_transaction(text,integer,text,text,text)
  from public, anon, authenticated;
grant execute on function public.decide_planning_item_approval_transaction(text,integer,text,text,text) to service_role;

 -- Existing successful receipts are immutable. Replays keep their stored task
 -- identity and revision and only project the columns supported by this release.
 create or replace function workspace_private.planning_write_receipt(item jsonb)
 returns jsonb language sql stable strict set search_path = ''
 as $$
   select workspace_private.planning_write_item(jsonb_populate_record(null::public.tasks,item))
     || coalesce((select jsonb_object_agg(key,value) from jsonb_each(item)
          where key in ('goal','success_criteria','raci_assignments','evidence_links')), '{}'::jsonb);
 $$;
 revoke all on function workspace_private.planning_write_receipt(jsonb)
   from public, anon, authenticated, service_role;

 do $receipts$
 declare
   target record;
   ddl text;
   updated text;
 begin
   for target in select p.oid, change.previous, change.current
     from (values
       ('create_team_planning_items_transaction',
         $before$'items', v_batch.response_tasks$before$,
         $after$'items', (select jsonb_agg(jsonb_set(entry,'{item}',
           workspace_private.planning_write_receipt(entry->'item')) order by ordinal)
           from jsonb_array_elements(v_batch.response_tasks) with ordinality as saved(entry,ordinal))$after$),
       ('update_team_planning_item_transaction',
         $before$v_result := jsonb_set(v_request.response - 'projectionTaskRevision', '{replayed}', 'true'::jsonb, true);$before$,
         $after$v_result := jsonb_set(v_request.response - 'projectionTaskRevision', '{replayed}', 'true'::jsonb, true);
     v_result := jsonb_set(v_result,'{item}',workspace_private.planning_write_receipt(v_request.response->'item'));$after$),
       ('approve_team_planning_item_transaction',
         $before$return jsonb_set(v_request.response, '{replayed}', 'true'::jsonb);$before$,
         $after$return jsonb_set(v_request.response || '{"replayed":true}'::jsonb,'{task}',
       workspace_private.planning_write_receipt(v_request.response->'task'));$after$),
       ('delete_team_planning_item_transaction',
         $before$return jsonb_set(v_request.response, '{replayed}', 'true'::jsonb, true);$before$,
         $after$return jsonb_set(v_request.response || '{"replayed":true}'::jsonb,'{item}',
       workspace_private.planning_write_receipt(v_request.response->'item'));$after$),
       ('mutate_team_planning_reparent_command_transaction',
         $before$if v_before.approval_status is distinct from v_after->>'approval_status' then$before$,
         $after$if v_before.task_type = 'initiative' and v_before.approval_status is distinct from v_after->>'approval_status' then$after$)
     ) change(name,previous,current)
     join pg_proc p on p.proname=change.name and p.pronamespace='public'::regnamespace
   loop
     ddl := pg_get_functiondef(target.oid);
     if strpos(ddl,target.current)>0 then continue; end if;
     updated := replace(ddl,target.previous,target.current);
     if updated = ddl then
       raise exception 'Unexpected Planning receipt in %', target.oid::regprocedure;
     end if;
     execute updated;
   end loop;
 end;
 $receipts$;

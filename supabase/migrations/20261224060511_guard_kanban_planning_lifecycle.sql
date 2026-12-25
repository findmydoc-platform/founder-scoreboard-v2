CREATE OR REPLACE FUNCTION "public"."normalize_task_approval_state"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET search_path = ''
    AS $$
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
    new.sprint_id := null;
    new.original_sprint_id := null;
    new.carried_from_task_id := null;
    new.carried_from_sprint_id := null;
    new.carryover_reason := null;
    new.carryover_count := 0;
    new.sprint_outcome := null;
    new.review_status := 'not_requested';
    new.review_owner_profile_id := null;
    new.review_requested_at := null;
    new.score_points := 0;
    new.score_final := false;
    new.score_relevant := false;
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
    new.sprint_id := null;
    new.original_sprint_id := null;
    new.carried_from_task_id := null;
    new.carried_from_sprint_id := null;
    new.carryover_reason := null;
    new.carryover_count := 0;
    new.sprint_outcome := null;
    new.review_status := 'not_requested';
    new.review_owner_profile_id := null;
    new.review_requested_at := null;
    new.score_points := 0;
    new.score_final := false;
    new.score_relevant := false;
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
    new.sprint_id := null;
    new.review_status := 'not_requested';
    new.review_owner_profile_id := null;
    new.review_requested_at := null;
    new.score_points := 0;
    new.score_final := false;
    new.score_relevant := false;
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
  new.approval_status := coalesce(new.approval_status, 'proposed');
  new.github_repo := 'findmydoc-platform/management';
  if new.approval_status <> 'approved' then
    new.sprint_id := null;
    new.score_relevant := false;
  else
    new.score_relevant := new.sprint_id is not null;
  end if;
  return new;
end;
$$;

CREATE OR REPLACE FUNCTION "public"."decide_planning_item_approval_transaction"("p_task_id" "text", "p_expected_revision" integer, "p_action" "text", "p_actor_profile_id" "text", "p_note" "text" DEFAULT NULL::"text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET search_path = ''
    AS $$
declare
  v_task public.tasks%rowtype;
  v_parent public.tasks%rowtype;
  v_actor_role text;
  v_note text := nullif(trim(coalesce(p_note, '')), '');
  v_next_status text;
  v_accountable_count integer;
  v_responsible_count integer;
begin
  if p_action not in ('approve', 'reject', 'return_to_draft')
     or p_expected_revision is null
     or p_expected_revision < 1 then
    raise exception using errcode = '22023', message = 'planning approval input is invalid';
  end if;
  if char_length(v_note) > 2000 then
    raise exception using errcode = '22023', message = 'approval decision note exceeds 2000 characters';
  end if;
  if p_action in ('reject', 'return_to_draft') and v_note is null then
    raise exception using errcode = '22023', message = 'approval decision note is required';
  end if;

  v_actor_role := workspace_private.kanban_revision_role(p_actor_profile_id);
  if v_actor_role not in ('ceo', 'deputy') then
    raise exception using errcode = 'P0006', message = 'only ceo or deputy may decide planning approval';
  end if;

  select * into v_task from public.tasks where id = p_task_id and project_id = 'findmydoc-founder-execution' for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'planning item not found';
  end if;
  if v_task.task_type <> 'initiative' then
    raise exception using errcode = '22023', message = 'planning item has no approval lifecycle';
  end if;
  if v_task.trashed_at is not null then
    raise exception using errcode = 'P0003', message = 'planning item is trashed';
  end if;
  if v_task.approval_revision <> p_expected_revision then
    raise exception using errcode = 'P0001', message = 'planning approval revision changed';
  end if;
  if v_task.approval_status <> 'proposed' then
    raise exception using errcode = 'P0003', message = 'planning item is not proposed';
  end if;

  if p_action = 'approve' then
    if v_task.parent_task_id is null then
      raise exception using errcode = '23514', message = 'approved planning item requires a parent';
    end if;
    select * into v_parent from public.tasks where id = v_task.parent_task_id and project_id = v_task.project_id and trashed_at is null for share;
    if not found then
      raise exception using errcode = '23514', message = 'planning item parent was not found';
    end if;
    if v_parent.task_type <> 'epic' then
      raise exception using errcode = '23514', message = 'initiative parent must be an epic';
    end if;
    select count(*) filter (where role = 'accountable'), count(*) filter (where role = 'responsible')
    into v_accountable_count, v_responsible_count
    from public.planning_item_raci_assignments
    where task_id = p_task_id;
    if v_accountable_count <> 1 or v_responsible_count < 1 then
      raise exception using errcode = '23514', message = 'initiative approval requires one accountable and at least one responsible RACI assignment';
    end if;
  end if;

  if p_action = 'reject' then
    update public.tasks
    set approval_status = 'rejected',
        approval_revision = approval_revision + 1,
        decided_by = p_actor_profile_id,
        decided_at = now(),
        decision_note = v_note,
        updated_at = clock_timestamp()
    where id = p_task_id
    returning * into v_task;
    insert into public.task_activity (task_id, message)
    values (p_task_id, 'Initiative abgelehnt · Revision ' || v_task.approval_revision);
  else
    v_next_status := case p_action when 'approve' then 'approved' else 'draft' end;
    update public.tasks
    set approval_status = v_next_status,
        approval_revision = approval_revision + 1,
        decided_by = case when p_action = 'approve' then p_actor_profile_id else null end,
        decided_at = case when p_action = 'approve' then now() else null end,
        decision_note = v_note,
        updated_at = clock_timestamp()
    where id = p_task_id
    returning * into v_task;
    insert into public.task_activity (task_id, message)
    values (p_task_id, case p_action
      when 'approve' then case when v_task.task_type = 'initiative' then 'Initiative freigegeben · Revision ' else 'Deliverable freigegeben · Revision ' end || v_task.approval_revision
      else case when v_task.task_type = 'initiative' then 'Initiative zur Überarbeitung zurückgegeben · Revision ' else 'Deliverable zur Überarbeitung zurückgegeben · Revision ' end || v_task.approval_revision || ' · Begründung: ' || v_note
    end);
  end if;

  insert into public.audit_log (actor_profile_id, action, entity_type, entity_id, before_data, after_data)
  values (
    p_actor_profile_id,
    'planning_item.approval_' || p_action,
    'task',
    p_task_id,
    jsonb_build_object('approvalStatus', 'proposed', 'revision', p_expected_revision),
    jsonb_build_object('approvalStatus', v_task.approval_status, 'revision', v_task.approval_revision, 'note', v_note)
  );

  return jsonb_build_object('task', to_jsonb(v_task));
end;
$$;

CREATE OR REPLACE FUNCTION "public"."mutate_planning_approval_command_transaction"("p_task_id" "text", "p_expected_kind" "text", "p_expected_revision" integer, "p_action" "text", "p_actor_profile_id" "text", "p_note" "text" DEFAULT NULL::"text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET search_path = ''
    AS $$
declare
  v_task public.tasks%rowtype;
begin
  if p_expected_kind is distinct from 'initiative' then
    raise exception using errcode = '22023', message = 'planning approval kind is invalid';
  end if;
  select * into v_task from public.tasks where id = p_task_id for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'planning item not found';
  end if;
  if v_task.task_type <> p_expected_kind then
    raise exception using errcode = '22023', message = 'planning item has no requested approval lifecycle';
  end if;
  if v_task.trashed_at is not null then
    raise exception using errcode = 'P0003', message = 'planning item is trashed';
  end if;
  return public.decide_planning_item_approval_transaction(
    p_task_id,
    p_expected_revision,
    p_action,
    p_actor_profile_id,
    p_note
  );
end;
$$;

create or replace function public.approve_team_planning_item_transaction(
  p_token_id uuid,
  p_profile_id text,
  p_item_id text,
  p_expected_revision integer,
  p_idempotency_key uuid
) returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_request public.team_planning_item_approval_requests%rowtype;
  v_token public.team_task_intake_tokens%rowtype;
  v_role text;
  v_user_id uuid;
  v_task public.tasks%rowtype;
  v_result jsonb;
begin
  if p_token_id is null or nullif(trim(coalesce(p_profile_id, '')), '') is null
     or nullif(trim(coalesce(p_item_id, '')), '') is null
     or p_expected_revision is null or p_expected_revision < 1
     or p_idempotency_key is null then
    raise exception using errcode = '22023', message = 'planning approval input is invalid';
  end if;

  select * into v_token from public.team_task_intake_tokens
  where id = p_token_id and profile_id = p_profile_id
  for update;
  if not found or v_token.revoked_at is not null or v_token.expires_at <= clock_timestamp() then
    raise exception using errcode = 'P0004', message = 'planning items token is inactive';
  end if;

  select platform_role, auth_user_id into v_role, v_user_id
  from public.profiles where id = p_profile_id for share;
  if not found or v_user_id is null or v_role not in ('ceo', 'deputy') then
    raise exception using errcode = 'P0006', message = 'planning items profile role is not allowed';
  end if;

  if v_token.expires_at <= clock_timestamp() then
    raise exception using errcode = 'P0004', message = 'planning items token is inactive';
  end if;

  select * into v_request from public.team_planning_item_approval_requests
  where token_id = p_token_id and idempotency_key = p_idempotency_key;
  if found then
    if v_request.profile_id <> p_profile_id or v_request.item_id <> p_item_id
       or v_request.expected_revision <> p_expected_revision then
      raise exception using errcode = 'P0020', message = 'idempotency key conflict';
    end if;
    if v_request.response->'task'->>'task_type' is distinct from 'initiative' then
      raise exception using errcode = 'P0002', message = 'planning item not found';
    end if;
    return jsonb_set(v_request.response, '{replayed}', 'true'::jsonb);
  end if;

  select * into v_task from public.tasks
  where id = p_item_id and project_id = 'findmydoc-founder-execution'
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'planning item not found';
  end if;
  if v_task.task_type <> 'initiative' then
    raise exception using errcode = 'P0002', message = 'planning item not found';
  end if;

  if v_token.expires_at <= clock_timestamp() then
    raise exception using errcode = 'P0004', message = 'planning items token is inactive';
  end if;

  v_result := public.mutate_planning_approval_command_transaction(
    p_item_id, v_task.task_type, p_expected_revision, 'approve', p_profile_id, null
  ) || jsonb_build_object('replayed', false);
  if v_task.task_type = 'initiative' then
    v_result := jsonb_set(v_result, '{task}', (v_result->'task')
      || coalesce((select jsonb_build_object(
        'goal', strategy.goal,
        'success_criteria', strategy.success_criteria,
        'scope_constraints', strategy.scope_constraints
      ) from public.planning_item_strategy strategy where strategy.task_id = p_item_id), '{}'::jsonb)
      || jsonb_build_object('raci_assignments', coalesce((
        select jsonb_agg(to_jsonb(raci) order by raci.sort_order, raci.profile_id)
        from public.planning_item_raci_assignments raci where raci.task_id = p_item_id
      ), '[]'::jsonb)));
  end if;
  insert into public.team_planning_item_approval_requests
    (token_id, profile_id, idempotency_key, item_id, expected_revision, response)
  values (p_token_id, p_profile_id, p_idempotency_key, p_item_id, p_expected_revision, v_result);
  return v_result;
end;
$$;

CREATE OR REPLACE FUNCTION "public"."create_team_planning_items_transaction"("p_token_id" "uuid", "p_profile_id" "text", "p_idempotency_key" "uuid", "p_request_hash" "text", "p_items" "jsonb", "p_request_ip" "text" DEFAULT NULL::"text", "p_user_agent" "text" DEFAULT NULL::"text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET search_path = ''
    AS $_$
declare
  v_token public.team_task_intake_tokens%rowtype;
  v_batch public.team_task_intake_batches%rowtype;
  v_role text;
  v_item jsonb;
  v_index integer;
  v_type text;
  v_id text;
  v_title text;
  v_owner text;
  v_parent_id text;
  v_parent public.tasks%rowtype;
  v_status text;
  v_sort_order integer;
  v_raci jsonb := '[]'::jsonb;
  v_result jsonb;
  v_entity jsonb;
  v_task_insert jsonb;
  v_ids text[] := array[]::text[];
  v_entities jsonb := '[]'::jsonb;
begin
  if p_token_id is null
     or nullif(trim(coalesce(p_profile_id, '')), '') is null
     or p_idempotency_key is null
     or coalesce(p_request_hash, '') !~ '^[a-f0-9]{64}$'
     or p_items is null
     or jsonb_typeof(p_items) <> 'array'
     or jsonb_array_length(p_items) not between 1 and 30 then
    raise exception using errcode = '22023', message = 'planning items create input is invalid';
  end if;

  select * into v_token
  from public.team_task_intake_tokens
  where id = p_token_id
    and profile_id = p_profile_id
    and revoked_at is null
    and expires_at > now()
  for update;
  if not found then raise exception using errcode = 'P0004', message = 'planning items token is inactive'; end if;
  if not ('write:planning-items:create' = any(v_token.scopes)) then
    raise exception using errcode = 'P0005', message = 'planning items create scope is missing';
  end if;

  v_role := workspace_private.kanban_revision_role(p_profile_id);
  if v_role not in ('ceo', 'deputy') and exists (
    select 1
    from jsonb_array_elements(p_items) item(value)
    where item.value->>'itemType' in ('epic', 'milestone', 'initiative')
  ) then
    raise exception using errcode = 'P0006', message = 'strategic planning item creation requires ceo or deputy';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('planning-items-create:' || p_token_id::text || ':' || p_idempotency_key::text, 0));
  select * into v_batch
  from public.team_task_intake_batches
  where token_id = p_token_id and idempotency_key = p_idempotency_key;
  if found then
    if v_batch.request_hash <> p_request_hash then
      raise exception using errcode = 'P0003', message = 'idempotency key conflict';
    end if;
    return jsonb_build_object('batchId', v_batch.id, 'replayed', true, 'items', v_batch.response_tasks);
  end if;

  for v_item, v_index in
    select value, ordinality::integer from jsonb_array_elements(p_items) with ordinality
  loop
    v_type := case nullif(trim(v_item->>'itemType'), '') when 'milestone' then 'epic' else nullif(trim(v_item->>'itemType'), '') end;
    v_id := p_profile_id || '-planning-items-v1-' || replace(p_idempotency_key::text, '-', '') || '-' || v_index::text;
    v_title := nullif(trim(coalesce(v_item->>'title', '')), '');
    v_owner := nullif(trim(coalesce(v_item->>'ownerId', '')), '');
    v_parent_id := nullif(trim(coalesce(v_item->>'parentTaskId', '')), '');
    v_status := coalesce(nullif(trim(v_item->>'status'), ''), 'Offen');

    if v_type not in ('epic', 'initiative', 'deliverable', 'sub_issue')
       or v_title is null then
      raise exception using errcode = '22023', message = 'planning items item type or title is invalid';
    end if;
    if v_type in ('epic', 'initiative') and v_owner is null then
      raise exception using errcode = '22023', message = 'strategic planning item owner is required';
    end if;
    if v_owner is null then v_owner := p_profile_id; end if;
    if not exists (select 1 from public.profiles where id = v_owner) then
      raise exception using errcode = '23503', message = 'planning item owner was not found';
    end if;
    if (v_type in ('epic', 'initiative') and v_status not in ('Offen', 'In Arbeit', 'Pausiert', 'Blockiert', 'Erledigt'))
       or (v_type in ('deliverable','sub_issue') and v_status <> 'Offen') then
      raise exception using errcode = '22023', message = 'planning item status is invalid';
    end if;
    if v_item ?| array['placement','approvalStatus','approveNow','sprintId','hours','estimateHours',
      'definitionOfDone','evidenceRequired','reviewStatus','scorePoints','scoreFinal','evidenceExceptionNote'] then
      raise exception using errcode = '22023', message = 'planning item contains retired or managed creation fields';
    end if;
    if v_type in ('epic', 'initiative') and v_item ? 'githubSync' then
      raise exception using errcode = '22023', message = 'strategic planning items do not support GitHub sync';
    end if;

    if v_type = 'epic' and v_parent_id is not null then
      raise exception using errcode = '23514', message = 'epic cannot have a parent';
    end if;
    if v_type = 'initiative' and v_parent_id is not null then
      select * into v_parent from public.tasks where id = v_parent_id and project_id = 'findmydoc-founder-execution' and trashed_at is null for share;
      if not found or v_parent.task_type <> 'epic' then
        raise exception using errcode = '23514', message = 'initiative parent must be an active epic';
      end if;
    end if;
    if v_type = 'deliverable' and v_parent_id is not null then
      select * into v_parent from public.tasks where id = v_parent_id and project_id = 'findmydoc-founder-execution' and trashed_at is null for share;
      if not found or v_parent.task_type <> 'initiative' then
        raise exception using errcode = '23514', message = 'deliverable parent must be an active initiative';
      end if;
      if v_parent.approval_status = 'rejected' then
        raise exception using errcode = '23514', message = 'deliverable parent initiative is rejected';
      end if;
    end if;
    if v_type = 'sub_issue' then
      if v_parent_id is null then
        raise exception using errcode = '23514', message = 'sub-issue requires a deliverable parent';
      end if;
      select * into v_parent from public.tasks where id = v_parent_id and project_id = 'findmydoc-founder-execution' and trashed_at is null for share;
      if not found or v_parent.task_type <> 'deliverable' or v_parent.status = 'Erledigt' then
        raise exception using errcode = '23514', message = 'Sub-Issue parent must be an active, open Deliverable';
      end if;
    end if;

    perform pg_advisory_xact_lock(hashtextextended('planning-sort:' || v_type, 0));
    select coalesce(max(sort_order) + 1, 1) into v_sort_order
    from public.tasks
    where project_id = 'findmydoc-founder-execution'
      and task_type = v_type
      and trashed_at is null;

    if v_type in ('epic', 'initiative') then
      select coalesce(jsonb_agg(assignment order by assignment->>'role', (assignment->>'sortOrder')::integer), '[]'::jsonb)
      into v_raci
      from (
        select jsonb_build_object('profileId', nullif(v_item->>'accountableProfileId', ''), 'role', 'accountable', 'sortOrder', 0) as assignment
        where nullif(v_item->>'accountableProfileId', '') is not null
        union all
        select jsonb_build_object('profileId', value, 'role', 'responsible', 'sortOrder', ordinality::integer - 1)
        from jsonb_array_elements_text(coalesce(v_item->'responsibleProfileIds', '[]'::jsonb)) with ordinality
        union all
        select jsonb_build_object('profileId', value, 'role', 'consulted', 'sortOrder', ordinality::integer - 1)
        from jsonb_array_elements_text(coalesce(v_item->'consultedProfileIds', '[]'::jsonb)) with ordinality
        union all
        select jsonb_build_object('profileId', value, 'role', 'informed', 'sortOrder', ordinality::integer - 1)
        from jsonb_array_elements_text(coalesce(v_item->'informedProfileIds', '[]'::jsonb)) with ordinality
      ) assignments;
      v_result := public.create_planning_item_transaction(
        jsonb_build_object(
          'id', v_id,
          'project_id', 'findmydoc-founder-execution',
          'task_type', v_type,
          'title', v_title,
          'description', coalesce(v_item->>'description', ''),
          'status', v_status,
          'priority', case when v_type = 'initiative' then coalesce(nullif(v_item->>'priority', ''), 'P2') else null end,
          'owner', v_owner,
          'assignee', v_owner,
          'parent_task_id', v_parent_id,
          'target_date', nullif(v_item->>'targetDate', ''),
          'sort_order', v_sort_order
        ),
        case when v_type = 'initiative' then jsonb_build_object(
          'goal', coalesce(nullif(v_item->>'intendedOutcome', ''), v_item->>'description', ''),
          'successCriteria', coalesce(v_item->>'acceptanceCriteria', ''),
          'scopeConstraints', coalesce(v_item->>'scopeConstraints', '')
        ) else null end,
        case when v_type = 'initiative' then v_raci else '[]'::jsonb end,
        p_profile_id
      );
      v_entity := v_result->'task';
      if v_type = 'initiative' then
        v_entity := v_entity || jsonb_build_object(
          'goal', coalesce(nullif(v_item->>'intendedOutcome', ''), v_item->>'description', ''),
          'success_criteria', coalesce(v_item->>'acceptanceCriteria', ''),
          'scope_constraints', coalesce(v_item->>'scopeConstraints', ''),
          'raci_assignments', v_raci
        );
      end if;
    else
      v_task_insert := jsonb_build_object(
        'id', v_id,
        'creation_request_id', 'planning-items:' || p_token_id::text || ':' || p_idempotency_key::text || ':' || v_index::text,
        'project_id', 'findmydoc-founder-execution',
        'title', v_title,
        'description', coalesce(v_item->>'description', ''),
        'problem_statement', coalesce(v_item->>'problemStatement', ''),
        'intended_outcome', coalesce(v_item->>'intendedOutcome', ''),
        'scope_constraints', coalesce(v_item->>'scopeConstraints', ''),
        'acceptance_criteria', coalesce(v_item->>'acceptanceCriteria', ''),
        'status', v_status,
        'priority', case when v_type = 'sub_issue' then 'P2' else coalesce(nullif(v_item->>'priority', ''), 'P2') end,
        'owner', v_owner,
        'assignee', v_owner,
        'created_by', p_profile_id,
        'workstream', coalesce(v_item->>'workstream', ''),
        'sort_order', v_sort_order,
        'fixed_date', nullif(v_item->>'fixedDate', ''),
        'github_repo', coalesce(nullif(v_item->>'githubRepo', ''), 'findmydoc-platform/management'),
        'task_type', v_type,
        'parent_task_id', v_parent_id
      );
      v_result := public.create_planning_task_transaction(
        v_task_insert, null, null, null,
        case when v_type = 'sub_issue' then 'Sub-Issue created through Planning Items API' else 'Deliverable created through Planning Items API' end,
        null, '[]'::jsonb, p_profile_id, p_request_ip, p_user_agent, false
      );
      v_entity := v_result->'task';
    end if;

    v_ids := array_append(v_ids, v_id);
    v_entities := v_entities || jsonb_build_array(jsonb_build_object('itemType', v_type, 'item', v_entity));
  end loop;

  insert into public.team_task_intake_batches (token_id, profile_id, idempotency_key, request_hash, task_ids, response_tasks)
  values (p_token_id, p_profile_id, p_idempotency_key, p_request_hash, v_ids, v_entities)
  returning * into v_batch;
  insert into public.audit_log (actor_profile_id, action, entity_type, entity_id, after_data, request_ip, user_agent)
  values (p_profile_id, 'team.planning_items.create', 'team_planning_items_batch', v_batch.id::text,
    jsonb_build_object('tokenId', p_token_id, 'entityIds', v_ids), p_request_ip, p_user_agent);
  return jsonb_build_object('batchId', v_batch.id, 'replayed', false, 'items', v_entities);
end;
$_$;

CREATE OR REPLACE FUNCTION "public"."move_backlog_task_transaction"("p_task_id" "text", "p_target_task_id" "text", "p_placement" "text", "p_expected_task_updated_at" timestamp with time zone, "p_expected_target_updated_at" timestamp with time zone, "p_actor_profile_id" "text" DEFAULT NULL::"text", "p_request_ip" "text" DEFAULT NULL::"text", "p_user_agent" "text" DEFAULT NULL::"text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET search_path = ''
    AS $$
declare
  v_task_id text := nullif(trim(coalesce(p_task_id, '')), '');
  v_target_task_id text := nullif(trim(coalesce(p_target_task_id, '')), '');
  v_actor_role text;
  v_project_id text;
  v_task public.tasks%rowtype;
  v_target_task public.tasks%rowtype;
  v_insert_position integer;
  v_before jsonb := '[]'::jsonb;
  v_updates jsonb := '[]'::jsonb;
begin
  if v_task_id is null
     or v_target_task_id is null
     or v_task_id = v_target_task_id
     or p_placement is null
     or p_placement not in ('before', 'after')
     or p_expected_task_updated_at is null
     or p_expected_target_updated_at is null then
    raise exception using errcode = '22023', message = 'backlog move input is invalid';
  end if;

  select profile.platform_role into v_actor_role
  from public.profiles as profile
  where profile.id = nullif(trim(coalesce(p_actor_profile_id, '')), '') and profile.auth_user_id is not null for share;
  if not found or v_actor_role not in ('ceo', 'deputy') then
    raise exception using errcode = 'P0004', message = 'backlog move requires ceo or deputy';
  end if;

  select task.project_id into v_project_id
  from public.tasks as task
  where task.id = v_task_id and task.project_id = 'findmydoc-founder-execution';
  if not found then
    raise exception using errcode = 'P0002', message = 'backlog task was not found';
  end if;

  perform 1
  from public.tasks as task
  where task.project_id = v_project_id
    and task.trashed_at is null
    and task.task_type = 'deliverable'
    and task.placement = 'backlog'
    and task.status <> 'Erledigt'
  order by task.id
  for update of task;

  select * into v_task
  from public.tasks as task
  where task.id = v_task_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'backlog task was not found';
  end if;

  select * into v_target_task
  from public.tasks as task
  where task.id = v_target_task_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'backlog target was not found';
  end if;

  if v_task.project_id is distinct from v_project_id then
    raise exception using errcode = 'P0001', message = 'backlog task was changed concurrently';
  end if;
  if v_task.project_id is distinct from v_target_task.project_id then
    raise exception using errcode = '22023', message = 'backlog tasks must belong to the same project';
  end if;
  if v_task.trashed_at is not null
     or v_target_task.trashed_at is not null
     or v_task.task_type <> 'deliverable'
     or v_target_task.task_type <> 'deliverable'
     or v_task.placement is distinct from 'backlog'
     or v_target_task.placement is distinct from 'backlog'
     or v_task.status = 'Erledigt'
     or v_target_task.status = 'Erledigt' then
    raise exception using errcode = 'P0003', message = 'backlog tasks must be active deliverables';
  end if;
  if v_task.updated_at is distinct from p_expected_task_updated_at
     or v_target_task.updated_at is distinct from p_expected_target_updated_at then
    raise exception using errcode = 'P0001', message = 'backlog task was changed concurrently';
  end if;

  with remaining as (
    select task.id, row_number() over (order by task.sort_order, task.id)::integer as position
    from public.tasks as task
    where task.project_id = v_task.project_id
      and task.trashed_at is null
      and task.task_type = 'deliverable'
      and task.placement = 'backlog'
    and task.status <> 'Erledigt'
      and task.id <> v_task.id
  )
  select case p_placement when 'before' then remaining.position else remaining.position + 1 end
  into v_insert_position
  from remaining
  where remaining.id = v_target_task.id;

  if v_insert_position is null then
    raise exception using errcode = 'P0003', message = 'backlog target is not active';
  end if;

  with remaining as (
    select task.id, row_number() over (order by task.sort_order, task.id)::integer as position
    from public.tasks as task
    where task.project_id = v_task.project_id
      and task.trashed_at is null
      and task.task_type = 'deliverable'
      and task.placement = 'backlog'
    and task.status <> 'Erledigt'
      and task.id <> v_task.id
  ), positioned as (
    select
      remaining.id,
      case when remaining.position >= v_insert_position then remaining.position + 1 else remaining.position end as position
    from remaining
    union all
    select v_task.id, v_insert_position
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', task.id,
    'sortOrder', task.sort_order,
    'updatedAt', task.updated_at
  ) order by task.sort_order, task.id), '[]'::jsonb)
  into v_before
  from public.tasks as task
  join positioned on positioned.id = task.id
  where task.sort_order is distinct from positioned.position * 10;

  with remaining as (
    select task.id, row_number() over (order by task.sort_order, task.id)::integer as position
    from public.tasks as task
    where task.project_id = v_task.project_id
      and task.trashed_at is null
      and task.task_type = 'deliverable'
      and task.placement = 'backlog'
    and task.status <> 'Erledigt'
      and task.id <> v_task.id
  ), positioned as (
    select
      remaining.id,
      case when remaining.position >= v_insert_position then remaining.position + 1 else remaining.position end as position
    from remaining
    union all
    select v_task.id, v_insert_position
  ), updated as (
    update public.tasks as task
    set sort_order = positioned.position * 10, updated_at = clock_timestamp()
    from positioned
    where task.id = positioned.id
      and task.sort_order is distinct from positioned.position * 10
    returning task.id, task.sort_order, task.updated_at
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', updated.id,
    'sortOrder', updated.sort_order,
    'updatedAt', updated.updated_at
  ) order by updated.sort_order, updated.id), '[]'::jsonb)
  into v_updates
  from updated;

  if jsonb_array_length(v_updates) > 0 then
    insert into public.audit_log (
      actor_profile_id,
      action,
      entity_type,
      entity_id,
      before_data,
      after_data,
      request_ip,
      user_agent
    ) values (
      p_actor_profile_id,
      'task.backlog_reorder',
      'task',
      'backlog',
      jsonb_build_object('tasks', v_before),
      jsonb_build_object(
        'taskId', v_task.id,
        'targetTaskId', v_target_task.id,
        'placement', p_placement,
        'updates', v_updates
      ),
      p_request_ip,
      p_user_agent
    );
  end if;

  return v_updates;
end;
$$;

create or replace function public.planning_backlog_rank_target(
  p_actor_profile_id text,p_source_id text,p_source_updated_at timestamptz,p_source_revision text,p_action text
) returns jsonb language sql stable security definer set search_path = '' as $$
with basis as materialized (
  select public.planning_source_version() as source_revision,statement_timestamp() as observed_at
), boundaries as (
  select (current_date+1)::timestamptz as at
  union all select deputy_active_from from public.profiles
  union all select deputy_active_until from public.profiles
), temporal as (select min(at) as valid_until from boundaries where at>statement_timestamp()), ordered as materialized (
  select id,updated_at,row_number() over(order by coalesce(sort_order,0),id collate "de-x-icu") as position
  from public.active_tasks where project_id='findmydoc-founder-execution' and task_type='deliverable'
    and placement = 'backlog' and status <> 'Erledigt'
), source as (select * from ordered where id=p_source_id), target as (
  select * from ordered where position=case p_action when 'top' then 1 when 'bottom' then (select count(*) from ordered)
    when 'up' then (select position-1 from source) when 'down' then (select position+1 from source) end
    and id<>p_source_id
)
select case
  when not exists(select 1 from public.profiles where id=p_actor_profile_id and auth_user_id is not null and platform_role in ('ceo','deputy')) then jsonb_build_object('status','forbidden')
  when not exists(select 1 from source) then jsonb_build_object('status','forbidden')
  when p_action is null or p_action not in ('up','down','top','bottom') then jsonb_build_object('status','unavailable')
  when p_source_revision is distinct from basis.source_revision or p_source_updated_at is distinct from (select updated_at from source)
    then jsonb_build_object('status','staleContinuation')
  else jsonb_build_object('status','ready','source_revision',basis.source_revision,'observed_at',basis.observed_at,'valid_until',temporal.valid_until,
    'target_id',(select id from target),'noop',not exists(select 1 from target),
    'placement',case when not exists(select 1 from target) then null when p_action in ('up','top') then 'before' else 'after' end) end
from basis cross join temporal;
$$;

CREATE OR REPLACE FUNCTION "public"."enqueue_planning_github_projection_request"("p_planning_operation_id" "text", "p_task_id" "text", "p_actor_profile_id" "text", "p_create_if_missing" boolean, "p_receipt_kind" "text" DEFAULT NULL::"text", "p_receipt_token_id" "uuid" DEFAULT NULL::"uuid", "p_receipt_idempotency_key" "uuid" DEFAULT NULL::"uuid", "p_receipt_item_index" integer DEFAULT NULL::integer) RETURNS "public"."planning_github_projection_outbox"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET search_path = ''
    AS $_$
declare
  v_task public.tasks%rowtype;
  v_parent public.tasks%rowtype;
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
    select * into v_parent from public.tasks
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
$_$;

create or replace function public.report_task_blocker_transaction_v2(
  p_task_id text,
  p_actor_profile_id text,
  p_reason text,
  p_impact text,
  p_needs_help_from text,
  p_notifications jsonb default '[]'::jsonb,
  p_mention_recipient_profile_ids text[] default '{}'::text[],
  p_request_ip text default null,
  p_user_agent text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text;
  v_task public.tasks%rowtype;
  v_blocker public.task_blockers%rowtype;
begin
  if nullif(trim(coalesce(p_reason, '')), '') is null
    or char_length(trim(p_reason)) < 5
    or char_length(coalesce(p_reason, '')) > 2000
    or char_length(coalesce(p_impact, '')) > 2000
    or char_length(coalesce(p_needs_help_from, '')) > 500 then
    raise exception using errcode = '22023', message = 'blocker input is invalid';
  end if;

  v_role := workspace_private.kanban_revision_role(p_actor_profile_id);
  v_task := workspace_private.lock_kanban_revision_task(p_task_id);
  perform workspace_private.apply_kanban_revision(v_task, v_task.updated_at, '{"status":"Blockiert"}'::jsonb,
    false, null, false, null, '{}', p_actor_profile_id, v_role, false);

  insert into public.task_blockers (
    task_id, profile_id, reason, impact, needs_help_from, status
  ) values (
    p_task_id, p_actor_profile_id, trim(p_reason),
    nullif(trim(coalesce(p_impact, '')), ''),
    nullif(trim(coalesce(p_needs_help_from, '')), ''),
    'open'
  ) returning * into v_blocker;

  perform public.insert_task_mention_notifications(p_notifications);

  insert into public.notification_events (
    type, actor_profile_id, recipient_profile_id, entity_type, entity_id,
    title, body, dedupe_key, target_path
  )
  select
    'task.mention', p_actor_profile_id, profile.id, 'task', p_task_id,
    'In einem Blocker erwähnt: ' || v_task.title,
    concat_ws(E'\n', trim(p_reason), nullif(trim(coalesce(p_impact, '')), ''), nullif(trim(coalesce(p_needs_help_from, '')), '')),
    'task.mention:blocker:' || v_blocker.id || ':' || profile.id,
    '/tasks/' || p_task_id || '?focus=blocker:' || v_blocker.id
  from public.profiles profile
  where profile.id = any(coalesce(p_mention_recipient_profile_ids, '{}'::text[]))
  on conflict (dedupe_key) where dedupe_key is not null do nothing;

  insert into public.audit_log (
    actor_profile_id, action, entity_type, entity_id,
    after_data, request_ip, user_agent
  ) values (
    p_actor_profile_id, 'task.blocker_reported', 'task', p_task_id,
    jsonb_build_object(
      'reason', trim(p_reason),
      'impact', trim(coalesce(p_impact, '')),
      'needsHelpFrom', trim(coalesce(p_needs_help_from, '')),
      'status', 'Blockiert'
    ),
    p_request_ip, p_user_agent
  );

  return jsonb_build_object(
    'blocker', to_jsonb(v_blocker),
    'task', jsonb_build_object('id', p_task_id, 'status', 'Blockiert')
  );
end;
$$;

create or replace function public.guard_locked_sub_issue_parent()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_parent public.tasks;
begin
  if new.task_type <> 'sub_issue' or new.trashed_at is not null
     or (tg_op = 'UPDATE' and new.parent_task_id is not distinct from old.parent_task_id) then return new; end if;
  select * into v_parent from public.tasks where id = new.parent_task_id and project_id = new.project_id
    and task_type = 'deliverable' and trashed_at is null for share;
  if not found then raise exception using errcode = '23514', message = 'Sub-Issue parent must be an active Deliverable'; end if;
  if v_parent.status = 'Erledigt' then
    raise exception using errcode = 'P0016', message = 'completed parent planning item is locked';
  end if;
  return new;
end;
$$;

create or replace function public.create_planning_task_transaction(
  p_task_insert jsonb,
  p_relation_type text default null,
  p_related_task_id text default null,
  p_relation_note text default null,
  p_activity_message text default 'Task created',
  p_relation_activity_message text default null,
  p_notifications jsonb default '[]'::jsonb,
  p_actor_profile_id text default null,
  p_request_ip text default null,
  p_user_agent text default null,
  p_approve_now boolean default false
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_role text := workspace_private.kanban_revision_role(p_actor_profile_id);
  v_type text := p_task_insert->>'task_type';
  v_parent_id text := nullif(btrim(p_task_insert->>'parent_task_id'), '');
  v_parent public.tasks;
begin
  if jsonb_typeof(p_task_insert) is distinct from 'object'
     or p_task_insert->>'project_id' is distinct from 'findmydoc-founder-execution'
     or v_type is null or v_type not in ('deliverable','sub_issue')
     or coalesce(p_task_insert->>'status', 'Offen') <> 'Offen' or p_approve_now
     or p_task_insert - array['id','project_id','task_type','title','description','status','priority','owner','assignee',
          'problem_statement','intended_outcome','scope_constraints','acceptance_criteria','fixed_date','workstream',
          'github_repo','github_issue_sync_status','parent_task_id','created_by','sort_order','creation_request_id'] <> '{}'::jsonb then
    raise exception using errcode = '22023', message = 'creation requires an open delivery task and current creation fields';
  end if;
  if v_role = 'founder' and coalesce(p_task_insert->>'priority', 'P2') <> 'P2' then
    raise exception using errcode = 'P0006', message = 'planning priority requires ceo or deputy';
  end if;
  if v_parent_id is not null then
    select * into v_parent from public.tasks where id = v_parent_id and project_id = 'findmydoc-founder-execution'
      and trashed_at is null for share;
    if not found or (v_type = 'deliverable' and (v_parent.task_type <> 'initiative' or v_parent.approval_status = 'rejected'))
       or (v_type = 'sub_issue' and v_parent.task_type <> 'deliverable') then
      raise exception using errcode = '23514', message = 'delivery task parent is not eligible';
    end if;
    if v_type = 'sub_issue' and v_parent.status = 'Erledigt' then
      raise exception using errcode = 'P0016', message = 'completed parent planning item is locked';
    end if;
  elsif v_type = 'sub_issue' then
    raise exception using errcode = '23514', message = 'Sub-Issue requires a Deliverable parent';
  end if;
  if nullif(btrim(p_task_insert->>'title'), '') is null then
    raise exception using errcode = '22023', message = 'delivery task title is required';
  end if;
  if not exists (select 1 from public.profiles where id = coalesce(nullif(btrim(p_task_insert->>'assignee'), ''),
    nullif(btrim(p_task_insert->>'owner'), '')) and platform_role in ('ceo','deputy','founder')) then
    raise exception using errcode = '23503', message = 'delivery task requires an assigned profile';
  end if;

  return public.create_task_transaction(p_task_insert || jsonb_build_object('status', 'Offen',
      'priority', coalesce(p_task_insert->>'priority', 'P2'), 'parent_task_id', v_parent_id,
      'created_by', p_actor_profile_id, 'github_issue_sync_status', 'not_synced'),
    p_relation_type, p_related_task_id, p_relation_note, p_activity_message, p_relation_activity_message,
    p_notifications, p_actor_profile_id, p_request_ip, p_user_agent);
end;
$$;

create or replace function public.mutate_planning_reparent_command_transaction(
  p_task_id text,
  p_expected_kind text,
  p_expected_updated_at timestamptz,
  p_parent_task_id text,
  p_expected_parent_updated_at timestamptz,
  p_actor_profile_id text
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_role text := workspace_private.kanban_revision_role(p_actor_profile_id);
  v_parent_id text := nullif(btrim(p_parent_task_id), '');
  v_old_parent_id text;
  v_task public.tasks;
  v_parent public.tasks;
  v_changed public.tasks;
  v_data jsonb;
begin
  if p_expected_kind is null or p_expected_kind not in ('initiative','deliverable','sub_issue')
     or p_expected_updated_at is null then
    raise exception using errcode = '22023', message = 'planning parent change input is invalid';
  end if;
  select parent_task_id into v_old_parent_id from public.tasks
  where id = p_task_id and project_id = 'findmydoc-founder-execution';
  if not found then raise exception using errcode = 'P0002', message = 'planning item not found'; end if;
  -- Take both parent locks in stable order before the child. Completion uses
  -- the same parent-first order before it examines a child's evidence.
  perform id from public.tasks where id in (v_old_parent_id, v_parent_id)
    and project_id = 'findmydoc-founder-execution' order by id for share;
  select * into v_task from public.tasks where id = p_task_id and project_id = 'findmydoc-founder-execution' for no key update;
  if not found then raise exception using errcode = 'P0002', message = 'planning item not found'; end if;
  if v_task.trashed_at is not null then raise exception using errcode = 'P0003', message = 'planning item is trashed'; end if;
  if v_task.task_type <> p_expected_kind then raise exception using errcode = '22023', message = 'planning item kind changed'; end if;
  if v_role not in ('ceo','deputy') then
    if v_task.task_type <> 'sub_issue' then
      raise exception using errcode = 'P0006', message = 'planning reparent requires ceo or deputy';
    end if;
    perform workspace_private.require_kanban_revision_actor(v_task, '{}'::jsonb, p_actor_profile_id, v_role, false);
  end if;
  if v_task.updated_at is distinct from p_expected_updated_at or v_task.parent_task_id is distinct from v_old_parent_id then
    raise exception using errcode = 'P0001', message = 'planning item was changed concurrently';
  end if;
  if v_task.status = 'Erledigt' then
    raise exception using errcode = 'P0016', message = 'completed planning item is locked';
  end if;
  if exists (
    select 1 from public.tasks where id = v_old_parent_id and project_id = v_task.project_id and status = 'Erledigt'
  ) then
    raise exception using errcode = 'P0016', message = 'completed parent planning item is locked';
  end if;
  if v_parent_id is not null then
    select * into v_parent from public.tasks
    where id = v_parent_id and project_id = v_task.project_id and trashed_at is null;
    if not found or p_expected_parent_updated_at is null or v_parent.updated_at is distinct from p_expected_parent_updated_at then
      raise exception using errcode = 'P0012', message = 'planning item parent changed concurrently';
    end if;
    if v_parent.status = 'Erledigt' then
      raise exception using errcode = 'P0016', message = 'completed target parent planning item is locked';
    end if;
    if v_parent.task_type <> (case v_task.task_type when 'initiative' then 'epic' when 'deliverable' then 'initiative' else 'deliverable' end) then
      raise exception using errcode = '23514', message = 'planning item parent has the wrong type';
    end if;
  elsif v_task.task_type = 'sub_issue' then
    raise exception using errcode = '23514', message = 'Sub-Issue requires a Deliverable parent';
  end if;
  if v_parent_id is not distinct from v_old_parent_id then
    v_data := to_jsonb(v_task);
  elsif v_task.task_type = 'deliverable' and v_parent.approval_status = 'rejected' then
    raise exception using errcode = '23514', message = 'Deliverable parent Initiative is rejected';
  elsif v_task.task_type = 'initiative' then
    return public.update_planning_item_transaction(p_task_id, p_expected_updated_at,
      jsonb_build_object('parent_task_id', v_parent_id), null, null, p_actor_profile_id);
  else
    update public.tasks set parent_task_id = v_parent_id, updated_at = clock_timestamp(),
      github_issue_sync_status = 'not_synced', github_issue_sync_error = null
    where id = p_task_id returning * into v_changed;
    insert into public.task_activity (task_id, message) values (p_task_id, 'Übergeordnete Planungsebene geändert');
    insert into public.audit_log (actor_profile_id, action, entity_type, entity_id, before_data, after_data)
    values (p_actor_profile_id, 'task.parent_changed', 'task', p_task_id,
      jsonb_build_object('parentTaskId', v_old_parent_id), jsonb_build_object('parentTaskId', v_parent_id));
    v_data := to_jsonb(v_changed);
  end if;
  if v_task.task_type in ('deliverable','sub_issue') then
    v_data := v_data || jsonb_build_object('evidence_links', workspace_private.kanban_manual_evidence(v_task));
  end if;
  return jsonb_build_object('task', v_data);
end;
$$;

revoke all on function public.create_task_transaction(jsonb, text, text, text, text, text, jsonb, text, text, text),
  public.reparent_planning_item_transaction(text, timestamptz, text, text),
  public.update_backlog_order_transaction(jsonb, text, text, text)
  from public, anon, authenticated, service_role;

create or replace function workspace_private.attach_kanban_update_projection(
  p_token_id uuid,
  p_profile_id text,
  p_item_id text,
  p_idempotency_key uuid,
  p_command jsonb,
  p_response jsonb
)
returns jsonb
language plpgsql set search_path = ''
as $$
declare
  v_result jsonb := p_response;
  v_operation_id text := 'team-update:' || p_token_id::text || ':' || p_idempotency_key::text;
begin
  if p_command is not null or v_result ? 'githubSync' then
    if not exists (select 1 from public.team_task_intake_tokens where id = p_token_id and profile_id = p_profile_id
      and revoked_at is null and expires_at > clock_timestamp() and 'write:planning-items:github-sync' = any(scopes)) then
      raise exception using errcode = 'P0005', message = 'planning github projection scope is missing';
    end if;
  end if;
  if p_command is not null and jsonb_typeof(p_command) <> 'object' then
    raise exception using errcode = '22023', message = 'planning github projection command is invalid';
  end if;
  if p_command is not null and not coalesce((v_result->>'replayed')::boolean, false) then
    if jsonb_typeof(p_command->'createIfMissing') is distinct from 'boolean'
       or p_command - 'createIfMissing' <> '{}'::jsonb then
      raise exception using errcode = '22023', message = 'planning github projection command is invalid';
    end if;
    perform public.enqueue_planning_github_projection_request(v_operation_id, p_item_id, p_profile_id,
      (p_command->>'createIfMissing')::boolean, 'team_update', p_token_id, p_idempotency_key, null);
    v_result := jsonb_set(v_result, '{githubSync}', jsonb_build_object('status', 'accepted'), true);
    update public.team_planning_item_update_requests set response = v_result
    where token_id = p_token_id and idempotency_key = p_idempotency_key;
  end if;
  return v_result || jsonb_build_object('projectionOperationId', v_operation_id);
end;
$$;
revoke all on function workspace_private.attach_kanban_update_projection(uuid, text, text, uuid, jsonb, jsonb)
  from public, anon, authenticated, service_role;

create or replace function public.update_team_planning_item_with_projection_transaction(
  p_token_id uuid,
  p_profile_id text,
  p_item_type text,
  p_item_id text,
  p_expected_updated_at timestamptz,
  p_idempotency_key uuid,
  p_request_hash text,
  p_patch jsonb default '{}'::jsonb,
  p_changed_fields jsonb default '[]'::jsonb,
  p_system_effects jsonb default '[]'::jsonb,
  p_projection_command jsonb default null,
  p_request_ip text default null,
  p_user_agent text default null
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_result jsonb;
begin
  v_result := public.update_team_planning_item_transaction(p_token_id, p_profile_id, p_item_type, p_item_id,
    p_expected_updated_at, p_idempotency_key, p_request_hash, p_patch, p_changed_fields, p_system_effects, p_request_ip, p_user_agent);
  return workspace_private.attach_kanban_update_projection(p_token_id, p_profile_id, p_item_id, p_idempotency_key,
    p_projection_command, v_result);
end;
$$;

create or replace function public.mutate_team_planning_reparent_command_transaction(
  p_token_id uuid,
  p_profile_id text,
  p_item_id text,
  p_item_type text,
  p_expected_updated_at timestamptz,
  p_parent_task_id text,
  p_expected_parent_updated_at timestamptz,
  p_idempotency_key uuid,
  p_request_hash text,
  p_changed_field text,
  p_request_ip text default null,
  p_user_agent text default null
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_token public.team_task_intake_tokens;
  v_existing public.team_planning_item_update_requests;
  v_before public.tasks;
  v_after jsonb;
  v_response jsonb;
  v_effects jsonb := '[]'::jsonb;
  v_changed boolean;
begin
  if p_expected_updated_at is null or p_idempotency_key is null or coalesce(p_request_hash, '') !~ '^[a-f0-9]{64}$'
     or p_changed_field is distinct from 'parentTaskId' then
    raise exception using errcode = '22023', message = 'team planning parent change input is invalid';
  end if;
  select * into v_token from public.team_task_intake_tokens where id = p_token_id and profile_id = p_profile_id for update;
  if not found or v_token.revoked_at is not null or v_token.expires_at <= clock_timestamp() then
    raise exception using errcode = 'P0004', message = 'planning items token is inactive';
  end if;
  if not ('write:planning-items:update' = any(v_token.scopes)) then
    raise exception using errcode = 'P0005', message = 'planning items update scope is missing';
  end if;
  select * into v_existing from public.team_planning_item_update_requests
  where token_id = p_token_id and idempotency_key = p_idempotency_key;
  if found then
    if v_existing.response->>'commandKind' is distinct from 'changeParent' then
      raise exception using errcode = 'P0013', message = 'idempotency key conflict';
    end if;
    return public.update_team_planning_item_transaction(p_token_id, p_profile_id, p_item_type, p_item_id,
      p_expected_updated_at, p_idempotency_key, p_request_hash);
  end if;
  select * into v_before from public.tasks where id = p_item_id;
  v_after := public.mutate_planning_reparent_command_transaction(p_item_id, p_item_type, p_expected_updated_at,
    p_parent_task_id, p_expected_parent_updated_at, p_profile_id)->'task';
  v_changed := v_before.parent_task_id is distinct from v_after->>'parent_task_id';
  if v_before.approval_status is distinct from v_after->>'approval_status' then
    v_effects := jsonb_build_array(
      jsonb_build_object('field','approvalStatus','before',v_before.approval_status,'after',v_after->>'approval_status',
        'reason','Die neue Epic-Zuordnung erfordert eine Freigabe.'),
      jsonb_build_object('field','approvalRevision','before',v_before.approval_revision,'after',(v_after->>'approval_revision')::integer,
        'reason','Neue Freigabe-Revision.'));
  end if;
  if v_changed and p_item_type in ('deliverable','sub_issue') then
    v_effects := jsonb_build_array(jsonb_build_object('field','githubIssueSyncStatus','before',v_before.github_issue_sync_status,
      'after',v_after->>'github_issue_sync_status','reason','Die neue Zuordnung wird mit GitHub abgeglichen.'));
  end if;
  v_response := jsonb_build_object('replayed',false,'commandKind','changeParent','itemType',p_item_type,'item',v_after,
    'changedFields',case when v_changed then jsonb_build_array(p_changed_field) else '[]'::jsonb end,'systemEffects',v_effects);
  insert into public.team_planning_item_update_requests(token_id,profile_id,item_type,item_id,expected_updated_at,idempotency_key,request_hash,response)
  values (p_token_id,p_profile_id,p_item_type,p_item_id,p_expected_updated_at,p_idempotency_key,p_request_hash,v_response);
  return v_response;
end;
$$;

create or replace function public.mutate_team_planning_reparent_with_projection_transaction(
  p_token_id uuid,
  p_profile_id text,
  p_item_id text,
  p_item_type text,
  p_expected_updated_at timestamptz,
  p_parent_task_id text,
  p_expected_parent_updated_at timestamptz,
  p_idempotency_key uuid,
  p_request_hash text,
  p_changed_field text,
  p_projection_command jsonb default null,
  p_request_ip text default null,
  p_user_agent text default null
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_result jsonb;
begin
  v_result := public.mutate_team_planning_reparent_command_transaction(p_token_id, p_profile_id, p_item_id, p_item_type,
    p_expected_updated_at, p_parent_task_id, p_expected_parent_updated_at, p_idempotency_key, p_request_hash,
    p_changed_field, p_request_ip, p_user_agent);
  return workspace_private.attach_kanban_update_projection(p_token_id, p_profile_id, p_item_id, p_idempotency_key,
    p_projection_command, v_result);
end;
$$;

CREATE OR REPLACE FUNCTION "public"."finalize_planning_github_projection_request"("p_request_id" "uuid", "p_lock_token" "uuid", "p_succeeded" boolean, "p_result" "jsonb", "p_error_message" "text" DEFAULT NULL::"text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET search_path = ''
    AS $$
declare
  v_request public.planning_github_projection_outbox%rowtype;
  v_error text := left(nullif(trim(coalesce(p_error_message, '')), ''), 2000);
  v_next_status text;
  v_result jsonb := p_result - array['baseTaskRevision','taskRevision'];
  v_projected_revision timestamptz;
begin
  select * into v_request from public.planning_github_projection_outbox
  where id = p_request_id for update;
  if not found then raise exception using errcode = 'P0002', message = 'planning github projection request not found'; end if;
  if v_request.status <> 'processing' or v_request.lock_token is distinct from p_lock_token then
    raise exception using errcode = 'P0001', message = 'planning github projection lease changed';
  end if;
  if not p_succeeded and v_error is null then
    raise exception using errcode = '22023', message = 'planning github projection error is required';
  end if;
  if v_request.receipt_kind = 'team_update' and p_result ?& array['baseTaskRevision','taskRevision']
     and (p_result->>'baseTaskRevision')::timestamptz = v_request.source_revision_token::timestamptz then
    v_projected_revision := (p_result->>'taskRevision')::timestamptz;
  end if;
  v_next_status := case when p_succeeded then 'completed' when v_request.attempts >= 5 then 'failed' else 'retry_scheduled' end;
  update public.planning_github_projection_outbox
  set status = v_next_status,
      available_at = case when v_next_status = 'retry_scheduled'
        then clock_timestamp() + make_interval(secs => least(3600, (power(2, least(attempts, 6)) * 60)::integer))
        else available_at end,
      locked_at = null, lock_token = null,
      completed_at = case when v_next_status = 'completed' then clock_timestamp() else null end,
      status_reason = case when v_next_status = 'completed' then 'delivered' when v_next_status = 'failed' then 'delivery_failed' else 'retry_after_error' end,
      result = v_result, last_error = case when p_succeeded then null else v_error end,
      updated_at = clock_timestamp()
  where id = p_request_id returning * into v_request;

  if v_request.receipt_kind = 'team_create' then
    update public.team_task_intake_batches batch
    set response_tasks = jsonb_set(batch.response_tasks,
      array[v_request.receipt_item_index::text, 'githubSync'], v_result, true)
    where batch.token_id = v_request.receipt_token_id
      and batch.idempotency_key = v_request.receipt_idempotency_key;
  elsif v_request.receipt_kind = 'team_update' then
    update public.team_planning_item_update_requests receipt
    set response = jsonb_set(receipt.response, '{githubSync}', v_result, true)
      || case when v_projected_revision is not null then jsonb_build_object('projectionTaskRevision', v_projected_revision)
         else '{}'::jsonb end
    where receipt.token_id = v_request.receipt_token_id
      and receipt.idempotency_key = v_request.receipt_idempotency_key;
  end if;
  return to_jsonb(v_request);
end;
$$;

create or replace function workspace_private.mutate_kanban_relationship(
  p_operation text,
  p_task_id text,
  p_related_task_id text,
  p_relation_type text,
  p_relation_id bigint,
  p_note text,
  p_expected_updated_at timestamptz,
  p_actor_profile_id text,
  p_request_ip text,
  p_user_agent text,
  p_administrator_correction boolean
)
returns jsonb
language plpgsql set search_path = ''
as $$
declare
  v_role text;
  v_source public.tasks;
  v_related public.tasks;
  v_relation public.task_relationship_edges;
  v_other_id text;
  v_relation_type text;
begin
  if p_operation is null or p_operation not in ('add','remove') or nullif(btrim(p_task_id), '') is null
     or char_length(coalesce(p_note, '')) > 500
     or (p_operation = 'add' and (nullif(btrim(p_related_task_id), '') is null or p_task_id = p_related_task_id
       or p_relation_id is not null or p_relation_type is null or p_relation_type not in ('blocked_by','blocks','relates_to')))
     or (p_operation = 'remove' and (p_relation_id is null or p_relation_id <= 0)) then
    raise exception using errcode = '22023', message = 'planning relationship command is invalid';
  end if;
  if p_administrator_correction then
    if public.require_active_administrator_profile() is distinct from p_actor_profile_id then
      raise insufficient_privilege using message = 'active administrator access required';
    end if;
  else
    v_role := workspace_private.kanban_revision_role(p_actor_profile_id);
  end if;

  if p_operation = 'add' then
    v_other_id := p_related_task_id;
    v_relation_type := p_relation_type;
  else
    select * into v_relation from public.task_relationship_edges where id = p_relation_id for update;
    if not found then raise exception using errcode = 'P0002', message = 'planning relationship not found'; end if;
    if p_task_id not in (v_relation.task_id, v_relation.related_task_id) then
      raise exception using errcode = 'P0006', message = 'planning relationship does not belong to task';
    end if;
    v_other_id := case when p_task_id = v_relation.task_id then v_relation.related_task_id else v_relation.task_id end;
    v_relation_type := v_relation.relation_type;
  end if;

  perform id from public.tasks where id in (p_task_id, v_other_id) and project_id = 'findmydoc-founder-execution'
  order by case task_type when 'epic' then 0 when 'initiative' then 1 when 'deliverable' then 2 else 3 end, id for no key update;
  select * into v_source from public.tasks where id = p_task_id and project_id = 'findmydoc-founder-execution';
  if not found then raise exception using errcode = 'P0002', message = 'planning item not found'; end if;
  select * into v_related from public.tasks where id = v_other_id and project_id = v_source.project_id;
  if not found then raise exception using errcode = 'P0002', message = 'related planning item not found'; end if;
  if v_source.trashed_at is not null then raise exception using errcode = 'P0010', message = 'planning item is trashed'; end if;
  if v_related.trashed_at is not null then raise exception using errcode = 'P0011', message = 'related planning item is trashed'; end if;
  if exists (select 1 from public.tasks where id in (v_source.id, v_related.id, v_source.parent_task_id, v_related.parent_task_id)
    and project_id = v_source.project_id and status = 'Erledigt') then
    raise exception using errcode = 'P0016', message = 'completed relationship planning item is locked';
  end if;
  if p_expected_updated_at is not null and v_source.updated_at is distinct from p_expected_updated_at then
    raise exception using errcode = 'P0001', message = 'planning item was changed concurrently';
  end if;

  if v_role = 'founder' then
    if v_source.task_type not in ('deliverable','sub_issue') or v_relation_type <> 'blocked_by'
       or (p_operation = 'remove' and v_relation.task_id <> p_task_id) then
      raise exception using errcode = 'P0006', message = 'planning relationship mutation is forbidden';
    end if;
    if not workspace_private.kanban_dependency_responsibility(v_source, p_actor_profile_id) then
      raise exception using errcode = 'P0006', message = 'planning relationship mutation requires current responsibility';
    end if;
  end if;
  if p_administrator_correction then perform public.require_active_administrator_profile(); end if;

  if p_operation = 'add' then
    if exists (select 1 from public.task_relationship_edges where task_id = p_task_id
      and related_task_id = v_other_id and relation_type = v_relation_type) then
      raise exception using errcode = 'P0003', message = 'planning relationship already exists';
    end if;
    insert into public.task_relationship_edges (task_id, related_task_id, relation_type, note, created_by)
    values (p_task_id, v_other_id, v_relation_type, nullif(btrim(p_note), ''), p_actor_profile_id)
    returning * into v_relation;
  else
    delete from public.task_relationship_edges where id = p_relation_id returning * into v_relation;
  end if;
  update public.tasks set github_issue_sync_status = 'not_synced', github_issue_sync_error = null, updated_at = clock_timestamp()
  where id in (p_task_id, v_other_id) and task_type in ('deliverable','sub_issue');
  insert into public.audit_log (actor_profile_id, action, entity_type, entity_id, before_data, after_data, request_ip, user_agent)
  values (p_actor_profile_id, case when p_operation = 'add' then 'task.relationship_created' else 'task.relationship_deleted' end,
    'task',p_task_id,case when p_operation = 'remove' then to_jsonb(v_relation) end,
    case when p_operation = 'add' then jsonb_build_object('relationType',v_relation_type,'relatedTaskId',v_other_id,'note',coalesce(v_relation.note,'')) end,
    p_request_ip,p_user_agent);
  return jsonb_build_object('operation',p_operation,'relation',to_jsonb(v_relation),
    'affectedItemIds',jsonb_build_array(v_relation.task_id,v_relation.related_task_id));
end;
$$;
revoke all on function workspace_private.mutate_kanban_relationship(text, text, text, text, bigint, text, timestamptz, text, text, text, boolean)
  from public, anon, authenticated, service_role;

create or replace function public.mutate_planning_relationship_transaction(
  p_operation text,
  p_task_id text,
  p_related_task_id text,
  p_relation_type text,
  p_relation_id bigint,
  p_note text,
  p_expected_updated_at timestamptz,
  p_actor_profile_id text,
  p_request_ip text default null,
  p_user_agent text default null
)
returns jsonb
language sql security definer set search_path = ''
as $$
  select workspace_private.mutate_kanban_relationship(p_operation,p_task_id,p_related_task_id,p_relation_type,p_relation_id,
    p_note,p_expected_updated_at,p_actor_profile_id,p_request_ip,p_user_agent,false);
$$;

create or replace function public.mutate_administrator_planning_relationship_transaction(
  p_operation text,
  p_task_id text,
  p_related_task_id text,
  p_relation_type text,
  p_relation_id bigint,
  p_note text,
  p_expected_updated_at timestamptz,
  p_actor_profile_id text,
  p_request_ip text default null,
  p_user_agent text default null
)
returns jsonb
language sql security definer set search_path = ''
as $$
  select workspace_private.mutate_kanban_relationship(p_operation,p_task_id,p_related_task_id,p_relation_type,p_relation_id,
    p_note,p_expected_updated_at,p_actor_profile_id,p_request_ip,p_user_agent,true);
$$;

-- Keep the existing dependency command and route all replays through the same
-- live actor and revision checks used by other Personal Planning updates.
alter function public.mutate_team_planning_dependency_transaction(uuid, uuid, text, text, text, text, text, bigint, text, timestamptz, text, text, text)
  set schema workspace_private;
revoke all on function workspace_private.mutate_team_planning_dependency_transaction(uuid, uuid, text, text, text, text, text, bigint, text, timestamptz, text, text, text)
  from public, anon, authenticated, service_role;

create function public.mutate_team_planning_dependency_transaction(
  p_token_id uuid,
  p_idempotency_key uuid,
  p_request_hash text,
  p_operation text,
  p_task_id text,
  p_related_task_id text,
  p_relation_type text,
  p_relation_id bigint,
  p_note text,
  p_expected_updated_at timestamptz,
  p_actor_profile_id text,
  p_request_ip text default null,
  p_user_agent text default null
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_token public.team_task_intake_tokens;
  v_request public.team_planning_item_update_requests;
begin
  select * into v_token from public.team_task_intake_tokens where id = p_token_id and profile_id = p_actor_profile_id for update;
  if not found or v_token.revoked_at is not null or v_token.expires_at <= clock_timestamp() then
    raise exception using errcode = 'P0004', message = 'planning items token is inactive';
  end if;
  if not ('write:planning-items:update' = any(v_token.scopes)) then
    raise exception using errcode = 'P0005', message = 'planning items update scope is missing';
  end if;
  select * into v_request from public.team_planning_item_update_requests
  where token_id = p_token_id and idempotency_key = p_idempotency_key;
  if found then
    if v_request.response->>'commandKind' is distinct from 'dependency' then
      raise exception using errcode = 'P0003', message = 'idempotency key conflict';
    end if;
    return public.update_team_planning_item_transaction(p_token_id, p_actor_profile_id, v_request.item_type, p_task_id,
      p_expected_updated_at, p_idempotency_key, p_request_hash);
  end if;
  return workspace_private.mutate_team_planning_dependency_transaction(p_token_id, p_idempotency_key, p_request_hash,
    p_operation,p_task_id,p_related_task_id,p_relation_type,p_relation_id,p_note,p_expected_updated_at,
    p_actor_profile_id,p_request_ip,p_user_agent);
end;
$$;
revoke all on function public.mutate_team_planning_dependency_transaction(uuid, uuid, text, text, text, text, text, bigint, text, timestamptz, text, text, text)
  from public, anon, authenticated;
grant execute on function public.mutate_team_planning_dependency_transaction(uuid, uuid, text, text, text, text, text, bigint, text, timestamptz, text, text, text)
  to service_role;

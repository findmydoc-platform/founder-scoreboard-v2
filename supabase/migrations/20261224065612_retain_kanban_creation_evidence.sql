-- Include the ordered evidence list in the existing creation replay fingerprint.
-- The delivery wrapper validates links and writes their rows in the same transaction.
CREATE OR REPLACE FUNCTION "public"."create_task_transaction"("p_task_insert" "jsonb", "p_relation_type" "text" DEFAULT NULL::"text", "p_related_task_id" "text" DEFAULT NULL::"text", "p_relation_note" "text" DEFAULT NULL::"text", "p_activity_message" "text" DEFAULT 'Task created'::"text", "p_relation_activity_message" "text" DEFAULT NULL::"text", "p_notifications" "jsonb" DEFAULT '[]'::"jsonb", "p_actor_profile_id" "text" DEFAULT NULL::"text", "p_request_ip" "text" DEFAULT NULL::"text", "p_user_agent" "text" DEFAULT NULL::"text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $_$
declare
  v_insert jsonb := coalesce(p_task_insert, '{}'::jsonb);
  v_allowed_columns constant text[] := array[
    'acceptance_criteria',
    'assignee',
    'carryover_count',
    'carryover_reason',
    'carried_from_sprint_id',
    'carried_from_task_id',
    'created_by',
    'creation_request_id',
    'fixed_date',
    'definition_of_done',
    'description',
    'dod_template_version',
    'estimate_hours',
    'evidence_link',
    'evidence_links',
    'evidence_required',
    'github_issue_number',
    'github_issue_url',
    'github_repo',
    'github_issue_sync_status',
    'id',
    'intended_outcome',
    'issue_number',
    'issue_url',
    'milestone_id',
    'original_sprint_id',
    'owner',
    'package_id',
    'parent_task_id',
    'priority',
    'problem_statement',
    'project_id',
    'review_owner_profile_id',
    'review_status',
    'score_final',
    'score_points',
    'score_relevant',
    'scope_constraints',
    'sort_order',
    'sprint_id',
    'status',
    'task_type',
    'title',
    'workstream'
  ];
  v_task_id text := nullif(trim(v_insert->>'id'), '');
  v_creation_request_id text := nullif(trim(v_insert->>'creation_request_id'), '');
  v_request_payload jsonb;
  v_request_fingerprint jsonb;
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
  select to_jsonb(task) into v_task
  from public.tasks as task
  where task.creation_request_id = v_creation_request_id
  for share;

  if v_task is not null then
    if (v_task->'creation_request_payload') is distinct from v_request_fingerprint then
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
    'insert into public.tasks (%s) select %s returning to_jsonb(tasks)',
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
  v_manual_links jsonb;
  v_result jsonb;
  v_task jsonb;
begin
  if jsonb_typeof(p_task_insert) is distinct from 'object'
     or p_task_insert->>'project_id' is distinct from 'findmydoc-founder-execution'
     or v_type is null or v_type not in ('deliverable','sub_issue')
     or coalesce(p_task_insert->>'status', 'Offen') <> 'Offen' or p_approve_now
     or p_task_insert - array['id','project_id','task_type','title','description','status','priority','owner','assignee',
          'problem_statement','intended_outcome','scope_constraints','acceptance_criteria','fixed_date','workstream',
          'github_repo','github_issue_sync_status','parent_task_id','created_by','sort_order','creation_request_id','evidence_links'] <> '{}'::jsonb then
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

  v_manual_links := workspace_private.normalize_kanban_manual_evidence(null::public.tasks, p_task_insert);
  v_result := public.create_task_transaction(
    (p_task_insert - 'evidence_links') || jsonb_build_object('status', 'Offen',
      'priority', coalesce(p_task_insert->>'priority', 'P2'), 'parent_task_id', v_parent_id,
      'created_by', p_actor_profile_id, 'github_issue_sync_status', 'not_synced')
      || case when v_manual_links = '[]'::jsonb then '{}'::jsonb
              else jsonb_build_object('evidence_links', v_manual_links) end,
    p_relation_type, p_related_task_id, p_relation_note, p_activity_message, p_relation_activity_message,
    p_notifications, p_actor_profile_id, p_request_ip, p_user_agent);
  v_task := v_result->'task';
  if (v_result->>'replayed')::boolean then
    v_manual_links := workspace_private.kanban_manual_evidence(jsonb_populate_record(null::public.tasks, v_task));
  elsif v_manual_links <> '[]'::jsonb then
    perform public.replace_task_evidence_links(v_task->>'id', v_manual_links);
  end if;
  return jsonb_set(v_result, '{task}', v_task || jsonb_build_object(
    'evidence_links', v_manual_links, 'evidence_link', v_manual_links->>0));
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

    if v_type is null or v_type not in ('epic', 'initiative', 'deliverable', 'sub_issue')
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
    if v_item - (array['clientId','itemType','title','description','ownerId','parentTaskId','status'] || case v_type
      when 'epic' then array['targetDate']
      when 'initiative' then array['targetDate','priority','intendedOutcome','scopeConstraints','acceptanceCriteria',
        'accountableProfileId','responsibleProfileIds','consultedProfileIds','informedProfileIds']
      when 'deliverable' then array['evidenceLinks','problemStatement','intendedOutcome','scopeConstraints','acceptanceCriteria',
        'githubRepo','priority','workstream','fixedDate']
      else array['evidenceLinks','problemStatement','intendedOutcome','scopeConstraints','acceptanceCriteria','githubRepo']
    end) <> '{}'::jsonb then
      raise exception using errcode = '22023', message = 'planning item contains unsupported creation fields';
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
        'evidence_links', coalesce(v_item->'evidenceLinks', '[]'::jsonb),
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

update public.planning_prompt_templates as template
set text = seed.replacement_text, version = template.version + 1
from (values
    ('deliverable', $prompt$Ordne das Deliverable einer bestehenden Initiative zu. Beschreibe den aktuellen Zustand, das konkrete Problem und warum es jetzt relevant ist. Formuliere als Intended Outcome das überprüfbare Ergebnis, für das der Owner verantwortlich ist.

Nenne verbindliche Randbedingungen unter Scope & Constraints. Formuliere getrennte Acceptance Criteria für den fertigen Zustand und beschränke sie auf Punkte, die der Owner beeinflussen kann. Lass die Wahl der Arbeitsschritte und des Prüfverfahrens beim Owner, soweit keine belegte Vorgabe sie festlegt.

Halte Evidence und Definition of Done getrennt. Benenne den erforderlichen Nachweis und verweise bei Bedarf auf gemeinsame Qualitätsstandards.$prompt$, $prompt$Verwende eine passende, nicht abgelehnte Initiative, wenn der Zusammenhang belegt ist. Ein Deliverable kann auch ohne Initiative im Backlog beginnen.

Beschreibe im Problem Statement den aktuellen Zustand, das konkrete Problem und warum es jetzt relevant ist. Formuliere im Intended Outcome das überprüfbare Ergebnis. Nenne unter Scope & Constraints die verbindlichen Randbedingungen. Definiere unter Acceptance Criteria prüfbare Bedingungen, die die zuständige Person beeinflussen kann. Nutze das freie Beschreibungsfeld für zusätzlichen Kontext und vorhandene Quellen.

Überlasse die Arbeitsschritte und das Prüfverfahren der zuständigen Person, soweit keine belegte Vorgabe sie festlegt. Übernimm bekannte Nachweis-Links separat und erfinde keine Nachweise.$prompt$),
    ('sub_issue', $prompt$Ordne das Sub-Issue einem bestehenden, freigegebenen Deliverable zu. Gib dem Arbeitsschritt einen konkreten Titel. Ergänze kurzen Kontext und technische Details, soweit sie bei der Ausführung helfen. Halte das Sub-Issue klein genug, um den Arbeitsschritt einzeln zu erledigen.

Ergänze einen Arbeitsauftrag nur bei Bedarf. Verwende die Abschnitte des Deliverables dabei als optionalen Kontext. Aus dem Arbeitsauftrag entstehen keine zusätzlichen Pflichtnachweise, Reviews oder Qualitätsfreigaben.$prompt$, $prompt$Ordne das Sub-Issue einem bestehenden offenen Deliverable zu. Gib dem Arbeitsschritt einen konkreten Titel. Ergänze freien Kontext, eine Problembeschreibung, ein erwartetes Ergebnis, verbindliche Grenzen und Abnahmekriterien, soweit sie für den einzelnen Schritt hilfreich sind.

Übernimm bekannte Nachweis-Links separat. Sub-Issues können ohne Nachweis abgeschlossen werden.$prompt$)
) as seed(kind, original_text, replacement_text)
where template.kind = seed.kind and template.version = 1 and template.text = seed.original_text;

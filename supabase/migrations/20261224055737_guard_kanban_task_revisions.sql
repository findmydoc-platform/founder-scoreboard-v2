-- Manual evidence and provider PRs can only be written by trusted transactions.
revoke insert, update, delete on public.task_links from public, anon, authenticated;
drop policy if exists task_links_write_authorized on public.task_links;

create or replace function workspace_private.lock_evidence_link_tasks()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  -- Projection and manual revisions already lock the source task. Take the same
  -- lock here to cover other trusted maintenance of the link table as well.
  perform id from public.tasks
  where id in (case when tg_op <> 'INSERT' then old.task_id end,
               case when tg_op <> 'DELETE' then new.task_id end)
  order by id for no key update;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function workspace_private.lock_evidence_link_tasks() from public, anon, authenticated, service_role;
create or replace trigger task_links_lock_evidence_sources
before insert or update or delete on public.task_links
for each row execute function workspace_private.lock_evidence_link_tasks();

create or replace function workspace_private.valid_completion_url(p_url text)
returns boolean
language plpgsql immutable strict set search_path = ''
as $$
declare
  v_authority text[];
  v_host text;
begin
  if length(p_url) > 2048 or p_url ~ '[[:space:][:cntrl:]\\]' then return false; end if;
  v_authority := regexp_match(p_url,
    '^https?://(?:[^/@?#]+@)?(\[[0-9a-f:.]+\]|[a-z0-9_][a-z0-9_.-]*)(?::([0-9]{1,5}))?(?:[/?#].*)?$', 'i');
  if v_authority is null or coalesce(v_authority[2]::integer, 0) > 65535 then return false; end if;
  v_host := v_authority[1];
  if left(v_host, 1) = '[' then
    return family(substring(v_host from 2 for length(v_host) - 2)::inet) = 6;
  end if;
  if v_host ~ '^[0-9]+(?:\.[0-9]+){3}\.?$' then
    return family(rtrim(v_host, '.')::inet) = 4;
  end if;
  return true;
exception when invalid_text_representation then
  return false;
end;
$$;
revoke all on function workspace_private.valid_completion_url(text) from public, anon, authenticated, service_role;

create or replace function workspace_private.kanban_manual_evidence(p_task public.tasks)
returns jsonb
language sql stable set search_path = ''
as $$
  select coalesce((
    select jsonb_agg(url order by position, id)
    from (
      select distinct on (lower(url)) id, url, position
      from public.task_links
      where task_id = p_task.id and type = 'evidence'
      order by lower(url), position, id
    ) links
  ), case when nullif(btrim(p_task.evidence_link), '') is not null
          then jsonb_build_array(btrim(p_task.evidence_link)) else '[]'::jsonb end);
$$;
revoke all on function workspace_private.kanban_manual_evidence(public.tasks) from public, anon, authenticated, service_role;

create or replace function workspace_private.normalize_kanban_manual_evidence(p_task public.tasks, p_patch jsonb)
returns jsonb
language plpgsql stable set search_path = ''
as $$
declare
  v_patch jsonb := coalesce(p_patch, '{}'::jsonb);
  v_link text;
  v_current_links jsonb;
  v_manual_links jsonb;
begin
  if not (v_patch ?| array['evidence_links', 'evidence_link']) then
    return workspace_private.kanban_manual_evidence(p_task);
  end if;
  if v_patch ? 'evidence_links' and v_patch ? 'evidence_link' then
    raise exception using errcode = '22023', message = 'manual evidence accepts one link or a replacement list';
  end if;
  if v_patch ? 'evidence_links' then
    v_manual_links := v_patch->'evidence_links';
  else
    v_current_links := workspace_private.kanban_manual_evidence(p_task);
    if v_patch->'evidence_link' = 'null'::jsonb or btrim(v_patch->>'evidence_link') = '' then
      if v_current_links <> '[]'::jsonb then
        raise exception using errcode = '22023', message = 'clearing manual evidence requires the replacement list';
      end if;
      v_manual_links := '[]'::jsonb;
    elsif jsonb_typeof(v_patch->'evidence_link') <> 'string' then
      raise exception using errcode = '22023', message = 'manual evidence link must be a URL';
    else
      v_link := btrim(v_patch->>'evidence_link');
      v_manual_links := jsonb_build_array(v_link) || coalesce((
        select jsonb_agg(entry.url order by entry.position)
        from jsonb_array_elements_text(v_current_links) with ordinality as entry(url, position)
        where entry.position > 1 and lower(entry.url) <> lower(v_link)
      ), '[]'::jsonb);
    end if;
  end if;
  if jsonb_typeof(v_manual_links) <> 'array' then
    raise exception using errcode = '22023', message = 'manual evidence links must be a list';
  end if;
  if jsonb_array_length(v_manual_links) > 20 then
    raise exception using errcode = '22023', message = 'manual evidence accepts at most 20 links';
  end if;
  if exists (select 1 from jsonb_array_elements(v_manual_links) entry
    where jsonb_typeof(entry) <> 'string' or not workspace_private.valid_completion_url(btrim(entry #>> '{}'))) then
    raise exception using errcode = '22023', message = 'manual evidence links must be valid HTTP or HTTPS URLs';
  end if;
  select coalesce(jsonb_agg(btrim(entry.url) order by entry.position), '[]'::jsonb)
    into v_manual_links from jsonb_array_elements_text(v_manual_links) with ordinality as entry(url, position);
  if (select count(distinct lower(url)) from jsonb_array_elements_text(v_manual_links) as entry(url))
     <> jsonb_array_length(v_manual_links) then
    raise exception using errcode = '22023', message = 'manual evidence links must not contain duplicates';
  end if;
  return v_manual_links;
end;
$$;
revoke all on function workspace_private.normalize_kanban_manual_evidence(public.tasks, jsonb) from public, anon, authenticated, service_role;

create or replace function workspace_private.kanban_completion_evidence(p_task public.tasks, p_manual_links jsonb)
returns jsonb
language sql stable set search_path = ''
as $$
  with evidence_tasks as (
    select p_task.id id, case when p_manual_links is null then p_task.evidence_link end legacy_link, p_task.issue_url issue_url, p_task.github_issue_url github_issue_url, 0 priority
    union all
    select id, evidence_link, issue_url, github_issue_url, 1
    from public.tasks
    where p_task.task_type = 'deliverable' and parent_task_id = p_task.id and project_id = p_task.project_id
      and task_type = 'sub_issue' and trashed_at is null
  ), evidence as (
    select source.id task_id, source.priority, 1 kind, -1 position, 0::bigint link_id, btrim(source.legacy_link) url
    from evidence_tasks source
    where btrim(source.legacy_link) is distinct from btrim(source.issue_url)
      and btrim(source.legacy_link) is distinct from btrim(source.github_issue_url)
    union all
    select source.id, source.priority, case when link.type = 'evidence' then 0 else 2 end,
      link.position, link.id, btrim(link.url)
    from evidence_tasks source
    join public.task_links link on link.task_id = source.id
    where (link.type = 'evidence' and (source.priority > 0 or p_manual_links is null)
             and btrim(link.url) is distinct from btrim(source.issue_url)
             and btrim(link.url) is distinct from btrim(source.github_issue_url))
       or (link.type = 'github_pull_request'
             and link.metadata->>'repository' ~ '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$'
             and link.metadata->>'number' ~ '^[1-9][0-9]*$'
             and link.metadata->>'status' in ('open', 'merged', 'closed')
             and lower(btrim(link.url)) = 'https://github.com/' || lower(link.metadata->>'repository') || '/pull/' || (link.metadata->>'number'))
    union all
    select p_task.id, 0, 0, entry.position::integer, 0::bigint, entry.url
    from jsonb_array_elements_text(p_manual_links) with ordinality as entry(url, position)
    where btrim(entry.url) is distinct from btrim(p_task.issue_url)
      and btrim(entry.url) is distinct from btrim(p_task.github_issue_url)
  )
  select jsonb_build_object('url', url, 'sourceTaskId', task_id,
    'sourceKind', case when priority = 0 then 'deliverable' else 'sub_issue' end)
  from evidence
  where workspace_private.valid_completion_url(url)
  order by priority, task_id, kind, position, link_id
  limit 1;
$$;
revoke all on function workspace_private.kanban_completion_evidence(public.tasks, jsonb) from public, anon, authenticated, service_role;

create or replace function workspace_private.kanban_revision_role(p_actor_profile_id text)
returns text
language plpgsql set search_path = ''
as $$
declare
  v_role text;
begin
  select platform_role into v_role from public.profiles
  where id = p_actor_profile_id and auth_user_id is not null for share;
  if not found or v_role is null or v_role not in ('ceo', 'deputy', 'founder') then
    raise exception using errcode = 'P0006', message = 'planning revise actor is not allowed';
  end if;
  return v_role;
end;
$$;
revoke all on function workspace_private.kanban_revision_role(text) from public, anon, authenticated, service_role;

create or replace function workspace_private.lock_kanban_revision_task(p_task_id text)
returns public.tasks
language plpgsql set search_path = ''
as $$
declare
  v_parent_id text;
  v_initial_type text;
  v_task public.tasks;
begin
  select parent_task_id, task_type into v_parent_id, v_initial_type
  from public.tasks where id = p_task_id and project_id = 'findmydoc-founder-execution';
  if v_initial_type = 'sub_issue' then
    -- Acquire the parent before the child, matching the completion lock order.
    perform id from public.tasks where id = v_parent_id for share;
  end if;
  select * into v_task from public.tasks
  where id = p_task_id and project_id = 'findmydoc-founder-execution' for no key update;
  if not found then raise exception using errcode = 'P0002', message = 'task not found'; end if;
  if v_task.trashed_at is not null then raise exception using errcode = 'P0003', message = 'task is trashed'; end if;
  if v_task.task_type is distinct from v_initial_type
     or (v_initial_type = 'sub_issue' and v_task.parent_task_id is distinct from v_parent_id) then
    raise exception using errcode = 'P0001', message = 'planning item was changed concurrently';
  end if;
  return v_task;
end;
$$;
revoke all on function workspace_private.lock_kanban_revision_task(text) from public, anon, authenticated, service_role;

create or replace function workspace_private.kanban_dependency_responsibility(p_task public.tasks, p_actor_profile_id text)
returns boolean
language sql stable set search_path = ''
as $$
  select p_actor_profile_id is not null and p_task.task_type in ('deliverable','sub_issue') and (
    coalesce(nullif(btrim(p_task.assignee), ''), nullif(btrim(p_task.owner), ''), '') = p_actor_profile_id
    or exists (
      select 1 from public.tasks initiative
      left join public.planning_item_raci_assignments assignment
        on assignment.task_id = initiative.id and assignment.role = 'accountable'
      where initiative.id = case when p_task.task_type = 'deliverable' then p_task.parent_task_id else (
        select parent_task_id from public.tasks where id = p_task.parent_task_id and project_id = p_task.project_id
          and task_type = 'deliverable' and trashed_at is null) end
        and initiative.task_type = 'initiative' and initiative.project_id = p_task.project_id and initiative.trashed_at is null
        and coalesce(assignment.profile_id, initiative.owner) = p_actor_profile_id
    )
  );
$$;
revoke all on function workspace_private.kanban_dependency_responsibility(public.tasks, text) from public, anon, authenticated, service_role;

create or replace function workspace_private.require_kanban_revision_actor(
  p_task public.tasks, p_patch jsonb, p_actor_profile_id text, p_role text, p_administrator_correction boolean
)
returns void
language plpgsql set search_path = ''
as $$
begin
  if p_role in ('ceo', 'deputy') then return; end if;
  if p_patch ?| array['priority', 'owner', 'assignee'] then
    raise exception using errcode = 'P0006', message = 'planning priority and assignment require ceo or deputy';
  end if;
  if p_role = 'founder'
     and coalesce(nullif(btrim(p_task.assignee), ''), nullif(btrim(p_task.owner), '')) = p_actor_profile_id then
    return;
  end if;
  if p_administrator_correction and not (p_patch ?| array['placement', 'status']) then return; end if;
  raise exception using errcode = 'P0006', message = 'delivery revision requires current ownership';
end;
$$;
revoke all on function workspace_private.require_kanban_revision_actor(public.tasks, jsonb, text, text, boolean)
  from public, anon, authenticated, service_role;

create or replace function public.preview_planning_delivery_evidence(p_task_id text, p_patch jsonb default '{}'::jsonb)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_task public.tasks;
  v_current jsonb;
  v_effective jsonb;
begin
  if jsonb_typeof(p_patch) is distinct from 'object'
     or p_patch - array['evidence_links','evidence_link'] <> '{}'::jsonb then
    raise exception using errcode = '22023', message = 'evidence preview input is invalid';
  end if;
  select * into v_task from public.tasks where id = p_task_id and project_id = 'findmydoc-founder-execution'
    and task_type in ('deliverable','sub_issue') and trashed_at is null;
  if not found then raise exception using errcode = 'P0002', message = 'delivery task not found'; end if;
  v_current := workspace_private.kanban_manual_evidence(v_task);
  if p_patch = '{}'::jsonb then
    return jsonb_build_object('current', v_current, 'effective', v_current,
      'hasEvidence', workspace_private.kanban_completion_evidence(v_task, null) is not null);
  end if;
  v_effective := workspace_private.normalize_kanban_manual_evidence(v_task, p_patch);
  return jsonb_build_object('current', v_current, 'effective', v_effective,
    'hasEvidence', workspace_private.kanban_completion_evidence(v_task, v_effective) is not null);
end;
$$;
revoke all on function public.preview_planning_delivery_evidence(text, jsonb) from public, anon, authenticated;
grant execute on function public.preview_planning_delivery_evidence(text, jsonb) to service_role;

-- Only the admitted revision can change an active delivery task's workflow.
-- Keep restore and P2 historical rows compatible. Old review functions cannot
-- move a work item even if an old server or queued operation calls them.
create or replace function workspace_private.guard_kanban_workflow()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if new.project_id = 'findmydoc-founder-execution' and new.task_type in ('deliverable', 'sub_issue')
     and old.trashed_at is null and new.trashed_at is null
     and (old.status, old.placement) is distinct from (new.status, new.placement)
     and current_setting('founderops.kanban_revision', true) is distinct from new.id then
    raise insufficient_privilege using message = 'delivery workflow must use the planning revision command';
  end if;
  return new;
end;
$$;
revoke all on function workspace_private.guard_kanban_workflow() from public, anon, authenticated, service_role;
create or replace trigger tasks_guard_kanban_workflow after update on public.tasks
for each row execute function workspace_private.guard_kanban_workflow();

drop trigger if exists tasks_review_evidence_gate on public.tasks;

-- Keep the existing revision persistence and write effects. The wrapper below
-- owns the actor, field and workflow policy before calling this storage helper.
CREATE OR REPLACE FUNCTION "public"."update_task_transaction"("p_task_id" "text", "p_expected_updated_at" timestamp with time zone, "p_task_patch" "jsonb" DEFAULT '{}'::"jsonb", "p_note_present" boolean DEFAULT false, "p_note" "text" DEFAULT NULL::"text", "p_dependency_present" boolean DEFAULT false, "p_dependency_note" "text" DEFAULT NULL::"text", "p_activity_messages" "text"[] DEFAULT '{}'::"text"[], "p_notifications" "jsonb" DEFAULT '[]'::"jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET search_path = ''
    AS $_$
declare
  v_patch jsonb := coalesce(p_task_patch, '{}'::jsonb);
  v_allowed_columns constant text[] := array[
    'acceptance_criteria',
    'assignee',
    'description',
    'fixed_date',
    'definition_of_done',
    'evidence_link',
    'evidence_required',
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
    'review_owner_profile_id',
    'review_requested_at',
    'review_status',
    'score_final',
    'score_points',
    'score_relevant',
    'self_blockers_checked',
    'self_dod_checked',
    'self_documented_checked',
    'self_evidence_checked',
    'scope_constraints',
    'sprint_id',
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
      'update public.tasks as task set %s, updated_at = clock_timestamp() where task.id = $2 and task.updated_at = $3 returning to_jsonb(task)',
      v_assignments
    )
    into v_task
    using v_patch, p_task_id, p_expected_updated_at;
  else
    update public.tasks as task
    set updated_at = clock_timestamp()
    where task.id = p_task_id
      and task.updated_at = p_expected_updated_at
    returning to_jsonb(task) into v_task;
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

create or replace function workspace_private.apply_kanban_revision(
  p_task public.tasks,
  p_expected_updated_at timestamptz,
  p_task_patch jsonb,
  p_note_present boolean,
  p_note text,
  p_dependency_present boolean,
  p_dependency_note text,
  p_activity_messages text[],
  p_actor_profile_id text,
  p_actor_role text,
  p_administrator_correction boolean
)
returns jsonb
language plpgsql set search_path = ''
as $$
declare
  v_patch jsonb := coalesce(p_task_patch, '{}'::jsonb);
  v_allowed constant text[] := array[
    'status', 'placement', 'title', 'description', 'priority', 'owner', 'assignee', 'workstream',
    'fixed_date', 'problem_statement', 'intended_outcome', 'scope_constraints', 'acceptance_criteria',
    'evidence_link', 'evidence_links', 'github_repo', 'github_issue_sync_status', 'github_issue_sync_error'
  ];
  v_workflow_marker text := current_setting('founderops.kanban_revision', true);
  v_actor_marker text := current_setting('app.actor_profile_id', true);
  v_parent public.tasks;
  v_status text;
  v_placement text;
  v_link text;
  v_manual_links jsonb;
  v_evidence jsonb;
  v_closing boolean;
  v_result jsonb;
begin
  if p_task.task_type not in ('deliverable','sub_issue') then
    raise exception using errcode = '22023', message = 'delivery revise requires a Deliverable or Sub-Issue';
  end if;
  if jsonb_typeof(v_patch) <> 'object' or p_expected_updated_at is null then
    raise exception using errcode = '22023', message = 'task patch and expected revision are required';
  end if;
  if exists (select 1 from jsonb_object_keys(v_patch) key where not (key = any(v_allowed))) then
    raise exception using errcode = '22023', message = 'planning item patch contains an unsupported field';
  end if;
  perform workspace_private.require_kanban_revision_actor(p_task, v_patch, p_actor_profile_id, p_actor_role, p_administrator_correction);
  if p_task.updated_at is distinct from p_expected_updated_at then
    raise exception using errcode = 'P0001', message = 'task was changed concurrently';
  end if;
  if v_patch ? 'priority' and (jsonb_typeof(v_patch->'priority') <> 'string'
      or v_patch->>'priority' not in ('P0','P1','P2','P3','P4')) then
    raise exception using errcode = '22023', message = 'planning task priority is invalid';
  end if;
  if v_patch ? 'status' then
    v_status := v_patch->>'status';
    if jsonb_typeof(v_patch->'status') <> 'string' or v_status not in ('Offen', 'In Arbeit', 'Blockiert', 'Erledigt') then
      raise exception using errcode = '22023', message = 'delivery status is invalid';
    end if;
  end if;
  if v_patch ? 'placement' then
    v_placement := v_patch->>'placement';
    if p_task.task_type <> 'deliverable' or jsonb_typeof(v_patch->'placement') <> 'string'
       or v_placement not in ('backlog', 'board') then
      raise exception using errcode = '22023', message = 'placement is only valid for a Deliverable';
    end if;
    if v_placement = 'backlog' then
      if p_task.status = 'Erledigt' or v_status = 'Erledigt' then
        raise exception using errcode = 'P0019', message = 'completed delivery must reopen before moving to the backlog';
      end if;
      if v_status is not null then
        raise exception using errcode = '22023', message = 'moving to the backlog preserves the work status';
      end if;
    end if;
  end if;
  if p_task.task_type = 'sub_issue' then
    select * into v_parent from public.tasks where id = p_task.parent_task_id and task_type = 'deliverable'
      and project_id = p_task.project_id and trashed_at is null;
    if not found then raise exception using errcode = 'P0008', message = 'Sub-Issue parent must be an active Deliverable'; end if;
    if v_parent.status = 'Erledigt' and (v_patch <> '{}'::jsonb or p_note_present or p_dependency_present) then
      raise exception using errcode = 'P0016', message = 'completed parent planning item is locked';
    end if;
    if v_patch ?| array['priority', 'fixed_date', 'workstream'] or p_note_present or p_dependency_present then
      raise exception using errcode = '22023', message = 'field is not available on a Sub-Issue';
    end if;
  end if;
  if p_task.status = 'Erledigt'
     and (v_patch - array['status', 'placement', 'github_issue_sync_status', 'github_issue_sync_error'] <> '{}'::jsonb
          or p_note_present or p_dependency_present or v_status in ('In Arbeit', 'Blockiert')) then
    raise exception using errcode = 'P0016', message = 'completed planning item is locked';
  end if;

  -- A no-op keeps the revision, activity and projection state. Only the server
  -- marks a changed delivery task dirty, regardless of the incoming transport.
  v_patch := v_patch - array['github_issue_sync_status', 'github_issue_sync_error'];
  if v_status is not distinct from p_task.status then v_patch := v_patch - 'status'; end if;
  if v_placement is not distinct from p_task.placement then v_patch := v_patch - 'placement'; end if;
  if v_patch = '{}'::jsonb and not coalesce(p_note_present, false) and not coalesce(p_dependency_present, false) then
    return jsonb_build_object('task', to_jsonb(p_task) || jsonb_build_object('evidence_links', workspace_private.kanban_manual_evidence(p_task)),
      'activities', '[]'::jsonb, 'parentApprovalStatus', v_parent.approval_status);
  end if;

  v_closing := p_task.task_type = 'deliverable' and p_task.status <> 'Erledigt' and v_status = 'Erledigt';
  if v_closing then
    -- Keep current child membership, trash state and provider/manual evidence
    -- stable through the audit insert. Child link writes take the same row lock.
    perform child.id from public.tasks child
    where child.parent_task_id = p_task.id and child.project_id = p_task.project_id
      and child.task_type = 'sub_issue' and child.trashed_at is null
    order by child.id for share;
  end if;

  v_link := p_task.evidence_link;
  if v_patch ?| array['evidence_links', 'evidence_link'] then
    v_manual_links := workspace_private.normalize_kanban_manual_evidence(p_task, v_patch);
    v_link := v_manual_links->>0;
    if v_manual_links is distinct from workspace_private.kanban_manual_evidence(p_task)
       or v_link is distinct from p_task.evidence_link then
      perform public.replace_task_evidence_links(p_task.id, v_manual_links);
    end if;
    v_patch := v_patch - array['evidence_links', 'evidence_link'] || jsonb_build_object('evidence_link', v_link);
  end if;

  if v_closing then
    v_evidence := workspace_private.kanban_completion_evidence(p_task, v_manual_links);
    if v_evidence is null then
      raise exception using errcode = 'P0017', message = 'Deliverable completion evidence is required';
    end if;
  end if;

  perform set_config('app.actor_profile_id', p_actor_profile_id, true);
  perform set_config('founderops.kanban_revision', p_task.id, true);
  v_result := public.update_task_transaction(p_task.id, p_expected_updated_at,
    v_patch || jsonb_build_object('github_issue_sync_status', 'not_synced', 'github_issue_sync_error', null),
    p_note_present, p_note, p_dependency_present, p_dependency_note, p_activity_messages, '[]'::jsonb);
  perform set_config('founderops.kanban_revision', coalesce(v_workflow_marker, ''), true);
  perform set_config('app.actor_profile_id', coalesce(v_actor_marker, ''), true);

  if v_closing then
    insert into public.audit_log (actor_profile_id, entity_type, entity_id, action, after_data, created_at)
    values (p_actor_profile_id, 'task', p_task.id, 'planning_item.completed', jsonb_build_object('completionEvidence', v_evidence),
      (v_result->'task'->>'updated_at')::timestamptz);
  end if;
  return v_result || jsonb_build_object('task', v_result->'task' || jsonb_build_object('evidence_links',
    coalesce(v_manual_links, workspace_private.kanban_manual_evidence(p_task))), 'parentApprovalStatus', v_parent.approval_status);
end;
$$;
revoke all on function workspace_private.apply_kanban_revision(public.tasks, timestamptz, jsonb, boolean, text, boolean, text, text[], text, text, boolean)
  from public, anon, authenticated, service_role;

create or replace function public.update_browser_planning_task_transaction_v2(
  p_task_id text,
  p_expected_updated_at timestamptz,
  p_task_patch jsonb,
  p_note_present boolean,
  p_note text,
  p_dependency_present boolean,
  p_dependency_note text,
  p_activity_messages text[],
  p_notifications jsonb,
  p_actor_profile_id text
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_role text := workspace_private.kanban_revision_role(p_actor_profile_id);
  v_task public.tasks := workspace_private.lock_kanban_revision_task(p_task_id);
  v_result jsonb;
begin
  v_result := workspace_private.apply_kanban_revision(v_task, p_expected_updated_at, p_task_patch,
    p_note_present, p_note, p_dependency_present, p_dependency_note, p_activity_messages, p_actor_profile_id, v_role, false);
  if (v_result->'task'->>'updated_at')::timestamptz is distinct from v_task.updated_at then
    perform public.insert_task_mention_notifications(p_notifications);
  end if;
  return v_result;
end;
$$;

create or replace function public.update_administrator_planning_task_transaction_v2(
  p_task_id text,
  p_expected_updated_at timestamptz,
  p_task_patch jsonb,
  p_note_present boolean,
  p_note text,
  p_dependency_present boolean,
  p_dependency_note text,
  p_activity_messages text[],
  p_notifications jsonb
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_actor_profile_id text := public.require_active_administrator_profile();
  v_role text;
  v_task public.tasks;
  v_result jsonb;
begin
  select platform_role into v_role from public.profiles where id = v_actor_profile_id for share;
  v_task := workspace_private.lock_kanban_revision_task(p_task_id);
  v_result := workspace_private.apply_kanban_revision(v_task, p_expected_updated_at, p_task_patch,
    p_note_present, p_note, p_dependency_present, p_dependency_note, p_activity_messages, v_actor_profile_id, v_role, true);
  if (v_result->'task'->>'updated_at')::timestamptz is distinct from v_task.updated_at then
    perform public.insert_task_mention_notifications(public.canonicalize_administrator_task_mention_notifications(
      p_notifications, p_task_id, v_actor_profile_id));
  end if;
  return v_result;
end;
$$;

create or replace function public.update_team_planning_item_transaction(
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
  p_request_ip text default null,
  p_user_agent text default null
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_token public.team_task_intake_tokens;
  v_role text;
  v_task public.tasks;
  v_request public.team_planning_item_update_requests;
  v_type text := case when p_item_type = 'milestone' then 'epic' else p_item_type end;
  v_patch jsonb := coalesce(p_patch, '{}'::jsonb);
  v_item jsonb;
  v_result jsonb;
  v_status_message text;
  v_allowed text[];
  v_strategy jsonb;
  v_assignments jsonb;
  v_is_delivery boolean;
begin
  if p_token_id is null or nullif(btrim(p_profile_id), '') is null
     or v_type is null or v_type not in ('epic', 'initiative', 'deliverable', 'sub_issue')
     or nullif(btrim(p_item_id), '') is null or p_expected_updated_at is null or p_idempotency_key is null
     or coalesce(p_request_hash, '') !~ '^[a-f0-9]{64}$' or jsonb_typeof(v_patch) <> 'object'
     or jsonb_typeof(coalesce(p_changed_fields, '[]'::jsonb)) <> 'array'
     or jsonb_typeof(coalesce(p_system_effects, '[]'::jsonb)) <> 'array' then
    raise exception using errcode = '22023', message = 'planning items update input is invalid';
  end if;
  select * into v_token from public.team_task_intake_tokens
  where id = p_token_id and profile_id = p_profile_id for update;
  if not found or v_token.revoked_at is not null or v_token.expires_at <= clock_timestamp() then
    raise exception using errcode = 'P0004', message = 'planning items token is inactive';
  end if;
  if not ('write:planning-items:update' = any(v_token.scopes)) then
    raise exception using errcode = 'P0005', message = 'planning items update scope is missing';
  end if;
  v_role := workspace_private.kanban_revision_role(p_profile_id);
  select * into v_request from public.team_planning_item_update_requests
  where token_id = p_token_id and idempotency_key = p_idempotency_key;
  if found and (v_request.request_hash is distinct from p_request_hash
    or v_request.profile_id is distinct from p_profile_id
    or v_request.expected_updated_at is distinct from p_expected_updated_at
    or v_request.item_id is distinct from p_item_id or v_request.item_type is distinct from v_type
    or v_request.contract_version < 2) then
    raise exception using errcode = 'P0003', message = 'idempotency key conflict';
  end if;

  begin
    v_task := workspace_private.lock_kanban_revision_task(p_item_id);
  exception when sqlstate 'P0003' then
    raise exception using errcode = 'P0002', message = 'planning item not found';
  end;
  if v_task.task_type <> v_type then raise exception using errcode = '22023', message = 'planning item type does not match'; end if;
  v_is_delivery := v_type in ('deliverable','sub_issue');
  if v_is_delivery then
    if v_role = 'founder' and v_request.response->>'commandKind' = 'dependency' then
      if v_request.response#>>'{dependencyChange,relationship,blockedItemId}' is distinct from p_item_id
         or not workspace_private.kanban_dependency_responsibility(v_task, p_profile_id) then
        raise exception using errcode = 'P0006', message = 'dependency replay requires current responsibility';
      end if;
    else
      perform workspace_private.require_kanban_revision_actor(v_task, v_patch, p_profile_id, v_role, false);
    end if;
  elsif (v_type = 'epic' and v_role not in ('ceo','deputy'))
    or (v_type = 'initiative' and v_role = 'founder' and (v_task.owner is distinct from p_profile_id
      or v_patch ?| array['priority', 'owner', 'assignee', 'raciAssignments'])) then
    raise exception using errcode = 'P0006', message = 'strategic planning item revise is forbidden';
  end if;

  if v_request.token_id is not null then
    if v_role not in ('ceo','deputy') and (
      (v_request.response->>'commandKind' = 'changeParent' and v_type <> 'sub_issue')
      or exists (select 1 from jsonb_array_elements(coalesce(v_request.response->'changedFields','[]'::jsonb)) entry
        where coalesce(entry->>'field', entry #>> '{}') in ('priority','ownerId','assigneeId','raciAssignments'))
    ) then
      raise exception using errcode = 'P0006', message = 'protected planning fields require ceo or deputy';
    end if;
    if v_task.updated_at is distinct from (v_request.response->'item'->>'updated_at')::timestamptz
       and v_task.updated_at is distinct from (v_request.response->>'projectionTaskRevision')::timestamptz then
      raise exception using errcode = 'P0001', message = 'planning item was changed after the recorded request';
    end if;
    v_result := jsonb_set(v_request.response - 'projectionTaskRevision', '{replayed}', 'true'::jsonb, true);
    if v_is_delivery then
      v_result := jsonb_set(v_result, '{item}', v_result->'item' || jsonb_build_object(
        'placement', v_task.placement, 'evidence_links', workspace_private.kanban_manual_evidence(v_task)), true);
    end if;
    return v_result;
  end if;
  if v_task.updated_at is distinct from p_expected_updated_at then
    raise exception using errcode = 'P0001', message = 'planning item was changed concurrently';
  end if;
  if v_patch ? 'status' and v_patch->>'status' is distinct from v_task.status then
    v_status_message := 'Status geändert: ' || v_task.status || ' → ' || (v_patch->>'status');
  end if;

  if v_is_delivery then
    v_item := workspace_private.apply_kanban_revision(v_task, p_expected_updated_at, v_patch,
      false, null, false, null, array[v_status_message], p_profile_id, v_role, false)->'task';
  else
    v_allowed := case when v_type = 'epic' then array['title','description','status','target_date']
      else array['title','description','status','priority','owner','assignee','target_date','strategy','raciAssignments'] end;
    if exists (select 1 from jsonb_object_keys(v_patch) key where not (key = any(v_allowed))) then
      raise exception using errcode = '22023', message = 'planning item patch contains an unsupported field';
    end if;
    if v_patch = '{}'::jsonb then
      v_item := to_jsonb(v_task);
    else
      v_item := public.update_planning_item_transaction(p_item_id, p_expected_updated_at,
        v_patch - array['strategy','raciAssignments'], v_patch->'strategy', v_patch->'raciAssignments', p_profile_id)->'task';
      if v_status_message is not null then
        insert into public.task_activity (task_id, message) values (p_item_id, v_status_message);
      end if;
    end if;
    if v_type = 'initiative' then
      select to_jsonb(strategy) into v_strategy from public.planning_item_strategy strategy where task_id = p_item_id;
      select coalesce(jsonb_agg(jsonb_build_object('profileId', profile_id, 'role', role, 'sortOrder', sort_order)
        order by role, sort_order, profile_id), '[]'::jsonb)
      into v_assignments from public.planning_item_raci_assignments where task_id = p_item_id;
      v_item := v_item || jsonb_build_object('goal', coalesce(v_strategy->>'goal', ''),
        'success_criteria', coalesce(v_strategy->>'success_criteria', ''),
        'scope_constraints', coalesce(v_strategy->>'scope_constraints', ''), 'raci_assignments', v_assignments);
    end if;
  end if;

  v_result := jsonb_build_object('replayed', false, 'itemType', v_type, 'item', v_item,
    'changedFields', coalesce(p_changed_fields, '[]'::jsonb), 'systemEffects', coalesce(p_system_effects, '[]'::jsonb));
  insert into public.team_planning_item_update_requests(token_id, profile_id, item_type, item_id, expected_updated_at, idempotency_key, request_hash, response)
  values (p_token_id, p_profile_id, v_type, p_item_id, p_expected_updated_at, p_idempotency_key, p_request_hash, v_result);
  insert into public.audit_log (actor_profile_id, action, entity_type, entity_id, before_data, after_data, request_ip, user_agent)
  values (p_profile_id, 'team.planning_items.update', 'task', p_item_id, to_jsonb(v_task), v_item, p_request_ip, p_user_agent);
  return v_result;
end;
$$;

revoke all on function public.update_administrator_planning_task_transaction_v2(text, timestamptz, jsonb, boolean, text, boolean, text, text[], jsonb)
  from public, anon, service_role;

-- Keep one admitted writer per credential. The legacy review and generic task
-- helpers would otherwise remain directly executable by old server callers.
revoke all on function public.update_administrator_planning_task_transaction(text, timestamptz, jsonb, boolean, text, boolean, text, text[], jsonb)
  from public, anon, authenticated, service_role;
revoke all on function public.update_browser_planning_task_transaction(text, timestamptz, jsonb, boolean, text, boolean, text, text[], jsonb, text),
  public.update_planning_task_transaction(text, timestamptz, jsonb, boolean, text, boolean, text, text[], jsonb, text),
  public.update_task_transaction(text, timestamptz, jsonb, boolean, text, boolean, text, text[], jsonb),
  public.update_team_planning_item_transaction(uuid, text, text, text, timestamptz, uuid, text, jsonb, jsonb, jsonb, text, text),
  public.update_team_planning_item_with_review_evidence_transaction_v1(uuid, text, text, text, timestamptz, uuid, text, jsonb, jsonb, jsonb, jsonb, text, text, text),
  public.replace_task_evidence_links(text, jsonb)
  from public, anon, authenticated, service_role;

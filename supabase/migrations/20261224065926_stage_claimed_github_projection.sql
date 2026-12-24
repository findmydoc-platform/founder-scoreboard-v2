alter table public.planning_github_projection_outbox
  add column if not exists lease_expires_at timestamptz,
  add column if not exists persisted_projection_result jsonb;

create or replace function public.fail_github_issue_sync_transaction_cas(
  p_task_id text,
  p_expected_updated_at timestamptz,
  p_error_message text,
  p_activity_message text
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_task public.tasks%rowtype;
  v_error text := left(coalesce(p_error_message, 'GitHub sync failed'), 4000);
begin
  if p_expected_updated_at is null then
    raise exception using errcode = '22023', message = 'expected task revision is required';
  end if;
  select * into v_task from public.tasks where id = p_task_id and trashed_at is null for no key update;
  if not found then
    raise exception using errcode = 'P0002', message = 'task not found';
  end if;
  if v_task.updated_at is distinct from p_expected_updated_at then
    raise exception using errcode = 'P0001', message = 'task was changed concurrently';
  end if;
  if v_task.github_issue_sync_status = 'failed' and v_task.github_issue_sync_error = v_error then
    return to_jsonb(v_task);
  end if;

  update public.tasks set github_issue_sync_status = 'failed', github_issue_sync_error = v_error
  where id = p_task_id returning * into v_task;
  insert into public.task_activity (task_id, message) values (p_task_id, p_activity_message);
  return to_jsonb(v_task);
end;
$$;

create or replace function workspace_private.lock_github_projection_claim(
  p_request_id uuid,
  p_lock_token uuid
)
returns public.planning_github_projection_outbox
language plpgsql set search_path = ''
as $$
declare
  v_request public.planning_github_projection_outbox%rowtype;
begin
  select * into v_request from public.planning_github_projection_outbox where id = p_request_id for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'planning github projection request not found';
  end if;
  if v_request.status <> 'processing' or v_request.lock_token is distinct from p_lock_token
     or coalesce(v_request.lease_expires_at, v_request.locked_at + interval '120 seconds') <= clock_timestamp() then
    raise exception using errcode = 'P0001', message = 'planning github projection lease changed';
  end if;
  return v_request;
end;
$$;

create or replace function workspace_private.record_team_github_projection_result(
  p_request public.planning_github_projection_outbox,
  p_result jsonb,
  p_revision_pair jsonb
)
returns void
language plpgsql set search_path = ''
as $$
declare
  v_revision timestamptz;
begin
  if (p_revision_pair->>'baseTaskRevision')::timestamptz = p_request.source_revision_token::timestamptz then
    v_revision := (p_revision_pair->>'taskRevision')::timestamptz;
  end if;
  update public.team_planning_item_update_requests receipt
  set response = jsonb_set(receipt.response, '{githubSync}', p_result, true)
    || case when v_revision is not null then jsonb_build_object('projectionTaskRevision', v_revision) else '{}'::jsonb end
  where receipt.token_id = p_request.receipt_token_id
    and receipt.idempotency_key = p_request.receipt_idempotency_key
    and receipt.profile_id = p_request.actor_profile_id
    and receipt.item_id = p_request.task_id
    and (receipt.response->'item'->>'updated_at')::timestamptz = p_request.source_revision_token::timestamptz;
end;
$$;

create or replace function public.finalize_claimed_github_issue_sync_v1(
  p_task_id text,
  p_expected_updated_at timestamptz,
  p_github_repo text,
  p_github_issue_number integer,
  p_github_issue_url text,
  p_synced_at timestamptz,
  p_activity_message text,
  p_linked_pull_requests jsonb,
  p_projection_request_id uuid,
  p_projection_lock_token uuid,
  p_base_task_revision timestamptz,
  p_projection_result jsonb
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_request public.planning_github_projection_outbox%rowtype;
  v_task jsonb;
  v_result jsonb;
  v_revisions jsonb;
begin
  -- A Team replay locks its token before reading its receipt and then the task.
  -- Take that lock before changing the task and receipt in this transaction.
  perform id from public.team_task_intake_tokens where id = (
    select receipt_token_id from public.planning_github_projection_outbox
    where id = p_projection_request_id and lock_token = p_projection_lock_token
      and task_id = p_task_id and receipt_kind = 'team_update'
  ) for share;
  v_request := workspace_private.lock_github_projection_claim(p_projection_request_id, p_projection_lock_token);
  if v_request.task_id is distinct from p_task_id or v_request.persisted_projection_result is not null then
    raise exception using errcode = 'P0001', message = 'planning github projection target changed or result was already persisted';
  end if;
  if p_base_task_revision is null or p_base_task_revision is distinct from p_expected_updated_at
     or p_projection_result->>'status' is distinct from 'synced'
     or p_projection_result->>'code' is distinct from 'github_sync_succeeded'
     or p_projection_result#>'{issue,repository}' is distinct from to_jsonb(p_github_repo)
     or p_projection_result#>'{issue,number}' is distinct from to_jsonb(p_github_issue_number)
     or p_projection_result#>'{issue,url}' is distinct from to_jsonb(p_github_issue_url)
     or jsonb_typeof(p_projection_result#>'{issue,recovered}') is distinct from 'boolean'
     or jsonb_typeof(p_projection_result#>'{issue,recreated}') is distinct from 'boolean'
     or jsonb_typeof(p_projection_result->'warnings') is distinct from 'array' then
    raise exception using errcode = '22023', message = 'planning github projection result does not match the attempted sync';
  end if;
  if v_request.source_kind = 'github_webhook' and (
    v_request.source_revision_token::timestamptz is distinct from p_base_task_revision
    or not exists (
      select 1 from public.tasks task
      cross join lateral public.normalize_planning_github_issue_reference(task.task_type, task.github_repo,
        task.github_issue_number, task.issue_number, task.github_issue_url, task.issue_url) issue_reference
      where task.id = p_task_id and task.updated_at = p_base_task_revision and task.trashed_at is null
        and issue_reference.reference_status = 'valid' and issue_reference.normalized_repo = lower(p_github_repo)
        and issue_reference.normalized_issue_number = p_github_issue_number
    )
  ) then
    raise exception using errcode = 'P0001', message = 'GitHub webhook projection target changed';
  end if;

  v_task := public.finalize_github_issue_sync_with_pull_requests_v1(p_task_id, p_expected_updated_at, p_github_repo,
    p_github_issue_number, p_github_issue_url, p_synced_at, p_activity_message, p_linked_pull_requests);
  v_revisions := jsonb_build_object('baseTaskRevision', p_base_task_revision, 'taskRevision', v_task->'updated_at');
  v_result := jsonb_build_object('status', 'synced', 'code', 'github_sync_succeeded',
    'issue', jsonb_build_object('repository', p_github_repo, 'number', p_github_issue_number, 'url', p_github_issue_url,
      'recovered', p_projection_result#>'{issue,recovered}', 'recreated', p_projection_result#>'{issue,recreated}'),
    'warnings', p_projection_result->'warnings');
  -- Waiting for the task CAS can use up the claim lease. Roll back the CAS if it did.
  perform workspace_private.lock_github_projection_claim(p_projection_request_id, p_projection_lock_token);
  update public.planning_github_projection_outbox
  set persisted_projection_result = jsonb_build_object('result', v_result, 'revision', v_revisions),
      updated_at = clock_timestamp()
  where id = p_projection_request_id;
  if v_request.receipt_kind = 'team_update' then
    perform workspace_private.record_team_github_projection_result(v_request, v_result, v_revisions);
  end if;
  return v_task;
end;
$$;

revoke all on function workspace_private.lock_github_projection_claim(uuid, uuid),
  workspace_private.record_team_github_projection_result(public.planning_github_projection_outbox, jsonb, jsonb)
  from public, anon, authenticated, service_role;
revoke all on function public.fail_github_issue_sync_transaction(text, text, text)
  from public, anon, authenticated, service_role;
revoke all on function public.fail_github_issue_sync_transaction_cas(text, timestamptz, text, text),
  public.finalize_claimed_github_issue_sync_v1(text, timestamptz, text, integer, text, timestamptz, text, jsonb, uuid, uuid, timestamptz, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.fail_github_issue_sync_transaction_cas(text, timestamptz, text, text),
  public.finalize_claimed_github_issue_sync_v1(text, timestamptz, text, integer, text, timestamptz, text, jsonb, uuid, uuid, timestamptz, jsonb)
  to service_role;
CREATE OR REPLACE FUNCTION "public"."begin_github_issue_sync_transaction_v2"("p_task_id" "text", "p_expected_updated_at" timestamp with time zone) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_task jsonb;
begin
  if p_expected_updated_at is null then
    raise exception using errcode = '22023', message = 'expected task revision is required';
  end if;

  update public.tasks
  set github_issue_sync_status = 'pending',
      github_issue_sync_error = null
  where id = p_task_id and trashed_at is null
    and updated_at = p_expected_updated_at
  returning to_jsonb(tasks) into v_task;

  if v_task is null then
    if exists (select 1 from public.tasks where id = p_task_id and trashed_at is null) then
      raise exception using errcode = 'P0001', message = 'task was changed concurrently';
    end if;
    raise exception using errcode = 'P0002', message = 'task not found';
  end if;

  return v_task;
end;
$$;

CREATE OR REPLACE FUNCTION "public"."finalize_github_issue_sync_with_pull_requests_v1"("p_task_id" "text", "p_expected_updated_at" timestamp with time zone, "p_github_repo" "text", "p_github_issue_number" integer, "p_github_issue_url" "text", "p_synced_at" timestamp with time zone, "p_activity_message" "text", "p_linked_pull_requests" "jsonb" DEFAULT NULL::"jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $_$
declare
  v_task jsonb;
begin
  if p_expected_updated_at is null then
    raise exception using errcode = '22023', message = 'expected task revision is required';
  end if;
  if p_github_issue_number is null or p_github_issue_number <= 0 then
    raise exception using errcode = '22023', message = 'github issue number is invalid';
  end if;
  if p_linked_pull_requests is not null
    and (jsonb_typeof(p_linked_pull_requests) <> 'array' or jsonb_array_length(p_linked_pull_requests) > 100) then
    raise exception using errcode = '22023', message = 'linked pull requests must be a JSON array with at most 100 entries';
  end if;
  if p_linked_pull_requests is not null and exists (
    select 1
    from jsonb_array_elements(p_linked_pull_requests) as entry(value)
    where jsonb_typeof(entry.value) <> 'object'
      or nullif(trim(entry.value->>'title'), '') is null
      or length(trim(entry.value->>'title')) > 500
      or coalesce(entry.value->>'repository', '') !~ '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$'
      or coalesce(entry.value->>'number', '') !~ '^[1-9][0-9]*$'
      or coalesce(entry.value->>'url', '') !~ '^https://github\.com/'
      or coalesce(entry.value->>'status', '') not in ('open', 'merged', 'closed')
  ) then
    raise exception using errcode = '22023', message = 'linked pull request metadata is invalid';
  end if;

  update public.tasks
  set github_repo = p_github_repo,
      github_issue_number = p_github_issue_number,
      github_issue_url = p_github_issue_url,
      github_issue_sync_status = 'synced',
      github_issue_last_synced_at = p_synced_at,
      github_issue_sync_error = null,
      updated_at = clock_timestamp()
  where id = p_task_id and trashed_at is null
    and updated_at = p_expected_updated_at
    and github_issue_sync_status = 'pending'
  returning to_jsonb(tasks) into v_task;

  if v_task is null then
    if exists (select 1 from public.tasks where id = p_task_id and trashed_at is null) then
      raise exception using errcode = 'P0001', message = 'task was changed concurrently';
    end if;
    raise exception using errcode = 'P0002', message = 'task not found';
  end if;

  if p_linked_pull_requests is not null then
    delete from public.task_links
    where task_id = p_task_id
      and type = 'github_pull_request';

    insert into public.task_links (task_id, type, label, url, position, metadata)
    select
      p_task_id,
      'github_pull_request',
      trim(entry.value->>'title'),
      entry.value->>'url',
      entry.ordinality::integer - 1,
      jsonb_build_object(
        'repository', entry.value->>'repository',
        'number', (entry.value->>'number')::integer,
        'status', entry.value->>'status',
        'mergedAt', nullif(entry.value->>'mergedAt', '')
      )
    from jsonb_array_elements(p_linked_pull_requests) with ordinality as entry(value, ordinality);
  end if;

  insert into public.task_activity (task_id, message)
  values (p_task_id, p_activity_message);

  return v_task;
end;
$_$;

CREATE OR REPLACE FUNCTION "public"."claim_planning_github_projection_requests"("p_lock_token" "uuid", "p_limit" integer DEFAULT 25, "p_lease_seconds" integer DEFAULT 120, "p_operation_id" "text" DEFAULT NULL::"text") RETURNS SETOF "public"."planning_github_projection_outbox"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_claimed_at timestamptz := clock_timestamp();
begin
  if p_lock_token is null or p_limit is null or p_limit not between 1 and 100
     or p_lease_seconds is null or p_lease_seconds not between 30 and 900 then
    raise exception using errcode = '22023', message = 'planning github projection claim input is invalid';
  end if;
  return query
  with candidates as (
    select request.id
    from public.planning_github_projection_outbox request
    where ((request.status in ('pending', 'retry_scheduled') and request.available_at <= now())
      or (request.status = 'processing'
        and coalesce(request.lease_expires_at, request.locked_at + interval '120 seconds') <= v_claimed_at))
      and (p_operation_id is null or request.planning_operation_id = p_operation_id)
      and not exists (
        select 1 from public.planning_github_projection_outbox predecessor
        where predecessor.task_id = request.task_id
          and predecessor.status in ('pending', 'processing', 'retry_scheduled')
          and predecessor.delivery_sequence < request.delivery_sequence
      )
      and not exists (
        select 1 from public.planning_github_lifecycle_outbox predecessor
        where predecessor.task_id = request.task_id
          and predecessor.status <> 'completed'
          and predecessor.delivery_sequence < request.delivery_sequence
      )
    order by request.delivery_sequence
    for update skip locked
    limit p_limit
  )
  update public.planning_github_projection_outbox request
  set status = 'processing', attempts = attempts + 1, locked_at = v_claimed_at,
      lease_expires_at = v_claimed_at + make_interval(secs => p_lease_seconds),
      lock_token = p_lock_token, status_reason = null, last_error = null,
      updated_at = clock_timestamp()
  from candidates where request.id = candidates.id
  returning request.*;
end;
$$;

CREATE OR REPLACE FUNCTION "public"."enqueue_github_webhook_planning_projection"("p_delivery_id" "text", "p_lock_token" "uuid", "p_task_id" "text", "p_observed_repository_full_name" "text" DEFAULT NULL::"text", "p_observed_issue_number" integer DEFAULT NULL::integer) RETURNS "public"."planning_github_projection_outbox"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_delivery public.github_planning_webhook_deliveries%rowtype;
  v_task public.tasks%rowtype;
  v_actor_profile_id text;
  v_mapping_count integer;
  v_mapping_task_id text;
  v_related_mapping_count integer := 0;
  v_related_mapping_task_id text;
  v_observed_repository_full_name text := lower(nullif(trim(coalesce(p_observed_repository_full_name, '')), ''));
  v_request public.planning_github_projection_outbox%rowtype;
begin
  select * into v_delivery
  from public.github_planning_webhook_deliveries
  where delivery_id = p_delivery_id and status = 'processing' and lock_token = p_lock_token
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'active GitHub planning delivery lock was not found';
  end if;

  select * into v_task from public.tasks
  where id = p_task_id and trashed_at is null
  for share;
  if not found or v_task.task_type not in ('deliverable', 'sub_issue') then
    raise exception using errcode = 'P0014', message = 'GitHub planning projection target is not eligible';
  end if;

  if v_delivery.event_name = 'projects_v2_item' then
    if v_observed_repository_full_name is null or p_observed_issue_number is null or p_observed_issue_number < 1 then
      raise exception using errcode = '22023', message = 'observed Project Issue identity is required';
    end if;
    select count(*)::integer, min(mapping.task_id)
    into v_mapping_count, v_mapping_task_id
    from public.resolve_github_planning_webhook_tasks(v_observed_repository_full_name, p_observed_issue_number) mapping;
    if v_mapping_count <> 1 or v_mapping_task_id is distinct from p_task_id then
      raise exception using errcode = 'P0003', message = 'GitHub Project Issue task mapping changed before projection';
    end if;
  else
    if v_delivery.repository_full_name is null or v_delivery.issue_number is null then
      raise exception using errcode = '22023', message = 'GitHub planning delivery has no Issue identity';
    end if;
    select count(*)::integer, min(mapping.task_id)
    into v_mapping_count, v_mapping_task_id
    from public.resolve_github_planning_webhook_tasks(
      v_delivery.repository_full_name,
      v_delivery.issue_number
    ) mapping;
    if v_delivery.related_repository_full_name is not null and v_delivery.related_issue_number is not null then
      select count(*)::integer, min(mapping.task_id)
      into v_related_mapping_count, v_related_mapping_task_id
      from public.resolve_github_planning_webhook_tasks(
        v_delivery.related_repository_full_name,
        v_delivery.related_issue_number
      ) mapping;
    end if;
    if not (
      (v_mapping_count = 1 and v_mapping_task_id = p_task_id)
      or (v_related_mapping_count = 1 and v_related_mapping_task_id = p_task_id)
    ) then
      raise exception using errcode = 'P0003', message = 'GitHub Issue task mapping changed before projection';
    end if;
  end if;

  select actor.profile_id into v_actor_profile_id
  from public.resolve_github_planning_webhook_actor(v_delivery.sender_id) actor;

  insert into public.planning_github_projection_outbox (
    planning_operation_id,
    task_id,
    actor_profile_id,
    source_revision_token,
    create_if_missing,
    source_kind,
    source_delivery_id
  ) values (
    'github-webhook:' || v_delivery.delivery_id,
    v_task.id,
    v_actor_profile_id,
    v_task.updated_at::text,
    false,
    'github_webhook',
    v_delivery.delivery_id
  )
  on conflict (planning_operation_id, task_id) do nothing
  returning * into v_request;

  if v_request.id is null then
    select * into v_request from public.planning_github_projection_outbox
    where planning_operation_id = 'github-webhook:' || v_delivery.delivery_id
      and task_id = v_task.id;
  end if;
  return v_request;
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
  v_succeeded boolean := p_succeeded;
  v_result jsonb := p_result - array['baseTaskRevision','taskRevision'];
  v_revision_pair jsonb := p_result;
begin
  v_request := workspace_private.lock_github_projection_claim(p_request_id, p_lock_token);
  if v_request.persisted_projection_result is not null then
    v_succeeded := true;
    v_result := v_request.persisted_projection_result->'result';
    v_revision_pair := v_request.persisted_projection_result->'revision';
  end if;
  if v_succeeded is null or jsonb_typeof(v_result) is distinct from 'object' then
    raise exception using errcode = '22023', message = 'planning github projection result is invalid';
  end if;
  if not v_succeeded and v_error is null then
    raise exception using errcode = '22023', message = 'planning github projection error is required';
  end if;
  v_next_status := case when v_succeeded then 'completed' when v_request.attempts >= 5 then 'failed' else 'retry_scheduled' end;
  update public.planning_github_projection_outbox
  set status = v_next_status,
      available_at = case when v_next_status = 'retry_scheduled'
        then clock_timestamp() + make_interval(secs => least(3600, (power(2, least(attempts, 6)) * 60)::integer))
        else available_at end,
      locked_at = null, lock_token = null, lease_expires_at = null,
      completed_at = case when v_next_status = 'completed' then clock_timestamp() else null end,
      status_reason = case when v_next_status = 'completed' then 'delivered' when v_next_status = 'failed' then 'delivery_failed' else 'retry_after_error' end,
      result = v_result, last_error = case when v_succeeded then null else v_error end,
      updated_at = clock_timestamp()
  where id = p_request_id returning * into v_request;

  if v_request.receipt_kind = 'team_create' then
    update public.team_task_intake_batches batch
    set response_tasks = jsonb_set(batch.response_tasks,
      array[v_request.receipt_item_index::text, 'githubSync'], v_result, true)
    where batch.token_id = v_request.receipt_token_id
      and batch.idempotency_key = v_request.receipt_idempotency_key
      and batch.profile_id = v_request.actor_profile_id
      and batch.response_tasks->v_request.receipt_item_index->'item'->>'id' = v_request.task_id;
  elsif v_request.receipt_kind = 'team_update' then
    perform workspace_private.record_team_github_projection_result(v_request, v_result,
      case when v_succeeded then v_revision_pair else null end);
  end if;
  return to_jsonb(v_request) - array['persisted_projection_result','lease_expires_at'];
end;
$$;

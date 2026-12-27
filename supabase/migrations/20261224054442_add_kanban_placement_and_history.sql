alter table public.tasks add column if not exists placement text;

comment on column public.tasks.placement is
  'Operational placement of a Deliverable, independent of its work status and sort order.';

-- Classify unset active rows against the original sprint and status before any
-- work status changes. Archived rows retain their previous data until restore.
do $$
declare
  invalid_sprint_count bigint;
  previous_backfill_setting text := current_setting('app.planning_hierarchy_backfill', true);
begin
  select count(*) into invalid_sprint_count
  from public.tasks task
  where task.project_id = 'findmydoc-founder-execution'
    and task.task_type = 'deliverable' and task.trashed_at is null and task.placement is null
    and task.sprint_id is not null
    and (
      btrim(task.sprint_id) = ''
      or not exists (
        select 1 from public.sprints sprint
        where sprint.id = task.sprint_id and sprint.project_id = task.project_id
      )
    );
  if invalid_sprint_count > 0 then
    raise exception using errcode = '23514',
      message = format('Kanban placement cannot classify %s Deliverables with an invalid legacy sprint', invalid_sprint_count);
  end if;

  -- Existing legacy approvals are valid input, including approved orphans.
  perform set_config('app.planning_hierarchy_backfill', 'true', true);
  update public.tasks
  set placement = case when status = 'Offen' and sprint_id is null then 'backlog' else 'board' end,
      status = case when status in ('Review', 'Nacharbeit') then 'In Arbeit' else status end
  where project_id = 'findmydoc-founder-execution'
    and task_type = 'deliverable' and trashed_at is null and placement is null;
  perform set_config('app.planning_hierarchy_backfill', coalesce(previous_backfill_setting, 'false'), true);
end;
$$;

create or replace function workspace_private.maintain_deliverable_placement()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.task_type <> 'deliverable' then
    return new;
  end if;

  if tg_op = 'INSERT' and new.trashed_at is null then
    new.placement := coalesce(new.placement, 'backlog');
  elsif tg_op = 'UPDATE' and old.trashed_at is not null and new.trashed_at is null then
    new.placement := coalesce(new.placement, case when new.status = 'Offen' then 'backlog' else 'board' end);
    if new.status in ('Review', 'Nacharbeit') then
      new.status := 'In Arbeit';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function workspace_private.maintain_deliverable_placement() from public, anon, authenticated, service_role;

create or replace trigger tasks_maintain_deliverable_placement
before insert or update of trashed_at on public.tasks
for each row execute function workspace_private.maintain_deliverable_placement();

do $$
begin
  if not exists (
    select 1 from pg_constraint where conrelid = 'public.tasks'::regclass and conname = 'tasks_deliverable_placement_check'
  ) then
    alter table public.tasks add constraint tasks_deliverable_placement_check check (
      (placement is not null and task_type = 'deliverable' and placement in ('backlog', 'board'))
      or (placement is null and (
        task_type <> 'deliverable' or trashed_at is not null or project_id <> 'findmydoc-founder-execution'
      ))
    );
  end if;
end;
$$;

-- Append to the existing view projection so legacy readers keep their columns.
create or replace view public.active_tasks with (security_invoker = true) as
select
  id,
  project_id,
  title,
  description,
  status,
  priority,
  owner,
  assignee,
  workstream,
  sort_order,
  start_date,
  end_date,
  deadline,
  estimate_hours,
  definition_of_done,
  evidence_link,
  issue_number,
  issue_url,
  watched,
  updated_at,
  sprint_id,
  review_status,
  score_points,
  score_final,
  github_repo,
  github_issue_number,
  github_issue_url,
  github_issue_sync_status,
  github_issue_last_synced_at,
  github_issue_sync_error,
  task_type,
  parent_task_id,
  score_relevant,
  original_sprint_id,
  carried_from_task_id,
  carried_from_sprint_id,
  carryover_reason,
  carryover_count,
  sprint_outcome,
  self_dod_checked,
  self_evidence_checked,
  self_documented_checked,
  self_blockers_checked,
  problem_statement,
  intended_outcome,
  scope_constraints,
  acceptance_criteria,
  evidence_required,
  dod_template_version,
  created_by,
  review_owner_profile_id,
  review_requested_at,
  intake_source,
  intake_status,
  intake_decided_by,
  intake_decided_at,
  intake_decision_note,
  creation_request_id,
  creation_request_payload,
  approval_status,
  approval_revision,
  proposed_by,
  proposed_at,
  decided_by,
  decided_at,
  decision_note,
  trashed_at,
  trashed_by,
  trash_reason,
  trash_cause,
  purge_after,
  trash_root_type,
  trash_root_id,
  trash_revision,
  target_date,
  created_at,
  fixed_date,
  review_evidence_exception_note,
  review_evidence_exception_confirmed_at,
  placement
from public.tasks task
where task.trashed_at is null;

-- Same RLS read boundary as the rest of the task timeline. Only trusted write
-- transactions can create a completion event, and its evidence stays immutable.
do $$
begin
  if not exists (
    select 1 from pg_policy
    where polrelid = 'public.audit_log'::regclass and polname = 'audit_log_protect_completion_insert'
  ) then
    if exists (select 1 from public.audit_log where action = 'planning_item.completed') then
      raise exception using errcode = '23514', message = 'Unreserved completion events already exist';
    end if;
    create policy audit_log_protect_completion_insert on public.audit_log
      as restrictive for insert to authenticated
      with check (action <> 'planning_item.completed');
  end if;
end;
$$;

create or replace function workspace_private.guard_completion_audit()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    if old.action = 'planning_item.completed' then
      raise insufficient_privilege using message = 'Completion evidence events are immutable';
    end if;
    return old;
  end if;
  if old.action = 'planning_item.completed' or new.action = 'planning_item.completed' then
    -- Keep the existing audit foreign key's ON DELETE SET NULL behavior.
    if old.action = 'planning_item.completed'
      and new.actor_profile_id is null
      and to_jsonb(new) - 'actor_profile_id' = to_jsonb(old) - 'actor_profile_id' then
      return new;
    end if;
    raise insufficient_privilege using message = 'Completion evidence events are immutable';
  end if;
  return new;
end;
$$;

revoke all on function workspace_private.guard_completion_audit() from public, anon, authenticated, service_role;

create or replace trigger audit_log_guard_completion
before update or delete on public.audit_log
for each row execute function workspace_private.guard_completion_audit();

create or replace view public.task_audit_timeline with (security_invoker = true) as
select id,
  entity_id as task_id,
  action,
  actor_profile_id,
  coalesce(after_data ->> 'message', '') as message,
  jsonb_strip_nulls(jsonb_build_object(
    'filename', after_data -> 'filename',
    'note', after_data -> 'note',
    'relationType', coalesce(after_data -> 'relationType', before_data -> 'relation_type'),
    'relatedTaskId', coalesce(after_data -> 'relatedTaskId', before_data -> 'related_task_id'),
    'completionEvidence', case when action = 'planning_item.completed' then after_data -> 'completionEvidence' end
  )) as payload,
  created_at
from public.audit_log
where entity_type = 'task';

-- The review identifier remains usable after the legacy review table is retired.
-- Keep it even for delivery-only rows and review markers without a delivery yet.
create table if not exists public.task_review_comment_imports (
  task_review_id bigint primary key,
  task_id text not null references public.tasks(id) on delete cascade,
  task_comment_id bigint unique references public.task_comments(id) on delete set null,
  github_issue_number integer,
  github_comment_id bigint,
  github_comment_url text
);

comment on table public.task_review_comment_imports is
  'Service-only legacy review comment import receipts and exact GitHub replay suppression identities.';

create index if not exists task_review_comment_imports_task_github_idx
on public.task_review_comment_imports (task_id, github_comment_id);

alter table public.task_review_comment_imports enable row level security;
revoke all on table public.task_review_comment_imports from public, anon, authenticated, service_role;
grant select on table public.task_review_comment_imports to service_role;

-- A backfill retries only unclaimed review IDs. The receipt and comment are
-- committed together, with no delivery, audit comment, or notification writes.
do $$
declare
  source record;
  imported_comment_id bigint;
begin
  lock table public.task_review_comment_imports in share row exclusive mode;
  for source in
    select review.id, review.task_id, review.reviewer_profile_id, review.comment, review.created_at,
      delivery.github_issue_number, delivery.github_comment_id, delivery.github_comment_url
    from public.task_reviews review
    join public.tasks task on task.id = review.task_id and task.project_id = 'findmydoc-founder-execution'
    left join public.task_review_github_deliveries delivery
      on delivery.task_review_id = review.id and delivery.task_id = review.task_id and delivery.status = 'delivered'
    left join public.task_review_comment_imports imported on imported.task_review_id = review.id
    where imported.task_review_id is null
    order by review.id
  loop
    imported_comment_id := null;
    if source.comment ~ '[^[:space:]]' then
      insert into public.task_comments (task_id, profile_id, comment, created_at, github_delivery_applicable)
      values (source.task_id, source.reviewer_profile_id, source.comment, source.created_at, false)
      returning id into imported_comment_id;
    end if;
    insert into public.task_review_comment_imports (
      task_review_id, task_id, task_comment_id, github_issue_number, github_comment_id, github_comment_url
    ) values (
      source.id, source.task_id, imported_comment_id, source.github_issue_number, source.github_comment_id, source.github_comment_url
    );
  end loop;
end;
$$;

update public.task_review_comment_imports imported
set github_issue_number = coalesce(imported.github_issue_number, delivery.github_issue_number),
    github_comment_id = coalesce(imported.github_comment_id, delivery.github_comment_id),
    github_comment_url = coalesce(imported.github_comment_url, delivery.github_comment_url)
from public.task_review_github_deliveries delivery
where imported.task_review_id = delivery.task_review_id and imported.task_id = delivery.task_id
  and delivery.status = 'delivered'
  and (
    (imported.github_issue_number is null and delivery.github_issue_number is not null)
    or (imported.github_comment_id is null and delivery.github_comment_id is not null)
    or (imported.github_comment_url is null and delivery.github_comment_url is not null)
  );

update public.task_review_github_deliveries delivery
set status = 'failed', status_reason = 'retired_review_without_comment',
    next_attempt_at = null, locked_at = null, lock_token = null, updated_at = clock_timestamp()
from public.task_reviews review
join public.task_review_comment_imports imported on imported.task_review_id = review.id
where delivery.task_review_id = review.id and delivery.task_id = imported.task_id
  and delivery.status <> 'delivered'
  and delivery.status_reason is distinct from 'retired_review_without_comment'
  and not coalesce(review.comment ~ '[^[:space:]]', false);

-- Legacy workers may still retry ordinary failures during the compatibility window.
create or replace function public.claim_task_review_github_deliveries(
  p_lock_token text,
  p_task_id text default null,
  p_author_profile_id text default null,
  p_limit integer default 20,
  p_lease_seconds integer default 120
)
returns table(
  task_review_id bigint,
  task_id text,
  author_profile_id text,
  github_issue_number integer,
  status text,
  attempts integer
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  return query
  with candidates as (
    select delivery.task_review_id
    from public.task_review_github_deliveries delivery
    where (p_task_id is null or delivery.task_id = p_task_id)
      and (p_author_profile_id is null or delivery.author_profile_id = p_author_profile_id)
      and delivery.status_reason is distinct from 'retired_review_without_comment'
      and (
        delivery.status in ('pending', 'waiting_for_issue', 'waiting_for_author_connection', 'retry_scheduled', 'failed')
        or (delivery.status = 'processing' and delivery.locked_at <= clock_timestamp() - make_interval(secs => greatest(30, p_lease_seconds)))
      )
      and (delivery.next_attempt_at is null or delivery.next_attempt_at <= clock_timestamp())
    order by delivery.created_at, delivery.task_review_id
    for update skip locked
    limit greatest(1, least(p_limit, 100))
  )
  update public.task_review_github_deliveries delivery
  set status = 'processing',
      lock_token = p_lock_token,
      locked_at = clock_timestamp(),
      last_attempted_at = clock_timestamp(),
      updated_at = clock_timestamp()
  from candidates
  where delivery.task_review_id = candidates.task_review_id
  returning delivery.task_review_id, delivery.task_id, delivery.author_profile_id,
    delivery.github_issue_number, delivery.status, delivery.attempts;
end;
$$;

alter table public.planning_github_projection_outbox
  add column if not exists webhook_repository text,
  add column if not exists webhook_issue_number integer;

-- Enqueue has already verified the observed Issue and locked the task for share.
-- Project deliveries only carry node IDs, so the journal alone cannot recover this binding.
create or replace function workspace_private.bind_webhook_projection_revision()
returns trigger
language plpgsql security invoker set search_path = ''
as $$
declare
  v_revision timestamptz;
begin
  if tg_op = 'INSERT' then
    select ref.normalized_repo, ref.normalized_issue_number
    into strict new.webhook_repository, new.webhook_issue_number
    from public.tasks task
    cross join lateral public.normalize_planning_github_issue_reference(task.task_type, task.github_repo,
      task.github_issue_number, task.issue_number, task.github_issue_url, task.issue_url) ref
    where task.id = new.task_id and task.trashed_at is null and ref.reference_status = 'valid';
    return new;
  end if;

  -- Lease recovery must finalize an existing receipt with its original revision.
  -- Older requests without a verified Issue binding keep their revision fence.
  if new.persisted_projection_result is not null or new.webhook_repository is null or new.webhook_issue_number is null then
    return new;
  end if;

  select task.updated_at into v_revision
  from public.tasks task
  where task.id = new.task_id and task.trashed_at is null
    and task.task_type in ('deliverable','sub_issue')
    and task.updated_at is distinct from new.source_revision_token::timestamptz
    and (select array_agg(mapping.task_id)
         from public.resolve_github_planning_webhook_tasks(new.webhook_repository, new.webhook_issue_number) mapping
        ) = array[new.task_id];
  if found then
    new.source_revision_token := v_revision::text;
  end if;
  return new;
end;
$$;

revoke all on function workspace_private.bind_webhook_projection_revision() from public, anon, authenticated, service_role;

create or replace trigger bind_webhook_projection_revision
before insert or update of attempts on public.planning_github_projection_outbox
for each row when (new.source_kind = 'github_webhook')
execute function workspace_private.bind_webhook_projection_revision();

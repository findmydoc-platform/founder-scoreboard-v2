-- A completed reminder stays complete. Only a new schedule or audience can
-- start another revision, including when a client saves a stale edit form.
alter table public.founder_events add column reminder_revision bigint not null default 1;

create function public.track_event_reminder_revision() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.reminder_revision := 1;
    new.reminder_generated_at := null;
  elsif (new.starts_at, new.ends_at, new.reminder_days_before, new.audience_mode)
      is distinct from (old.starts_at, old.ends_at, old.reminder_days_before, old.audience_mode)
    or (new.audience_mode = 'selected' and not (
      new.participant_profile_ids @> old.participant_profile_ids and
      new.participant_profile_ids <@ old.participant_profile_ids
    )) then
    new.reminder_revision := old.reminder_revision + 1;
    new.reminder_generated_at := null;
  else
    new.reminder_revision := old.reminder_revision;
    if old.reminder_generated_at is not null or current_user not in ('service_role','postgres') then
      new.reminder_generated_at := old.reminder_generated_at;
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.track_event_reminder_revision() from public, anon, authenticated;
create trigger track_event_reminder_revision before insert or update on public.founder_events
  for each row execute function public.track_event_reminder_revision();

-- Only the admitted generation action may create a receipt. A recipient can
-- still change the read state of their notification.
create function public.guard_event_reminder_receipt() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if current_user in ('service_role','postgres') then return new; end if;
  if new.dedupe_key ~ '^event[.]upcoming:founder_event:[0-9]+:revision:[0-9]+:'
    or (tg_op = 'UPDATE' and old.dedupe_key ~ '^event[.]upcoming:founder_event:[0-9]+:revision:[0-9]+:') then
    raise exception 'Reserved event reminder key' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_event_reminder_receipt() from public, anon, authenticated;
create trigger guard_event_reminder_receipt before insert or update of dedupe_key, type, entity_type, entity_id, recipient_profile_id
  on public.notification_events for each row execute function public.guard_event_reminder_receipt();

-- Each compact entry represents one task, one blocker, or one event. The
-- server selects the bounded sources. Expand the audience here so the last
-- receipt and the completion marker commit in the same transaction.
create function public.generate_notification_digest(p_entries jsonb, p_limit integer, p_dry_run boolean)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  entry jsonb;
  event_row public.founder_events%rowtype;
  audience text[];
  team text[];
  recipient text;
  key_prefix text;
  receipt text;
  preview_keys text[] := '{}'::text[];
  preview jsonb := '[]'::jsonb;
  checked integer := 0;
  considered integer := 0;
  fresh integer := 0;
  is_event boolean;
begin
  if p_limit is null or p_limit not between 1 and 50 or p_dry_run is null
    or jsonb_typeof(p_entries) is distinct from 'array' or jsonb_array_length(p_entries) > 400 then
    raise exception 'Invalid digest bounds' using errcode = '22023';
  end if;
  if not p_dry_run then
    -- Concurrent invocations must advance to the next fresh key even when
    -- their initial snapshots contain the same task and event revisions.
    perform pg_advisory_xact_lock(hashtextextended('founderops.notification-digest', 0));
  end if;
  for entry in select value from jsonb_array_elements(p_entries) loop
    is_event := entry->>'type' = 'event.upcoming' and entry->>'entity_type' = 'founder_event';
    if is_event then
      select * into event_row from public.founder_events
        where id = (entry->>'entity_id')::bigint
          and reminder_revision = (entry->>'reminder_revision')::bigint
          and status = 'planned' and reminder_generated_at is null
          and starts_at >= statement_timestamp()
          and starts_at <= statement_timestamp() + reminder_days_before * interval '24 hours';
      if not found then continue; end if;
      if not p_dry_run and fresh < p_limit then
        perform 1 from public.founder_events where id = event_row.id
          and reminder_revision = event_row.reminder_revision and status = 'planned'
          and reminder_generated_at is null for update;
        if not found then continue; end if;
      end if;
      if event_row.audience_mode = 'selected' then
        audience := array_remove(event_row.participant_profile_ids, '');
      else
        if team is null then
          team := array(select id from public.profiles where platform_role <> 'viewer' order by id limit 100);
        end if;
        audience := team;
      end if;
      key_prefix := 'event.upcoming:founder_event:' || event_row.id || ':revision:' || event_row.reminder_revision || ':';
    elsif (entry->>'type' in ('task.deadline_overdue', 'task.blocker_reported') and entry->>'entity_type' = 'task')
      or (entry->>'type' = 'initiative.proposed' and entry->>'entity_type' = 'initiative') then
      if nullif(entry->>'dedupe_key', '') is null then
        raise exception 'Missing digest key' using errcode = '22023';
      end if;
      audience := array[entry->>'recipient_profile_id'];
    else
      raise exception 'Invalid digest entry' using errcode = '22023';
    end if;

    checked := checked + cardinality(audience);
    if fresh >= p_limit or cardinality(audience) = 0 then continue; end if;
    foreach recipient in array audience loop
      exit when fresh >= p_limit;
      considered := considered + 1;
      receipt := case when is_event then key_prefix || recipient else entry->>'dedupe_key' end;
      if receipt = any(preview_keys) or exists (
        select 1 from public.notification_events where dedupe_key = receipt
      ) then continue; end if;
      if p_dry_run then
        preview_keys := array_append(preview_keys, receipt);
        preview := preview || jsonb_build_array(jsonb_build_object(
          'type', entry->>'type', 'entityType', entry->>'entity_type', 'entityId', entry->>'entity_id',
          'title', entry->>'title', 'dedupeKey', receipt));
      else
        insert into public.notification_events
          (type, actor_profile_id, recipient_profile_id, entity_type, entity_id, title, body, dedupe_key)
        values (entry->>'type', entry->>'actor_profile_id', recipient, entry->>'entity_type',
          entry->>'entity_id', entry->>'title', entry->>'body', receipt)
        on conflict (dedupe_key) where dedupe_key is not null do nothing;
        if not found then continue; end if;
      end if;
      fresh := fresh + 1;
    end loop;

    if is_event and not p_dry_run and not exists (
      select 1 from unnest(audience) as required(profile_id)
      where not exists (
        select 1 from public.notification_events n
        where n.dedupe_key = key_prefix || required.profile_id and n.recipient_profile_id = required.profile_id
          and n.entity_type = 'founder_event' and n.entity_id = event_row.id::text and n.type = 'event.upcoming'
      )
    ) then
      update public.founder_events set reminder_generated_at = statement_timestamp(), updated_at = statement_timestamp()
        where id = event_row.id and reminder_revision = event_row.reminder_revision and reminder_generated_at is null;
    end if;
  end loop;
  return jsonb_build_object('checked', checked, 'considered', considered,
    'created', case when p_dry_run then 0 else fresh end,
    'skippedDedupe', considered - fresh, 'candidates', preview);
end;
$$;

revoke all on function public.generate_notification_digest(jsonb,integer,boolean) from public, anon, authenticated;
grant execute on function public.generate_notification_digest(jsonb,integer,boolean) to service_role;

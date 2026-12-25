create or replace function workspace_private.initiative_notification_current(
  p_type text, p_id text, p_key text, p_recipient text, p_status text, p_revision integer,
  p_proposer text, p_recipient_role text
) returns boolean language sql immutable set search_path = '' as $$
  select coalesce(
    p_status = case p_type when 'initiative.proposed' then 'proposed'
      when 'planning_item.approved' then 'approved' when 'planning_item.returned' then 'draft'
      when 'planning_item.rejected' then 'rejected' end
    and p_key = p_type||':initiative:'||p_id||':revision:'||p_revision
    and case when p_type='initiative.proposed'
      then p_recipient is null or p_recipient_role in ('ceo','deputy')
      else p_recipient=p_proposer end, false);
$$;
revoke all on function workspace_private.initiative_notification_current(text,text,text,text,text,integer,text,text)
  from public, anon, authenticated, service_role;

-- Historical events stay in the delivery audit. Only current inbox families can be queued.
create or replace function workspace_private.notification_channel(p_type text, p_entity text)
returns text language sql immutable strict set search_path = '' as $$
  select case
    when p_type in ('task.proposed','google_chat.test')
      or p_entity in ('meeting','sprint','sprint_commitment','score_objection','task_review','google_chat_test')
      or p_type ~ '^(task[.]review|sprint[._]|meeting[.]|score[._])' then null
    when p_entity = 'initiative' and p_type in ('initiative.proposed', 'planning_item.approved',
      'planning_item.returned', 'planning_item.rejected') then 'digest'
    when p_entity = 'task' and p_type in ('task.mention', 'task.blocker_reported', 'task.deadline_overdue') then 'digest'
    when p_entity = 'founder_event' and p_type = 'event.upcoming' then 'digest'
    when p_entity = 'task' and p_type = 'task.comment' then 'in_app'
    when p_entity = 'platform_release' and p_type = 'platform_release.published' then 'in_app'
    when p_type in ('initiative.proposed','planning_item.approved','planning_item.returned','planning_item.rejected') then null
    else 'unverified'
  end;
$$;
revoke all on function workspace_private.notification_channel(text,text) from public, anon, authenticated, service_role;

-- Prefer an explicit new setting. Never turn a historical opt-out into an opt-in.
insert into public.notification_preferences(profile_id,channel,event_type,enabled,created_at,updated_at)
select profile_id, channel, 'initiative.proposed', false, created_at, updated_at
from public.notification_preferences where channel='google_chat' and event_type='task.proposed' and not enabled
on conflict (profile_id,channel,event_type) do nothing;

-- A daily proposal is evidence for this revision only if it postdates the proposal.
-- A successful receipt or an existing canonical key always wins over a pending duplicate.
with legacy as (
  select event.id, event.type as prior_type, task.id as item_id, task.title, task.proposed_by,
    case when event.type='task.proposed' then 'initiative.proposed' else event.type end as kind,
    task.approval_revision
  from public.notification_events event
  join public.tasks task on task.id=event.entity_id and task.task_type='initiative' and task.trashed_at is null
  left join public.profiles recipient on recipient.id=event.recipient_profile_id
  where event.status='pending' and event.entity_type='task'
    and task.project_id='findmydoc-founder-execution' and task.proposed_by is not null
    and (
      (event.type='task.proposed' and task.approval_status='proposed'
        and (event.recipient_profile_id is null or recipient.platform_role in ('ceo','deputy'))
        and (event.dedupe_key='task.proposed:task:'||task.id||':revision:'||task.approval_revision
          or (task.proposed_at <= event.created_at and event.dedupe_key='task.proposed:task:'||task.id||':space:'||
            to_char(event.created_at at time zone 'Europe/Berlin','YYYY-MM-DD'))))
      or (event.type in ('planning_item.returned','planning_item.rejected')
        and task.approval_status=case event.type when 'planning_item.returned' then 'draft' else 'rejected' end
        and event.recipient_profile_id=task.proposed_by and event.actor_profile_id<>task.proposed_by
        and event.dedupe_key=event.type||':task:'||task.id||':revision:'||task.approval_revision)
    )
), candidates as (
  select legacy.*, kind||':initiative:'||item_id||':revision:'||approval_revision as canonical,
    row_number() over(partition by kind,item_id order by id) as ordinal
  from legacy
)
update public.notification_events event
set type=candidate.kind, entity_type='initiative', dedupe_key=candidate.canonical,
    actor_profile_id=case when candidate.kind='initiative.proposed' then candidate.proposed_by else event.actor_profile_id end,
    title=case candidate.kind when 'initiative.proposed' then 'Freigabe offen: '
      when 'planning_item.returned' then 'Initiative zur Überarbeitung zurückgegeben: '
      else 'Initiative abgelehnt: ' end || candidate.title
from candidates candidate
where event.id=candidate.id and candidate.ordinal=1
  and not exists (select 1 from public.notification_events other where other.dedupe_key=candidate.canonical)
  and not exists (select 1 from public.notification_events prior
    left join public.notification_deliveries receipt on receipt.event_id=prior.id and receipt.channel='google_chat' and receipt.status='sent'
    where prior.entity_id=candidate.item_id and prior.type=candidate.prior_type
      and (prior.status='sent' or receipt.id is not null));

update public.notification_events event
set status='resolved',resolved_at=coalesce(resolved_at,statement_timestamp()),resolution_reason='notification_retired'
where event.status='pending' and (
  workspace_private.notification_channel(event.type,event.entity_type) is null
  or event.entity_type='initiative' and not exists (
    select 1 from public.tasks task left join public.profiles recipient on recipient.id=event.recipient_profile_id
    where task.id=event.entity_id and task.task_type='initiative' and task.trashed_at is null
      and workspace_private.initiative_notification_current(event.type,event.entity_id,event.dedupe_key,
        event.recipient_profile_id,task.approval_status,task.approval_revision,task.proposed_by,recipient.platform_role)
  )
);

-- End only reservations for now-ineligible events under the deployment write freeze.
with obsolete as materialized (
  select claim.event_id,claim.claim_token from public.notification_delivery_claims claim
  join public.notification_events event on event.id=claim.event_id
  where event.resolution_reason='notification_retired' or exists (select 1 from public.notification_deliveries sent
    where sent.event_id=claim.event_id and sent.channel='google_chat' and sent.status='sent')
)
delete from public.notification_delivery_claims claim using obsolete
where claim.event_id=obsolete.event_id and claim.claim_token=obsolete.claim_token;

-- Claims and approval transactions are the only writers for protected recipient choices.
do $$
begin
  if not exists (select 1 from pg_policy where polrelid='public.notification_events'::regclass
    and polname='notification_events_managed_sources') then
    create policy notification_events_managed_sources on public.notification_events as restrictive
      for insert to authenticated with check (entity_type not in ('initiative','google_chat_test'));
  end if;
end;
$$;

create or replace function workspace_private.guard_current_notification()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status='pending' and (
    (tg_op='UPDATE' and (old.status<>'pending' or old.resolution_reason='notification_retired'))
    or (workspace_private.notification_channel(new.type,new.entity_type) is null
      and not (new.type='google_chat.test' and new.entity_type='google_chat_test'))
  ) then
    raise exception using errcode='22023', message='Unsupported notification transition';
  end if;
  if new.status='pending' and new.entity_type='initiative' and
    (tg_op='INSERT' or (old.type,old.entity_type,old.entity_id,old.dedupe_key,old.recipient_profile_id,old.actor_profile_id)
      is distinct from (new.type,new.entity_type,new.entity_id,new.dedupe_key,new.recipient_profile_id,new.actor_profile_id)) then
    if not exists (
      select 1 from public.tasks task
      left join public.profiles recipient on recipient.id=new.recipient_profile_id
      where task.id=new.entity_id and task.task_type='initiative' and task.project_id='findmydoc-founder-execution'
        and task.trashed_at is null and workspace_private.initiative_notification_current(
          new.type,new.entity_id,new.dedupe_key,new.recipient_profile_id,task.approval_status,task.approval_revision,
          task.proposed_by,recipient.platform_role)
        and case when new.type='initiative.proposed' then new.actor_profile_id is not distinct from task.proposed_by
          else new.actor_profile_id<>new.recipient_profile_id end
      for share of task
    ) then
      raise exception using errcode='22023', message='Initiative notification is no longer current';
    end if;
    -- Old daily keys cannot be renamed on a sent row. Suppress that same proposal on retry.
    if tg_op='INSERT' and new.type='initiative.proposed' and exists (
      select 1 from public.notification_events prior join public.tasks task on task.id=prior.entity_id
      where prior.type='task.proposed' and prior.entity_id=new.entity_id and prior.entity_type='task'
        and (prior.dedupe_key='task.proposed:task:'||task.id||':revision:'||task.approval_revision
          or (task.proposed_at <= prior.created_at and prior.dedupe_key='task.proposed:task:'||task.id||':space:'||
            to_char(prior.created_at at time zone 'Europe/Berlin','YYYY-MM-DD')))
    ) then return null; end if;
  end if;
  return new;
end;
$$;
revoke all on function workspace_private.guard_current_notification() from public, anon, authenticated, service_role;
create or replace trigger guard_current_notification
before insert or update on public.notification_events
for each row execute function workspace_private.guard_current_notification();

-- Revisions of the remaining sources continue to bind counts, pages and deadlines.
alter table public.sprints disable trigger notification_scope_revision;
alter table public.meetings disable trigger notification_scope_revision;

-- The inbox and the delivery queue use the same authoritative source, revision and audience.
create or replace function workspace_private.notification_source(
  p_type text, p_entity text, p_id text, p_recipient text, p_key text, p_observed_at timestamptz
) returns table(proven_pending boolean,next_boundary timestamptz)
language sql stable security invoker set search_path = '' as $$
  select
    case
      when event.type in ('task.comment','task.mention') then task.id is not null
      when event.type = 'task.blocker_reported' then task.id is not null
        and exists(select 1 from public.task_blockers blocker where blocker.task_id = task.id and blocker.status = 'open')
        and (event.recipient_profile_id is null or recipient.platform_role in ('ceo', 'deputy'))
      when event.type = 'task.deadline_overdue' then task.id is not null
        and public.planning_selection_status(task.status, false) <> 'Erledigt'
        and task.task_type = 'deliverable'
        and coalesce(nullif(task.assignee, ''), nullif(task.owner, '')) = event.recipient_profile_id
        and task.fixed_date <= (event.observed_at at time zone 'Europe/Berlin')::date
      when event.entity_type='initiative' then
        workspace_private.initiative_notification_current(event.type,event.entity_id,event.dedupe_key,
          event.recipient_profile_id,task.approval_status,task.approval_revision,task.proposed_by,recipient.platform_role)
      when event.type = 'event.upcoming' then founder_event.id is not null
        and isfinite(founder_event.starts_at) and founder_event.status = 'planned'
        and event.observed_at between founder_event.starts_at - founder_event.reminder_days_before * interval '24 hours' and founder_event.starts_at
        and (event.recipient_profile_id is null or recipient.id is not null and
          (founder_event.audience_mode <> 'selected' or event.recipient_profile_id = any(founder_event.participant_profile_ids)))
      when event.type = 'platform_release.published' then true
      else false
    end as proven_pending,
    founder_event.starts_at as next_boundary
  from (select p_type as type, p_entity as entity_type, p_id as entity_id, p_recipient as recipient_profile_id,
    p_key as dedupe_key,p_observed_at as observed_at) event
  left join public.tasks task on task.id=event.entity_id and task.trashed_at is null
    and (event.entity_type='task' or (event.entity_type='initiative' and task.task_type='initiative'))
  left join public.profiles recipient on recipient.id=event.recipient_profile_id
  left join public.founder_events founder_event on event.entity_type = 'founder_event' and event.type = 'event.upcoming'
    and founder_event.id = case when event.entity_id ~ '^-?(0|[1-9][0-9]*)$'
      and pg_input_is_valid(event.entity_id, 'bigint') then event.entity_id::bigint end
    and founder_event.id::text = event.entity_id
$$;
revoke all on function workspace_private.notification_source(text,text,text,text,text,timestamptz)
  from public, anon, authenticated, service_role;


create or replace function public.claim_notification_delivery(
  p_event_ids bigint[] default null,
  p_limit integer default 20,
  p_test_delivery text default null,
  p_recipient_profile_id text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_profile_id text;
  v_claim_authority text;
  v_claim_token uuid := gen_random_uuid();
  v_event_ids bigint[] := '{}'::bigint[];
  v_now timestamptz := clock_timestamp();
  v_test_event_id bigint;
begin
  if coalesce((select auth.jwt() ->> 'role'), '') = 'service_role' then
    v_claim_authority := 'pipeline';
  else
    v_actor_profile_id := public.require_active_administrator_profile();
    v_claim_authority := 'administrator';
  end if;

  if p_test_delivery is not null then
    if p_test_delivery not in ('webhook_digest', 'direct_dm') then
      raise exception using errcode = '22023', message = 'unsupported test delivery';
    end if;
    if p_test_delivery = 'direct_dm' and nullif(trim(coalesce(p_recipient_profile_id, '')), '') is null then
      raise exception using errcode = '22023', message = 'test DM recipient required';
    end if;

    if v_claim_authority = 'administrator' then
      v_actor_profile_id := public.require_active_administrator_profile();
    end if;

    insert into public.notification_events (
      type, actor_profile_id, recipient_profile_id, entity_type, entity_id, title, body, status
    ) values (
      'google_chat.test',
      v_actor_profile_id,
      case when p_test_delivery = 'direct_dm' then p_recipient_profile_id else null end,
      'google_chat_test',
      case when p_test_delivery = 'direct_dm' then 'dm-' || p_recipient_profile_id else 'founderops-digest' end,
      'FounderOps Testnachricht',
      case when p_test_delivery = 'direct_dm'
        then 'Kontrollierter Test der persönlichen FounderOps-DM-Zustellung.'
        else 'Kontrollierter Test des FounderOps-Gruppendigest.'
      end,
      'pending'
    ) returning id into v_test_event_id;

    p_event_ids := array[v_test_event_id];
  end if;

  if v_claim_authority = 'administrator' then
    v_actor_profile_id := public.require_active_administrator_profile();
  end if;
  v_now := clock_timestamp();
  delete from public.notification_delivery_claims
  where expires_at <= v_now;

  with candidates as (
    select event.id
    from public.notification_events as event
    where event.status = 'pending'
      and case when v_test_event_id is not null then event.id = v_test_event_id
        else workspace_private.notification_channel(event.type,event.entity_type)='digest'
          and (select source.proven_pending from workspace_private.notification_source(
            event.type,event.entity_type,event.entity_id,event.recipient_profile_id,event.dedupe_key,v_now) source)
      end
      and (coalesce(cardinality(p_event_ids), 0) = 0 or event.id = any(p_event_ids))
      and not exists (
        select 1
        from public.notification_deliveries as delivery
        where delivery.event_id = event.id
          and delivery.channel = 'google_chat'
          and delivery.status = 'sent'
      )
      and not exists (
        select 1
        from public.notification_delivery_claims as existing_claim
        where existing_claim.event_id = event.id
          and existing_claim.expires_at > v_now
      )
    order by event.created_at, event.id
    for update skip locked
    limit greatest(1, least(coalesce(p_limit, 20), 50))
  ), claimed as (
    insert into public.notification_delivery_claims (
      event_id, claim_token, claimed_by_profile_id, claim_authority, claimed_at, expires_at
    )
    select id, v_claim_token, v_actor_profile_id, v_claim_authority, v_now, v_now + interval '10 minutes'
    from candidates
    on conflict (event_id) do nothing
    returning event_id
  )
  select coalesce(array_agg(event_id order by event_id), '{}'::bigint[])
  into v_event_ids
  from claimed;

  return jsonb_build_object(
    'claimToken', v_claim_token,
    'eventIds', to_jsonb(v_event_ids)
  );
end;
$$;

-- Count and content share lifecycle semantics, not results or authority.
-- Keep each area bounded and evaluated inside its own authorized SQL snapshot.
create or replace function workspace_private.notification_scope_snapshot(
  p_user_id uuid, p_session_id uuid, p_profile_id text, p_platform_role text,
  p_deadline timestamptz, p_area text, p_limit integer
) returns jsonb language sql stable security invoker set search_path = '' as $$
with authority as materialized (
  select profile.id, profile.platform_role, revision.revision::text as source_revision,
    statement_timestamp() as observed_at
  from public.profiles profile
  join auth.sessions session on session.user_id = profile.auth_user_id and session.id = p_session_id
  left join workspace_private.notification_scope_revision revision on revision.singleton
  where profile.auth_user_id = p_user_id and profile.id = p_profile_id
    and profile.platform_role = p_platform_role
    and profile.platform_role in ('ceo', 'deputy', 'founder', 'viewer')
    and (session.not_after is null or session.not_after > statement_timestamp())
    and p_deadline > statement_timestamp()
), events as (
  select event.type, event.recipient_profile_id, event.entity_type, event.entity_id, event.dedupe_key, event.seen_at, basis.observed_at
  from authority basis
  join public.notification_events event on event.status = 'pending'
    and workspace_private.notification_channel(event.type,event.entity_type) is not null
    and (event.recipient_profile_id = basis.id
      or event.recipient_profile_id is null and basis.platform_role in ('ceo', 'deputy'))
  where basis.source_revision is not null
), evidence as (
  select event.seen_at, proof.proven_pending, proof.next_boundary
  from events event cross join lateral workspace_private.notification_source(
    event.type,event.entity_type,event.entity_id,event.recipient_profile_id,event.dedupe_key,event.observed_at
  ) proof
), summary as (
  select count(*) filter (where p_area = 'count' and seen_at is null) as unread_count,
    count(*) filter (where proven_pending is not true) as unproven,
    min(next_boundary) as next_boundary
  from evidence
)
select coalesce((
  select case when basis.source_revision is null then jsonb_build_object('status', 'unavailable')
    when summary.unproven > 0 then jsonb_build_object('status', 'needs_reconcile', 'source_revision', basis.source_revision)
    else jsonb_build_object('status', 'ready', 'source_revision', basis.source_revision,
      'observed_at', basis.observed_at,
      'valid_until', least(date_trunc('hour', basis.observed_at, 'UTC') + interval '1 hour', summary.next_boundary))
      || case when p_area = 'count' then jsonb_build_object('unread_count', summary.unread_count)
        else jsonb_build_object('rows', (
          select coalesce(jsonb_agg(to_jsonb(page) order by page.created_at desc, page.id desc), '[]'::jsonb)
          from (
            select event.id, event.type, event.actor_profile_id, event.actor_label, event.recipient_profile_id,
              event.entity_type, event.entity_id, event.title, event.body, event.target_path, event.status,
              event.seen_at, event.dismissed_at, event.resolved_at, event.resolution_reason, event.created_at, event.dedupe_key
            from public.notification_events event
            where workspace_private.notification_channel(event.type,event.entity_type) is not null
              and (event.recipient_profile_id = basis.id
              or event.recipient_profile_id is null and basis.platform_role in ('ceo', 'deputy'))
              and (p_area = 'inbox' or event.status = 'pending' and event.seen_at is null)
            order by event.created_at desc, event.id desc
            limit case when p_area = 'inbox' then p_limit + 1 else p_limit end
          ) page
        ))
      end
    end
  from authority basis cross join summary
), jsonb_build_object('status', 'forbidden'));
$$;

-- A proposal stops being actionable whenever its revision leaves the active proposed state.
create or replace function workspace_private.resolve_initiative_proposal()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.notification_events
    set status='resolved',resolved_at=statement_timestamp(),resolution_reason='proposal_closed'
  where type='initiative.proposed' and entity_type='initiative' and entity_id=old.id and status='pending';
  return null;
end;
$$;
revoke all on function workspace_private.resolve_initiative_proposal() from public, anon, authenticated, service_role;
create or replace trigger resolve_initiative_proposal after update on public.tasks
for each row when (old.task_type='initiative' and old.approval_status='proposed'
  and (new.approval_status is distinct from old.approval_status or new.approval_revision<>old.approval_revision
    or new.trashed_at is distinct from old.trashed_at))
execute function workspace_private.resolve_initiative_proposal();

create or replace function public.decide_planning_item_approval_transaction("p_task_id" "text", "p_expected_revision" integer, "p_action" "text", "p_actor_profile_id" "text", "p_note" "text" DEFAULT NULL::"text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET search_path = ''
    AS $$
declare
  v_task public.tasks%rowtype;
  v_parent public.tasks%rowtype;
  v_actor_role text;
  v_note text := nullif(trim(coalesce(p_note, '')), '');
  v_next_status text;
  v_type text;
  v_accountable_count integer;
  v_responsible_count integer;
begin
  if p_action is null or p_action not in ('approve', 'reject', 'return_to_draft')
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
  if v_actor_role is null or v_actor_role not in ('ceo', 'deputy') then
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
      when 'approve' then 'Initiative freigegeben · Revision ' || v_task.approval_revision
      else 'Initiative zur Überarbeitung zurückgegeben · Revision ' || v_task.approval_revision || ' · Begründung: ' || v_note
    end);
  end if;

  if v_task.proposed_by is not null and v_task.proposed_by<>p_actor_profile_id then
    v_type := case p_action when 'approve' then 'planning_item.approved'
      when 'return_to_draft' then 'planning_item.returned' else 'planning_item.rejected' end;
    insert into public.notification_events (
      type,actor_profile_id,recipient_profile_id,entity_type,entity_id,title,body,dedupe_key
    ) values (
      v_type,p_actor_profile_id,v_task.proposed_by,'initiative',p_task_id,
      case p_action when 'approve' then 'Initiative freigegeben: '
        when 'return_to_draft' then 'Initiative zur Überarbeitung zurückgegeben: '
        else 'Initiative abgelehnt: ' end || v_task.title,
      coalesce(v_note,''),v_type||':initiative:'||p_task_id||':revision:'||v_task.approval_revision
    ) on conflict (dedupe_key) where dedupe_key is not null do nothing;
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

create or replace function workspace_private.advance_planning_source_revision()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  previous jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  following jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  relevant boolean := false;
begin
  if previous is not distinct from following then return null; end if;
  if tg_table_schema = 'public' and tg_table_name = 'tasks' then
    relevant := coalesce(previous->>'project_id' = 'findmydoc-founder-execution' and previous->>'trashed_at' is null, false)
      or coalesce(following->>'project_id' = 'findmydoc-founder-execution' and following->>'trashed_at' is null, false);
  elsif tg_table_schema = 'public' and tg_table_name = 'projects' then
    relevant := (previous->>'id' = 'findmydoc-founder-execution' or following->>'id' = 'findmydoc-founder-execution')
      and (previous is null or following is null or
        (previous->'name',previous->'range_label') is distinct from
        (following->'name',following->'range_label'));
  elsif tg_table_schema = 'public' and tg_table_name = 'profiles' then
    relevant := previous is null or following is null or
      (previous->'id',previous->'auth_user_id',previous->'name',previous->'platform_role',previous->'org_role',previous->'github_login',previous->'deputy_for',previous->'deputy_active_from',previous->'deputy_active_until',previous->'focus',previous->'profile_color') is distinct from
      (following->'id',following->'auth_user_id',following->'name',following->'platform_role',following->'org_role',following->'github_login',following->'deputy_for',following->'deputy_active_from',following->'deputy_active_until',following->'focus',following->'profile_color');
  elsif tg_table_name in ('identities','identity_bindings') then
    relevant := exists(select 1 from public.profiles profile
      where profile.auth_user_id::text in (previous->>'user_id',following->>'user_id'));
    if tg_table_name = 'identities' then
      relevant := relevant and (previous->>'provider' = 'google' or following->>'provider' = 'google')
        and (previous#>'{identity_data,sub}',previous#>'{identity_data,email}',previous#>'{identity_data,email_verified}',previous#>'{identity_data,iss}',previous#>'{identity_data,custom_claims,hd}',previous#>'{identity_data,picture}',previous->'user_id',previous->'provider') is distinct from
            (following#>'{identity_data,sub}',following#>'{identity_data,email}',following#>'{identity_data,email_verified}',following#>'{identity_data,iss}',following#>'{identity_data,custom_claims,hd}',following#>'{identity_data,picture}',following->'user_id',following->'provider');
    else
      relevant := relevant and (previous->'user_id',previous->'google_subject') is distinct from
        (following->'user_id',following->'google_subject');
    end if;
  elsif tg_table_name = 'task_relationship_edges' then
    relevant := exists(select 1 from (values(previous),(following)) as changed(row)
      join public.active_tasks item on item.id = changed.row->>'task_id' and item.project_id = 'findmydoc-founder-execution'
      join public.active_tasks related on related.id = changed.row->>'related_task_id' and related.project_id = item.project_id);
  else
    relevant := exists(select 1 from public.active_tasks item
      where item.project_id = 'findmydoc-founder-execution' and item.id in (previous->>'task_id',following->>'task_id'));
  end if;
  if relevant then
    update workspace_private.planning_source_revision set revision = revision + 1 where singleton;
  end if;
  return null;
end;
$function$;

-- End only the obsolete revision subscriptions. Historical records remain in place.
drop trigger if exists planning_sprint_project_scope_revision on public.sprints;
drop trigger if exists planning_external_sprint_completion_project_scope on public.sprints;
drop trigger if exists planning_external_sprint_completion_revision on public.tasks;
drop trigger if exists planning_external_sprint_completion_revision on public.projects;
drop trigger if exists planning_external_sprint_completion_revision on public.task_blockers;
drop trigger if exists planning_sprint_support_revision on public.meetings;
drop trigger if exists planning_sprint_support_revision on public.meeting_attendance;
drop trigger if exists planning_sprint_support_revision on public.founder_sprint_scores;
drop trigger if exists planning_sprint_support_revision on public.founder_strike_state;
drop trigger if exists planning_sprint_support_revision on public.strike_events;
drop trigger if exists planning_sprint_support_revision on public.score_objections;

-- Backlog hydration still reads task notes. Use the same project and visibility
-- checks as the other supporting task sources.
drop trigger if exists planning_sprint_support_revision on public.task_notes;
create or replace trigger planning_source_revision after insert or update or delete on public.task_notes
  for each row execute function workspace_private.advance_planning_source_revision();


create or replace function public.planning_workspace_snapshot()
 returns jsonb
 language sql
 stable security definer
 set search_path to ''
as $function$
  select jsonb_build_object(
    'id', project.id, 'name', project.name, 'range_label', project.range_label,
    'scope_revision', revision.revision::text,
    'active_task_count', summary.active_task_count,
    'latest_updated_at', summary.latest_updated_at
  ) from workspace_private.planning_source_revision revision
  left join public.projects project on project.id = 'findmydoc-founder-execution'
  cross join (select count(*) as active_task_count, max(updated_at) as latest_updated_at
    from public.active_tasks where project_id = 'findmydoc-founder-execution') summary
  where revision.singleton;
$function$;

create or replace function public.planning_backlog_selection(p_actor_profile_id text, p_filters jsonb, p_limit integer DEFAULT 20, p_offset integer DEFAULT 0, p_source_revision text DEFAULT NULL::text, p_evaluated_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_valid_until timestamp with time zone DEFAULT NULL::timestamp with time zone)
 returns jsonb
 language sql
 stable security definer
 set search_path to ''
as $function$
with recursive
basis as materialized (
  select public.planning_source_version() as source_revision,
    coalesce(p_evaluated_at,statement_timestamp()) as observed_at,p_filters as filters
), boundaries as (
  select (current_date+1)::timestamptz as at
  union all select deputy_active_from from public.profiles
  union all select deputy_active_until from public.profiles
), temporal as (
  select coalesce(p_valid_until,(select min(at) from boundaries where at>statement_timestamp())) as valid_until
), active as not materialized (
  select
    task.id, task.sort_order, task.title, task.description, task.status, task.priority, task.owner,
    task.assignee, task.created_by, task.workstream, task.target_date, task.fixed_date,
    task.problem_statement, task.intended_outcome, task.scope_constraints, task.acceptance_criteria,
    task.evidence_link, task.issue_number, task.issue_url, task.watched, task.github_repo,
    task.github_issue_number, task.github_issue_url, task.github_issue_sync_status,
    task.github_issue_last_synced_at, task.github_issue_sync_error, task.task_type, task.placement,
    task.parent_task_id, task.approval_status, task.approval_revision, task.proposed_by,
    task.proposed_at, task.decided_by, task.decided_at, task.decision_note, task.trashed_at,
    task.trashed_by, task.trash_reason, task.trash_cause, task.purge_after, task.trash_root_type,
    task.trash_root_id, task.trash_revision, task.updated_at, task.created_at
  from public.active_tasks task where project_id='findmydoc-founder-execution'
), backlog as not materialized (
  select * from active where task_type<>'deliverable' or placement='backlog'
), eligible as materialized (
  select item.*,public.planning_selection_status(item.status,item.task_type='deliverable') as normalized,
    coalesce(nullif(item.assignee,''),nullif(item.owner,''),'') as assignee_id,
    coalesce(nullif(person.name,''),nullif(item.assignee,''),nullif(item.owner,''),'') as assignee_name,
    coalesce(initiative.title,'') as initiative_title,
    row_number() over(order by (item.task_type='deliverable' and item.status='Erledigt'),
      coalesce(item.sort_order,0),
      (case when coalesce(p_filters->>'level','deliverable')<>'deliverable' then item.title end) collate "de-x-icu",
      item.id collate "de-x-icu",item.id collate "C") as global_rank
  from backlog item
  left join active initiative on initiative.id=item.parent_task_id and initiative.task_type='initiative'
  left join public.profiles person on person.id=coalesce(nullif(item.assignee,''),nullif(item.owner,''))
  where (coalesce(p_filters->>'section','level')='level'
    and item.task_type=coalesce(p_filters->>'level','deliverable'))
    or (p_filters->>'section'='orphanInitiatives' and item.task_type='initiative' and coalesce(item.parent_task_id,'')='')
    or (p_filters->>'section'='orphanDeliverables' and item.task_type='deliverable' and coalesce(item.parent_task_id,'')='')
), matches as materialized (
  select item.* from eligible item cross join basis
  where coalesce(filters->>'section','level')<>'level' or (
    strpos(lower(coalesce(item.title,'')||' '||coalesce(item.description,'')||' '||coalesce(item.priority,'')||' '||item.assignee_name||' '||case when item.task_type in ('epic','initiative') then coalesce(item.workstream,'') else item.initiative_title end),coalesce(filters->>'query',''))>0
    and (coalesce(filters->>'status','Alle')='Alle' or item.normalized=filters->>'status')
    and (coalesce(filters->>'priority','Alle')='Alle' or item.priority=filters->>'priority')
    and (item.task_type<>'deliverable' or coalesce(filters->>'initiative','Alle')='Alle' or item.parent_task_id=filters->>'initiative')
    and (item.task_type<>'initiative' or coalesce(filters->>'epic','Alle')='Alle' or item.parent_task_id=filters->>'epic')
    and (coalesce(filters->>'assignee','Alle')='Alle' or item.assignee_id=filters->>'assignee' or item.assignee_name=filters->>'assignee'))
), ordered as (
  select item.*,case when coalesce(filters->>'level','deliverable')<>'deliverable' then item.global_rank else case filters->>'sort'
    when 'priority' then case item.priority when 'P0' then 0 when 'P1' then 1 when 'P2' then 2 when 'P3' then 3 when 'P4' then 4 else 9 end
    when 'rank' then item.global_rank else null end end as number_order,
    case when coalesce(filters->>'level','deliverable')<>'deliverable' then null else case filters->>'sort' when 'title' then coalesce(item.title,'') when 'initiative' then item.initiative_title
      when 'assignee' then item.assignee_name when 'status' then item.normalized else null end end as text_order,
    case when coalesce(filters->>'level','deliverable')<>'deliverable' then 'asc' else filters->>'direction' end as direction
  from matches item cross join basis
), selected as materialized (
  select *,row_number() over(order by
    case when direction='asc' then number_order end asc,case when direction='desc' then number_order end desc,
    (case when direction='asc' then text_order end) collate "de-x-icu" asc,
    (case when direction='desc' then text_order end) collate "de-x-icu" desc,global_rank) as position
  from ordered
  order by case when direction='asc' then number_order end asc,case when direction='desc' then number_order end desc,
    (case when direction='asc' then text_order end) collate "de-x-icu" asc,
    (case when direction='desc' then text_order end) collate "de-x-icu" desc,global_rank
  limit greatest(1,least(coalesce(p_limit,20),100)) offset greatest(coalesce(p_offset,0),0)
), ancestors(id,parent_task_id,path,depth) as (
  select parent.id,parent.parent_task_id,array[selected.id,parent.id],1
  from selected join active parent on parent.id=selected.parent_task_id
  union all
  select parent.id,parent.parent_task_id,ancestors.path||parent.id,ancestors.depth+1
  from ancestors join active parent on parent.id=ancestors.parent_task_id
  where ancestors.depth<3 and not parent.id=any(ancestors.path)
), hydration_ids as materialized (
  select id,position as ordinal from selected
  union all
  select id,(select count(*) from selected)+row_number() over(order by id collate "de-x-icu")
  from (select distinct id from ancestors where id not in(select id from selected)) contexts
), hydration_tasks as materialized (
  select item.*,requested.ordinal from hydration_ids requested join active item on item.id=requested.id
), hydration_people_ids as materialized (
  select distinct reference.id from hydration_tasks item
  cross join lateral (values(item.assignee),(item.owner),(item.created_by)) reference(id)
  where coalesce(reference.id,'')<>''
)
select case
  when not exists(select 1 from public.profiles where id=p_actor_profile_id and platform_role in ('ceo','deputy','founder','viewer')) then jsonb_build_object('status','forbidden')
  when p_filters is null or p_filters->>'level' not in ('deliverable','initiative','epic')
    or coalesce(p_filters->>'section','level') not in ('level','orphanInitiatives','orphanDeliverables')
    or (coalesce(p_filters->>'section','level')<>'level' and p_filters->>'level'<>'epic') or p_limit not between 1 and 100 or p_offset<0 then jsonb_build_object('status','unavailable')
  when p_source_revision is not null and (p_source_revision<>basis.source_revision or p_evaluated_at is null or p_valid_until is null)
    or temporal.valid_until<=statement_timestamp() then jsonb_build_object('status','staleContinuation')
  else jsonb_build_object('status','ready','source_revision',basis.source_revision,'observed_at',basis.observed_at,'valid_until',temporal.valid_until,
    'hydrated_items',coalesce((select jsonb_agg((select to_jsonb(scalars) from (select
      item.id, item.sort_order, item.title, item.description, item.status, item.priority, item.owner,
      item.assignee, item.created_by, item.workstream, item.target_date, item.fixed_date,
      item.problem_statement, item.intended_outcome, item.scope_constraints, item.acceptance_criteria,
      item.evidence_link, item.issue_number, item.issue_url, item.watched, item.github_repo,
      item.github_issue_number, item.github_issue_url, item.github_issue_sync_status,
      item.github_issue_last_synced_at, item.github_issue_sync_error, item.task_type, item.placement,
      item.parent_task_id,
      case when item.task_type='initiative' then item.approval_status end as approval_status,
      case when item.task_type='initiative' then item.approval_revision end as approval_revision,
      case when item.task_type='initiative' then item.proposed_by end as proposed_by,
      case when item.task_type='initiative' then item.proposed_at end as proposed_at,
      case when item.task_type='initiative' then item.decided_by end as decided_by,
      case when item.task_type='initiative' then item.decided_at end as decided_at,
      case when item.task_type='initiative' then item.decision_note end as decision_note, item.trashed_at, item.trashed_by,
      item.trash_reason, item.trash_cause, item.purge_after, item.trash_root_type, item.trash_root_id,
      item.trash_revision, item.updated_at, item.created_at) scalars)
      ||jsonb_build_object('task_dependencies',coalesce((select jsonb_agg(jsonb_build_object('note',dependency.note) order by dependency.id) from public.task_dependencies dependency where dependency.task_id=item.id),'[]'::jsonb),
        'task_notes',(select jsonb_build_object('note',note.note) from public.task_notes note where note.task_id=item.id)) order by item.ordinal) from hydration_tasks item),'[]'::jsonb),
    'hydrated_people',coalesce((select jsonb_agg(jsonb_build_object('id',person.id,'name',person.name,'platform_role',person.platform_role,'org_role',person.org_role,'github_login',person.github_login,'deputy_for',person.deputy_for,'deputy_active_from',person.deputy_active_from,'deputy_active_until',person.deputy_active_until,'focus',person.focus,'profile_color',person.profile_color) order by person.id collate "de-x-icu") from public.profiles person join hydration_people_ids reference on reference.id=person.id),'[]'::jsonb),
    'total',(select count(*) from matches),
    'item_ids',coalesce((select jsonb_agg(id order by position) from selected),'[]'::jsonb),
    'context_ids',coalesce((select jsonb_agg(id order by id collate "de-x-icu") from (select distinct id from ancestors where id not in(select id from selected)) contexts),'[]'::jsonb),
    'rank_by_id',coalesce((select jsonb_object_agg(id,global_rank) from selected),'{}'::jsonb),
    'parent_progress_by_id',coalesce((select jsonb_object_agg(parent_id,jsonb_build_object(
      'total',total,'completed',completed,'unfinished',total-completed,
      'percentage',case when total=0 then 0 else round(completed::numeric/total*100)::integer end))
      from (select parent.id as parent_id,count(child.id) as total,
        count(child.id) filter(where public.planning_selection_status(child.status,false)='Erledigt') as completed
        from (select distinct parent_task_id from selected where coalesce(parent_task_id,'')<>'') visible
        join active parent on parent.id=visible.parent_task_id
        left join active child on child.parent_task_id=parent.id
        where parent.id not in(select id from selected)
        group by parent.id) progress),'{}'::jsonb)) end
from basis cross join temporal;
$function$;

create or replace function public.planning_backlog_support(p_actor_profile_id text, p_area text, p_day date, p_evaluated_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_valid_until timestamp with time zone DEFAULT NULL::timestamp with time zone)
 returns jsonb
 language sql
 stable security definer
 set search_path to ''
as $function$
with basis as materialized (
  select public.planning_source_version() as source_revision,coalesce(p_evaluated_at,statement_timestamp()) as observed_at
), boundaries as (
  select (current_date+1)::timestamptz as at
  union all select deputy_active_from from public.profiles
  union all select deputy_active_until from public.profiles
), temporal as (
  select coalesce(p_valid_until,(select min(at) from boundaries where at>statement_timestamp())) as valid_until
), items as materialized (
  select id,title,task_type,status,sort_order,parent_task_id,placement
  from public.active_tasks where project_id='findmydoc-founder-execution'
), backlog as (
  select * from items where task_type<>'deliverable' or placement='backlog'
), levels as (select unnest(array['epic','initiative','deliverable']) as kind), controls as (
  select jsonb_build_object(
    'scopeCounts',(select jsonb_build_object('all',count(*),'proposals',0,'ready',0,'unscheduled',count(*))
      from backlog where task_type='deliverable'),
    'orphanProgress',(select jsonb_object_agg(section,(select jsonb_build_object('total',count(*),
      'completed',count(*) filter(where public.planning_selection_status(status,kind='deliverable')='Erledigt'),
      'unfinished',count(*) filter(where public.planning_selection_status(status,kind='deliverable')<>'Erledigt'))
      from backlog where task_type=kind and coalesce(parent_task_id,'')=''))
      from (values('orphanInitiatives','initiative'),('orphanDeliverables','deliverable')) orphan_sections(section,kind)),
    'levelTotals',(select jsonb_object_agg(kind,(select count(*) from backlog where task_type=kind)) from levels),
    'statuses',(select jsonb_object_agg(kind,coalesce((select jsonb_agg(normalized order by first_rank) from (
      select public.planning_selection_status(status,kind='deliverable') as normalized,min(position) as first_rank
      from (select status,row_number() over(order by sort_order,id collate "de-x-icu") as position from backlog where task_type=kind) ordered
      group by public.planning_selection_status(status,kind='deliverable')) statuses),'[]'::jsonb)) from levels),
    'assignees',coalesce((select jsonb_agg(jsonb_build_object('value',id,'label',name) order by name,id) from public.profiles),'[]'::jsonb),
    'epics',coalesce((select jsonb_agg(jsonb_build_object('value',id,'label',title) order by sort_order,id) from items where task_type='epic'),'[]'::jsonb),
    'initiatives',coalesce((select jsonb_agg(jsonb_build_object('value',id,'label',title) order by sort_order,id) from items where task_type='initiative'),'[]'::jsonb)
  ) as value
)
select case
  when not exists(select 1 from public.profiles where id=p_actor_profile_id and platform_role in ('ceo','deputy','founder','viewer')) then jsonb_build_object('status','forbidden')
  when p_area<>'controls' or p_area is null or p_day is null then jsonb_build_object('status','unavailable')
  when temporal.valid_until<=statement_timestamp() then jsonb_build_object('status','unavailable')
  else jsonb_build_object('status','ready','source_revision',basis.source_revision,'observed_at',basis.observed_at,'valid_until',temporal.valid_until,
    'controls',(select value from controls)) end
from basis cross join temporal;
$function$;

create or replace function public.planning_deliverable_column(p_actor_profile_id text, p_selected_ids text[], p_source_revision text, p_evaluated_at timestamp with time zone, p_valid_until timestamp with time zone DEFAULT NULL::timestamp with time zone)
 returns jsonb
 language sql
 stable
 set search_path to ''
as $function$
with recursive
basis as (select public.planning_source_version() as revision),
active as not materialized (
  select task.id, task.sort_order, task.title, task.status, task.priority, task.owner, task.assignee,
      task.created_by, task.workstream, task.target_date, task.fixed_date, task.evidence_link,
      task.issue_number, task.issue_url, task.watched, task.github_repo, task.github_issue_number,
      task.github_issue_url, task.github_issue_sync_status, task.github_issue_last_synced_at, task.task_type,
      task.placement, task.parent_task_id, task.approval_status, task.approval_revision, task.proposed_by,
      task.proposed_at, task.decided_by, task.decided_at, task.trashed_at, task.trashed_by, task.trash_reason,
      task.trash_cause, task.purge_after, task.trash_root_type, task.trash_root_id, task.trash_revision,
      task.updated_at, task.created_at
  from public.active_tasks task where task.project_id='findmydoc-founder-execution'
),
chosen as materialized (
  select item.id,requested.ordinal from unnest(p_selected_ids) with ordinality requested(id,ordinal)
  join active item on item.id=requested.id and item.task_type='deliverable' and item.placement='board'
),
selected_edges as materialized (
  select edge.id,edge.task_id,edge.related_task_id,edge.relation_type,edge.note,edge.created_by,edge.created_at
  from public.task_relationship_edges edge
  join active source on source.id=edge.task_id join active target on target.id=edge.related_task_id
  where exists(select 1 from chosen where chosen.id in (edge.task_id,edge.related_task_id))
),
context(id) as (
  select id from chosen union select task_id from selected_edges union select related_task_id from selected_edges
  union select parent.id from active item join context child on child.id=item.id join active parent on parent.id=item.parent_task_id
)
select case
  when not exists(select 1 from public.profiles where id=p_actor_profile_id and platform_role in ('ceo','deputy','founder','viewer')) then jsonb_build_object('status','forbidden')
  when p_source_revision is null or p_source_revision<>basis.revision or p_evaluated_at is null
    or p_valid_until<=statement_timestamp() or cardinality(p_selected_ids) is null
    or (select count(*) from chosen)<>cardinality(p_selected_ids)
    or (select count(distinct id) from chosen)<>cardinality(p_selected_ids)
    then jsonb_build_object('status','staleContinuation')
  else jsonb_build_object(
    'status','ready','source_revision',basis.revision,'evaluated_at',p_evaluated_at,
    'card_ids',coalesce((select jsonb_agg(id order by ordinal) from chosen),'[]'::jsonb),
    'context_ids',coalesce((select jsonb_agg(id order by id) from context),'[]'::jsonb),
    'rows',coalesce((select jsonb_agg((select to_jsonb(scalars) from (select
      item.id, item.sort_order, item.title, item.status, item.priority, item.owner, item.assignee,
      item.created_by, item.workstream, item.target_date, item.fixed_date, item.evidence_link,
      item.issue_number, item.issue_url, item.watched, item.github_repo, item.github_issue_number,
      item.github_issue_url, item.github_issue_sync_status, item.github_issue_last_synced_at, item.task_type,
      item.placement, item.parent_task_id,
      case when item.task_type='initiative' then item.approval_status end as approval_status,
      case when item.task_type='initiative' then item.approval_revision end as approval_revision,
      case when item.task_type='initiative' then item.proposed_by end as proposed_by,
      case when item.task_type='initiative' then item.proposed_at end as proposed_at,
      case when item.task_type='initiative' then item.decided_by end as decided_by,
      case when item.task_type='initiative' then item.decided_at end as decided_at, item.trashed_at, item.trashed_by, item.trash_reason,
      item.trash_cause, item.purge_after, item.trash_root_type, item.trash_root_id, item.trash_revision,
      item.updated_at, item.created_at) scalars) order by item.id) from active item join context on context.id=item.id),'[]'::jsonb),
    'relationships',coalesce((select jsonb_agg(to_jsonb(edge) order by edge.id) from selected_edges edge),'[]'::jsonb)
  ) end from basis;
$function$;

create or replace function public.planning_deliverable_query_basis(p_actor_profile_id text, p_query jsonb, p_column text DEFAULT NULL::text, p_offset integer DEFAULT 0, p_limit integer DEFAULT 20, p_source_revision text DEFAULT NULL::text, p_evaluated_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_plan_only boolean DEFAULT false)
 returns jsonb
 language sql
 stable
 set search_path to ''
as $function$
with
basis as materialized (
  select public.planning_source_version() as revision,
    coalesce(p_evaluated_at,statement_timestamp()) as evaluated_at,
    coalesce(p_query->'filters','{}'::jsonb) as filters
),
-- A delegation can change without another write. Sign the original membership
-- interval so a continuation evaluated before that change cannot renew itself.
boundaries as (
  select deputy_active_from as at from public.profiles
  union all select deputy_active_until from public.profiles
),
temporal as (
  select coalesce(max(at) filter(where at<=evaluated_at)::text,'stable') as temporal_key,
    min(at) filter(where at>evaluated_at) as valid_until
  from boundaries cross join basis
),
active as materialized (
  select task.id,task.title,task.description,task.assignee,task.owner,task.parent_task_id,task.status,
    task.priority,task.workstream,task.target_date,task.fixed_date,task.github_repo,task.github_issue_number,
    task.github_issue_url,task.issue_number,task.issue_url,task.github_issue_sync_status,task.sort_order,
    task.updated_at,task.task_type,task.placement,
    public.planning_selection_status(task.status,task.task_type in ('sub_issue','deliverable')) as normalized,
    coalesce(nullif(task.assignee,''),nullif(task.owner,''),'') as assignee_id
  from public.active_tasks task where task.project_id='findmydoc-founder-execution'
),
edges as materialized (
  select edge.task_id,edge.related_task_id,edge.relation_type from public.task_relationship_edges edge
  join active source on source.id=edge.task_id join active target on target.id=edge.related_task_id
),
personal as materialized (
  select parent_task_id,jsonb_agg(id order by id collate "en-x-icu") as children
  from active where task_type='sub_issue' and normalized<>'Erledigt' and assignee_id=p_actor_profile_id
  group by parent_task_id
),
waiting as materialized (
  select edge.task_id as id from edges edge join active other on other.id=edge.related_task_id
  where edge.relation_type='blocked_by' and edge.task_id<>edge.related_task_id
    and (case when other.task_type='sub_issue' then other.normalized else coalesce(other.status,'Offen') end)<>'Erledigt'
  union
  select edge.related_task_id from edges edge join active other on other.id=edge.task_id
  where edge.relation_type='blocks' and edge.task_id<>edge.related_task_id
    and (case when other.task_type='sub_issue' then other.normalized else coalesce(other.status,'Offen') end)<>'Erledigt'
),
dependencies as materialized (
  select dependency.task_id,string_agg(coalesce(dependency.note,''),'; ' order by dependency.id) as note
  from public.task_dependencies dependency join active scope on scope.id=dependency.task_id group by dependency.task_id
),
open_blockers as materialized (
  select distinct blocker.task_id from public.task_blockers blocker join active scope on scope.id=blocker.task_id where blocker.status='open'
),
attributes as materialized (
  select item.*, coalesce(nullif(person.name,''),item.assignee_id) as assignee_name,
    coalesce(parent.title,'') as initiative_title, coalesce(strategy.goal,'') as initiative_goal,
    waiting.id is not null as waiting,
    coalesce(dependencies.note,'') as dependency_note,
    open_blockers.task_id is not null as open_blocker,
    case when item.assignee_id<>p_actor_profile_id then coalesce(personal.children,'[]'::jsonb) else '[]'::jsonb end as personal_children,
    case when item.normalized='Erledigt' then (
      select event.created_at from public.audit_log event
      where event.entity_type='task' and event.action='planning_item.completed' and event.entity_id=item.id
      order by event.created_at desc,event.id desc limit 1
    ) end as completed_at
  from active item
  left join public.profiles person on person.id=item.assignee_id
  left join active parent on parent.id=item.parent_task_id and parent.task_type='initiative'
  left join public.planning_item_strategy strategy on strategy.task_id=parent.id
  left join personal on personal.parent_task_id=item.id
  left join waiting on waiting.id=item.id
  left join dependencies on dependencies.task_id=item.id
  left join open_blockers on open_blockers.task_id=item.id
  where item.task_type='deliverable' and item.placement='board'
),
predicates as materialized (
  select item.*,
    (item.priority='P0' and item.assignee_id='' or item.normalized='Blockiert' and not item.open_blocker or item.waiting or item.github_issue_sync_status='failed') as critical,
    (item.normalized='Blockiert' or item.dependency_note<>'' or item.waiting) as blocked,
    (coalesce(item.github_issue_number,0)<>0 or coalesce(item.issue_number,'')<>''
      or coalesce(nullif(item.github_issue_url,''),item.issue_url,'') ~* '^https://github[.]com(:443)?/[^/]+/[^/]+/(issues|pull)/[1-9][0-9]*(/|[?#]|$)'
      or coalesce(item.issue_url,'') ~* '^https://github[.]com(:443)?/[^/]+/[^/]+/(issues|pull)/[1-9][0-9]*(/|[?#]|$)') as has_issue,
    lower(concat_ws(' ',
      lower(concat_ws(' ',coalesce(item.title,''),coalesce(item.description,''),item.assignee_name,coalesce(item.workstream,''),coalesce(item.priority,''),coalesce(item.fixed_date::text,''),coalesce(nullif(item.github_repo,''),'findmydoc-platform/management'),coalesce(nullif(item.github_issue_url,''),item.issue_url,''),coalesce(item.issue_url,''),coalesce(nullif(item.github_issue_number,0)::text,''),case when coalesce(item.github_issue_number,0)<>0 then '#'||item.github_issue_number::text else '' end,coalesce(item.issue_number,''),case when coalesce(item.issue_number,'')<>'' then '#'||item.issue_number else '' end)),
      item.normalized,item.initiative_title,item.initiative_goal)) as search_text
  from attributes item
),
matches as materialized (
  select item.* from predicates item cross join basis
  where position(coalesce(basis.filters->>'query','') in item.search_text)>0
    and (coalesce(basis.filters->>'assignee','Alle')='Alle' or basis.filters->>'assignee' in (item.assignee_id,item.assignee_name))
    and (coalesce(basis.filters->>'status','Alle')='Alle' or item.normalized=basis.filters->>'status')
    and (coalesce(basis.filters->>'priority','Alle')='Alle' or item.priority=basis.filters->>'priority')
    and (coalesce(basis.filters->>'initiativeId','Alle')='Alle' or coalesce(item.parent_task_id,'')=basis.filters->>'initiativeId')
    and (coalesce(basis.filters->>'workstream','Alle')='Alle' or coalesce(item.workstream,'')=basis.filters->>'workstream')
    and (coalesce(basis.filters->>'targetFrom','')='' or coalesce(item.target_date::text,item.fixed_date::text,'')>=basis.filters->>'targetFrom')
    and (coalesce(basis.filters->>'targetTo','')='' or coalesce(item.target_date::text,item.fixed_date::text,'')<=basis.filters->>'targetTo')
    and (coalesce(basis.filters->>'risk','Alle')='Alle'
      or basis.filters->>'risk'='critical' and item.critical
      or basis.filters->>'risk'='blocked' and item.blocked
      or basis.filters->>'risk'='github' and not item.has_issue)
    and (coalesce(basis.filters->'quick','[]'::jsonb)='[]'::jsonb
      or basis.filters->'quick' ? 'mine' and (item.assignee_id=p_actor_profile_id or jsonb_array_length(item.personal_children)>0)
      or basis.filters->'quick' ? 'open' and item.normalized='Offen'
      or basis.filters->'quick' ? 'critical' and item.critical
      or basis.filters->'quick' ? 'blocked' and item.blocked
      or basis.filters->'quick' ? 'high' and item.priority in ('P0','P1'))
),
ordered as materialized (
  select item.id,item.normalized,row_number() over(
    partition by item.normalized order by
    -- Place new receipts by their persisted completion time. Rank and ID
    -- order historical Done rows with no receipt, without inventing a date.
    case when item.normalized='Erledigt' then item.completed_at end desc nulls last,
    case when item.normalized<>'Erledigt' then case item.priority when 'P0' then 0 when 'P1' then 1 when 'P2' then 2 when 'P3' then 3 when 'P4' then 4 else 9 end else 0 end,
    coalesce(item.sort_order,0),
    item.id collate "en-x-icu",item.id collate "C") as position
  from matches item
),
cards as materialized (
  select * from ordered where (p_column is null or normalized=p_column)
    and position>greatest(0,p_offset) and position<=greatest(0,p_offset)+least(20,greatest(1,p_limit))
),
statuses(status,ordinal) as (values ('Offen',1),('In Arbeit',2),('Blockiert',3),('Erledigt',4)),
hydration as materialized (
  select case when p_plan_only then '{}'::jsonb else public.planning_deliverable_column(p_actor_profile_id,
    coalesce((select array_agg(cards.id order by statuses.ordinal,cards.position) from cards join statuses on statuses.status=cards.normalized),array[]::text[]),
    basis.revision,basis.evaluated_at,temporal.valid_until
  ) end as payload from basis cross join temporal
)
select case
  when not exists(select 1 from public.profiles where id=p_actor_profile_id and platform_role in ('ceo','deputy','founder','viewer')) then jsonb_build_object('status','forbidden')
  when p_query is null or coalesce(p_query->>'view','board')<>'board' or coalesce(p_query->>'level','deliverable')<>'deliverable'
    or p_query ? 'structureParentId' or coalesce(p_query->>'parentId','all')<>'all'
    then jsonb_build_object('status','unavailable')
  when p_offset<0 or p_column is not null and not exists(select 1 from statuses where status=p_column)
    or p_source_revision is not null and (p_source_revision<>basis.revision or temporal.valid_until<=statement_timestamp())
    or p_offset>0 and p_offset> (select count(*) from matches where p_column is null or normalized=p_column)
    then jsonb_build_object('status','staleContinuation')
  when not p_plan_only and hydration.payload->>'status' is distinct from 'ready' then hydration.payload
  else jsonb_build_object(
    'status','ready','source_revision',basis.revision,'evaluated_at',basis.evaluated_at,'temporal_key',temporal.temporal_key,'valid_until',temporal.valid_until,
    'project',(select jsonb_build_object('id',id,'name',name,'range_label',range_label) from public.projects where id='findmydoc-founder-execution'),
    'profiles',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name,'platform_role',platform_role,'org_role',org_role,'github_login',github_login,'deputy_for',deputy_for,'deputy_active_from',deputy_active_from,'deputy_active_until',deputy_active_until,'focus',focus,'profile_color',profile_color) order by name,id) from public.profiles),'[]'::jsonb),
    'preferences',coalesce((select jsonb_agg(jsonb_build_object(
      'profile_id',profile_id,'default_workspace',default_workspace,'default_task_view',default_task_view,
      'planning_filters',planning_filters,'expanded_item_ids',expanded_item_ids,'created_at',created_at,'updated_at',updated_at))
      from public.profile_ui_preferences where profile_id=p_actor_profile_id),'[]'::jsonb),
    'columns',(select jsonb_object_agg(column_status.status,
      jsonb_build_object('total',(select count(*) from matches matched where matched.normalized=column_status.status))
      || case when p_plan_only then jsonb_build_object('ids',coalesce((select jsonb_agg(id order by position) from cards where normalized=column_status.status),'[]'::jsonb)) else '{}'::jsonb end
    ) from statuses column_status),
    'workstreams',coalesce((select jsonb_agg(workstream order by workstream collate "de-x-icu") from (select distinct workstream from active where coalesce(workstream,'')<>'') choices),'[]'::jsonb),
    'initiative_options',coalesce((select jsonb_agg(jsonb_build_object('id',id,'title',title) order by sort_order,id) from active where task_type='initiative'),'[]'::jsonb),
    'metrics',(select jsonb_build_object('total',count(*),'open',count(*) filter(where normalized<>'Erledigt'),'done',count(*) filter(where normalized='Erledigt'),'blocked',count(*) filter(where blocked)) from matches),
    'level_totals',(select jsonb_build_object('deliverable',count(*)) from active where task_type='deliverable' and placement='board'),
    'personal_children',coalesce((select jsonb_object_agg(matches.id,matches.personal_children) from matches join cards on cards.id=matches.id where jsonb_array_length(matches.personal_children)>0),'{}'::jsonb),
    'workspace_revision',(select jsonb_build_object('activeTaskCount',count(*),'latestUpdatedAt',coalesce(max(updated_at)::text,'')) from active)
  ) || case when p_plan_only then '{}'::jsonb else hydration.payload - 'status' - 'source_revision' - 'evaluated_at' end end
from basis cross join temporal cross join hydration;
$function$;

create or replace function public.planning_deliverable_summaries(p_actor_profile_id text, p_selected_ids text[], p_source_revision text, p_evaluated_at timestamp with time zone, p_valid_until timestamp with time zone DEFAULT NULL::timestamp with time zone)
 returns jsonb
 language sql
 stable
 set search_path to ''
as $function$
with
basis as (select public.planning_source_version() as revision),
chosen as materialized (
  select item.id,item.task_type,item.status,item.priority,item.assignee,item.owner,item.github_issue_sync_status,
    item.acceptance_criteria from public.active_tasks item
  where item.project_id='findmydoc-founder-execution' and item.task_type='deliverable' and item.placement='board'
    and item.id=any(p_selected_ids)
),
progress as (
  select chosen.id,count(child.id) as total,
    count(child.id) filter(where public.planning_selection_status(child.status,child.task_type='sub_issue')='Erledigt') as completed
  from chosen left join public.active_tasks child on child.parent_task_id=chosen.id
    and child.project_id='findmydoc-founder-execution'
  group by chosen.id
),
percentages as (
  select progress.*,case when total=0 then 0::double precision
    else (completed::double precision / total::double precision) * 100::double precision end as percentage
  from progress
),
waiting as materialized (
  select item.id from chosen item
  where exists (
    select 1 from public.task_relationship_edges edge
    join public.active_tasks linked on linked.id=case when edge.task_id=item.id then edge.related_task_id else edge.task_id end
      and linked.project_id='findmydoc-founder-execution'
    where edge.task_id<>edge.related_task_id
      and (edge.task_id=item.id and edge.relation_type='blocked_by' or edge.related_task_id=item.id and edge.relation_type='blocks')
      and (case when linked.task_type='sub_issue' then public.planning_selection_status(linked.status,true) else coalesce(nullif(linked.status,''),'Offen') end)<>'Erledigt'
  )
),
attention as (
  select item.id,
    coalesce((select jsonb_agg(signal.id order by signal.ordinal) from (values
      (1,'owner-missing',item.priority='P0' and coalesce(nullif(item.assignee,''),nullif(item.owner,''),'')=''),
      (2,'blocker-missing',public.planning_selection_status(item.status)='Blockiert' and not exists(select 1 from public.task_blockers blocker where blocker.task_id=item.id and blocker.status='open')),
      (3,'waiting',exists(select 1 from waiting where waiting.id=item.id)),
      (4,'sync-failed',item.github_issue_sync_status='failed'),
      -- ECMAScript trim whitespace, including NBSP and BOM, is significant to
      -- the acceptance criteria check. Profile identities are never trimmed.
      (5,'acceptance-criteria-missing',btrim(coalesce(item.acceptance_criteria,''),U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')='')
    ) signal(ordinal,id,present) where signal.present),'[]'::jsonb) as signal_ids
  from chosen item
)
select case
  when not exists(select 1 from public.profiles where id=p_actor_profile_id and platform_role in ('ceo','deputy','founder','viewer'))
    then jsonb_build_object('status','forbidden')
  when p_source_revision is null or p_source_revision<>basis.revision or p_evaluated_at is null
    or p_valid_until<=statement_timestamp() or cardinality(p_selected_ids) is null
    or (select count(*) from chosen)<>cardinality(p_selected_ids)
    then jsonb_build_object('status','staleContinuation')
  else jsonb_build_object(
    'status','ready','source_revision',basis.revision,'evaluated_at',p_evaluated_at,
    'child_progress',coalesce((select jsonb_object_agg(id,jsonb_build_object(
      'completed',completed,'total',total,'unfinished',total-completed,
      -- Match Math.round((completed / total) * 100): division order and
      -- positive-half ties are observable, unlike PostgreSQL float round.
      'percentage',floor(percentage)+case when percentage-floor(percentage)>=0.5 then 1 else 0 end
    )) from percentages),'{}'::jsonb),
    'attention_inputs',coalesce((select jsonb_object_agg(id,jsonb_build_object('signal_ids',signal_ids))
      from attention),'{}'::jsonb)
  ) end from basis;
$function$;

create or replace function public.planning_item_candidates(p_actor_profile_id text, p_kind text, p_query text, p_limit integer, p_offset integer, p_source_revision text, p_evaluated_at timestamp with time zone, p_valid_until timestamp with time zone, p_source_id text)
 returns jsonb
 language sql
 stable security definer
 set search_path to ''
as $function$
with basis as materialized (
  select public.planning_source_version() as source_revision,
    coalesce(p_evaluated_at,statement_timestamp()) as observed_at,
    lower(btrim(p_query)) as query
), boundaries as (
  select (current_date + 1)::timestamptz as at
  union all select deputy_active_from from public.profiles
  union all select deputy_active_until from public.profiles
), temporal as (
  select coalesce(p_valid_until,(select min(at) from boundaries where at>statement_timestamp())) as valid_until
), eligible as materialized (
  select item.id,item.title,item.task_type,item.parent_task_id,
    case when item.task_type='initiative' then item.approval_status end as approval_status,
    item.updated_at,item.sort_order,item.status,coalesce(nullif(item.assignee,''),nullif(item.owner,'')) as effective_assignee_id
  from public.active_tasks item
  where item.project_id='findmydoc-founder-execution' and (item.task_type=p_kind or p_kind='relationship' and item.task_type<>'sub_issue')
    and (p_kind<>'relationship' or p_source_id is null or item.id<>p_source_id)
), matches as materialized (
  select item.* from eligible item cross join basis
  where strpos(lower(coalesce(item.title,'')),basis.query)>0
), selected as (
  select * from matches order by sort_order,id collate "en-x-icu"
  limit greatest(1,least(coalesce(p_limit,20),100)) offset greatest(coalesce(p_offset,0),0)
), default_epic as (
  select * from eligible where p_kind='epic'
  order by case when status='In Arbeit' then 0 else 1 end,sort_order,id collate "en-x-icu" limit 1
)
select case
  when not exists(select 1 from public.profiles where id=p_actor_profile_id and platform_role in ('ceo','deputy','founder','viewer'))
    then jsonb_build_object('status','forbidden')
  when p_kind not in ('initiative','epic','deliverable','relationship') or p_kind is null or p_query is null or length(p_query)>2048 or p_limit not between 1 and 100 or p_offset<0
    then jsonb_build_object('status','unavailable')
  when p_kind='relationship' and p_source_id is not null and not exists(
    select 1 from public.active_tasks source where source.id=p_source_id and source.project_id='findmydoc-founder-execution')
    then jsonb_build_object('status','forbidden')
  when p_source_revision is not null and (p_source_revision<>basis.source_revision or p_evaluated_at is null or p_valid_until is null)
    or temporal.valid_until<=statement_timestamp()
    then jsonb_build_object('status','staleContinuation')
  else jsonb_build_object('status','ready','source_revision',basis.source_revision,
    'observed_at',basis.observed_at,'valid_until',temporal.valid_until,
    'total',(select count(*) from matches),
    'items',coalesce((select jsonb_agg(jsonb_build_object('id',selected.id,'title',selected.title,'taskType',selected.task_type,
      'parentTaskId',coalesce(selected.parent_task_id,''),'approvalStatus',coalesce(selected.approval_status,''),'updatedAt',selected.updated_at)
      || case when p_kind='deliverable' then jsonb_build_object('parentTitle',parent.title) else '{}'::jsonb end
      || case when p_kind='relationship' then jsonb_build_object('assigneeLabel',coalesce(nullif(assignee.name,''),selected.effective_assignee_id,'Nicht zugeordnet')) else '{}'::jsonb end
      order by selected.sort_order,selected.id collate "en-x-icu") from selected
      left join public.active_tasks parent on p_kind='deliverable' and parent.id=selected.parent_task_id
        and parent.task_type='initiative' and parent.project_id='findmydoc-founder-execution'
      left join public.profiles assignee on p_kind='relationship' and assignee.id=selected.effective_assignee_id),'[]'::jsonb))
    || case when p_kind='epic' then jsonb_build_object('default_candidate',(select jsonb_build_object('id',id,'title',title,'taskType',task_type,
        'parentTaskId',coalesce(parent_task_id,''),'approvalStatus','','updatedAt',updated_at) from default_epic)) else '{}'::jsonb end
  end
from basis cross join temporal;
$function$;

-- Previous layouts receive no execution grant, including from obsolete server clients.
revoke execute on function
  public.planning_structure_controls(text),
  public.planning_structure_selection(text,integer,integer,text,timestamptz,timestamptz),
  public.planning_gantt_selection(text,uuid,jsonb,timestamptz),
  public.planning_table_risks(text,text[],text,timestamptz,timestamptz)
from public, anon, authenticated, service_role;

-- The invoker view still describes historical columns. Even a narrow SELECT on
-- it would require the corresponding broad base-table grant. Service callers use
-- the explicit projections above. Mapped readers keep the current base columns
-- behind the existing RLS policies.
revoke select on public.tasks, public.active_tasks, public.projects from public, anon, authenticated;
grant select (
  project_id, id, sort_order, title, description, status, priority, owner, assignee, created_by,
  workstream, target_date, fixed_date, problem_statement, intended_outcome, scope_constraints,
  acceptance_criteria, evidence_link, issue_number, issue_url, watched, github_repo,
  github_issue_number, github_issue_url, github_issue_sync_status, github_issue_last_synced_at,
  github_issue_sync_error, task_type, placement, parent_task_id, approval_status,
  approval_revision, proposed_by, proposed_at, decided_by, decided_at, decision_note,
  trashed_at, trashed_by, trash_reason, trash_cause, purge_after, trash_root_type,
  trash_root_id, trash_revision, updated_at, created_at
) on public.tasks to authenticated;
grant select (id, name, range_label, github_project_owner, github_project_number, github_mention_team_slug)
  on public.projects to authenticated;

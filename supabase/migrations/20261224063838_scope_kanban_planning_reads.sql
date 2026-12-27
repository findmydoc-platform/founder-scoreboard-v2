-- Board membership is independent of the legacy approval and sprint fields.
-- Compatibility Table, Gantt, Structure and strategic readers still use their
-- existing scope until their consumers are retired.
create index if not exists audit_log_task_completion_order_idx
  on public.audit_log (entity_id, created_at desc, id desc)
  where entity_type='task' and action='planning_item.completed';

create or replace function public.planning_deliverable_column(
  p_actor_profile_id text, p_selected_ids text[], p_source_revision text,
  p_evaluated_at timestamptz, p_valid_until timestamptz default null
) returns jsonb language sql stable security invoker set search_path = '' as $$
with recursive
basis as (select public.planning_source_version() as revision),
active as not materialized (
  select task.* from public.active_tasks task where task.project_id='findmydoc-founder-execution'
),
chosen as materialized (
  select item.id,requested.ordinal from unnest(p_selected_ids) with ordinality requested(id,ordinal)
  join active item on item.id=requested.id and item.task_type in ('epic','initiative','deliverable')
),
selected_edges as materialized (
  select edge.* from public.task_relationship_edges edge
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
    'rows',coalesce((select jsonb_agg((jsonb_build_object(
      'id',item.id,'sort_order',item.sort_order,'title',item.title,'status',item.status,
      'priority',item.priority,'owner',item.owner,'assignee',item.assignee,'created_by',item.created_by,
      'workstream',item.workstream,'target_date',item.target_date,'fixed_date',item.fixed_date,'dod_template_version',item.dod_template_version,
      'evidence_link',item.evidence_link,'issue_number',item.issue_number,'issue_url',item.issue_url,'watched',item.watched,
      'estimate_hours',item.estimate_hours,'sprint_id',item.sprint_id,'review_status',item.review_status,'review_owner_profile_id',item.review_owner_profile_id,
      'review_requested_at',item.review_requested_at,'score_points',item.score_points,'score_final',item.score_final,'github_repo',item.github_repo,
      'github_issue_number',item.github_issue_number,'github_issue_url',item.github_issue_url,'github_issue_sync_status',item.github_issue_sync_status,'github_issue_last_synced_at',item.github_issue_last_synced_at
    ) || jsonb_build_object(
      'task_type',item.task_type,'placement',item.placement,'parent_task_id',item.parent_task_id,'approval_status',item.approval_status,'approval_revision',item.approval_revision,
      'proposed_by',item.proposed_by,'proposed_at',item.proposed_at,'decided_by',item.decided_by,'decided_at',item.decided_at,
      'trashed_at',item.trashed_at,'trashed_by',item.trashed_by,'trash_reason',item.trash_reason,'trash_cause',item.trash_cause,
      'purge_after',item.purge_after,'trash_root_type',item.trash_root_type,'trash_root_id',item.trash_root_id,'trash_revision',item.trash_revision,
      'score_relevant',item.score_relevant,'original_sprint_id',item.original_sprint_id,'carried_from_task_id',item.carried_from_task_id,'carried_from_sprint_id',item.carried_from_sprint_id,
      'carryover_count',item.carryover_count,'sprint_outcome',item.sprint_outcome,'self_dod_checked',item.self_dod_checked,'self_evidence_checked',item.self_evidence_checked,
      'self_documented_checked',item.self_documented_checked,'self_blockers_checked',item.self_blockers_checked,'updated_at',item.updated_at,'created_at',item.created_at
    )) order by item.id) from active item join context on context.id=item.id),'[]'::jsonb),
    'relationships',coalesce((select jsonb_agg(to_jsonb(edge) order by edge.id) from selected_edges edge),'[]'::jsonb)
  ) end from basis;
$$;
revoke all on function public.planning_deliverable_column(text,text[],text,timestamptz,timestamptz) from public, anon, authenticated;
grant execute on function public.planning_deliverable_column(text,text[],text,timestamptz,timestamptz) to service_role;


create or replace function public.planning_deliverable_query_basis(
  p_actor_profile_id text, p_query jsonb, p_column text default null,
  p_offset integer default 0, p_limit integer default 20,
  p_source_revision text default null, p_evaluated_at timestamptz default null,
  p_plan_only boolean default false
) returns jsonb language sql stable security invoker set search_path = '' as $$
with recursive
basis as materialized (
  select public.planning_source_version() as revision,
    coalesce(p_evaluated_at,statement_timestamp()) as evaluated_at,
    case when p_query->>'view'='gantt' then coalesce(p_query->'filters','{}'::jsonb) || jsonb_build_object('sort','priority','direction','asc')
      else coalesce(p_query->'filters','{}'::jsonb) end as filters,
    coalesce(p_query->>'view','board') in ('table','gantt') as table_view,
    coalesce(p_query->>'view','board')='board' and coalesce(p_query->>'level','deliverable')='deliverable'
      and not (p_query ? 'structureParentId') as delivery_board
),
active as materialized (
  select task.*, public.planning_selection_status(task.status, task.task_type='sub_issue'
      or basis.delivery_board and task.task_type='deliverable') as normalized,
    coalesce(nullif(task.assignee,''),nullif(task.owner,''),'') as assignee_id
  from public.active_tasks task cross join basis where task.project_id='findmydoc-founder-execution'
),
edges as materialized (
  select edge.* from public.task_relationship_edges edge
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
evidence as materialized (
  select distinct on(link.task_id) link.task_id,link.url from public.task_links link join active scope on scope.id=link.task_id
  where link.type='evidence' and link.url ~* '^https?://[^/?#[:space:]]+' order by link.task_id,link.position,link.id
),
-- These intervals describe the existing rolling-week predicate. Reusing the
-- same interval does not renew the original credential deadline.
transitions as (
  select start_date::timestamptz - interval '7 days' as at
  from public.sprints cross join basis where not basis.delivery_board and start_date is not null and end_date is not null
  union all
  select end_date::timestamptz + interval '1 millisecond'
  from public.sprints cross join basis where not basis.delivery_board and start_date is not null and end_date is not null
),
temporal as (
  select case when not basis.delivery_board and basis.filters->'quick' ? 'week' then coalesce((select max(at)::text from transitions where at<=basis.evaluated_at),'before-first') else 'stable' end as temporal_key,
    case when not basis.delivery_board and basis.filters->'quick' ? 'week' then (select min(at) from transitions where at>basis.evaluated_at) end as valid_until
  from basis
),
attributes as materialized (
  select item.*, coalesce(nullif(person.name,''),item.assignee_id) as assignee_name,
    coalesce(parent.title,'') as initiative_title, coalesce(strategy.goal,'') as initiative_goal,
    coalesce(sprint.name,'') as sprint_name, coalesce(reviewer.name,'') as reviewer_name,
    waiting.id is not null as waiting,
    coalesce(dependencies.note,'') as dependency_note,
    open_blockers.task_id is not null as open_blocker,
    coalesce(evidence.url,nullif(item.evidence_link,''),'') as effective_evidence,
    case when not basis.table_view and item.task_type='deliverable' and item.assignee_id<>p_actor_profile_id then coalesce(personal.children,'[]'::jsonb) else '[]'::jsonb end as personal_children,
    sprint.start_date::timestamptz as sprint_start, sprint.end_date::timestamptz as sprint_end,
    case when basis.delivery_board and item.normalized='Erledigt' then (
      select event.created_at from public.audit_log event
      where event.entity_type='task' and event.action='planning_item.completed' and event.entity_id=item.id
      order by event.created_at desc,event.id desc limit 1
    ) end as completed_at
  from active item cross join basis
  left join public.profiles person on person.id=item.assignee_id
  left join active parent on parent.id=item.parent_task_id and parent.task_type='initiative'
  left join public.planning_item_strategy strategy on strategy.task_id=parent.id
  left join public.sprints sprint on not basis.delivery_board and sprint.id=item.sprint_id
  left join public.profiles reviewer on not basis.delivery_board and reviewer.id=item.review_owner_profile_id
  left join personal on personal.parent_task_id=item.id
  left join waiting on waiting.id=item.id
  left join dependencies on dependencies.task_id=item.id
  left join open_blockers on open_blockers.task_id=item.id
  left join evidence on evidence.task_id=item.id
  where (p_query->>'view'='gantt' and item.task_type<>'sub_issue')
    or (p_query->>'view' is distinct from 'gantt'
      and item.task_type=case when basis.table_view then 'deliverable' else coalesce(p_query->>'level','deliverable') end
      and (item.task_type<>'deliverable'
        or basis.delivery_board and item.placement='board'
        or not basis.delivery_board and item.approval_status='approved'))
),
predicates as materialized (
  select item.*,
    (item.task_type='deliverable' and item.priority='P0' and item.assignee_id='' or item.normalized='Blockiert' and not item.open_blocker or item.waiting or item.task_type='deliverable' and item.github_issue_sync_status='failed') as critical,
    (item.normalized='Blockiert' or item.dependency_note<>'' or item.waiting) as blocked,
    (not basis.delivery_board and item.task_type='deliverable' and coalesce(item.sprint_id,'')<>'' and item.normalized<>'Erledigt' and item.effective_evidence='' and coalesce(nullif(item.github_issue_url,''),item.issue_url,'')='' and coalesce(item.issue_url,'')='') as missing_evidence,
    (coalesce(item.github_issue_number,0)<>0 or coalesce(item.issue_number,'')<>''
      or coalesce(nullif(item.github_issue_url,''),item.issue_url,'') ~* '^https://github[.]com(:443)?/[^/]+/[^/]+/(issues|pull)/[1-9][0-9]*(/|[?#]|$)'
      or coalesce(item.issue_url,'') ~* '^https://github[.]com(:443)?/[^/]+/[^/]+/(issues|pull)/[1-9][0-9]*(/|[?#]|$)') as has_issue,
    lower(concat_ws(' ',
      lower(concat_ws(' ',coalesce(item.title,''),coalesce(item.description,''),item.assignee_name,coalesce(item.workstream,''),coalesce(item.priority,''),case when not basis.delivery_board then coalesce(item.definition_of_done,'') end,coalesce(item.fixed_date::text,''),coalesce(nullif(item.github_repo,''),'findmydoc-platform/management'),coalesce(nullif(item.github_issue_url,''),item.issue_url,''),coalesce(item.issue_url,''),coalesce(nullif(item.github_issue_number,0)::text,''),case when coalesce(item.github_issue_number,0)<>0 then '#'||item.github_issue_number::text else '' end,coalesce(item.issue_number,''),case when coalesce(item.issue_number,'')<>'' then '#'||item.issue_number else '' end)),
      item.normalized,item.initiative_title,item.initiative_goal,item.sprint_name,item.reviewer_name)) as search_text
  from attributes item cross join basis
),
filtered as materialized (
  select item.* from predicates item cross join basis
  where (basis.table_view or coalesce(p_query->>'parentId','all')='all' or coalesce(item.parent_task_id,'')=p_query->>'parentId')
    and (not (p_query ? 'structureParentId') or coalesce(item.parent_task_id,'')=p_query->>'structureParentId')
    and position(coalesce(basis.filters->>'query','') in item.search_text)>0
    and (coalesce(basis.filters->>'assignee','Alle')='Alle' or basis.filters->>'assignee' in (item.assignee_id,item.assignee_name))
    and (coalesce(basis.filters->>'status','Alle')='Alle' or item.normalized=basis.filters->>'status')
    and (coalesce(basis.filters->>'priority','Alle')='Alle' or item.priority=basis.filters->>'priority')
    and (basis.delivery_board or coalesce(nullif(basis.filters->>'review',''),'Alle')='Alle' or coalesce(item.review_status,'not_requested')=basis.filters->>'review')
    and (coalesce(basis.filters->>'initiativeId','Alle')='Alle' or coalesce(item.parent_task_id,'')=basis.filters->>'initiativeId')
    and (basis.delivery_board or coalesce(basis.filters->>'sprintId','Alle')='Alle' or coalesce(item.sprint_id,'')=basis.filters->>'sprintId')
    and (coalesce(basis.filters->>'workstream','Alle')='Alle' or coalesce(item.workstream,'')=basis.filters->>'workstream')
    and (coalesce(basis.filters->>'targetFrom','')='' or coalesce(item.target_date::text,item.fixed_date::text,'')>=basis.filters->>'targetFrom')
    and (coalesce(basis.filters->>'targetTo','')='' or coalesce(item.target_date::text,item.fixed_date::text,'')<=basis.filters->>'targetTo')
    and (coalesce(basis.filters->>'risk','Alle')='Alle'
      or basis.filters->>'risk'='critical' and item.critical
      or basis.filters->>'risk'='blocked' and item.blocked
      or basis.filters->>'risk'='evidence' and (basis.delivery_board or item.missing_evidence)
      or basis.filters->>'risk'='github' and not item.has_issue)
    and ((case when basis.delivery_board then (basis.filters->'quick') - array['my-reviews','week','evidence']
        else basis.filters->'quick' end) is null
      or (case when basis.delivery_board then (basis.filters->'quick') - array['my-reviews','week','evidence']
        else basis.filters->'quick' end)='[]'::jsonb
      or basis.filters->'quick' ? 'mine' and (item.assignee_id=p_actor_profile_id or jsonb_array_length(item.personal_children)>0)
      or not basis.delivery_board and basis.filters->'quick' ? 'my-reviews' and item.review_status='requested' and not item.score_final and item.review_owner_profile_id=p_actor_profile_id
      or basis.filters->'quick' ? 'open' and item.normalized='Offen'
      or basis.filters->'quick' ? 'critical' and item.critical
      or basis.filters->'quick' ? 'blocked' and item.blocked
      or basis.filters->'quick' ? 'week' and item.sprint_start<=basis.evaluated_at+interval '7 days' and item.sprint_end>=basis.evaluated_at
      or basis.filters->'quick' ? 'high' and item.priority in ('P0','P1')
      or basis.filters->'quick' ? 'evidence' and item.missing_evidence)
),
-- Toolbar filtering retains strategic and proposed Items. Only Gantt bars
-- apply the approved-Deliverable eligibility after those shared predicates.
matches as materialized (
  select item.* from filtered item
  where p_query->>'view' is distinct from 'gantt'
    or item.task_type='deliverable' and item.approval_status='approved'
),
ordered as materialized (
  select item.id,item.normalized,row_number() over(
    partition by case when basis.table_view then '' else item.normalized end order by
    case when basis.table_view and basis.filters->>'sort'='priority' and basis.filters->>'direction'<>'desc' then case item.priority when 'P0' then 0 when 'P1' then 1 when 'P2' then 2 when 'P3' then 3 when 'P4' then 4 else 9 end end,
    case when basis.table_view and basis.filters->>'sort'='priority' and basis.filters->>'direction'='desc' then case item.priority when 'P0' then 0 when 'P1' then 1 when 'P2' then 2 when 'P3' then 3 when 'P4' then 4 else 9 end end desc,
    case when basis.table_view and basis.filters->>'direction'<>'desc' then case basis.filters->>'sort' when 'title' then coalesce(item.title,'') when 'status' then item.normalized when 'assignee' then item.assignee_name when 'sprint' then item.sprint_name when 'start' then coalesce(item.sprint_start::date::text,'') when 'fixedDate' then coalesce(item.fixed_date::text,'') end end collate public.planning_table_de,
    case when basis.table_view and basis.filters->>'direction'='desc' then case basis.filters->>'sort' when 'title' then coalesce(item.title,'') when 'status' then item.normalized when 'assignee' then item.assignee_name when 'sprint' then item.sprint_name when 'start' then coalesce(item.sprint_start::date::text,'') when 'fixedDate' then coalesce(item.fixed_date::text,'') end end collate public.planning_table_de desc,
    -- Place new receipts by their persisted completion time. Rank and ID
    -- order historical Done rows with no receipt, without inventing a date.
    case when basis.delivery_board and item.normalized='Erledigt' then item.completed_at end desc nulls last,
    case when not basis.delivery_board and not basis.table_view and item.normalized='Erledigt'
      then date_trunc('milliseconds',item.updated_at) end desc nulls last,
    case when not basis.table_view and item.normalized<>'Erledigt' then case item.priority when 'P0' then 0 when 'P1' then 1 when 'P2' then 2 when 'P3' then 3 when 'P4' then 4 else 9 end else 0 end,
    coalesce(item.sort_order,0),
    -- Stable table sorting retains the complete source's prior priority/ID chain.
    case when basis.table_view then case item.priority when 'P0' then 0 when 'P1' then 1 when 'P2' then 2 when 'P3' then 3 when 'P4' then 4 else 9 end else 0 end,
    case when basis.table_view then item.id end,
    case when not basis.table_view then item.id end collate "en-x-icu",item.id collate "C") as position
  from matches item cross join basis
),
cards as materialized (
  select ordered.* from ordered cross join basis where (p_column is null or normalized=p_column)
    and (not p_plan_only or case when coalesce(p_query->>'level','deliverable')='deliverable'
      then normalized<>'Pausiert' else normalized not in ('Review','Nacharbeit') end)
    and (not basis.delivery_board or normalized in ('Offen','In Arbeit','Blockiert','Erledigt'))
    and (p_query->>'view'='gantt' or position>greatest(0,p_offset) and position<=greatest(0,p_offset)+least(20,greatest(1,p_limit)))
),
statuses(status,ordinal) as (values ('Offen',1),('In Arbeit',2),('Review',3),('Nacharbeit',4),('Blockiert',5),('Erledigt',6),('Pausiert',7)),
hydration as materialized (
  select case when p_plan_only then '{}'::jsonb else public.planning_deliverable_column(p_actor_profile_id,
    coalesce((select array_agg(cards.id order by case when basis.table_view then 0 else statuses.ordinal end,cards.position) from cards join statuses on statuses.status=cards.normalized),array[]::text[]),
    basis.revision,basis.evaluated_at,
    -- Initial legacy selection and hydration share this SQL snapshot. Its trusted
    -- evaluation time may be historical; later publication retains the live TTL.
    case when p_source_revision is null and p_offset=0 then null else temporal.valid_until end
  ) end as payload from basis cross join temporal
)
select case
  when not exists(select 1 from public.profiles where id=p_actor_profile_id and platform_role in ('ceo','deputy','founder','viewer')) then jsonb_build_object('status','forbidden')
  when p_query ? 'structureParentId' and not exists(select 1 from active where id=p_query->>'structureParentId' and task_type='initiative') then jsonb_build_object('status','forbidden')
  when p_offset<0 or basis.table_view and p_column is not null or p_column is not null and not exists(select 1 from statuses where status=p_column and (not basis.delivery_board or status in ('Offen','In Arbeit','Blockiert','Erledigt')))
    or p_source_revision is not null and p_source_revision<>basis.revision
    or p_source_revision is not null and temporal.valid_until<=statement_timestamp()
    or p_offset>0 and p_offset> (select count(*) from matches where p_column is null or normalized=p_column)
    then jsonb_build_object('status','staleContinuation')
  when not p_plan_only and hydration.payload->>'status' is distinct from 'ready' then hydration.payload
  when p_query->>'view'='gantt' then jsonb_build_object(
    'status','ready','source_revision',basis.revision,'evaluated_at',basis.evaluated_at,
    'temporal_key',temporal.temporal_key,'valid_until',temporal.valid_until,
    'total',(select count(*) from matches),
    'toolbar_counts',jsonb_build_object('filtered',(select count(*) from filtered),
      'unfiltered',(select count(*) from active where task_type<>'sub_issue')),
    'card_ids',coalesce((select jsonb_agg(id order by position) from cards),'[]'::jsonb))
  else jsonb_build_object(
    'status','ready','source_revision',basis.revision,'evaluated_at',basis.evaluated_at,'temporal_key',temporal.temporal_key,'valid_until',temporal.valid_until,
    'project',(select to_jsonb(project) from public.projects project where id='findmydoc-founder-execution'),
    'profiles',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name,'platform_role',platform_role,'org_role',org_role,'github_login',github_login,'deputy_for',deputy_for,'deputy_active_from',deputy_active_from,'deputy_active_until',deputy_active_until,'focus',focus,'weekly_capacity',weekly_capacity,'profile_color',profile_color) order by name,id) from public.profiles),'[]'::jsonb),
    'sprints',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name,'status',status,'start_date',start_date,'end_date',end_date,'review_due_at',review_due_at,'score_locked',score_locked,'updated_at',updated_at) order by start_date,id) from public.sprints where not basis.delivery_board),'[]'::jsonb),
    'preferences',coalesce((select jsonb_agg(to_jsonb(preference)) from public.profile_ui_preferences preference where profile_id=p_actor_profile_id),'[]'::jsonb),
    'columns',(select jsonb_object_agg(column_status.status,
      jsonb_build_object('total',(select count(*) from matches matched where matched.normalized=column_status.status))
      || case when p_plan_only then jsonb_build_object('ids',coalesce((select jsonb_agg(id order by position) from cards where normalized=column_status.status),'[]'::jsonb)) else '{}'::jsonb end
    ) from statuses column_status where not basis.delivery_board or column_status.status in ('Offen','In Arbeit','Blockiert','Erledigt')),
    -- Match the complete Table's Set(normalizeStatus(allTasks)): unfiltered
    -- active Item scope and first occurrence in the source sort_order/ID order.
    'status_options',case when basis.table_view then coalesce((select jsonb_agg(normalized order by sort_order,id) from (
      select distinct on(normalized) normalized,sort_order,id from active order by normalized,sort_order,id
    ) first_status),'[]'::jsonb) else '[]'::jsonb end,
    'workstreams',coalesce((select jsonb_agg(workstream order by workstream collate "de-x-icu") from (select distinct workstream from active where coalesce(workstream,'')<>'') choices),'[]'::jsonb),
    'initiative_options',coalesce((select jsonb_agg(jsonb_build_object('id',id,'title',title) order by sort_order,id) from active where task_type='initiative'),'[]'::jsonb),
    'epic_options',case when p_query->>'level'='initiative' and p_query->>'view'='board'
      then coalesce((select jsonb_agg(jsonb_build_object('id',id,'title',title) order by sort_order,id) from active where task_type='epic'),'[]'::jsonb)
      else '[]'::jsonb end,
    'metrics',(select jsonb_build_object('total',count(*),'open',count(*) filter(where normalized<>'Erledigt'),'done',count(*) filter(where normalized='Erledigt'),'blocked',count(*) filter(where blocked)) from matches),
    'level_totals',(select jsonb_build_object('epic',count(*) filter(where task_type='epic'),'initiative',count(*) filter(where task_type='initiative'),'deliverable',count(*) filter(where task_type='deliverable' and (not basis.delivery_board or placement='board'))) from active),
    'personal_children',coalesce((select jsonb_object_agg(matches.id,matches.personal_children) from matches join cards on cards.id=matches.id where jsonb_array_length(matches.personal_children)>0),'{}'::jsonb),
    'workspace_revision',(select jsonb_build_object('activeTaskCount',count(*),'latestUpdatedAt',coalesce(max(updated_at)::text,'')) from active)
  ) || case when p_plan_only then '{}'::jsonb else hydration.payload - 'status' - 'source_revision' - 'evaluated_at' end end
from basis cross join temporal cross join hydration;
$$;

revoke all on function public.planning_deliverable_query_basis(text,jsonb,text,integer,integer,text,timestamptz,boolean) from public, anon, authenticated;
grant execute on function public.planning_deliverable_query_basis(text,jsonb,text,integer,integer,text,timestamptz,boolean) to service_role;


-- Backlog rank is independent of filters. Completed parked items remain
-- visible, after the unfinished rank sequence that supports rank commands.
create or replace function public.planning_backlog_selection(
  p_actor_profile_id text, p_filters jsonb, p_limit integer default 20,
  p_offset integer default 0, p_source_revision text default null,
  p_evaluated_at timestamptz default null, p_valid_until timestamptz default null
) returns jsonb language sql stable security definer set search_path = '' as $$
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
  select * from public.active_tasks where project_id='findmydoc-founder-execution'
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
    'hydrated_items',coalesce((select jsonb_agg((select to_jsonb(scalars) from (select item.id, item.sort_order, item.title, item.description, item.status, item.priority, item.owner, item.assignee, item.created_by, item.workstream, item.target_date, item.fixed_date, item.problem_statement, item.intended_outcome, item.scope_constraints, item.acceptance_criteria, item.evidence_required, item.dod_template_version, item.definition_of_done, item.evidence_link, item.issue_number, item.issue_url, item.watched, item.estimate_hours, item.sprint_id, item.review_status, item.review_owner_profile_id, item.review_requested_at, item.review_evidence_exception_note, item.score_points, item.score_final, item.github_repo, item.github_issue_number, item.github_issue_url, item.github_issue_sync_status, item.github_issue_last_synced_at, item.github_issue_sync_error, item.task_type, item.placement, item.parent_task_id, item.approval_status, item.approval_revision, item.proposed_by, item.proposed_at, item.decided_by, item.decided_at, item.decision_note, item.trashed_at, item.trashed_by, item.trash_reason, item.trash_cause, item.purge_after, item.trash_root_type, item.trash_root_id, item.trash_revision, item.score_relevant, item.original_sprint_id, item.carried_from_task_id, item.carried_from_sprint_id, item.carryover_reason, item.carryover_count, item.sprint_outcome, item.self_dod_checked, item.self_evidence_checked, item.self_documented_checked, item.self_blockers_checked, item.updated_at, item.created_at) scalars)
      ||jsonb_build_object('task_dependencies',coalesce((select jsonb_agg(jsonb_build_object('note',dependency.note) order by dependency.id) from public.task_dependencies dependency where dependency.task_id=item.id),'[]'::jsonb),
        'task_notes',(select jsonb_build_object('note',note.note) from public.task_notes note where note.task_id=item.id)) order by item.ordinal) from hydration_tasks item),'[]'::jsonb),
    'hydrated_people',coalesce((select jsonb_agg(jsonb_build_object('id',person.id,'name',person.name,'platform_role',person.platform_role,'org_role',person.org_role,'github_login',person.github_login,'deputy_for',person.deputy_for,'deputy_active_from',person.deputy_active_from,'deputy_active_until',person.deputy_active_until,'focus',person.focus,'weekly_capacity',person.weekly_capacity,'profile_color',person.profile_color) order by person.id collate "de-x-icu") from public.profiles person join hydration_people_ids reference on reference.id=person.id),'[]'::jsonb),
    'hydrated_sprints','[]'::jsonb,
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
$$;
revoke all on function public.planning_backlog_selection(text,jsonb,integer,integer,text,timestamptz,timestamptz) from public,anon,authenticated;
grant execute on function public.planning_backlog_selection(text,jsonb,integer,integer,text,timestamptz,timestamptz) to service_role;

create or replace function public.planning_backlog_support(
  p_actor_profile_id text, p_area text, p_day date,
  p_evaluated_at timestamptz default null, p_valid_until timestamptz default null
) returns jsonb language sql stable security definer set search_path = '' as $$
with basis as materialized (
  select public.planning_source_version() as source_revision,coalesce(p_evaluated_at,statement_timestamp()) as observed_at
), boundaries as (
  select (current_date+1)::timestamptz as at
  union all select deputy_active_from from public.profiles
  union all select deputy_active_until from public.profiles
), temporal as (
  select coalesce(p_valid_until,(select min(at) from boundaries where at>statement_timestamp())) as valid_until
), items as materialized (
  select id,title,task_type,status,sort_order,approval_status,sprint_id,estimate_hours,parent_task_id,placement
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
), ordered_sprints as materialized (
  select sprint.*,row_number() over(order by coalesce(start_date::text,''),id) as position
  from public.sprints sprint where status<>'closed'
), current_sprint as (
  select position from ordered_sprints order by
    case when coalesce(start_date::text,'')<=p_day::text and coalesce(end_date::text,'')>=p_day::text then 0
      when status='active' then 1 when status in ('planning','review') then 2 else 3 end,position limit 1
), chosen as (
  select * from ordered_sprints where position>=coalesce((select position from current_sprint),1) order by position limit 5
), bucket_inputs as (
  select sprint.*,
    coalesce((select sum(estimate_hours) from items where task_type='deliverable' and approval_status='approved'
      and public.planning_selection_status(status,false)<>'Erledigt' and sprint_id=sprint.id),0) as planned_hours,
    case when exists(select 1 from public.sprint_commitments where sprint_id=sprint.id) then
      (select case when bool_and(weekly_hours>=0) then sum(weekly_hours) end from public.sprint_commitments where sprint_id=sprint.id)
      else (select case when coalesce(bool_and(weekly_capacity>=0),true) then coalesce(sum(weekly_capacity),0) end from public.profiles) end as weekly_hours
  from chosen sprint
), buckets as (
  select sprint.*,case when start_date is not null and end_date>=start_date and weekly_hours is not null
    then floor(weekly_hours*(end_date-start_date+1)/7.0+0.5) end as capacity_hours from bucket_inputs sprint
)
select case
  when not exists(select 1 from public.profiles where id=p_actor_profile_id and platform_role in ('ceo','deputy','founder','viewer')) then jsonb_build_object('status','forbidden')
  when p_area not in ('controls','sprints') or p_area is null or p_day is null then jsonb_build_object('status','unavailable')
  when temporal.valid_until<=statement_timestamp() then jsonb_build_object('status','unavailable')
  else jsonb_build_object('status','ready','source_revision',basis.source_revision,'observed_at',basis.observed_at,'valid_until',temporal.valid_until,
    'controls',case when p_area='controls' then (select value from controls) end,
    'buckets',case when p_area='sprints' then coalesce((select jsonb_agg(jsonb_build_object(
      'sprint',jsonb_build_object('id',id,'name',name,'status',status,'startDate',coalesce(start_date::text,''),'endDate',coalesce(end_date::text,''),
        'reviewDueAt',coalesce(review_due_at::text,''),'scoreLocked',score_locked,'updatedAt',updated_at),
      'capacityHours',capacity_hours,'capacityUnavailable',capacity_hours is null,'isCurrent',position=(select position from current_sprint),
      'locked',score_locked,'plannedHours',planned_hours,'plannedHoursComplete',true,
      'overCapacityHours',case when capacity_hours is null then 0 else greatest(planned_hours-capacity_hours,0) end,
      'overCapacity',capacity_hours is not null and planned_hours>capacity_hours,
      'utilization',case when capacity_hours>0 then planned_hours/capacity_hours else 0 end) order by position) from buckets),'[]'::jsonb) end) end
from basis cross join temporal;
$$;
revoke all on function public.planning_backlog_support(text,text,date,timestamptz,timestamptz) from public,anon,authenticated;
grant execute on function public.planning_backlog_support(text,text,date,timestamptz,timestamptz) to service_role;

create or replace function public.planning_detail_source(p_item_id text, p_area text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare result jsonb;
begin
  if p_area not in ('target','discussion','timeline','children','complete') or p_item_id is null or length(p_item_id) > 512 then
    raise invalid_parameter_value using message = 'Invalid detail source scope';
  end if;
  with recursive hierarchy as (
    select id,parent_task_id,0 depth from public.active_tasks where id = p_item_id and project_id = 'findmydoc-founder-execution'
    union all
    select parent.id,parent.parent_task_id,child.depth+1 from hierarchy child
      join public.active_tasks parent on parent.id = child.parent_task_id and parent.project_id = 'findmydoc-founder-execution'
      where child.depth < 3
  ), boundaries as (
    select (current_date + 1)::timestamptz value
    union all select deputy_active_from from public.profiles
    union all select deputy_active_until from public.profiles
  )
  select jsonb_build_object(
    'target_id', (select id from hierarchy where depth = 0),
    'ancestor_ids', coalesce((select jsonb_agg(id order by depth desc) from hierarchy where depth > 0),'[]'::jsonb),
    'source_revision', jsonb_build_array(public.planning_source_version(),
      coalesce((select sum(revision) from workspace_private.planning_detail_area_revision where area = 'notes' and item_id in (select id from hierarchy)),0)::text,
      case when p_area in ('discussion','complete') then coalesce((select revision from workspace_private.planning_detail_area_revision where area = 'discussion' and item_id = p_item_id),0)::text end,
      case when p_area in ('timeline','complete') then coalesce((select revision from workspace_private.planning_detail_area_revision where area = 'timeline' and item_id = p_item_id),0)::text end)::text,
    'observed_at', statement_timestamp(),
    'valid_until', (select min(value) from boundaries where value > statement_timestamp())
  ) into result;
  return result;
end;
$$;
revoke all on function public.planning_detail_source(text,text) from public, anon, authenticated;
grant execute on function public.planning_detail_source(text,text) to service_role;


-- A bounded slice of the newest events, with the most recent receipt reserved
-- even when ordinary activity would push that receipt outside the slice.
create or replace function public.planning_task_timeline(p_item_id text, p_limit integer)
returns jsonb language sql stable security invoker set search_path = '' as $$
with recent as materialized (
  select event.* from public.task_audit_timeline event
  join public.active_tasks task on task.id=event.task_id and task.project_id='findmydoc-founder-execution'
  where event.task_id=p_item_id and p_limit between 1 and 500
  order by event.created_at desc,event.id desc
  limit case when p_limit between 1 and 500 then p_limit+1 else 0 end
), receipt as (
  select event.* from public.task_audit_timeline event
  join public.active_tasks task on task.id=event.task_id and task.project_id='findmydoc-founder-execution'
  where event.task_id=p_item_id and event.action='planning_item.completed' and p_limit between 1 and 500
  order by event.created_at desc,event.id desc
  limit 1
), candidates as (
  select recent.*,coalesce(recent.id=(select id from receipt),false) as reserved from recent
  union all
  select receipt.*,true from receipt where not exists(select 1 from recent where recent.id=receipt.id)
), picked as (
  select * from candidates
  order by reserved desc,created_at desc,id desc
  limit case when p_limit between 1 and 500 then p_limit else 0 end
)
select case when p_limit between 1 and 500 and p_item_id is not null then
  jsonb_build_object('complete',(select count(*) <= p_limit from recent),
    'rows',coalesce((select jsonb_agg(to_jsonb(picked)-'reserved' order by created_at,id) from picked),'[]'::jsonb))
end;
$$;
revoke all on function public.planning_task_timeline(text,integer) from public, anon, authenticated;
grant execute on function public.planning_task_timeline(text,integer) to service_role;

-- Filter already imported review mirrors before discussion counts and limits.
-- Task, exact canonical or legacy issue and the import receipt must agree.
create or replace view public.planning_visible_external_comments with (security_invoker = true) as
select external.id,external.task_id,external.source,external.external_id,external.author_login,
  external.author_avatar_url,external.body,external.html_url,external.created_at,external.imported_at
from public.task_external_comments external
where external.source<>'github' or not exists (
  select 1
  from public.task_review_comment_imports imported
  join public.active_tasks task on task.id=imported.task_id and task.project_id='findmydoc-founder-execution'
  cross join lateral (
    select regexp_match(external.html_url,
      '^https://github[.]com/([^/?#]+/[^/?#]+)/issues/([1-9][0-9]*)#issuecomment-([1-9][0-9]*)$', 'i') as comment_url,
      regexp_match(coalesce(nullif(task.github_issue_url,''),task.issue_url),
        '^https://github[.]com/([^/?#]+/[^/?#]+)/issues/([1-9][0-9]*)/?$', 'i') as issue_url
  ) parts
  where imported.task_id=external.task_id
    and parts.comment_url[3]=external.external_id
    and lower(parts.comment_url[1])=lower(coalesce(nullif(task.github_repo,''),parts.issue_url[1]))
    and parts.comment_url[2]=coalesce(nullif(task.github_issue_number,0)::text,nullif(task.issue_number,''),parts.issue_url[2])
    and (imported.github_issue_number is null or imported.github_issue_number::text=parts.comment_url[2])
    and (
      imported.github_comment_id::text=external.external_id
      and (imported.github_comment_url is null or lower(imported.github_comment_url)=lower(external.html_url))
      or imported.task_review_id::text=ltrim((regexp_match(external.body,'<!--[[:space:]]*fmd-review-id:([0-9]+)[[:space:]]*-->'))[1],'0')
    )
);
revoke all on table public.planning_visible_external_comments from public, anon, authenticated, service_role;
grant select on table public.planning_visible_external_comments to service_role;

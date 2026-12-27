-- Pre-Kanban v2/v3 revisions store a full task row with the original sprint
-- and no placement. Their snapshot is complete without the live revision,
-- placement or evidence. Keep token, hash, identity and current access checks.
do $replay$
declare
  target regprocedure := 'public.update_team_planning_item_transaction(uuid,text,text,text,timestamptz,uuid,text,jsonb,jsonb,jsonb,text,text)'::regprocedure;
  ddl text := pg_get_functiondef(target);
  boundary text := $anchor$    if v_task.updated_at is distinct from (v_request.response->'item'->>'updated_at')::timestamptz$anchor$;
  historical text := $body$    if v_type = 'deliverable' and v_request.contract_version in (2,3)
       and v_request.response#>>'{item,id}' = p_item_id
       and v_request.response#>>'{item,task_type}' = v_type
       and (v_request.response->'item') ?& array['sprint_id','status','updated_at']
       and not ((v_request.response->'item') ? 'placement') then
      v_item := v_request.response->'item';
      v_item := v_item || jsonb_build_object('placement',
        case when v_item->>'status' = 'Offen' and v_item->>'sprint_id' is null then 'backlog' else 'board' end);
      return jsonb_set(v_request.response - 'projectionTaskRevision' || '{"replayed":true}'::jsonb,
        '{item}', workspace_private.planning_write_receipt(v_item));
    end if;
$body$;
begin
  if strpos(ddl, historical) > 0 then return; end if;
  if strpos(ddl, boundary) = 0 then
    raise exception 'Unexpected Planning revision replay in %', target;
  end if;
  execute replace(ddl, boundary, historical || boundary);
end;
$replay$;

-- Discussion, manual sync and Planning context share this server-only view.
-- A GitHub receipt wins over copied markers. Only an unconfirmed receipt can
-- use a marker within the same safe integer range as the webhook parser.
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
    and (nullif(imported.github_comment_url,'') is null
      or lower(regexp_replace(imported.github_comment_url,'^[[:space:]]+|[[:space:]]+$','','g'))=lower(external.html_url))
    and (
      imported.github_comment_id::text=external.external_id
      or (
        imported.github_comment_id is null
        and imported.task_review_id between 1 and 9007199254740991
        and imported.task_review_id::text=ltrim((regexp_match(external.body,'<!--[[:space:]]*fmd-review-id:([0-9]+)[[:space:]]*-->'))[1],'0')
      )
    )
);
revoke all on table public.planning_visible_external_comments from public, anon, authenticated, service_role;
grant select on table public.planning_visible_external_comments to service_role;

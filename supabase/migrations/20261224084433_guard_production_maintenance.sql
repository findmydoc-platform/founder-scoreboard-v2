-- Only the operator can reopen the workspace after deployment and reconciliation.
create table if not exists workspace_private.production_maintenance (
  singleton boolean primary key default true check (singleton),
  active boolean not null default true
);
alter table workspace_private.production_maintenance enable row level security;
revoke all on table workspace_private.production_maintenance from public, anon, authenticated, service_role;
insert into workspace_private.production_maintenance (singleton, active)
values (true, true) on conflict (singleton) do nothing;

create or replace function public.production_maintenance_active()
returns boolean language sql stable security definer set search_path = '' as $$
  select count(*) <> 1 or count(*) filter (where singleton is true and active is false) <> 1
  from workspace_private.production_maintenance;
$$;
revoke all on function public.production_maintenance_active() from public, anon, authenticated;
grant execute on function public.production_maintenance_active() to service_role;

-- remove_user_role (20260811000009) deleted the (user, role) assignment in EVERY workspace and counted other admins across
-- workspaces. For a shared role (roles.workspace_id is null) assigned in several workspaces, an admin of workspace A could
-- strip a workspace-B user's role. Scope both the delete and the last-admin check to the caller's workspace, the same
-- workspace assign_user_role writes to.
create or replace function public.remove_user_role(p_user_id uuid, p_role_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $fn$
declare r public.roles; ws uuid;
begin
  if not public.is_admin() then raise exception 'admin only' using errcode = '42501'; end if;
  select * into r from public.roles where id = p_role_id;
  if not found then raise exception 'role not found' using errcode = 'P0002'; end if;
  if r.workspace_id is not null and r.workspace_id is distinct from public.current_workspace_id() then raise exception 'role belongs to another workspace' using errcode = '42501'; end if;
  ws := coalesce(r.workspace_id, public.current_workspace_id(), public.default_workspace_id());
  if lower(r.name) = 'admin' and p_user_id = auth.uid()
     and not exists (select 1 from public.user_roles ur where ur.role_id = p_role_id and ur.workspace_id = ws and ur.user_id <> p_user_id) then
    raise exception 'cannot remove the last admin' using errcode = '42501';
  end if;
  delete from public.user_roles where user_id = p_user_id and role_id = p_role_id and workspace_id = ws;
end
$fn$;
revoke all on function public.remove_user_role(uuid, uuid) from public, anon;
grant execute on function public.remove_user_role(uuid, uuid) to authenticated, service_role;

-- workflow_in_scope (20260811000012) accepted ANY historical user_roles row of the workflow owner, including expired ones,
-- so a manager of workspace A could reach a workspace-B workflow whose owner once belonged to A. Resolve the owner's CURRENT
-- workspace exactly like current_workspace_id() does for the caller (latest unexpired role, else an owned workspace, else
-- the default workspace for a profiled user) and require it to equal the caller's current workspace.
create or replace function public.user_current_workspace(p_uid uuid) returns uuid
language plpgsql stable security definer set search_path = public, pg_temp as $fn$
declare ws uuid;
begin
  if p_uid is null then return null; end if;
  select ur.workspace_id into ws from public.user_roles ur
   where ur.user_id = p_uid and (ur.expires_at is null or ur.expires_at > now())
   order by ur.assigned_at desc nulls last limit 1;
  if ws is null then
    select w.id into ws from public.workspaces w where w.owner_id = p_uid order by w.created_at asc nulls last limit 1;
  end if;
  if ws is null and exists (select 1 from public.profiles p where p.id = p_uid) then
    ws := public.default_workspace_id();
  end if;
  return ws;
end
$fn$;
revoke all on function public.user_current_workspace(uuid) from public, anon, authenticated;
grant execute on function public.user_current_workspace(uuid) to service_role;

create or replace function public.workflow_in_scope(p_workflow uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $fn$
  select case
    when public.rls_mode() <> 'workspace' then true
    else coalesce((
      select (w.created_by is null and w.user_id is null)
          or (public.current_workspace_id() is not null
              and public.current_workspace_id() in (public.user_current_workspace(w.created_by), public.user_current_workspace(w.user_id)))
      from public.deal_workflows w where w.id = p_workflow
    ), false)
  end
$fn$;
revoke all on function public.workflow_in_scope(uuid) from public, anon;
grant execute on function public.workflow_in_scope(uuid) to authenticated, service_role;

-- set_role_permissions edited the single shared row of a workspace-less role (roles.workspace_id is null), which
-- role_has_permission() enforces in EVERY workspace using that role: an admin of workspace A could change what
-- workspace B's members may do. In workspace mode a shared role is read-only; edit a role owned by the workspace instead.
create or replace function public.set_role_permissions(p_role_id uuid, p_permissions jsonb) returns void
language plpgsql security definer set search_path = public, pg_temp as $fn$
declare r public.roles;
begin
  if not public.is_admin() then raise exception 'admin only' using errcode = '42501'; end if;
  select * into r from public.roles where id = p_role_id;
  if not found then raise exception 'role not found' using errcode = 'P0002'; end if;
  if r.workspace_id is not null and r.workspace_id is distinct from public.current_workspace_id() then raise exception 'role belongs to another workspace' using errcode = '42501'; end if;
  if r.workspace_id is null and public.rls_mode() = 'workspace' then
    raise exception 'shared roles are shared by every workspace and cannot be edited here; create a role for this workspace' using errcode = '42501';
  end if;
  if lower(r.name) = 'admin' then raise exception 'the admin role cannot be edited' using errcode = '42501'; end if;
  update public.roles set permissions = coalesce(p_permissions, '[]'::jsonb), updated_at = now() where id = p_role_id;
end
$fn$;
revoke all on function public.set_role_permissions(uuid, jsonb) from public, anon;
grant execute on function public.set_role_permissions(uuid, jsonb) to authenticated, service_role;

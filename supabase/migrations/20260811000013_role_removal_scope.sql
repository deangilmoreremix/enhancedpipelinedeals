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

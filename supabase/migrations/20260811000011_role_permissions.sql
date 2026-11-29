-- Database-enforced role permissions (roles.permissions) in WORKSPACE rls_mode.
-- Idempotent and safe to re-run. Postgres 15 compatible.
--
-- DESIGN
--   * public.role_has_permission(action) answers "may the caller's role(s) perform this action?":
--       - open rls_mode ................ always true (nothing changes until an admin switches to workspace mode)
--       - workspace mode, admin ........ always true (the admin role is fixed)
--       - workspace mode, other roles .. true if ANY of the caller's (non-expired) roles in their workspace either lists the
--         action in roles.permissions (jsonb array of action names, or an object of {action: true}) OR has a null/empty
--         permissions value and the role NAME's built-in default allows it (same defaults as src/services/permissionService.ts;
--         custom role names behave like 'member', exactly as public.current_role_name() classifies them).
--       - a signed-in user without any role row gets the built-in default of current_role_name() (member).
--     Action names are permissionService's PermissionAction values (view, create, edit, delete, bulk, manage_stages,
--     manage_workflows, manage_views, import, export, assign, manage_roles); '-' is accepted for '_' (manage-stages).
--   * The check is an EXTRA AND on top of the existing owner / workspace / role-name rules, installed as RESTRICTIVE policies
--     (ANDed with every permissive policy) so the existing policies stay byte-for-byte as they are and open mode, which is
--     short-circuited inside each restrictive predicate, behaves exactly as before. Permissions can therefore only NARROW what
--     the role-name rules allow; they cannot grant more (a viewer-named role listing 'delete' still cannot delete).
--   * Action per command:   INSERT -> create | UPDATE -> edit (setting deleted_at also needs delete) | DELETE -> delete
--       deals, contacts, companies, tasks, notes ...... create / edit / delete
--       pipeline_stages ............................... manage_stages (insert, update, delete)
--       deal_workflows ................................ manage_workflows (insert, update, delete)
--     can_write_workflows() (publish/restore/webhook RPCs) additionally requires manage_workflows.
--     merge_deals / merge_companies additionally require edit + bulk, purge_deals requires delete.
--     'view' is not enforced (read policies are untouched); 'bulk' is only enforceable where a bulk RPC exists.
--
-- ROLLBACK: select public.set_rls_mode('open');  (instant)  -- or drop the perm_* policies:
--   do $$ declare r record; begin for r in select schemaname, tablename, policyname from pg_policies
--     where schemaname='public' and policyname in ('perm_insert','perm_update','perm_delete')
--     loop execute format('drop policy %I on %I.%I', r.policyname, r.schemaname, r.tablename); end loop; end $$;

-- ---------------------------------------------------------------------------
-- (a) helpers
-- ---------------------------------------------------------------------------
-- role name -> built-in role (mirrors current_role_name())
create or replace function public._role_norm(p_name text) returns text
language sql immutable set search_path = public, pg_temp as $fn$
  select case
           when lower(coalesce(p_name, '')) in ('admin', 'owner', 'administrator') then 'admin'
           when lower(coalesce(p_name, '')) = 'manager' then 'manager'
           when lower(coalesce(p_name, '')) in ('viewer', 'readonly', 'read_only', 'read-only', 'agent') then 'viewer'
           else 'member'
         end
$fn$;

-- built-in default matrix (permissionService.roleCapability; "own only" counts as granted, ownership is enforced by the row rules)
create or replace function public._role_default_allows(p_role text, p_action text) returns boolean
language sql immutable set search_path = public, pg_temp as $fn$
  select case p_role
           when 'admin' then true
           when 'manager' then p_action <> 'manage_roles'
           when 'member' then p_action in ('view', 'create', 'edit', 'delete', 'bulk', 'import', 'export', 'assign', 'manage_views')
           when 'viewer' then p_action in ('view', 'export')
           else false
         end
$fn$;

-- does ONE role (name + stored permissions) permit the action?
create or replace function public._role_permits(p_name text, p_permissions jsonb, p_action text) returns boolean
language plpgsql immutable set search_path = public, pg_temp as $fn$
declare names text[];
begin
  if p_permissions is not null and jsonb_typeof(p_permissions) = 'array' then
    select coalesce(array_agg(lower(btrim(e))), '{}') into names from jsonb_array_elements_text(p_permissions) e;
  elsif p_permissions is not null and jsonb_typeof(p_permissions) = 'object' then
    select coalesce(array_agg(lower(btrim(k))), '{}') into names from jsonb_each(p_permissions) kv(k, v) where kv.v = 'true'::jsonb;
  end if;
  if names is null or array_length(names, 1) is null then
    return public._role_default_allows(public._role_norm(p_name), p_action);
  end if;
  return p_action = any(names);
end
$fn$;

create or replace function public.role_has_permission(p_action text) returns boolean
language plpgsql stable security definer set search_path = public, pg_temp as $fn$
declare uid uuid; ws uuid; act text; cur text; r record; any_row boolean := false;
begin
  if public.rls_mode() = 'open' then return true; end if;
  uid := auth.uid();
  if uid is null then return false; end if;
  act := lower(replace(btrim(coalesce(p_action, '')), '-', '_'));
  if act = '' then return false; end if;
  cur := public.current_role_name();
  if cur = 'admin' then return true; end if;
  ws := public.current_workspace_id();
  for r in
    select ro.name, ro.permissions
    from public.user_roles ur
    join public.roles ro on ro.id = ur.role_id
    where ur.user_id = uid
      and (ur.expires_at is null or ur.expires_at > now())
      and (ws is null or ur.workspace_id = ws)
  loop
    any_row := true;
    if public._role_permits(r.name, r.permissions, act) then return true; end if;
  end loop;
  if not any_row then return public._role_default_allows(coalesce(cur, 'member'), act); end if;
  return false;
end
$fn$;

revoke all on function public.role_has_permission(text) from public;
grant execute on function public.role_has_permission(text), public._role_norm(text), public._role_default_allows(text, text),
  public._role_permits(text, jsonb, text) to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- (b) restrictive policies
-- ---------------------------------------------------------------------------
create or replace function public._perm_install(tbl text, ins_action text, upd_action text, del_action text) returns void
language plpgsql as $fn$
declare
  open_c constant text := '(select public.rls_mode()) = ''open''';
  has_deleted boolean;
  upd_check text;
begin
  if to_regclass('public.' || tbl) is null then
    raise notice 'role_permissions: skipping missing table %', tbl;
    return;
  end if;
  execute format('alter table public.%I enable row level security', tbl);
  select exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = tbl and column_name = 'deleted_at') into has_deleted;

  execute format('drop policy if exists perm_insert on public.%I', tbl);
  execute format('drop policy if exists perm_update on public.%I', tbl);
  execute format('drop policy if exists perm_delete on public.%I', tbl);

  execute format('create policy perm_insert on public.%I as restrictive for insert to authenticated with check (%s or (select public.role_has_permission(%L)))',
    tbl, open_c, ins_action);

  -- soft delete is an UPDATE of deleted_at: setting it needs the delete permission as well
  upd_check := format('(select public.role_has_permission(%L))', upd_action);
  if has_deleted then
    upd_check := format('(%s and (deleted_at is null or (select public.role_has_permission(%L))))', upd_check, del_action);
  end if;
  execute format('create policy perm_update on public.%I as restrictive for update to authenticated using (%s or (select public.role_has_permission(%L))) with check (%s or %s)',
    tbl, open_c, upd_action, open_c, upd_check);

  execute format('create policy perm_delete on public.%I as restrictive for delete to authenticated using (%s or (select public.role_has_permission(%L)))',
    tbl, open_c, del_action);
end
$fn$;

select public._perm_install('deals',           'create', 'edit', 'delete');
select public._perm_install('contacts',        'create', 'edit', 'delete');
select public._perm_install('companies',       'create', 'edit', 'delete');
select public._perm_install('tasks',           'create', 'edit', 'delete');
select public._perm_install('notes',           'create', 'edit', 'delete');
select public._perm_install('pipeline_stages', 'manage_stages', 'manage_stages', 'manage_stages');
select public._perm_install('deal_workflows',  'manage_workflows', 'manage_workflows', 'manage_workflows');

drop function if exists public._perm_install(text, text, text, text);

-- ---------------------------------------------------------------------------
-- (c) workflow RPC guard routed through the helper (still manager/admin by role name, plus manage_workflows)
-- ---------------------------------------------------------------------------
create or replace function public.can_write_workflows() returns boolean
language sql stable security definer set search_path = public, pg_temp as $fn$
  select auth.uid() is not null
     and (public.rls_mode() = 'open' or (public.is_manager_or_admin() and public.role_has_permission('manage_workflows')))
$fn$;

-- ---------------------------------------------------------------------------
-- (d) bulk / purge RPCs (SECURITY DEFINER, so they check themselves): patch the CURRENT definitions in place.
--     Each patch inserts one extra condition next to the existing guard and raises if the guard text is not found.
-- ---------------------------------------------------------------------------
do $patch$
declare def text; patched text;
begin
  -- merge_deals(keep, merge_ids, p_fields): needs edit + bulk
  select pg_get_functiondef('public.merge_deals(uuid, uuid[], jsonb)'::regprocedure) into def;
  if position('role_has_permission' in def) = 0 then
    patched := replace(def, 'if not public.can_edit_deal(keep) then',
      'if not (public.role_has_permission(''edit'') and public.role_has_permission(''bulk'')) then'
      || E'\n      raise exception ''your role is not allowed to merge deals'' using errcode = ''42501'';'
      || E'\n    end if;'
      || E'\n    if not public.can_edit_deal(keep) then');
    if patched = def then raise exception 'role_permissions: merge_deals guard not found'; end if;
    execute patched;
  end if;

  -- merge_companies(p_keep, p_merge_ids): needs edit + bulk
  select pg_get_functiondef('public.merge_companies(uuid, uuid[])'::regprocedure) into def;
  if position('role_has_permission' in def) = 0 then
    patched := replace(def, 'if v_guard and not public.is_writer() then',
      'if v_guard and not (public.is_writer() and public.role_has_permission(''edit'') and public.role_has_permission(''bulk'')) then');
    if patched = def then raise exception 'role_permissions: merge_companies guard not found'; end if;
    execute patched;
  end if;

  -- purge_deals(p_ids): needs delete
  select pg_get_functiondef('public.purge_deals(uuid[])'::regprocedure) into def;
  if position('role_has_permission' in def) = 0 then
    patched := replace(def, 'if not public.can_edit_deal(m) then',
      'if not (public.role_has_permission(''delete'') and public.can_edit_deal(m)) then');
    if patched = def then raise exception 'role_permissions: purge_deals guard not found'; end if;
    execute patched;
  end if;
end
$patch$;

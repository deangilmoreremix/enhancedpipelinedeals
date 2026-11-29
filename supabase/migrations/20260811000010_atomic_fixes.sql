-- Atomic fixes: duplicate-deal check usable at create time, dashboard delete via FK cascade,
-- merge_companies (one transaction), reorder_tasks (one statement).
-- Idempotent. Permission style follows 20260811000002 (rls_mode() open|workspace) and merge_deals (20260811000005).

-- ---------------------------------------------------------------------------
-- (1) find_duplicate_deals: also match on normalized title alone when no company is supplied
--     (reason 'same_title'). Same signature (migration 8 re-creates it without a p_company default, so none is added), same existing reasons.
-- ---------------------------------------------------------------------------
create or replace function public.find_duplicate_deals(
  p_title text, p_company text, p_contact_id uuid default null, p_exclude uuid default null
) returns table (id uuid, title text, company text, value numeric, stage text, reason text)
language plpgsql stable security invoker set search_path = public, extensions, pg_temp as $fn$
#variable_conflict use_column
declare
  nt text := lower(regexp_replace(btrim(coalesce(p_title, '')), '\s+', ' ', 'g'));
  nc text := lower(regexp_replace(btrim(coalesce(p_company, '')), '\s+', ' ', 'g'));
  has_trgm boolean := exists (select 1 from pg_proc where proname = 'similarity');
begin
  if nt = '' then return; end if;
  return query
  select * from (
    select distinct on (d.id) d.id, d.title, d.company, d.value, d.stage,
      case
        when lower(regexp_replace(btrim(coalesce(d.title, '')), '\s+', ' ', 'g')) = nt
             and lower(regexp_replace(btrim(coalesce(d.company, '')), '\s+', ' ', 'g')) = nc
          then 'same_title_company'
        when nc = '' and lower(regexp_replace(btrim(coalesce(d.title, '')), '\s+', ' ', 'g')) = nt
          then 'same_title'
        else 'same_contact_similar_title'
      end as reason
    from public.deals d
    where d.deleted_at is null
      and (p_exclude is null or d.id <> p_exclude)
      and (
        (lower(regexp_replace(btrim(coalesce(d.title, '')), '\s+', ' ', 'g')) = nt
          and (nc = '' or lower(regexp_replace(btrim(coalesce(d.company, '')), '\s+', ' ', 'g')) = nc))
        or (p_contact_id is not null and d.contact_id = p_contact_id and (
              case when has_trgm
                then public._dvf_sim(d.title, p_title) >= 0.5
                else lower(coalesce(d.title, '')) like '%' || nt || '%' or nt like '%' || lower(nullif(btrim(coalesce(d.title, '')), '')) || '%'
              end))
      )
  ) m
  order by (m.reason = 'same_title_company') desc, (m.reason = 'same_title') desc, m.title
  limit 20;
end
$fn$;

revoke all on function public.find_duplicate_deals(text, text, uuid, uuid) from public, anon;
grant execute on function public.find_duplicate_deals(text, text, uuid, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- (2) dashboard_widgets.dashboard_id -> dashboards(id) ON DELETE CASCADE
--     (the original FK pointed at analytics_dashboards, which the app never writes; widgets of a dashboards row
--      could not even be inserted). Deleting a dashboard is now a single DELETE.
-- ---------------------------------------------------------------------------
do $d$
declare
  c record;
  col smallint;
  ok boolean := false;
begin
  if to_regclass('public.dashboard_widgets') is null or to_regclass('public.dashboards') is null then return; end if;
  select attnum into col from pg_attribute where attrelid = 'public.dashboard_widgets'::regclass and attname = 'dashboard_id' and not attisdropped;
  if col is null then return; end if;
  for c in
    select con.conname, con.confrelid, con.confdeltype
    from pg_constraint con
    where con.conrelid = 'public.dashboard_widgets'::regclass and con.contype = 'f' and con.conkey = array[col]
  loop
    if c.confrelid = 'public.dashboards'::regclass and c.confdeltype = 'c' then
      ok := true;
    else
      execute format('alter table public.dashboard_widgets drop constraint %I', c.conname);
    end if;
  end loop;
  if not ok then
    alter table public.dashboard_widgets
      add constraint dashboard_widgets_dashboard_id_fkey foreign key (dashboard_id) references public.dashboards(id) on delete cascade not valid;
    begin
      alter table public.dashboard_widgets validate constraint dashboard_widgets_dashboard_id_fkey;
    exception when others then
      raise notice 'atomic_fixes: dashboard_widgets has orphan rows, FK left NOT VALID (%)', sqlerrm;
    end;
  end if;
end $d$;

-- ---------------------------------------------------------------------------
-- (3) merge_companies(p_keep, p_merge_ids): one transaction.
--     Re-points deals / contacts (company_id and denormalised company name) and company note/task targets to the
--     survivor, fills the survivor's empty fields from the merged companies (name excluded), merges custom_fields
--     (survivor wins), soft-deletes the merged companies. Any invalid id raises and nothing changes.
--     SECURITY DEFINER, so workspace mode enforces edit rights itself (writers only; every company must be editable
--     and child rows are limited to visible workspaces). Open mode: any signed-in caller (as the open policies).
-- ---------------------------------------------------------------------------
create or replace function public.merge_companies(p_keep uuid, p_merge_ids uuid[]) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $fn$
declare
  v_ids uuid[];
  v_guard boolean := false;
  k public.companies%rowtype;
  m public.companies%rowtype;
  v_names text[];
  v_cf jsonb := '{}'::jsonb;
  f text;
  n_deals int := 0;
  n_contacts int := 0;
  n int;
  fill_cols constant text[] := array['industry', 'website', 'domain', 'size', 'revenue', 'phone', 'address', 'logo_url', 'notes', 'owner_id'];
begin
  if auth.role() = 'anon' or (auth.role() is not null and auth.role() <> 'service_role' and auth.uid() is null) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  v_guard := public.rls_mode() = 'workspace' and auth.role() is not null and auth.role() <> 'service_role';
  if v_guard and not public.is_writer() then
    raise exception 'not allowed to merge companies' using errcode = '42501';
  end if;

  -- distinct merge ids in the given order, without the survivor
  select coalesce(array_agg(u.id order by u.ord), '{}') into v_ids
    from (select id, min(ord) as ord from unnest(coalesce(p_merge_ids, '{}')) with ordinality t(id, ord)
           where id is not null and id is distinct from p_keep group by id) u;

  select * into k from public.companies where id = p_keep and deleted_at is null for update;
  if not found then raise exception 'company to keep not found' using errcode = 'P0002'; end if;
  if coalesce(array_length(v_ids, 1), 0) = 0 then
    return jsonb_build_object('merged', 0, 'deals', 0, 'contacts', 0);
  end if;
  if v_guard and not public.can_edit_record(k.owner_id, k.created_by, k.workspace_id) then
    raise exception 'not allowed to edit the company to keep' using errcode = '42501';
  end if;

  select count(*) into n from public.companies where id = any(v_ids) and deleted_at is null;
  if n <> array_length(v_ids, 1) then
    raise exception 'one or more companies to merge were not found' using errcode = 'P0002';
  end if;
  if v_guard then
    for m in select * from public.companies where id = any(v_ids) loop
      if not public.can_edit_record(m.owner_id, m.created_by, m.workspace_id) then
        raise exception 'not allowed to merge company %', m.id using errcode = '42501';
      end if;
    end loop;
  end if;
  perform 1 from public.companies where id = any(v_ids) for update;

  select coalesce(array_agg(distinct public.norm_company_name(c.name)) filter (where public.norm_company_name(c.name) is not null), '{}')
    into v_names from public.companies c where c.id = any(v_ids);

  -- deals + contacts: by company_id, and unlinked rows by (normalised) company name
  update public.deals d set company_id = p_keep, company = k.name, updated_at = now()
   where (d.company_id = any(v_ids) or (d.company_id is null and public.norm_company_name(d.company) = any(v_names)))
     and (not v_guard or public.ws_visible(d.workspace_id));
  get diagnostics n_deals = row_count;
  update public.contacts c set company_id = p_keep, company = k.name, updated_at = now()
   where (c.company_id = any(v_ids) or (c.company_id is null and public.norm_company_name(c.company) = any(v_names)))
     and (not v_guard or public.ws_visible(c.workspace_id));
  get diagnostics n_contacts = row_count;

  -- notes / tasks linked to the company through their targets (primary key includes the target: drop dupes first,
  -- both against the survivor's existing links and between several merged companies linked to the same note/task)
  if to_regclass('public.note_targets') is not null then
    delete from public.note_targets t where t.target_type = 'company' and t.target_id = any(v_ids)
      and (exists (select 1 from public.note_targets x where x.note_id = t.note_id and x.target_type = 'company' and x.target_id = p_keep)
           or exists (select 1 from public.note_targets x where x.note_id = t.note_id and x.target_type = 'company' and x.target_id = any(v_ids) and x.target_id < t.target_id));
    update public.note_targets set target_id = p_keep where target_type = 'company' and target_id = any(v_ids);
  end if;
  if to_regclass('public.task_targets') is not null then
    delete from public.task_targets t where t.target_type = 'company' and t.target_id = any(v_ids)
      and (exists (select 1 from public.task_targets x where x.task_id = t.task_id and x.target_type = 'company' and x.target_id = p_keep)
           or exists (select 1 from public.task_targets x where x.task_id = t.task_id and x.target_type = 'company' and x.target_id = any(v_ids) and x.target_id < t.target_id));
    update public.task_targets set target_id = p_keep where target_type = 'company' and target_id = any(v_ids);
  end if;

  -- survivor's empty fields come from the first merged company that has a value
  foreach f in array fill_cols loop
    continue when not exists (select 1 from pg_attribute a where a.attrelid = 'public.companies'::regclass and a.attname = f and a.attnum > 0 and not a.attisdropped);
    execute format(
      'update public.companies k set %1$I = (select x.%1$I from public.companies x where x.id = any($2) and x.%1$I is not null and btrim(x.%1$I::text) <> '''' order by array_position($2, x.id) limit 1) where k.id = $1 and (k.%1$I is null or btrim(k.%1$I::text) = '''') and exists (select 1 from public.companies x where x.id = any($2) and x.%1$I is not null and btrim(x.%1$I::text) <> '''')',
      f) using p_keep, v_ids;
  end loop;

  -- custom_fields: first merged company beats later ones, the survivor beats all
  for m in select c.* from public.companies c where c.id = any(v_ids) order by array_position(v_ids, c.id) desc loop
    if jsonb_typeof(m.custom_fields) = 'object' then v_cf := v_cf || m.custom_fields; end if;
  end loop;
  if jsonb_typeof(k.custom_fields) = 'object' then v_cf := v_cf || k.custom_fields; end if;
  update public.companies set custom_fields = v_cf, updated_at = now() where id = p_keep;

  update public.companies set deleted_at = now(), updated_at = now() where id = any(v_ids);
  get diagnostics n = row_count;
  return jsonb_build_object('merged', n, 'deals', n_deals, 'contacts', n_contacts);
end
$fn$;

revoke all on function public.merge_companies(uuid, uuid[]) from public, anon;
grant execute on function public.merge_companies(uuid, uuid[]) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- (4) reorder_tasks(p_status, p_ids): board column renumber / cross-column drop in ONE statement.
--     SECURITY INVOKER: RLS decides which rows the caller may update; if any id could not be updated (missing or
--     not permitted) the whole call raises 42501 and nothing changes. Positions become 1..n in the given order.
-- ---------------------------------------------------------------------------
create or replace function public.reorder_tasks(p_status text, p_ids uuid[]) returns int
language plpgsql security invoker set search_path = public, pg_temp as $fn$
declare
  v_expected int;
  n int;
begin
  if p_status is null or p_status not in ('todo', 'in_progress', 'done') then
    raise exception 'invalid task status %', coalesce(p_status, 'null') using errcode = '22023';
  end if;
  select count(distinct id) into v_expected from unnest(coalesce(p_ids, '{}')) id where id is not null;
  if v_expected = 0 then return 0; end if;

  update public.tasks t
     set status = p_status, board_position = r.rn, updated_at = now()
    from (
      select u.id, row_number() over (order by u.ord) as rn
        from (select id, min(ord) as ord from unnest(p_ids) with ordinality x(id, ord) where id is not null group by id) u
    ) r
   where t.id = r.id;
  get diagnostics n = row_count;
  if n <> v_expected then
    raise exception 'only % of % tasks can be reordered (missing or not permitted)', n, v_expected using errcode = '42501';
  end if;
  return n;
end
$fn$;

revoke all on function public.reorder_tasks(text, uuid[]) from public, anon;
grant execute on function public.reorder_tasks(text, uuid[]) to authenticated, service_role;

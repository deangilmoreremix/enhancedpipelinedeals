-- Review fixes (automated PR review). Idempotent and safe to re-run. Postgres 15 compatible.
--   (1) workflow RPCs: the workflow must belong to the caller's workspace (workspace mode)
--   (2) storage: deal-attachments / contact-documents scoped to deal / contact access (workspace mode)
--   (3) contact_embeddings: signed-in users can read in open mode (match_contacts)
--   (4) tasks: assignee can see/update; notes/tasks visible through note_targets / task_targets
--   (5) merge_deals: repoint + dedupe deal targets   (6) purge_deals: keep items that still have a surviving deal
--   (7) deal_field_definitions: key uniqueness per workspace
--   (8) company_rollups: no pipeline join possible (deals has no pipeline_id); composite index
--   (9) tasks.board_position backfill: already guarded in 20260811000009 (column-exists check) - nothing to do
--   (10) api_keys: new keys must carry a workspace_id
-- Open rls_mode behaviour is unchanged everywhere.

-- ---------------------------------------------------------------------------
-- (1) workflow scope. deal_workflows has NO workspace_id column, so the closest scoping is its owner
--     (created_by / user_id): the workflow is in the caller's workspace when its owner is a member of it.
--     Workflows without any owner (legacy / service-created) stay reachable. Open mode: always true.
-- ---------------------------------------------------------------------------
create or replace function public.workflow_in_scope(p_workflow uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $fn$
  select case
    when public.rls_mode() <> 'workspace' then true
    else coalesce((
      select (w.created_by is null and w.user_id is null)
          or exists (select 1 from public.user_roles ur
                     where ur.user_id in (w.created_by, w.user_id)
                       and ur.workspace_id is not null and ur.workspace_id = public.current_workspace_id())
      from public.deal_workflows w where w.id = p_workflow
    ), false)
  end
$fn$;
revoke all on function public.workflow_in_scope(uuid) from public, anon;
grant execute on function public.workflow_in_scope(uuid) to authenticated, service_role;

create or replace function public.publish_workflow_version(p_workflow_id uuid, p_note text default null) returns int
language plpgsql security definer set search_path = public, pg_temp as $fn$
declare w public.deal_workflows; v int;
begin
  if not public.can_write_workflows() then raise exception 'not allowed to publish workflows' using errcode = '42501'; end if;
  if not public.workflow_in_scope(p_workflow_id) then raise exception 'workflow not found' using errcode = 'P0002'; end if;
  select * into w from public.deal_workflows where id = p_workflow_id for update;
  if not found then raise exception 'workflow not found' using errcode = 'P0002'; end if;
  select coalesce(max(version), 0) + 1 into v from public.workflow_versions where workflow_id = p_workflow_id;
  update public.workflow_versions set status = 'archived' where workflow_id = p_workflow_id and status = 'published';
  insert into public.workflow_versions(workflow_id, version, status, snapshot, note, created_by)
  values (p_workflow_id, v, 'published',
          jsonb_build_object('name', w.name, 'description', w.description, 'stages', w.stages, 'triggers', w.triggers,
                             'settings', coalesce(w.settings, '{}'::jsonb), 'category', w.category),
          p_note, auth.uid());
  update public.deal_workflows set published_version = v, updated_at = now() where id = p_workflow_id;
  return v;
end
$fn$;

create or replace function public.restore_workflow_version(p_workflow_id uuid, p_version int) returns void
language plpgsql security definer set search_path = public, pg_temp as $fn$
declare s jsonb;
begin
  if not public.can_write_workflows() then raise exception 'not allowed to restore workflows' using errcode = '42501'; end if;
  if not public.workflow_in_scope(p_workflow_id) then raise exception 'workflow not found' using errcode = 'P0002'; end if;
  select snapshot into s from public.workflow_versions where workflow_id = p_workflow_id and version = p_version;
  if not found then raise exception 'workflow version not found' using errcode = 'P0002'; end if;
  update public.deal_workflows set
    name = coalesce(s->>'name', name),
    description = s->>'description',
    stages = coalesce(s->'stages', '[]'::jsonb),
    triggers = coalesce(s->'triggers', '[]'::jsonb),
    settings = coalesce(s->'settings', '{}'::jsonb),
    category = s->>'category',
    updated_at = now()
  where id = p_workflow_id;
end
$fn$;

create or replace function public.rotate_workflow_webhook_token(p_workflow_id uuid, p_enable boolean default true) returns text
language plpgsql security definer set search_path = public, pg_temp as $fn$
declare tok text;
begin
  if not public.can_write_workflows() then raise exception 'not allowed to change workflow webhooks' using errcode = '42501'; end if;
  if not public.workflow_in_scope(p_workflow_id) or not exists (select 1 from public.deal_workflows where id = p_workflow_id) then
    raise exception 'workflow not found' using errcode = 'P0002';
  end if;
  if not coalesce(p_enable, true) then
    update public.workflow_webhooks set enabled = false, rotated_at = now(), rotated_by = auth.uid() where workflow_id = p_workflow_id;
    update public.deal_workflows set webhook_enabled = false, updated_at = now() where id = p_workflow_id;
    return null;
  end if;
  tok := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into public.workflow_webhooks (workflow_id, token, enabled, rotated_at, rotated_by)
    values (p_workflow_id, tok, true, now(), auth.uid())
    on conflict (workflow_id) do update set token = excluded.token, enabled = true, rotated_at = now(), rotated_by = auth.uid();
  update public.deal_workflows set webhook_enabled = true, updated_at = now() where id = p_workflow_id;
  return tok;
end
$fn$;

create or replace function public.get_workflow_webhook(p_workflow_id uuid) returns table(token text, enabled boolean)
language plpgsql security definer set search_path = public, pg_temp as $fn$
begin
  if not public.can_write_workflows() then raise exception 'not allowed to read workflow webhooks' using errcode = '42501'; end if;
  if not public.workflow_in_scope(p_workflow_id) then raise exception 'workflow not found' using errcode = 'P0002'; end if;
  return query select w.token, w.enabled from public.workflow_webhooks w where w.workflow_id = p_workflow_id;
end
$fn$;
revoke all on function public.publish_workflow_version(uuid, text), public.restore_workflow_version(uuid, int),
  public.rotate_workflow_webhook_token(uuid, boolean), public.get_workflow_webhook(uuid) from public, anon;
grant execute on function public.publish_workflow_version(uuid, text), public.restore_workflow_version(uuid, int),
  public.rotate_workflow_webhook_token(uuid, boolean), public.get_workflow_webhook(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- (2) storage: deal-attachments ("<dealId>/<file>") and contact-documents ("<contactId>/<file>"), the same
--     first-folder convention as deal-files. Open mode keeps today's behaviour (any signed-in user).
-- ---------------------------------------------------------------------------
create or replace function public.storage_contact_id(p_name text) returns uuid
language plpgsql immutable set search_path = public, pg_temp as $fn$
begin
  return split_part(p_name, '/', 1)::uuid;
exception when others then
  return null;
end
$fn$;
grant execute on function public.storage_contact_id(text) to anon, authenticated, service_role;

do $st$
begin
  if to_regclass('storage.objects') is null then
    raise notice 'review_fixes: storage.objects not found, skipping bucket policies';
    return;
  end if;
  begin
    drop policy if exists "Authenticated read deal-attachments" on storage.objects;
    create policy "Authenticated read deal-attachments" on storage.objects for select to authenticated
      using (bucket_id = 'deal-attachments' and (
        (select public.rls_mode()) = 'open'
        or public.can_view_deal(public.storage_deal_id(name))));
    drop policy if exists "Authenticated write deal-attachments" on storage.objects;
    create policy "Authenticated write deal-attachments" on storage.objects for insert to authenticated
      with check (bucket_id = 'deal-attachments' and (
        (select public.rls_mode()) = 'open'
        or (public.is_writer() and public.can_view_deal(public.storage_deal_id(name)))));
    drop policy if exists "Authenticated delete deal-attachments" on storage.objects;
    create policy "Authenticated delete deal-attachments" on storage.objects for delete to authenticated
      using (bucket_id = 'deal-attachments' and (
        (select public.rls_mode()) = 'open'
        or (public.is_writer() and public.can_edit_deal(public.storage_deal_id(name)))));

    drop policy if exists "Authenticated read contact-documents" on storage.objects;
    create policy "Authenticated read contact-documents" on storage.objects for select to authenticated
      using (bucket_id = 'contact-documents' and (
        (select public.rls_mode()) = 'open'
        or public.can_view_contact(public.storage_contact_id(name))));
    drop policy if exists "Authenticated write contact-documents" on storage.objects;
    create policy "Authenticated write contact-documents" on storage.objects for insert to authenticated
      with check (bucket_id = 'contact-documents' and (
        (select public.rls_mode()) = 'open'
        or (public.is_writer() and public.can_view_contact(public.storage_contact_id(name)))));
    drop policy if exists "Authenticated delete contact-documents" on storage.objects;
    create policy "Authenticated delete contact-documents" on storage.objects for delete to authenticated
      using (bucket_id = 'contact-documents' and (
        (select public.rls_mode()) = 'open'
        or (public.is_writer() and public.can_edit_contact(public.storage_contact_id(name)))));
  exception when insufficient_privilege then
    raise notice 'review_fixes: not owner of storage.objects, bucket policies left as they were';
  end;
end
$st$;

-- ---------------------------------------------------------------------------
-- (3) contact_embeddings: open-mode read policy also for signed-in users (guarded: needs pgvector)
-- ---------------------------------------------------------------------------
do $emb$
begin
  if to_regclass('public.contact_embeddings') is null then
    raise notice 'contact_embeddings absent (pgvector not installed): skipping';
    return;
  end if;
  drop policy if exists contact_embeddings_select_open on public.contact_embeddings;
  create policy contact_embeddings_select_open on public.contact_embeddings for select to anon, authenticated
    using ((select public.rls_mode()) = 'open'
           and exists (select 1 from public.contacts c where c.id = contact_id));
end
$emb$;

-- ---------------------------------------------------------------------------
-- (4) tasks / notes visibility
--     Helpers are SECURITY DEFINER and read note_targets / task_targets directly (RLS bypassed), so the notes/tasks
--     policies that call them never recurse into the targets policies (which in turn look at notes/tasks).
-- ---------------------------------------------------------------------------
create or replace function public.can_view_target(p_type text, p_id uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $fn$
  select case p_type
    when 'deal' then public.can_view_deal(p_id)
    when 'contact' then public.can_view_contact(p_id)
    when 'company' then coalesce((select public.ws_visible(c.workspace_id) from public.companies c where c.id = p_id), false)
    else false
  end
$fn$;

create or replace function public.note_visible_via_targets(p_note uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $fn$
  select exists (select 1 from public.note_targets nt where nt.note_id = p_note and public.can_view_target(nt.target_type, nt.target_id))
$fn$;

create or replace function public.task_visible_via_targets(p_task uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $fn$
  select exists (select 1 from public.task_targets tt where tt.task_id = p_task and public.can_view_target(tt.target_type, tt.target_id))
$fn$;
grant execute on function public.can_view_target(text, uuid), public.note_visible_via_targets(uuid),
  public.task_visible_via_targets(uuid) to anon, authenticated, service_role;

do $pol$
declare
  open_c constant text := '(select public.rls_mode()) = ''open''';
  uid_c  constant text := '(select public.rls_mode()) = ''workspace'' and (select auth.uid()) is not null';
begin
  -- notes: select also through any visible target
  drop policy if exists rls_select on public.notes;
  execute format($q$create policy rls_select on public.notes for select to anon, authenticated using (%s or (%s and (
      public.can_view_deal(deal_id) or public.can_view_contact(contact_id) or created_by = (select auth.uid())
      or public.note_visible_via_targets(id))))$q$, open_c, uid_c);

  -- tasks: select + update include the assignee, select also through any visible target
  drop policy if exists rls_select on public.tasks;
  execute format($q$create policy rls_select on public.tasks for select to anon, authenticated using (%s or (%s and (
      public.can_view_deal(deal_id) or user_id = (select auth.uid()) or assignee_id = (select auth.uid()) or public.is_admin()
      or public.task_visible_via_targets(id))))$q$, open_c, uid_c);

  drop policy if exists rls_update on public.tasks;
  execute format($q$create policy rls_update on public.tasks for update to authenticated
    using (%1$s or (%2$s and (public.is_writer() and (user_id = (select auth.uid()) or assignee_id = (select auth.uid())
                                                      or public.can_edit_deal(deal_id) or public.is_admin()))))
    with check (%1$s or (%2$s and public.is_writer()))$q$, open_c, uid_c);
end
$pol$;

-- ---------------------------------------------------------------------------
-- (5) merge_deals: repoint deal targets of note_targets / task_targets to the survivor and dedupe.
--     Patches the CURRENT definition (keeps signature, guards and the role_has_permission patch).
-- (6) purge_deals: a note/task still linked to a surviving deal keeps living (legacy deal_id moves to a surviving target).
-- ---------------------------------------------------------------------------
do $patch$
declare def text; patched text; blk text; anchor text;
begin
  select pg_get_functiondef('public.merge_deals(uuid, uuid[], jsonb)'::regprocedure) into def;
  if position('note_targets' in def) = 0 then
    anchor := '    -- favorites: unique per (user, entity); drop dupes of keep, then repoint';
    blk := $b$    -- note/task targets: repoint deal targets to the survivor; drop links the survivor already has and
    -- duplicates among the merged deals themselves (lowest id wins), then repoint the rest
    if to_regclass('public.note_targets') is not null then
      delete from public.note_targets t where t.target_type = 'deal' and t.target_id = any(merge_ids)
        and (exists (select 1 from public.note_targets x where x.note_id = t.note_id and x.target_type = 'deal' and x.target_id = keep)
             or exists (select 1 from public.note_targets x where x.note_id = t.note_id and x.target_type = 'deal' and x.target_id = any(merge_ids) and x.target_id < t.target_id));
      update public.note_targets set target_id = keep where target_type = 'deal' and target_id = any(merge_ids);
    end if;
    if to_regclass('public.task_targets') is not null then
      delete from public.task_targets t where t.target_type = 'deal' and t.target_id = any(merge_ids)
        and (exists (select 1 from public.task_targets x where x.task_id = t.task_id and x.target_type = 'deal' and x.target_id = keep)
             or exists (select 1 from public.task_targets x where x.task_id = t.task_id and x.target_type = 'deal' and x.target_id = any(merge_ids) and x.target_id < t.target_id));
      update public.task_targets set target_id = keep where target_type = 'deal' and target_id = any(merge_ids);
    end if;

$b$;
    patched := replace(def, anchor, blk || anchor);
    if patched = def then raise exception 'review_fixes: merge_deals anchor not found'; end if;
    execute patched;
  end if;

  select pg_get_functiondef('public.purge_deals(uuid[])'::regprocedure) into def;
  if position('note_targets' in def) = 0 then
    anchor := '  delete from public.tasks where deal_id = any(v_ids);';
    blk := $b$  -- items still linked to a surviving deal move their legacy deal_id there and lose only the purged links;
  -- only items without any surviving deal target are deleted (notes via the deal_id cascade, tasks below)
  if to_regclass('public.note_targets') is not null then
    update public.notes n set deal_id = s.sid
      from (select distinct on (nt.note_id) nt.note_id, nt.target_id as sid
              from public.note_targets nt join public.deals d on d.id = nt.target_id
             where nt.target_type = 'deal' and nt.target_id <> all(v_ids)
             order by nt.note_id, nt.target_id) s
     where n.id = s.note_id and n.deal_id = any(v_ids);
    delete from public.note_targets where target_type = 'deal' and target_id = any(v_ids);
  end if;
  if to_regclass('public.task_targets') is not null then
    update public.tasks k set deal_id = s.sid
      from (select distinct on (tt.task_id) tt.task_id, tt.target_id as sid
              from public.task_targets tt join public.deals d on d.id = tt.target_id
             where tt.target_type = 'deal' and tt.target_id <> all(v_ids)
             order by tt.task_id, tt.target_id) s
     where k.id = s.task_id and k.deal_id = any(v_ids);
    delete from public.task_targets where target_type = 'deal' and target_id = any(v_ids);
  end if;
$b$;
    patched := replace(def, anchor, blk || anchor);
    if patched = def then raise exception 'review_fixes: purge_deals anchor not found'; end if;
    execute patched;
  end if;
end
$patch$;

-- ---------------------------------------------------------------------------
-- (7) custom field keys are unique per workspace (shared / null-workspace definitions collide only with each other)
-- ---------------------------------------------------------------------------
do $u$
declare r record;
begin
  -- drop the global unique constraint(s) on (key) / (key, entity_type), whatever they are called
  for r in
    select c.conname from pg_constraint c
    where c.conrelid = 'public.deal_field_definitions'::regclass and c.contype = 'u'
      and (select array_agg(a.attname::text order by a.attname) from pg_attribute a
           where a.attrelid = c.conrelid and a.attnum = any(c.conkey)) in (array['key'], array['entity_type', 'key'])
  loop
    execute format('alter table public.deal_field_definitions drop constraint %I', r.conname);
  end loop;
  -- ... and a stray unique index that is not backed by a constraint
  for r in
    select i.indexrelid::regclass::text as idx
    from pg_index i
    where i.indrelid = 'public.deal_field_definitions'::regclass and i.indisunique and not i.indisprimary
      and i.indexprs is null and i.indpred is null
      and not exists (select 1 from pg_constraint c where c.conindid = i.indexrelid)
      and (select array_agg(a.attname::text order by a.attname) from pg_attribute a
           where a.attrelid = i.indrelid and a.attnum = any(i.indkey::int2[])) in (array['key'], array['entity_type', 'key'])
  loop
    execute format('drop index %s', r.idx);
  end loop;
end
$u$;
create unique index if not exists uq_deal_field_definitions_ws_key_entity
  on public.deal_field_definitions ((coalesce(workspace_id, '00000000-0000-0000-0000-000000000000'::uuid)), key, entity_type);

-- ---------------------------------------------------------------------------
-- (8) company_rollups joins pipeline_stages by key only: deals has no pipeline_id (stage is a bare key), so a
--     per-pipeline join is impossible; the lookup already bool_or()s every stage row sharing the key. Only add indexes.
--     (contacts(company_id) already exists as idx_contacts_company_id.)
-- ---------------------------------------------------------------------------
create index if not exists idx_deals_company_deleted on public.deals (company_id, deleted_at);
create index if not exists idx_contacts_company_id on public.contacts (company_id);

-- ---------------------------------------------------------------------------
-- (10) api_keys: a NEW key must carry a workspace. Insert-only trigger (a CHECK, even NOT VALID, would also block
--      updates such as revoking a legacy key that has no workspace).
-- ---------------------------------------------------------------------------
create or replace function public.api_keys_require_workspace() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $fn$
begin
  if new.workspace_id is null and not (
       public.rls_mode() = 'open'
       and exists (select 1 from public.app_settings s
                   where s.setting_key = 'rls_mode' and s.user_id is null and (s.setting_value #>> '{}') = 'open')
     ) then
    raise exception 'api key requires a workspace_id' using errcode = '23514';
  end if;
  return new;
end
$fn$;
drop trigger if exists api_keys_require_workspace on public.api_keys;
create trigger api_keys_require_workspace before insert on public.api_keys
  for each row execute function public.api_keys_require_workspace();
-- (single-tenant exception: a workspace-less key is accepted only in EXPLICIT open mode, i.e. an app_settings
--  rls_mode row that is exactly 'open'; workspace mode or a missing row always requires a workspace_id)

-- ---------------------------------------------------------------------------
-- (11) clone_deal(p_include_related): also copy notes/tasks linked to the source only through note_targets /
--      task_targets (secondary links). The copies already get target rows pointing at the NEW deal.
-- ---------------------------------------------------------------------------
do $clone$
declare def text; patched text;
begin
  select pg_get_functiondef('public.clone_deal(uuid, boolean)'::regprocedure) into def;
  if position('note_targets x' in def) = 0 then
    patched := replace(def, 'select * from public.notes where deal_id = p_id and deleted_at is null loop',
      'select n.* from public.notes n where n.deleted_at is null and (n.deal_id = p_id or exists (select 1 from public.note_targets x where x.note_id = n.id and x.target_type = ''deal'' and x.target_id = p_id)) loop');
    patched := replace(patched, 'select * from public.tasks where deal_id = p_id loop',
      'select k.* from public.tasks k where k.deal_id = p_id or exists (select 1 from public.task_targets x where x.task_id = k.id and x.target_type = ''deal'' and x.target_id = p_id) loop');
    if position('note_targets x' in patched) = 0 or position('task_targets x' in patched) = 0 then
      raise exception 'review_fixes: clone_deal loops not found';
    end if;
    execute patched;
  end if;
end
$clone$;

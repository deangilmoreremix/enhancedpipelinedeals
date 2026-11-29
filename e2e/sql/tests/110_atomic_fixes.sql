\set QUIET on
-- Atomic fixes (20260811000010): find_duplicate_deals title-only match, dashboard delete cascade,
-- merge_companies (atomic), reorder_tasks (atomic); open + workspace rls modes.
begin;
\set a1 '00000000-0000-0000-0000-000000110b01'
\set m1 '00000000-0000-0000-0000-000000110b03'
\set m2 '00000000-0000-0000-0000-000000110b04'
\set v1 '00000000-0000-0000-0000-000000110b05'
insert into auth.users(id, email) select u, u::text || '@t.io' from unnest(array[:'a1',:'m1',:'m2',:'v1']::uuid[]) u;
select public.default_workspace_id() as ws1 \gset
insert into public.user_roles(user_id, role_id, workspace_id)
select v.uid::uuid, r.id, :'ws1' from (values (:'a1','admin'),(:'m1','member'),(:'m2','member'),(:'v1','viewer')) v(uid, rn)
join public.roles r on lower(r.name) = v.rn and r.workspace_id = :'ws1' on conflict do nothing;

-- ---- (1) find_duplicate_deals ----------------------------------------------------------------------------
insert into public.contacts(id, name, email) values ('00000000-0000-0000-0000-000000110c01', 'Dup Contact', 'dup@x.io');
insert into public.deals(id, title, stage, value, company, contact_id, position) values
 ('00000000-0000-0000-0000-000000110d01', 'Big Renewal', 'qualification', 10, 'Acme Inc', null, 1),
 ('00000000-0000-0000-0000-000000110d02', 'big   renewal ', 'proposal', 20, 'Other Co', null, 2),
 ('00000000-0000-0000-0000-000000110d03', 'Big Renewal', 'proposal', 30, null, null, 3),
 ('00000000-0000-0000-0000-000000110d04', 'Big Renewal', 'proposal', 40, 'Acme Inc', null, 4),
 ('00000000-0000-0000-0000-000000110d05', 'Platform Upgrade Q3', 'qualification', 50, 'Zed', '00000000-0000-0000-0000-000000110c01', 5),
 ('00000000-0000-0000-0000-000000110d06', 'Unrelated', 'qualification', 5, 'Acme Inc', null, 6);
update public.deals set deleted_at = now() where id = '00000000-0000-0000-0000-000000110d04';

select e2e.eq('dupes: title only (company blank) finds every live same-title deal', (select count(*) from public.find_duplicate_deals('BIG renewal', '')), 3::bigint);
select e2e.eq('dupes: title only (company null) works too', (select count(*) from public.find_duplicate_deals('Big Renewal', null)), 3::bigint);
select e2e.eq('dupes: title-only reason for a deal with another company', (select reason from public.find_duplicate_deals('Big Renewal', '') where id = '00000000-0000-0000-0000-000000110d02'), 'same_title');
select e2e.eq('dupes: title-only reason for the same-company deal', (select reason from public.find_duplicate_deals('Big Renewal', '') where id = '00000000-0000-0000-0000-000000110d01'), 'same_title');
select e2e.eq('dupes: blank company vs company-less deal keeps same_title_company', (select reason from public.find_duplicate_deals('Big Renewal', '') where id = '00000000-0000-0000-0000-000000110d03'), 'same_title_company');
select e2e.eq('dupes: first row is the strongest match', (select id from public.find_duplicate_deals('Big Renewal', '') limit 1), '00000000-0000-0000-0000-000000110d03'::uuid);
select e2e.eq('dupes: company match (same title + company) only that deal', (select array_agg(id) from public.find_duplicate_deals('Big Renewal', ' acme  INC')), array['00000000-0000-0000-0000-000000110d01']::uuid[]);
select e2e.eq('dupes: company match reason', (select reason from public.find_duplicate_deals('Big Renewal', 'Acme Inc')), 'same_title_company');
select e2e.eq('dupes: other company never matches by title alone', (select count(*) from public.find_duplicate_deals('Big Renewal', 'Nobody Ltd')), 0::bigint);
select e2e.eq('dupes: contact match (similar title)', (select array_agg(id) from public.find_duplicate_deals('Platform Upgrade', 'Nobody', '00000000-0000-0000-0000-000000110c01')), array['00000000-0000-0000-0000-000000110d05']::uuid[]);
select e2e.eq('dupes: contact match reason', (select reason from public.find_duplicate_deals('Platform Upgrade Q3', 'Nobody', '00000000-0000-0000-0000-000000110c01')), 'same_contact_similar_title');
select e2e.eq('dupes: excludes soft-deleted', (select count(*) from public.find_duplicate_deals('Big Renewal', 'Acme Inc') where id = '00000000-0000-0000-0000-000000110d04'), 0::bigint);
select e2e.eq('dupes: p_exclude', (select count(*) from public.find_duplicate_deals('Big Renewal', '', null, '00000000-0000-0000-0000-000000110d03')), 2::bigint);
select e2e.eq('dupes: empty title -> nothing', (select count(*) from public.find_duplicate_deals('   ', '')), 0::bigint);
select e2e.eq('dupes: unrelated title -> nothing', (select count(*) from public.find_duplicate_deals('Something else entirely', '')), 0::bigint);
select e2e.ok('dupes: signature unchanged (4 args, callable positionally)', (select count(*) = 1 from public.find_duplicate_deals('Big Renewal', 'Acme Inc', null::uuid, null::uuid)));

-- ---- (2) dashboards: deleting the dashboard cascades to its widgets --------------------------------------
insert into public.dashboards(id, name) values ('00000000-0000-0000-0000-000000110e01', 'D1'), ('00000000-0000-0000-0000-000000110e02', 'D2');
insert into public.dashboard_widgets(id, dashboard_id, title) values
 ('00000000-0000-0000-0000-000000110e11', '00000000-0000-0000-0000-000000110e01', 'W1'),
 ('00000000-0000-0000-0000-000000110e12', '00000000-0000-0000-0000-000000110e01', 'W2'),
 ('00000000-0000-0000-0000-000000110e13', '00000000-0000-0000-0000-000000110e02', 'W3');
select e2e.ok('dashboards: widgets FK targets dashboards ON DELETE CASCADE', exists (
  select 1 from pg_constraint where conrelid = 'public.dashboard_widgets'::regclass and contype = 'f' and confrelid = 'public.dashboards'::regclass and confdeltype = 'c'));
select e2e.ok('dashboards: only one FK on dashboard_id', (select count(*) = 1 from pg_constraint where conrelid = 'public.dashboard_widgets'::regclass and contype = 'f' and conname like '%dashboard_id%'));
select e2e.raises('dashboards: widget of unknown dashboard rejected', $$insert into public.dashboard_widgets(dashboard_id, title) values (gen_random_uuid(), 'x')$$, '23503');
select e2e.as_user('authenticated', :'m1') \g /dev/null
select e2e.eq('dashboards: single delete as authenticated', e2e.dml($$delete from public.dashboards where id = '00000000-0000-0000-0000-000000110e01'$$), 1::bigint);
reset role;
select e2e.eq('dashboards: its widgets are gone', (select count(*) from public.dashboard_widgets where dashboard_id = '00000000-0000-0000-0000-000000110e01'), 0::bigint);
select e2e.eq('dashboards: other dashboard widgets untouched', (select count(*) from public.dashboard_widgets where dashboard_id = '00000000-0000-0000-0000-000000110e02'), 1::bigint);

-- ---- (3) merge_companies ---------------------------------------------------------------------------------
insert into public.companies(id, name, domain, industry, phone, website, custom_fields, workspace_id, owner_id, created_by) values
 ('00000000-0000-0000-0000-000000110f01', 'Keep Co', null, 'SaaS', '', null, '{"tier":"A","a":1}', :'ws1', :'m1', :'m1'),
 ('00000000-0000-0000-0000-000000110f02', 'Keep Co Inc', 'keep.com', 'Other', '555', 'keep.com', '{"tier":"B","b":2}', :'ws1', :'m1', :'m1'),
 ('00000000-0000-0000-0000-000000110f03', 'Keep Co LLC', 'keep.io', null, '666', null, '{"b":3,"c":4}', :'ws1', :'m1', :'m1'),
 ('00000000-0000-0000-0000-000000110f04', 'Foreign Co', null, null, null, null, '{}', :'ws1', :'m2', :'m2');
insert into public.contacts(id, name, email, company_id, company) values
 ('00000000-0000-0000-0000-000000110f11', 'K1', 'k1@x.io', '00000000-0000-0000-0000-000000110f02', 'Keep Co Inc'),
 ('00000000-0000-0000-0000-000000110f12', 'K2', 'k2@x.io', null, ' keep   co llc '),
 ('00000000-0000-0000-0000-000000110f13', 'K3', 'k3@x.io', '00000000-0000-0000-0000-000000110f01', 'Keep Co'),
 ('00000000-0000-0000-0000-000000110f14', 'K4', 'k4@x.io', null, 'Unrelated');
insert into public.deals(id, title, stage, value, company, company_id, workspace_id, owner_id, created_by, position) values
 ('00000000-0000-0000-0000-000000110f21', 'KD1', 'qualification', 1, 'Keep Co Inc', '00000000-0000-0000-0000-000000110f02', :'ws1', :'m1', :'m1', 21),
 ('00000000-0000-0000-0000-000000110f22', 'KD2', 'qualification', 1, 'KEEP CO LLC', null, :'ws1', :'m1', :'m1', 22),
 ('00000000-0000-0000-0000-000000110f23', 'KD3', 'qualification', 1, 'Elsewhere', null, :'ws1', :'m1', :'m1', 23);
insert into public.notes(id, title) values ('00000000-0000-0000-0000-000000110f31', 'n1'), ('00000000-0000-0000-0000-000000110f32', 'n2');
insert into public.note_targets(note_id, target_type, target_id) values
 ('00000000-0000-0000-0000-000000110f31', 'company', '00000000-0000-0000-0000-000000110f02'),
 ('00000000-0000-0000-0000-000000110f32', 'company', '00000000-0000-0000-0000-000000110f02'),
 ('00000000-0000-0000-0000-000000110f32', 'company', '00000000-0000-0000-0000-000000110f01');

-- rollback on an invalid id: whole call raises, nothing changed
select e2e.raises('merge_companies: unknown merge id raises P0002', $$select public.merge_companies('00000000-0000-0000-0000-000000110f01', array['00000000-0000-0000-0000-000000110f02', gen_random_uuid()]::uuid[])$$, 'P0002');
select e2e.raises('merge_companies: unknown keep raises P0002', $$select public.merge_companies(gen_random_uuid(), array['00000000-0000-0000-0000-000000110f02']::uuid[])$$, 'P0002');
select e2e.ok('merge_companies: invalid id changed nothing', (select count(*) = 0 from public.companies where id in ('00000000-0000-0000-0000-000000110f02','00000000-0000-0000-0000-000000110f03') and deleted_at is not null)
  and (select company_id = '00000000-0000-0000-0000-000000110f02' from public.deals where id = '00000000-0000-0000-0000-000000110f21')
  and (select company_id is null from public.deals where id = '00000000-0000-0000-0000-000000110f22')
  and (select industry = 'SaaS' and custom_fields = '{"tier":"A","a":1}'::jsonb from public.companies where id = '00000000-0000-0000-0000-000000110f01'));
select e2e.eq('merge_companies: no merge ids is a no-op', public.merge_companies('00000000-0000-0000-0000-000000110f01', null), '{"merged":0,"deals":0,"contacts":0}'::jsonb);
select e2e.eq('merge_companies: keep-only ids is a no-op', public.merge_companies('00000000-0000-0000-0000-000000110f01', array['00000000-0000-0000-0000-000000110f01']::uuid[])->>'merged', '0');

-- permission: open mode
select e2e.as_user('anon') \g /dev/null
select e2e.raises('open/anon: merge_companies denied', $$select public.merge_companies('00000000-0000-0000-0000-000000110f01', array['00000000-0000-0000-0000-000000110f02']::uuid[])$$, '42501');
reset role;
select e2e.ok('open/anon denial changed nothing', (select count(*) = 0 from public.companies where id = '00000000-0000-0000-0000-000000110f02' and deleted_at is not null));

-- success (open mode, member)
select e2e.as_user('authenticated', :'m1') \g /dev/null
select public.merge_companies('00000000-0000-0000-0000-000000110f01', array['00000000-0000-0000-0000-000000110f02', '00000000-0000-0000-0000-000000110f03', '00000000-0000-0000-0000-000000110f02', '00000000-0000-0000-0000-000000110f01']::uuid[]) as res \gset
reset role;
select e2e.eq('merge_companies: result counts', :'res'::jsonb, '{"merged":2,"deals":2,"contacts":2}'::jsonb);
select e2e.ok('merge_companies: merged companies soft-deleted', (select count(*) = 2 from public.companies where id in ('00000000-0000-0000-0000-000000110f02','00000000-0000-0000-0000-000000110f03') and deleted_at is not null));
select e2e.ok('merge_companies: survivor live', (select deleted_at is null from public.companies where id = '00000000-0000-0000-0000-000000110f01'));
select e2e.ok('merge_companies: deals repointed by id and by name (id + text)', (select count(*) = 2 from public.deals where id in ('00000000-0000-0000-0000-000000110f21','00000000-0000-0000-0000-000000110f22') and company_id = '00000000-0000-0000-0000-000000110f01' and company = 'Keep Co'));
select e2e.ok('merge_companies: unrelated deal untouched', (select company_id is null and company = 'Elsewhere' from public.deals where id = '00000000-0000-0000-0000-000000110f23'));
select e2e.ok('merge_companies: contacts repointed by id and by name', (select count(*) = 3 from public.contacts where id in ('00000000-0000-0000-0000-000000110f11','00000000-0000-0000-0000-000000110f12','00000000-0000-0000-0000-000000110f13') and company_id = '00000000-0000-0000-0000-000000110f01' and company = 'Keep Co'));
select e2e.ok('merge_companies: unrelated contact untouched', (select company_id is null and company = 'Unrelated' from public.contacts where id = '00000000-0000-0000-0000-000000110f14'));
select e2e.ok('merge_companies: empty fields filled (first merged wins), set fields kept, name kept', (select industry = 'SaaS' and phone = '555' and website = 'keep.com' and domain = 'keep.com' and name = 'Keep Co' from public.companies where id = '00000000-0000-0000-0000-000000110f01'));
select e2e.eq('merge_companies: custom_fields merged, survivor wins, first merged beats later', (select custom_fields from public.companies where id = '00000000-0000-0000-0000-000000110f01'), '{"tier":"A","a":1,"b":2,"c":4}'::jsonb);
select e2e.eq('merge_companies: company note targets repointed without duplicates', (select count(*) from public.note_targets where target_type = 'company' and target_id = '00000000-0000-0000-0000-000000110f01'), 2::bigint);
select e2e.eq('merge_companies: no target left on merged company', (select count(*) from public.note_targets where target_type = 'company' and target_id = '00000000-0000-0000-0000-000000110f02'), 0::bigint);
select e2e.raises('merge_companies: already merged id now raises P0002', $$select public.merge_companies('00000000-0000-0000-0000-000000110f01', array['00000000-0000-0000-0000-000000110f02']::uuid[])$$, 'P0002');

-- service_role works in open mode
select e2e.as_user('service_role') \g /dev/null
select e2e.eq('open/service_role: merge_companies', public.merge_companies('00000000-0000-0000-0000-000000110f01', array['00000000-0000-0000-0000-000000110f04']::uuid[])->>'merged', '1');
reset role;

-- ---- (4) reorder_tasks -----------------------------------------------------------------------------------
insert into public.tasks(id, title, status, board_position, user_id) values
 ('00000000-0000-0000-0000-000000110a01', 'T1', 'todo', 0, :'m1'),
 ('00000000-0000-0000-0000-000000110a02', 'T2', 'todo', 0, :'m1'),
 ('00000000-0000-0000-0000-000000110a03', 'T3', 'in_progress', 7, :'m1'),
 ('00000000-0000-0000-0000-000000110a04', 'T4', 'done', 3, :'m2');
select e2e.as_user('authenticated', :'m1') \g /dev/null
select e2e.eq('reorder_tasks: returns row count', public.reorder_tasks('todo', array['00000000-0000-0000-0000-000000110a02','00000000-0000-0000-0000-000000110a01']::uuid[]), 2);
select e2e.eq('reorder_tasks: cross-column drop sets status and 1..n positions in order', public.reorder_tasks('todo', array['00000000-0000-0000-0000-000000110a02','00000000-0000-0000-0000-000000110a03','00000000-0000-0000-0000-000000110a01','00000000-0000-0000-0000-000000110a03']::uuid[]), 3);
reset role;
select e2e.ok('reorder_tasks: order + status applied', (select string_agg(left(title, 2) || ':' || status || ':' || board_position::text, ',' order by board_position) from public.tasks where id in ('00000000-0000-0000-0000-000000110a01','00000000-0000-0000-0000-000000110a02','00000000-0000-0000-0000-000000110a03')) = 'T2:todo:1,T3:todo:2,T1:todo:3');
select e2e.as_user('authenticated', :'m1') \g /dev/null
select e2e.eq('reorder_tasks: empty/null ids -> 0', public.reorder_tasks('done', null), 0);
select e2e.raises('reorder_tasks: invalid status', $$select public.reorder_tasks('bogus', array['00000000-0000-0000-0000-000000110a01']::uuid[])$$, '22023');
select e2e.raises('reorder_tasks: unknown id raises, nothing changes', $$select public.reorder_tasks('done', array['00000000-0000-0000-0000-000000110a01', gen_random_uuid()]::uuid[])$$, '42501');
reset role;
select e2e.ok('reorder_tasks: failed call changed nothing', (select status = 'todo' and board_position = 3 from public.tasks where id = '00000000-0000-0000-0000-000000110a01'));
select e2e.as_user('anon') \g /dev/null
select e2e.raises('open/anon: reorder_tasks denied', $$select public.reorder_tasks('todo', array['00000000-0000-0000-0000-000000110a01']::uuid[])$$, '42501');
reset role;

-- ---- workspace mode --------------------------------------------------------------------------------------
update public.app_settings set setting_value = '"workspace"'::jsonb where setting_key = 'rls_mode' and user_id is null;
insert into public.companies(id, name, workspace_id, owner_id, created_by) values
 ('00000000-0000-0000-0000-000000110f51', 'WS Keep', :'ws1', :'m1', :'m1'),
 ('00000000-0000-0000-0000-000000110f52', 'WS Mine', :'ws1', :'m1', :'m1'),
 ('00000000-0000-0000-0000-000000110f53', 'WS Theirs', :'ws1', :'m2', :'m2');
insert into public.deals(id, title, stage, value, company, company_id, workspace_id, owner_id, created_by, position) values
 ('00000000-0000-0000-0000-000000110f61', 'WD1', 'qualification', 1, 'WS Mine', '00000000-0000-0000-0000-000000110f52', :'ws1', :'m1', :'m1', 61);
select e2e.as_user('anon') \g /dev/null
select e2e.raises('ws/anon: merge_companies denied', $$select public.merge_companies('00000000-0000-0000-0000-000000110f51', array['00000000-0000-0000-0000-000000110f52']::uuid[])$$, '42501');
reset role;
select e2e.as_user('authenticated', :'v1') \g /dev/null
select e2e.raises('ws/viewer: merge_companies denied', $$select public.merge_companies('00000000-0000-0000-0000-000000110f51', array['00000000-0000-0000-0000-000000110f52']::uuid[])$$, '42501');
reset role;
select e2e.as_user('authenticated', :'m1') \g /dev/null
select e2e.raises('ws/member: cannot merge a company they cannot edit (whole call fails)', $$select public.merge_companies('00000000-0000-0000-0000-000000110f51', array['00000000-0000-0000-0000-000000110f52','00000000-0000-0000-0000-000000110f53']::uuid[])$$, '42501');
select e2e.raises('ws/member: cannot keep a company they cannot edit', $$select public.merge_companies('00000000-0000-0000-0000-000000110f53', array['00000000-0000-0000-0000-000000110f52']::uuid[])$$, '42501');
reset role;
select e2e.ok('ws/denials changed nothing', (select count(*) = 0 from public.companies where id in ('00000000-0000-0000-0000-000000110f52','00000000-0000-0000-0000-000000110f53') and deleted_at is not null)
  and (select company_id = '00000000-0000-0000-0000-000000110f52' from public.deals where id = '00000000-0000-0000-0000-000000110f61'));
select e2e.as_user('authenticated', :'m1') \g /dev/null
select e2e.eq('ws/member: merges own companies', public.merge_companies('00000000-0000-0000-0000-000000110f51', array['00000000-0000-0000-0000-000000110f52']::uuid[]), '{"merged":1,"deals":1,"contacts":0}'::jsonb);
reset role;
select e2e.ok('ws/member merge applied', (select company_id = '00000000-0000-0000-0000-000000110f51' and company = 'WS Keep' from public.deals where id = '00000000-0000-0000-0000-000000110f61'));
select e2e.as_user('authenticated', :'a1') \g /dev/null
select e2e.eq('ws/admin: merges any workspace company', public.merge_companies('00000000-0000-0000-0000-000000110f51', array['00000000-0000-0000-0000-000000110f53']::uuid[])->>'merged', '1');
reset role;

-- reorder_tasks respects RLS in workspace mode (own tasks only; a foreign task fails the whole call)
select e2e.as_user('authenticated', :'m1') \g /dev/null
select e2e.raises('ws/member: reorder with a foreign task raises (nothing changes)', $$select public.reorder_tasks('in_progress', array['00000000-0000-0000-0000-000000110a01','00000000-0000-0000-0000-000000110a04']::uuid[])$$, '42501');
reset role;
select e2e.ok('ws/foreign-task denial changed nothing', (select status = 'todo' and board_position = 3 from public.tasks where id = '00000000-0000-0000-0000-000000110a01') and (select status = 'done' and board_position = 3 from public.tasks where id = '00000000-0000-0000-0000-000000110a04'));
select e2e.as_user('authenticated', :'m1') \g /dev/null
select e2e.eq('ws/member: reorders own tasks', public.reorder_tasks('done', array['00000000-0000-0000-0000-000000110a01','00000000-0000-0000-0000-000000110a02']::uuid[]), 2);
reset role;
select e2e.as_user('authenticated', :'v1') \g /dev/null
select e2e.raises('ws/viewer: reorder_tasks denied', $$select public.reorder_tasks('todo', array['00000000-0000-0000-0000-000000110a01']::uuid[])$$, '42501');
reset role;
select e2e.as_user('authenticated', :'a1') \g /dev/null
select e2e.eq('ws/admin: reorders any task', public.reorder_tasks('todo', array['00000000-0000-0000-0000-000000110a04']::uuid[]), 1);
reset role;
update public.app_settings set setting_value = '"open"'::jsonb where setting_key = 'rls_mode' and user_id is null;
rollback;

-- merge_companies: a note/task linked to TWO merged companies must not collide on the survivor's primary key
do $$
declare ka uuid := gen_random_uuid(); la uuid := gen_random_uuid(); lb uuid := gen_random_uuid(); n uuid := gen_random_uuid(); tk uuid := gen_random_uuid(); res jsonb;
begin
  insert into public.companies(id, name) values (ka, 'ZZ Keep Co'), (la, 'ZZ Lose A'), (lb, 'ZZ Lose B');
  if to_regclass('public.notes') is not null and to_regclass('public.note_targets') is not null then
    insert into public.notes(id, title) values (n, 'dup link note') on conflict do nothing;
    insert into public.note_targets(note_id, target_type, target_id) values (n, 'company', la), (n, 'company', lb);
  end if;
  if to_regclass('public.tasks') is not null and to_regclass('public.task_targets') is not null then
    insert into public.tasks(id, title) values (tk, 'dup link task') on conflict do nothing;
    insert into public.task_targets(task_id, target_type, target_id) values (tk, 'company', la), (tk, 'company', lb);
  end if;
  res := public.merge_companies(ka, array[la, lb]);
  if (res->>'merged')::int <> 2 then raise exception 'merge did not merge 2 companies: %', res; end if;
  if to_regclass('public.note_targets') is not null and (select count(*) from public.note_targets where note_id = n and target_type = 'company' and target_id = ka) <> 1 then
    raise exception 'note link not deduplicated onto the survivor';
  end if;
  if to_regclass('public.task_targets') is not null and (select count(*) from public.task_targets where task_id = tk and target_type = 'company' and target_id = ka) <> 1 then
    raise exception 'task link not deduplicated onto the survivor';
  end if;
  delete from public.note_targets where note_id = n; delete from public.task_targets where task_id = tk;
  delete from public.notes where id = n; delete from public.tasks where id = tk;
  delete from public.companies where id in (ka, la, lb);
end $$;

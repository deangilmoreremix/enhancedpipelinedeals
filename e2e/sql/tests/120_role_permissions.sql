\set QUIET on
-- Database-enforced role permissions (20260811000011): role_has_permission(), restrictive perm_* policies on deals / contacts /
-- companies / tasks / notes / pipeline_stages / deal_workflows, can_write_workflows(), merge/purge RPC guards.
-- Open mode is unchanged; workspace mode applies roles.permissions as an extra AND on top of the existing rules.
\getenv migdir E2E_MIGDIR
begin;
\set a1 '00000000-0000-0000-0000-000000120a01'
\set mg '00000000-0000-0000-0000-000000120a02'
\set m1 '00000000-0000-0000-0000-000000120a03'
\set m2 '00000000-0000-0000-0000-000000120a04'
\set v1 '00000000-0000-0000-0000-000000120a05'
\set c1 '00000000-0000-0000-0000-000000120a06'
\set n1 '00000000-0000-0000-0000-000000120a07'

insert into auth.users(id, email) select u, u::text || '@t.io' from unnest(array[:'a1',:'mg',:'m1',:'m2',:'v1',:'c1',:'n1']::uuid[]) u;
select public.default_workspace_id() as ws1 \gset
-- (the backfill ran at migration time, so these users have no membership yet)
insert into public.roles(name, workspace_id, is_system_role, permissions) values ('sales', :'ws1', false, '[]'::jsonb);
insert into public.user_roles(user_id, role_id, workspace_id)
select v.uid::uuid, r.id, :'ws1' from (values (:'a1','admin'),(:'mg','manager'),(:'m1','member'),(:'m2','member'),(:'v1','viewer'),(:'c1','sales')) v(uid, rn)
join public.roles r on lower(r.name) = v.rn and r.workspace_id = :'ws1' on conflict do nothing;
-- n1 has no role row at all

insert into public.deals(id, title, stage, value, workspace_id, owner_id, created_by) values
 ('00000000-0000-0000-0000-000000120d01', 'P-m1-a', 'qualification', 10, :'ws1', :'m1', :'m1'),
 ('00000000-0000-0000-0000-000000120d02', 'P-m1-b', 'qualification', 10, :'ws1', :'m1', :'m1'),
 ('00000000-0000-0000-0000-000000120d03', 'P-m1-c', 'qualification', 10, :'ws1', :'m1', :'m1'),
 ('00000000-0000-0000-0000-000000120d04', 'P-m1-d', 'qualification', 10, :'ws1', :'m1', :'m1'),
 ('00000000-0000-0000-0000-000000120d05', 'P-m1-trashed', 'qualification', 10, :'ws1', :'m1', :'m1'),
 ('00000000-0000-0000-0000-000000120d06', 'P-m1-trashed2', 'qualification', 10, :'ws1', :'m1', :'m1'),
 ('00000000-0000-0000-0000-000000120d07', 'P-mg', 'qualification', 10, :'ws1', :'mg', :'mg');
update public.deals set deleted_at = now() where id in ('00000000-0000-0000-0000-000000120d05', '00000000-0000-0000-0000-000000120d06');
insert into public.contacts(id, name, workspace_id, owner_id, created_by) values
 ('00000000-0000-0000-0000-000000120c01', 'PC-m1-a', :'ws1', :'m1', :'m1'),
 ('00000000-0000-0000-0000-000000120c02', 'PC-m1-b', :'ws1', :'m1', :'m1');
insert into public.companies(id, name, workspace_id, owner_id, created_by) values
 ('00000000-0000-0000-0000-000000120f01', 'PCo-m1-a', :'ws1', :'m1', :'m1'),
 ('00000000-0000-0000-0000-000000120f02', 'PCo-m1-b', :'ws1', :'m1', :'m1'),
 ('00000000-0000-0000-0000-000000120f03', 'PCo-m1-c', :'ws1', :'m1', :'m1');
insert into public.tasks(id, deal_id, title, user_id) values
 ('00000000-0000-0000-0000-000000120e01', '00000000-0000-0000-0000-000000120d01', 'PT-m1-a', :'m1'),
 ('00000000-0000-0000-0000-000000120e02', '00000000-0000-0000-0000-000000120d01', 'PT-m1-b', :'m1');
insert into public.notes(id, deal_id, title, created_by) values
 ('00000000-0000-0000-0000-000000120b01', '00000000-0000-0000-0000-000000120d01', 'PN-m1-a', :'m1'),
 ('00000000-0000-0000-0000-000000120b02', '00000000-0000-0000-0000-000000120d01', 'PN-m1-b', :'m1');
insert into public.pipeline_stages(id, key, name) values ('00000000-0000-0000-0000-000000120501', 'p-stage', 'P stage');
insert into public.deal_workflows(id, name) values ('00000000-0000-0000-0000-000000120601', 'P workflow');

-- =============================== helper + defaults ===========================
select e2e.eq('open mode flag', public.rls_mode(), 'open');
select e2e.eq('helper (superuser, open): true', public.role_has_permission('delete'), true);
select e2e.eq('default matrix: admin all', (select bool_and(public._role_default_allows('admin', a)) from unnest(array['view','create','edit','delete','bulk','manage_stages','manage_workflows','manage_views','import','export','assign','manage_roles']) a), true);
select e2e.eq('default matrix: manager = all but manage_roles', (select array_agg(a order by a) from unnest(array['view','create','edit','delete','bulk','manage_stages','manage_workflows','manage_views','import','export','assign','manage_roles']) a where not public._role_default_allows('manager', a)), array['manage_roles']);
select e2e.eq('default matrix: member', (select array_agg(a order by a) from unnest(array['view','create','edit','delete','bulk','manage_stages','manage_workflows','manage_views','import','export','assign','manage_roles']) a where public._role_default_allows('member', a)), array['assign','bulk','create','delete','edit','export','import','manage_views','view']);
select e2e.eq('default matrix: viewer', (select array_agg(a order by a) from unnest(array['view','create','edit','delete','bulk','manage_stages','manage_workflows','manage_views','import','export','assign','manage_roles']) a where public._role_default_allows('viewer', a)), array['export','view']);
select e2e.eq('role name normalisation', array[public._role_norm('Owner'), public._role_norm('MANAGER'), public._role_norm('read-only'), public._role_norm('Sales'), public._role_norm(null)], array['admin','manager','viewer','member','member']);
select e2e.eq('_role_permits: array lists the action', public._role_permits('viewer', '["delete"]', 'delete'), true);
select e2e.eq('_role_permits: array without the action', public._role_permits('member', '["view","edit"]', 'delete'), false);
select e2e.eq('_role_permits: object form', public._role_permits('member', '{"delete": true, "edit": false}', 'delete'), true);
select e2e.eq('_role_permits: object form false value', public._role_permits('member', '{"delete": true, "edit": false}', 'edit'), false);
select e2e.eq('_role_permits: null -> name default (member delete)', public._role_permits('member', null, 'delete'), true);
select e2e.eq('_role_permits: empty array -> name default (viewer delete)', public._role_permits('viewer', '[]', 'delete'), false);
select e2e.eq('_role_permits: empty object -> name default', public._role_permits('manager', '{}', 'manage_stages'), true);
select e2e.eq('_role_permits: custom name + empty -> member default', public._role_permits('sales', '[]', 'delete'), true);
select e2e.eq('_role_permits: custom name + empty never manages stages', public._role_permits('sales', '[]', 'manage_stages'), false);
select e2e.eq('policies installed: 3 per family x 7 tables', (select count(*) from pg_policies where schemaname = 'public' and policyname in ('perm_insert','perm_update','perm_delete') and permissive = 'RESTRICTIVE'), 21::bigint);

-- =============================== OPEN MODE: unchanged =========================
-- even a role stripped of every permission keeps legacy open-mode behaviour
update public.roles set permissions = '["view"]'::jsonb where workspace_id = :'ws1' and lower(name) in ('member', 'viewer', 'manager', 'sales');
select e2e.as_user('anon') \g /dev/null
select e2e.eq('open/anon: helper true', public.role_has_permission('delete'), true);
select e2e.eq('open/anon: insert deal still allowed', e2e.dml($$insert into public.deals(title) values ('POPEN-anon')$$), 1::bigint);
reset role;
select e2e.as_user('authenticated', :'v1') \g /dev/null
select e2e.eq('open/viewer (view-only perms): helper true', public.role_has_permission('delete'), true);
select e2e.eq('open/viewer: update deal still allowed', e2e.dml($$update public.deals set value = 11 where title = 'P-m1-a'$$), 1::bigint);
select e2e.eq('open/viewer: soft delete still allowed', e2e.dml($$update public.deals set deleted_at = now() where title = 'POPEN-anon'$$), 1::bigint);
select e2e.eq('open/viewer: insert company still allowed', e2e.dml($$insert into public.companies(id, name) values ('00000000-0000-0000-0000-000000120f99', 'POPEN-co')$$), 1::bigint);
select e2e.eq('open/viewer: delete note still allowed', e2e.dml($$delete from public.notes where title = 'PN-m1-b'$$), 1::bigint);
select e2e.eq('open/viewer: insert task still allowed', e2e.dml($$insert into public.tasks(title) values ('POPEN-task')$$), 1::bigint);
select e2e.eq('open/viewer: pipeline_stages write still allowed', e2e.dml($$update public.pipeline_stages set name = 'P stage' where key = 'p-stage'$$), 1::bigint);
select e2e.eq('open/viewer: can_write_workflows true', public.can_write_workflows(), true);
select e2e.eq('open/viewer: deal_workflows insert still allowed', e2e.dml($$insert into public.deal_workflows(name) values ('POPEN-wf')$$), 1::bigint);
reset role;
-- back to the defaults for the real tests (notes/companies recreated where the open-mode checks consumed them)
update public.roles set permissions = '[]'::jsonb where workspace_id = :'ws1';
insert into public.notes(id, deal_id, title, created_by) values ('00000000-0000-0000-0000-000000120b02', '00000000-0000-0000-0000-000000120d01', 'PN-m1-b', :'m1');
update public.deals set deleted_at = null where title = 'POPEN-anon';

select e2e.as_user('service_role') \g /dev/null
select e2e.eq('switch to workspace mode', public.set_rls_mode('workspace'), 'workspace');
reset role;

-- =============================== WORKSPACE: helper by role ===================
select e2e.as_user('anon') \g /dev/null
select e2e.eq('ws/anon: helper false', public.role_has_permission('view'), false);
reset role;
select e2e.as_user('authenticated', :'a1') \g /dev/null
select e2e.eq('ws/admin: any known action', (select bool_and(public.role_has_permission(a)) from unnest(array['view','create','edit','delete','bulk','manage_stages','manage_workflows','manage_roles']) a), true);
reset role;
select e2e.as_user('authenticated', :'mg') \g /dev/null
select e2e.eq('ws/manager: all but manage_roles', (select array_agg(a order by a) from unnest(array['view','create','edit','delete','bulk','manage_stages','manage_workflows','manage_roles']) a where not public.role_has_permission(a)), array['manage_roles']);
select e2e.eq('ws/manager: hyphenated action names are accepted', public.role_has_permission('manage-stages'), true);
reset role;
select e2e.as_user('authenticated', :'m1') \g /dev/null
select e2e.eq('ws/member: defaults', (select array_agg(a order by a) from unnest(array['view','create','edit','delete','bulk','manage_stages','manage_workflows','manage_roles']) a where public.role_has_permission(a)), array['bulk','create','delete','edit','view']);
reset role;
select e2e.as_user('authenticated', :'v1') \g /dev/null
select e2e.eq('ws/viewer: defaults', (select array_agg(a order by a) from unnest(array['view','create','edit','delete','bulk','manage_stages','manage_workflows','manage_roles','export']) a where public.role_has_permission(a)), array['export','view']);
reset role;
select e2e.as_user('authenticated', :'c1') \g /dev/null
select e2e.eq('ws/custom role with empty permissions behaves like member', (select array_agg(a order by a) from unnest(array['view','create','edit','delete','manage_stages']) a where public.role_has_permission(a)), array['create','delete','edit','view']);
reset role;
select e2e.as_user('authenticated', :'n1') \g /dev/null
select e2e.eq('ws/user without a role row: member defaults', (select array_agg(a order by a) from unnest(array['view','create','edit','delete','manage_stages']) a where public.role_has_permission(a)), array['create','delete','edit','view']);
select e2e.eq('ws/user without a role row: empty action is false', public.role_has_permission(''), false);
reset role;

-- =============================== WORKSPACE: defaults still work ==============
select e2e.as_user('authenticated', :'v1') \g /dev/null
select e2e.raises('ws/viewer: insert deal denied', $$insert into public.deals(title) values ('PV-deal')$$, '42501');
select e2e.eq('ws/viewer: update deal -> 0 rows', e2e.dml($$update public.deals set value = 1$$), 0::bigint);
select e2e.eq('ws/viewer: delete deal -> 0 rows', e2e.dml($$delete from public.deals$$), 0::bigint);
select e2e.raises('ws/viewer: insert contact denied', $$insert into public.contacts(name) values ('PV')$$, '42501');
reset role;
select e2e.as_user('authenticated', :'m1') \g /dev/null
select e2e.eq('ws/member default: insert deal', e2e.dml($$insert into public.deals(id, title) values ('00000000-0000-0000-0000-000000120d10', 'PM-new')$$), 1::bigint);
select e2e.eq('ws/member default: update own deal', e2e.dml($$update public.deals set value = 12 where title = 'P-m1-a'$$), 1::bigint);
select e2e.eq('ws/member default: delete own deal', e2e.dml($$delete from public.deals where id = '00000000-0000-0000-0000-000000120d10'$$), 1::bigint);
select e2e.eq('ws/member default: soft delete own deal', e2e.dml($$update public.deals set deleted_at = now() where title = 'P-m1-d'$$), 1::bigint);
select e2e.eq('ws/member default: restore soft-deleted deal', e2e.dml($$update public.deals set deleted_at = null where title = 'P-m1-d'$$), 1::bigint);
select e2e.eq('ws/member default: insert contact / company / task / note', e2e.dml($$insert into public.contacts(name) values ('PM-c')$$) + e2e.dml($$insert into public.companies(name) values ('PM-co')$$) + e2e.dml($$insert into public.tasks(title) values ('PM-t')$$) + e2e.dml($$insert into public.notes(title) values ('PM-n')$$), 4::bigint);
select e2e.raises('ws/member default: stage insert still denied (role-name rule)', $$insert into public.pipeline_stages(key,name) values ('pm','PM')$$, '42501');
select e2e.eq('ws/member default: can_write_workflows false', public.can_write_workflows(), false);
reset role;
select e2e.as_user('authenticated', :'mg') \g /dev/null
select e2e.eq('ws/manager default: stage insert', e2e.dml($$insert into public.pipeline_stages(key,name) values ('pmg','PMG')$$), 1::bigint);
select e2e.eq('ws/manager default: workflow insert', e2e.dml($$insert into public.deal_workflows(name) values ('PMG-wf')$$), 1::bigint);
select e2e.eq('ws/manager default: can_write_workflows true', public.can_write_workflows(), true);
select e2e.eq('ws/manager default: delete deal', e2e.dml($$delete from public.deals where title = 'P-mg'$$), 1::bigint);
reset role;
select e2e.as_user('authenticated', :'a1') \g /dev/null
select e2e.eq('ws/admin: stage + workflow + deal insert', e2e.dml($$insert into public.pipeline_stages(key,name) values ('pa','PA')$$) + e2e.dml($$insert into public.deal_workflows(name) values ('PA-wf')$$) + e2e.dml($$insert into public.deals(title) values ('PA-deal')$$), 3::bigint);
reset role;

-- =============================== WORKSPACE: member without delete ===========
update public.roles set permissions = '["view","create","edit","bulk"]'::jsonb where workspace_id = :'ws1' and lower(name) = 'member';
select e2e.as_user('authenticated', :'m1') \g /dev/null
select e2e.eq('ws/member -delete: still edits deal', e2e.dml($$update public.deals set value = 13 where title = 'P-m1-a'$$), 1::bigint);
select e2e.eq('ws/member -delete: still creates deal', e2e.dml($$insert into public.deals(id, title) values ('00000000-0000-0000-0000-000000120d11', 'PM-new2')$$), 1::bigint);
select e2e.eq('ws/member -delete: hard delete deal -> 0 rows', e2e.dml($$delete from public.deals where id = '00000000-0000-0000-0000-000000120d11'$$), 0::bigint);
select e2e.raises('ws/member -delete: soft delete deal denied', $$update public.deals set deleted_at = now() where title = 'P-m1-b'$$, '42501');
select e2e.eq('ws/member -delete: deal still there', e2e.cnt($$select 1 from public.deals where title = 'P-m1-b' and deleted_at is null$$), 1::bigint);
select e2e.eq('ws/member -delete: restoring a deleted deal is an edit (allowed)', e2e.dml($$update public.deals set deleted_at = null where title = 'P-m1-trashed'$$), 1::bigint);
select e2e.eq('ws/member -delete: delete contact -> 0 rows', e2e.dml($$delete from public.contacts where name = 'PC-m1-a'$$), 0::bigint);
select e2e.eq('ws/member -delete: delete company -> 0 rows', e2e.dml($$delete from public.companies where name = 'PCo-m1-a'$$), 0::bigint);
select e2e.eq('ws/member -delete: delete task -> 0 rows', e2e.dml($$delete from public.tasks where title = 'PT-m1-a'$$), 0::bigint);
select e2e.eq('ws/member -delete: delete note -> 0 rows', e2e.dml($$delete from public.notes where title = 'PN-m1-a'$$), 0::bigint);
select e2e.eq('ws/member -delete: edit contact / company / task / note still fine', e2e.dml($$update public.contacts set title = 't' where name = 'PC-m1-a'$$) + e2e.dml($$update public.companies set industry = 'x' where name = 'PCo-m1-a'$$) + e2e.dml($$update public.tasks set status = 'todo' where title = 'PT-m1-a'$$) + e2e.dml($$update public.notes set title = 'PN-m1-a' where title = 'PN-m1-a'$$), 4::bigint);
select e2e.raises('ws/member -delete: purge_deals denied', $$select public.purge_deals(array['00000000-0000-0000-0000-000000120d06']::uuid[])$$, '42501');
reset role;
-- m2 (other member) is unaffected by m1's rows but shares the role: also cannot delete its own
select e2e.as_user('authenticated', :'m2') \g /dev/null
select e2e.eq('ws/member2 -delete: own new deal cannot be deleted', e2e.dml($$insert into public.deals(id, title) values ('00000000-0000-0000-0000-000000120d12', 'PM2-deal')$$) + e2e.dml($$delete from public.deals where id = '00000000-0000-0000-0000-000000120d12'$$), 1::bigint);
reset role;

-- same role WITH delete (array form), then object form
update public.roles set permissions = '["view","create","edit","delete"]'::jsonb where workspace_id = :'ws1' and lower(name) = 'member';
select e2e.as_user('authenticated', :'m1') \g /dev/null
select e2e.eq('ws/member +delete: hard delete own deal', e2e.dml($$delete from public.deals where id = '00000000-0000-0000-0000-000000120d11'$$), 1::bigint);
select e2e.eq('ws/member +delete: soft delete own deal', e2e.dml($$update public.deals set deleted_at = now() where title = 'P-m1-b'$$), 1::bigint);
select e2e.eq('ws/member +delete: delete contact / company / task / note', e2e.dml($$delete from public.contacts where name = 'PC-m1-a'$$) + e2e.dml($$delete from public.companies where name = 'PCo-m1-a'$$) + e2e.dml($$delete from public.tasks where title = 'PT-m1-a'$$) + e2e.dml($$delete from public.notes where title = 'PN-m1-a'$$), 4::bigint);
select e2e.eq('ws/member +delete: purge_deals works (delete permission)', public.purge_deals(array['00000000-0000-0000-0000-000000120d06']::uuid[]), 1);
reset role;
update public.roles set permissions = '{"view": true, "create": true, "edit": true, "delete": false}'::jsonb where workspace_id = :'ws1' and lower(name) = 'member';
select e2e.as_user('authenticated', :'m1') \g /dev/null
select e2e.eq('ws/member object-form delete:false -> cannot delete', e2e.dml($$delete from public.contacts where name = 'PC-m1-b'$$), 0::bigint);
reset role;

-- =============================== WORKSPACE: member without create ===========
update public.roles set permissions = '["view","edit","delete"]'::jsonb where workspace_id = :'ws1' and lower(name) = 'member';
select e2e.as_user('authenticated', :'m1') \g /dev/null
select e2e.raises('ws/member -create: insert deal denied', $$insert into public.deals(title) values ('NOPE')$$, '42501');
select e2e.raises('ws/member -create: insert contact denied', $$insert into public.contacts(name) values ('NOPE')$$, '42501');
select e2e.raises('ws/member -create: insert company denied', $$insert into public.companies(name) values ('NOPE')$$, '42501');
select e2e.raises('ws/member -create: insert task denied', $$insert into public.tasks(title) values ('NOPE')$$, '42501');
select e2e.raises('ws/member -create: insert note denied', $$insert into public.notes(title) values ('NOPE')$$, '42501');
select e2e.eq('ws/member -create: still edits', e2e.dml($$update public.contacts set title = 'ok' where name = 'PC-m1-b'$$), 1::bigint);
reset role;

-- =============================== WORKSPACE: member without edit =============
update public.roles set permissions = '["view","create","delete"]'::jsonb where workspace_id = :'ws1' and lower(name) = 'member';
select e2e.as_user('authenticated', :'m1') \g /dev/null
select e2e.eq('ws/member -edit: update deal -> 0 rows', e2e.dml($$update public.deals set value = 99 where title = 'P-m1-a'$$), 0::bigint);
select e2e.eq('ws/member -edit: update contact / company / task / note -> 0 rows', e2e.dml($$update public.contacts set title = 'z' where name = 'PC-m1-b'$$) + e2e.dml($$update public.companies set industry = 'z' where name = 'PCo-m1-b'$$) + e2e.dml($$update public.tasks set status = 'done' where title = 'PT-m1-b'$$) + e2e.dml($$update public.notes set title = 'z' where title = 'PN-m1-b'$$), 0::bigint);
select e2e.eq('ws/member -edit: can still create', e2e.dml($$insert into public.notes(title) values ('PM-n2')$$), 1::bigint);
reset role;

-- =============================== WORKSPACE: bulk RPCs ========================
update public.roles set permissions = '["view","create","edit","delete"]'::jsonb where workspace_id = :'ws1' and lower(name) = 'member';
select e2e.as_user('authenticated', :'m1') \g /dev/null
select e2e.raises('ws/member -bulk: merge_deals denied', $$select public.merge_deals('00000000-0000-0000-0000-000000120d01', array['00000000-0000-0000-0000-000000120d02']::uuid[])$$, '42501');
select e2e.raises('ws/member -bulk: merge_companies denied', $$select public.merge_companies('00000000-0000-0000-0000-000000120f02', array['00000000-0000-0000-0000-000000120f03']::uuid[])$$, '42501');
reset role;
update public.roles set permissions = '["view","create","edit","delete","bulk"]'::jsonb where workspace_id = :'ws1' and lower(name) = 'member';
select e2e.as_user('authenticated', :'m1') \g /dev/null
select e2e.passes('ws/member +bulk: merge_deals allowed', $$select public.merge_deals('00000000-0000-0000-0000-000000120d01', array['00000000-0000-0000-0000-000000120d03']::uuid[])$$);
select e2e.passes('ws/member +bulk: merge_companies allowed', $$select public.merge_companies('00000000-0000-0000-0000-000000120f02', array['00000000-0000-0000-0000-000000120f03']::uuid[])$$);
reset role;
select e2e.eq('merge_deals still soft-deletes the merged deal', (select deleted_at is not null from public.deals where id = '00000000-0000-0000-0000-000000120d03'), true);

-- =============================== WORKSPACE: manager trimmed ==================
update public.roles set permissions = '["view","create","edit","delete"]'::jsonb where workspace_id = :'ws1' and lower(name) = 'manager';
select e2e.as_user('authenticated', :'mg') \g /dev/null
select e2e.raises('ws/manager -manage_stages: stage insert denied', $$insert into public.pipeline_stages(key,name) values ('pmg2','PMG2')$$, '42501');
select e2e.eq('ws/manager -manage_stages: stage update -> 0 rows', e2e.dml($$update public.pipeline_stages set name = 'x' where key = 'p-stage'$$), 0::bigint);
select e2e.eq('ws/manager -manage_stages: stage delete -> 0 rows', e2e.dml($$delete from public.pipeline_stages where key = 'p-stage'$$), 0::bigint);
select e2e.raises('ws/manager -manage_workflows: workflow insert denied', $$insert into public.deal_workflows(name) values ('NOPE')$$, '42501');
select e2e.eq('ws/manager -manage_workflows: workflow update -> 0 rows', e2e.dml($$update public.deal_workflows set name = 'x' where name = 'P workflow'$$), 0::bigint);
select e2e.eq('ws/manager -manage_workflows: workflow delete -> 0 rows', e2e.dml($$delete from public.deal_workflows where name = 'P workflow'$$), 0::bigint);
select e2e.eq('ws/manager -manage_workflows: can_write_workflows false', public.can_write_workflows(), false);
select e2e.eq('ws/manager -manage_stages: records still writable (deal delete)', e2e.dml($$insert into public.deals(id, title) values ('00000000-0000-0000-0000-000000120d13', 'PMG-d')$$) + e2e.dml($$delete from public.deals where id = '00000000-0000-0000-0000-000000120d13'$$), 2::bigint);
select e2e.raises('ws/manager -bulk: merge_deals denied (no bulk)', $$select public.merge_deals('00000000-0000-0000-0000-000000120d01', array['00000000-0000-0000-0000-000000120d04']::uuid[])$$, '42501');
reset role;
update public.roles set permissions = '["view","create","edit","delete","bulk","manage_stages","manage_workflows"]'::jsonb where workspace_id = :'ws1' and lower(name) = 'manager';
select e2e.as_user('authenticated', :'mg') \g /dev/null
select e2e.eq('ws/manager +manage_*: stage update', e2e.dml($$update public.pipeline_stages set name = 'x' where key = 'p-stage'$$), 1::bigint);
select e2e.eq('ws/manager +manage_*: workflow update', e2e.dml($$update public.deal_workflows set name = 'x' where name = 'P workflow'$$), 1::bigint);
select e2e.eq('ws/manager +manage_*: can_write_workflows true', public.can_write_workflows(), true);
reset role;

-- permissions cannot GRANT beyond the role-name rules
update public.roles set permissions = '["view","create","edit","delete","manage_stages","manage_workflows"]'::jsonb where workspace_id = :'ws1' and lower(name) = 'viewer';
update public.roles set permissions = '["view","create","edit","delete","manage_stages","manage_workflows"]'::jsonb where workspace_id = :'ws1' and lower(name) = 'member';
select e2e.as_user('authenticated', :'v1') \g /dev/null
select e2e.eq('ws/viewer with a generous list: helper says yes', public.role_has_permission('delete'), true);
select e2e.raises('ws/viewer with a generous list: insert deal still denied (role-name rule)', $$insert into public.deals(title) values ('NOPE')$$, '42501');
reset role;
select e2e.as_user('authenticated', :'m1') \g /dev/null
select e2e.raises('ws/member with manage_stages: stage insert still denied (manager/admin only)', $$insert into public.pipeline_stages(key,name) values ('pm3','PM3')$$, '42501');
select e2e.eq('ws/member with manage_workflows: can_write_workflows still false', public.can_write_workflows(), false);
reset role;

-- =============================== multi-role union + expiry ====================
update public.roles set permissions = '["view"]'::jsonb where workspace_id = :'ws1' and lower(name) = 'member';
insert into public.user_roles(user_id, role_id, workspace_id, expires_at)
select :'m2', r.id, :'ws1', now() - interval '1 day' from public.roles r where r.workspace_id = :'ws1' and lower(r.name) = 'sales';
select e2e.as_user('authenticated', :'m2') \g /dev/null
select e2e.eq('ws/expired role grants nothing (view-only member role)', public.role_has_permission('delete'), false);
reset role;
insert into public.user_roles(user_id, role_id, workspace_id)
select :'m2', r.id, :'ws1' from public.roles r where r.workspace_id = :'ws1' and lower(r.name) = 'sales' on conflict (user_id, role_id, workspace_id) do update set expires_at = null;
select e2e.as_user('authenticated', :'m2') \g /dev/null
select e2e.eq('ws/two roles: union of their permissions (member view-only + sales defaults)', public.role_has_permission('delete'), true);
reset role;

-- =============================== open mode again =============================
select e2e.as_user('service_role') \g /dev/null
select e2e.eq('rollback to open', public.set_rls_mode('open'), 'open');
reset role;
select e2e.as_user('authenticated', :'v1') \g /dev/null
select e2e.eq('open again/viewer: helper true', public.role_has_permission('manage_roles'), true);
select e2e.eq('open again/viewer: deal update allowed again', e2e.dml($$update public.deals set value = 5 where title = 'P-m1-a'$$), 1::bigint);
reset role;

-- =============================== idempotent re-apply =========================
select count(*) as pol_before from pg_policies where schemaname = 'public' and policyname like 'perm\_%' \gset
select pg_get_functiondef('public.role_has_permission(text)'::regprocedure) as fn_before \gset
select md5(pg_get_functiondef('public.merge_deals(uuid, uuid[], jsonb)'::regprocedure) || pg_get_functiondef('public.purge_deals(uuid[])'::regprocedure) || pg_get_functiondef('public.merge_companies(uuid, uuid[])'::regprocedure)) as rpc_before \gset
\i :migdir/20260811000011_role_permissions.sql
\i :migdir/20260811000011_role_permissions.sql
select e2e.eq('re-apply: same number of perm_* policies', (select count(*) from pg_policies where schemaname = 'public' and policyname like 'perm\_%'), :pol_before::bigint);
select e2e.eq('re-apply: role_has_permission unchanged', pg_get_functiondef('public.role_has_permission(text)'::regprocedure), :'fn_before');
select e2e.eq('re-apply: RPC guards patched once (definitions unchanged)', md5(pg_get_functiondef('public.merge_deals(uuid, uuid[], jsonb)'::regprocedure) || pg_get_functiondef('public.purge_deals(uuid[])'::regprocedure) || pg_get_functiondef('public.merge_companies(uuid, uuid[])'::regprocedure)), :'rpc_before');
select e2e.eq('RPC guards each mention role_has_permission exactly once', (select array_agg((length(d) - length(replace(d, 'role_has_permission', ''))) / length('role_has_permission')) from (select pg_get_functiondef(p::regprocedure) d from unnest(array['public.merge_deals(uuid, uuid[], jsonb)','public.purge_deals(uuid[])']) p) x), array[2, 1]);

rollback;

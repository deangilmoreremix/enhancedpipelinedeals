\set QUIET on
-- remove_user_role must only touch the caller's workspace (20260811000013), also for shared (workspace-less) roles.
begin;
\set a1 '00000000-0000-0000-0000-000000140a01'
\set c1 '00000000-0000-0000-0000-000000140a02'
\set b1 '00000000-0000-0000-0000-000000140b01'
\set bn '00000000-0000-0000-0000-000000140b02'
insert into auth.users(id, email) select u, u::text || '@t.io' from unnest(array[:'a1',:'c1',:'b1',:'bn']::uuid[]) u;
select public.default_workspace_id() as ws1 \gset
insert into public.workspaces(id, name, created_at) values ('00000000-0000-0000-0000-000000140002', 'WS2-140', now() + interval '2 day');
\set ws2 '00000000-0000-0000-0000-000000140002'
insert into public.roles(name, workspace_id, is_system_role) values ('admin', :'ws2', true);
insert into public.roles(id, name, workspace_id, is_system_role) values ('00000000-0000-0000-0000-000000140c01', 'zz-shared-140', null, false);
\set shared '00000000-0000-0000-0000-000000140c01'
insert into public.user_roles(user_id, role_id, workspace_id)
select v.uid::uuid, r.id, v.wid::uuid from (values (:'a1','admin',:'ws1'), (:'b1','admin',:'ws2')) v(uid, rn, wid)
join public.roles r on lower(r.name) = v.rn and r.workspace_id = v.wid::uuid on conflict do nothing;
-- the SAME shared role assigned in both workspaces
insert into public.user_roles(user_id, role_id, workspace_id) values (:'c1', :'shared', :'ws1'), (:'bn', :'shared', :'ws2');
select e2e.as_user('service_role') \g /dev/null
select e2e.eq('workspace mode on', public.set_rls_mode('workspace'), 'workspace');
reset role;
select e2e.as_user('authenticated', :'a1') \g /dev/null
select e2e.passes('ws1 admin removes own-workspace shared role', format($$select public.remove_user_role(%L,%L)$$, :'c1', :'shared'));
select e2e.passes('ws1 admin removing ws2 user shared role is a no-op, not an error', format($$select public.remove_user_role(%L,%L)$$, :'bn', :'shared'));
reset role;
select e2e.eq('ws1 assignment removed', (select count(*) from public.user_roles where user_id = :'c1' and role_id = :'shared'), 0::bigint);
select e2e.eq('ws2 user keeps the shared role (other workspace untouched)', (select count(*) from public.user_roles where user_id = :'bn' and role_id = :'shared' and workspace_id = :'ws2'), 1::bigint);

-- workflow scope uses the owner's CURRENT workspace: an expired membership in ws1 must not make a ws2 workflow reachable from ws1
\set o1 '00000000-0000-0000-0000-000000140d01'
\set wf '00000000-0000-0000-0000-000000140e01'
insert into auth.users(id, email) values (:'o1', 'o1-140@t.io');
insert into public.user_roles(user_id, role_id, workspace_id, expires_at)
select :'o1', r.id, :'ws1', now() - interval '1 day' from public.roles r where lower(r.name)='admin' and r.workspace_id = :'ws1' limit 1;
insert into public.user_roles(user_id, role_id, workspace_id)
select :'o1', r.id, :'ws2' from public.roles r where lower(r.name)='admin' and r.workspace_id = :'ws2' limit 1;
insert into public.deal_workflows(id, name, stages, created_by) values (:'wf', 'wf-140', '[]'::jsonb, :'o1');
select e2e.as_user('authenticated', :'a1') \g /dev/null
select e2e.raises('ws1 admin cannot publish a workflow whose owner only has an EXPIRED ws1 role', format($$select public.publish_workflow_version(%L)$$, :'wf'), 'P0002');
reset role;
select e2e.as_user('authenticated', :'b1') \g /dev/null
select e2e.passes('ws2 admin can publish it (owner currently in ws2)', format($$select public.publish_workflow_version(%L)$$, :'wf'));
reset role;
-- shared (workspace-less) roles cannot be edited from a workspace; the workspace's own roles still can
insert into public.roles(id, name, workspace_id, is_system_role) values ('00000000-0000-0000-0000-000000140c02', 'zz-own-140', :'ws1', false);
select e2e.as_user('authenticated', :'a1') \g /dev/null
select e2e.raises('ws1 admin cannot edit a shared role in workspace mode', format($$select public.set_role_permissions(%L, '["view"]')$$, :'shared'), '42501');
select e2e.passes('ws1 admin can edit a role owned by ws1', $$select public.set_role_permissions('00000000-0000-0000-0000-000000140c02', '["view"]')$$);
reset role;
select e2e.ok('shared role permissions untouched', (select permissions is distinct from '["view"]'::jsonb from public.roles where id = :'shared'));
rollback;

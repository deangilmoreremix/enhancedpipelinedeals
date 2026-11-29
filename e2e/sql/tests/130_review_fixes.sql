\set QUIET on
-- Review fixes (20260811000012): workflow RPC workspace scope, bucket policies, tasks/notes visibility (assignee + targets),
-- merge_deals / purge_deals target handling, per-workspace field keys, api_keys workspace requirement, board_position idempotence.
-- Open AND workspace rls modes; two workspaces; set role + jwt claims.
\getenv migdir E2E_MIGDIR
begin;
\set a1 '00000000-0000-0000-0000-000000130a01'
\set mg '00000000-0000-0000-0000-000000130a02'
\set m1 '00000000-0000-0000-0000-000000130a03'
\set m2 '00000000-0000-0000-0000-000000130a04'
\set v1 '00000000-0000-0000-0000-000000130a05'
\set b1 '00000000-0000-0000-0000-000000130b01'
\set bm '00000000-0000-0000-0000-000000130b02'
\set bn '00000000-0000-0000-0000-000000130b03'

insert into auth.users(id, email) select u, u::text || '@t.io' from unnest(array[:'a1',:'mg',:'m1',:'m2',:'v1',:'b1',:'bm',:'bn']::uuid[]) u;
select public.default_workspace_id() as ws1 \gset
insert into public.workspaces(id, name, created_at) values ('00000000-0000-0000-0000-000000130002', 'WS2-130', now() + interval '2 day');
\set ws2 '00000000-0000-0000-0000-000000130002'
insert into public.roles(name, workspace_id, is_system_role) values ('admin', :'ws2', true), ('manager', :'ws2', true), ('member', :'ws2', true);
insert into public.user_roles(user_id, role_id, workspace_id)
select v.uid::uuid, r.id, v.wid::uuid from (values
  (:'a1','admin',:'ws1'),(:'mg','manager',:'ws1'),(:'m1','member',:'ws1'),(:'m2','member',:'ws1'),(:'v1','viewer',:'ws1'),
  (:'b1','admin',:'ws2'),(:'bm','manager',:'ws2'),(:'bn','member',:'ws2')) v(uid, rn, wid)
join public.roles r on lower(r.name) = v.rn and r.workspace_id = v.wid::uuid on conflict do nothing;

-- =============================== (9) board_position is not renumbered on re-apply =============================
insert into public.tasks(id, title, status, board_position, user_id) values
 ('00000000-0000-0000-0000-000000130e01', 'BP-a', 'todo', 77, :'m1'),
 ('00000000-0000-0000-0000-000000130e02', 'BP-b', 'todo', 0,  :'m1'),
 ('00000000-0000-0000-0000-000000130e03', 'BP-c', 'todo', 5.5, :'m1');
\i :migdir/20260811000009_platform_features.sql
select e2e.eq('board_position: re-applying 000009 leaves custom positions alone', (select array_agg(board_position order by title) from public.tasks where title like 'BP-%'), array[77, 0, 5.5]::numeric[]);

-- re-apply this migration twice: definitions + policy counts stable
select md5(pg_get_functiondef('public.merge_deals(uuid, uuid[], jsonb)'::regprocedure) || pg_get_functiondef('public.purge_deals(uuid[])'::regprocedure)) as rpc_before \gset
select count(*) as pol_before from pg_policies where schemaname in ('public', 'storage') \gset
\i :migdir/20260811000012_review_fixes.sql
\i :migdir/20260811000012_review_fixes.sql
select e2e.eq('re-apply: merge/purge patched once', md5(pg_get_functiondef('public.merge_deals(uuid, uuid[], jsonb)'::regprocedure) || pg_get_functiondef('public.purge_deals(uuid[])'::regprocedure)), :'rpc_before');
select e2e.eq('re-apply: same number of policies', (select count(*) from pg_policies where schemaname in ('public', 'storage')), :pol_before::bigint);
select e2e.eq('merge_deals still keeps its role_has_permission guard (once)', (length(pg_get_functiondef('public.merge_deals(uuid, uuid[], jsonb)'::regprocedure)) - length(replace(pg_get_functiondef('public.merge_deals(uuid, uuid[], jsonb)'::regprocedure), 'role_has_permission', ''))) / length('role_has_permission'), 2);

-- =============================== fixtures ==================================================================
insert into public.deals(id, title, stage, value, workspace_id, owner_id, created_by) values
 ('00000000-0000-0000-0000-000000130d01', 'R-d1', 'qualification', 1, :'ws1', :'m1', :'m1'),
 ('00000000-0000-0000-0000-000000130d02', 'R-d2', 'qualification', 1, :'ws1', :'m2', :'m2'),
 ('00000000-0000-0000-0000-000000130d03', 'R-d3', 'qualification', 1, :'ws1', :'m1', :'m1'),
 ('00000000-0000-0000-0000-000000130d04', 'R-d4', 'qualification', 1, :'ws1', :'m1', :'m1'),
 ('00000000-0000-0000-0000-000000130d05', 'R-d5', 'qualification', 1, :'ws1', :'m1', :'m1'),
 ('00000000-0000-0000-0000-000000130d06', 'R-d6', 'qualification', 1, :'ws1', :'m1', :'m1'),
 ('00000000-0000-0000-0000-000000130d07', 'R-d7', 'qualification', 1, :'ws1', :'m1', :'m1'),
 ('00000000-0000-0000-0000-000000130d08', 'R-d8', 'qualification', 1, :'ws1', :'m1', :'m1'),
 ('00000000-0000-0000-0000-000000130d09', 'R-d9', 'qualification', 1, :'ws1', :'m1', :'m1'),
 ('00000000-0000-0000-0000-000000130d0a', 'R-da', 'qualification', 1, :'ws1', :'m1', :'m1'),
 ('00000000-0000-0000-0000-000000130d0b', 'R-db', 'qualification', 1, :'ws1', :'m1', :'m1'),
 ('00000000-0000-0000-0000-000000130d0c', 'R-dc', 'qualification', 1, :'ws1', :'m1', :'m1'),
 ('00000000-0000-0000-0000-000000130d90', 'R-ws2', 'qualification', 1, :'ws2', :'bn', :'bn');
insert into public.contacts(id, name, workspace_id, owner_id, created_by) values
 ('00000000-0000-0000-0000-000000130c01', 'RC-1', :'ws1', :'m1', :'m1'),
 ('00000000-0000-0000-0000-000000130c90', 'RC-ws2', :'ws2', :'bn', :'bn');
insert into public.companies(id, name, workspace_id, owner_id, created_by) values
 ('00000000-0000-0000-0000-000000130f01', 'RCo-1', :'ws1', :'m2', :'m2'),
 ('00000000-0000-0000-0000-000000130f90', 'RCo-ws2', :'ws2', :'bn', :'bn');
-- workflows (no workspace column: the owner's workspace scopes them); wf3 has no owner (legacy)
insert into public.deal_workflows(id, name, created_by) values
 ('00000000-0000-0000-0000-000000130601', 'WF-ws1', :'mg'),
 ('00000000-0000-0000-0000-000000130602', 'WF-ws2', :'bm');
insert into public.deal_workflows(id, name) values ('00000000-0000-0000-0000-000000130603', 'WF-legacy');
insert into public.workflow_versions(workflow_id, version, status, snapshot) values
 ('00000000-0000-0000-0000-000000130601', 1, 'published', '{"name":"WF-ws1 v1"}'),
 ('00000000-0000-0000-0000-000000130602', 1, 'published', '{"name":"hijacked"}');
insert into public.workflow_webhooks(workflow_id, token, enabled) values ('00000000-0000-0000-0000-000000130602', 'ws2-secret-token', true);
-- notes / tasks
insert into public.notes(id, title, created_by) values
 ('00000000-0000-0000-0000-000000130b11', 'N-company-only', :'m2'),
 ('00000000-0000-0000-0000-000000130b12', 'N-ws2-company', :'bn'),
 ('00000000-0000-0000-0000-000000130b13', 'N-private', :'m2');
insert into public.note_targets(note_id, target_type, target_id) values
 ('00000000-0000-0000-0000-000000130b11', 'company', '00000000-0000-0000-0000-000000130f01'),
 ('00000000-0000-0000-0000-000000130b12', 'company', '00000000-0000-0000-0000-000000130f90');
insert into public.tasks(id, title, user_id, assignee_id) values
 ('00000000-0000-0000-0000-000000130e11', 'T-assigned-to-m1', :'m2', :'m1'),
 ('00000000-0000-0000-0000-000000130e12', 'T-company-linked', :'m2', null),
 ('00000000-0000-0000-0000-000000130e13', 'T-private', :'m2', null);
insert into public.task_targets(task_id, target_type, target_id) values
 ('00000000-0000-0000-0000-000000130e12', 'company', '00000000-0000-0000-0000-000000130f01');
-- storage objects ("<id>/<file>")
insert into storage.objects(bucket_id, name) values
 ('deal-attachments', '00000000-0000-0000-0000-000000130d01/a.pdf'),
 ('deal-attachments', '00000000-0000-0000-0000-000000130d90/b.pdf'),
 ('contact-documents', '00000000-0000-0000-0000-000000130c01/x.pdf'),
 ('contact-documents', '00000000-0000-0000-0000-000000130c90/y.pdf');

-- =============================== OPEN MODE ================================================================
select e2e.eq('open mode flag', public.rls_mode(), 'open');
select e2e.as_user('authenticated', :'mg') \g /dev/null
select e2e.passes('open/manager: publish workflow (unchanged, any workflow)', $$select public.publish_workflow_version('00000000-0000-0000-0000-000000130602', 'open')$$);
select e2e.eq('open/manager: get_workflow_webhook works', (select count(*) from public.get_workflow_webhook('00000000-0000-0000-0000-000000130602')), 1::bigint);
select e2e.eq('open/auth: storage read deal-attachments (all)', e2e.cnt($$select 1 from storage.objects where bucket_id = 'deal-attachments'$$), 2::bigint);
select e2e.eq('open/auth: storage read contact-documents (all)', e2e.cnt($$select 1 from storage.objects where bucket_id = 'contact-documents'$$), 2::bigint);
select e2e.passes('open/auth: storage write any path', $$insert into storage.objects(bucket_id, name) values ('deal-attachments', 'loose/open.txt')$$);
select e2e.eq('open/auth: storage delete any path', e2e.dml($$delete from storage.objects where bucket_id = 'deal-attachments' and name = 'loose/open.txt'$$), 1::bigint);
select e2e.eq('open/auth: sees every task (assignee ok too)', e2e.cnt($$select 1 from public.tasks where title like 'T-%'$$), 3::bigint);
reset role;
-- api_keys: new keys need a workspace (open + workspace), legacy rows stay usable
select e2e.passes('api_keys: open mode + explicit open row allows a workspace-less key', $$insert into public.api_keys(name, prefix, key_hash) values ('nows', 'p', 'h-nows')$$);
select e2e.passes('api_keys: explicit null allowed likewise', $$insert into public.api_keys(name, prefix, key_hash, workspace_id) values ('nows', 'p', 'h-nows2', null)$$);
create temp table _rls_row as select * from public.app_settings where setting_key = 'rls_mode' and user_id is null;
delete from public.app_settings where setting_key = 'rls_mode' and user_id is null;
select e2e.eq('api_keys: missing row means implicit open', public.rls_mode(), 'open');
select e2e.raises('api_keys: missing rls_mode row rejects a workspace-less key', $$insert into public.api_keys(name, prefix, key_hash) values ('nows', 'p', 'h-nows-missing')$$, '23514');
insert into public.app_settings select * from _rls_row;
select e2e.passes('api_keys: insert with workspace_id ok', format($$insert into public.api_keys(id, name, prefix, key_hash, workspace_id, created_by) values ('00000000-0000-0000-0000-000000130aa1', 'ws', 'p', 'h-ws', %L, %L)$$, :'ws1', :'m1'));
alter table public.api_keys disable trigger api_keys_require_workspace;
insert into public.api_keys(id, name, prefix, key_hash, created_by) values ('00000000-0000-0000-0000-000000130aa2', 'legacy', 'p', 'h-legacy', :'m1');
alter table public.api_keys enable trigger api_keys_require_workspace;
select e2e.as_user('authenticated', :'m1') \g /dev/null
select e2e.passes('api_keys: legacy null-workspace key can still be revoked', $$select public.revoke_api_key('00000000-0000-0000-0000-000000130aa2')$$);
reset role;
select e2e.ok('api_keys: legacy key revoked', (select revoked_at is not null from public.api_keys where id = '00000000-0000-0000-0000-000000130aa2'));

-- (5) merge_deals repoints deal targets (open mode). keep = d1, merge = d3, d4, d9 (d2 is another user's deal)
insert into public.notes(id, deal_id, title, created_by) values
 ('00000000-0000-0000-0000-000000130b21', '00000000-0000-0000-0000-000000130d01', 'MN-dup-with-keep', :'m1'),
 ('00000000-0000-0000-0000-000000130b22', '00000000-0000-0000-0000-000000130d03', 'MN-two-merged', :'m1'),
 ('00000000-0000-0000-0000-000000130b23', '00000000-0000-0000-0000-000000130d02', 'MN-secondary', :'m2');
insert into public.note_targets(note_id, target_type, target_id) values
 ('00000000-0000-0000-0000-000000130b21', 'deal', '00000000-0000-0000-0000-000000130d01'),
 ('00000000-0000-0000-0000-000000130b21', 'deal', '00000000-0000-0000-0000-000000130d03'),
 ('00000000-0000-0000-0000-000000130b22', 'deal', '00000000-0000-0000-0000-000000130d03'),
 ('00000000-0000-0000-0000-000000130b22', 'deal', '00000000-0000-0000-0000-000000130d04'),
 ('00000000-0000-0000-0000-000000130b22', 'company', '00000000-0000-0000-0000-000000130f01'),
 ('00000000-0000-0000-0000-000000130b23', 'deal', '00000000-0000-0000-0000-000000130d02'),
 ('00000000-0000-0000-0000-000000130b23', 'deal', '00000000-0000-0000-0000-000000130d09');
insert into public.tasks(id, deal_id, title, user_id) values
 ('00000000-0000-0000-0000-000000130e21', '00000000-0000-0000-0000-000000130d02', 'MT-secondary', :'m2'),
 ('00000000-0000-0000-0000-000000130e22', '00000000-0000-0000-0000-000000130d01', 'MT-dup-with-keep', :'m1');
insert into public.task_targets(task_id, target_type, target_id) values
 ('00000000-0000-0000-0000-000000130e21', 'deal', '00000000-0000-0000-0000-000000130d02'),
 ('00000000-0000-0000-0000-000000130e21', 'deal', '00000000-0000-0000-0000-000000130d04'),
 ('00000000-0000-0000-0000-000000130e21', 'deal', '00000000-0000-0000-0000-000000130d09'),
 ('00000000-0000-0000-0000-000000130e22', 'deal', '00000000-0000-0000-0000-000000130d01'),
 ('00000000-0000-0000-0000-000000130e22', 'deal', '00000000-0000-0000-0000-000000130d03');
select e2e.as_user('authenticated', :'m1') \g /dev/null
select e2e.passes('open/merge_deals runs', $$select public.merge_deals('00000000-0000-0000-0000-000000130d01', array['00000000-0000-0000-0000-000000130d03','00000000-0000-0000-0000-000000130d04','00000000-0000-0000-0000-000000130d09']::uuid[])$$);
reset role;
select e2e.eq('merge: link already on survivor is deduped (1 target left)', (select array_agg(target_id) from public.note_targets where note_id = '00000000-0000-0000-0000-000000130b21'), array['00000000-0000-0000-0000-000000130d01']::uuid[]);
select e2e.eq('merge: two merged deals on one note collapse to one survivor link (+ company kept)', (select array_agg(target_type || ':' || target_id order by target_type) from public.note_targets where note_id = '00000000-0000-0000-0000-000000130b22'), array['company:00000000-0000-0000-0000-000000130f01','deal:00000000-0000-0000-0000-000000130d01']);
select e2e.eq('merge: secondary note target repointed (keeps primary + survivor)', (select array_agg(target_id order by target_id) from public.note_targets where note_id = '00000000-0000-0000-0000-000000130b23' and target_type = 'deal'), array['00000000-0000-0000-0000-000000130d01','00000000-0000-0000-0000-000000130d02']::uuid[]);
select e2e.eq('merge: secondary task target repointed, 3 links -> primary + survivor', (select array_agg(target_id order by target_id) from public.task_targets where task_id = '00000000-0000-0000-0000-000000130e21'), array['00000000-0000-0000-0000-000000130d01','00000000-0000-0000-0000-000000130d02']::uuid[]);
select e2e.eq('merge: task dup with survivor deduped', (select array_agg(target_id) from public.task_targets where task_id = '00000000-0000-0000-0000-000000130e22'), array['00000000-0000-0000-0000-000000130d01']::uuid[]);
select e2e.eq('merge: no target left on a merged-away deal', (select count(*) from (select target_id from public.note_targets union all select target_id from public.task_targets) x where target_id in ('00000000-0000-0000-0000-000000130d03','00000000-0000-0000-0000-000000130d04','00000000-0000-0000-0000-000000130d09')), 0::bigint);
select e2e.ok('merge: merged deals soft-deleted', (select count(*) = 3 from public.deals where id in ('00000000-0000-0000-0000-000000130d03','00000000-0000-0000-0000-000000130d04','00000000-0000-0000-0000-000000130d09') and deleted_at is not null));

-- (6) purge_deals keeps items with a surviving deal (open mode): p = d5 (purged), survivor = d6
insert into public.notes(id, deal_id, title, created_by) values
 ('00000000-0000-0000-0000-000000130b31', '00000000-0000-0000-0000-000000130d05', 'PN-shared', :'m1'),
 ('00000000-0000-0000-0000-000000130b32', '00000000-0000-0000-0000-000000130d05', 'PN-only-purged', :'m1'),
 ('00000000-0000-0000-0000-000000130b33', '00000000-0000-0000-0000-000000130d06', 'PN-survivor-primary', :'m1');
insert into public.note_targets(note_id, target_type, target_id) values
 ('00000000-0000-0000-0000-000000130b31', 'deal', '00000000-0000-0000-0000-000000130d05'),
 ('00000000-0000-0000-0000-000000130b31', 'deal', '00000000-0000-0000-0000-000000130d06'),
 ('00000000-0000-0000-0000-000000130b32', 'deal', '00000000-0000-0000-0000-000000130d05'),
 ('00000000-0000-0000-0000-000000130b33', 'deal', '00000000-0000-0000-0000-000000130d06'),
 ('00000000-0000-0000-0000-000000130b33', 'deal', '00000000-0000-0000-0000-000000130d05');
insert into public.tasks(id, deal_id, title, user_id) values
 ('00000000-0000-0000-0000-000000130e31', '00000000-0000-0000-0000-000000130d05', 'PT-shared', :'m1'),
 ('00000000-0000-0000-0000-000000130e32', '00000000-0000-0000-0000-000000130d05', 'PT-only-purged', :'m1');
insert into public.task_targets(task_id, target_type, target_id) values
 ('00000000-0000-0000-0000-000000130e31', 'deal', '00000000-0000-0000-0000-000000130d05'),
 ('00000000-0000-0000-0000-000000130e31', 'deal', '00000000-0000-0000-0000-000000130d06'),
 ('00000000-0000-0000-0000-000000130e32', 'deal', '00000000-0000-0000-0000-000000130d05');
update public.deals set deleted_at = now() where id = '00000000-0000-0000-0000-000000130d05';
select e2e.as_user('authenticated', :'m1') \g /dev/null
select e2e.eq('open/purge_deals returns 1', public.purge_deals(array['00000000-0000-0000-0000-000000130d05']::uuid[]), 1);
reset role;
select e2e.eq('purge: note linked to a surviving deal lives, legacy deal_id moved', (select deal_id from public.notes where id = '00000000-0000-0000-0000-000000130b31'), '00000000-0000-0000-0000-000000130d06'::uuid);
select e2e.eq('purge: only the purged target dropped from the shared note', (select array_agg(target_id) from public.note_targets where note_id = '00000000-0000-0000-0000-000000130b31'), array['00000000-0000-0000-0000-000000130d06']::uuid[]);
select e2e.eq('purge: note with only purged targets deleted', (select count(*) from public.notes where id = '00000000-0000-0000-0000-000000130b32'), 0::bigint);
select e2e.eq('purge: note whose primary survives is untouched, purged secondary link dropped', (select deal_id::text || ':' || (select count(*) from public.note_targets where note_id = n.id) from public.notes n where id = '00000000-0000-0000-0000-000000130b33'), '00000000-0000-0000-0000-000000130d06:1');
select e2e.eq('purge: task linked to a surviving deal lives, legacy deal_id moved', (select deal_id from public.tasks where id = '00000000-0000-0000-0000-000000130e31'), '00000000-0000-0000-0000-000000130d06'::uuid);
select e2e.eq('purge: shared task keeps only the surviving target', (select array_agg(target_id) from public.task_targets where task_id = '00000000-0000-0000-0000-000000130e31'), array['00000000-0000-0000-0000-000000130d06']::uuid[]);
select e2e.eq('purge: task with only purged targets deleted', (select count(*) from public.tasks where id = '00000000-0000-0000-0000-000000130e32'), 0::bigint);
select e2e.eq('purge: no dangling target on the purged deal', (select count(*) from (select target_id from public.note_targets union all select target_id from public.task_targets) x where target_id = '00000000-0000-0000-0000-000000130d05'), 0::bigint);

-- (7) custom field keys unique per workspace (shared null-workspace rows collide only with each other)
insert into public.deal_field_definitions(workspace_id, key, label, entity_type) values (:'ws1', 'region', 'Region', 'deal');
select e2e.passes('fields: same key in another workspace allowed', format($$insert into public.deal_field_definitions(workspace_id, key, label, entity_type) values (%L, 'region', 'Region', 'deal')$$, :'ws2'));
select e2e.raises('fields: same key twice in one workspace rejected', format($$insert into public.deal_field_definitions(workspace_id, key, label, entity_type) values (%L, 'region', 'Dup', 'deal')$$, :'ws1'), '23505');
select e2e.passes('fields: same key, other entity_type allowed', format($$insert into public.deal_field_definitions(workspace_id, key, label, entity_type) values (%L, 'region', 'Region', 'contact')$$, :'ws1'));
select e2e.passes('fields: shared (null workspace) key allowed next to workspace ones', $$insert into public.deal_field_definitions(workspace_id, key, label, entity_type) values (null, 'region', 'Shared', 'deal')$$);
select e2e.raises('fields: shared key collides only with shared', $$insert into public.deal_field_definitions(workspace_id, key, label, entity_type) values (null, 'region', 'Shared2', 'deal')$$, '23505');
select e2e.ok('fields: old global unique constraint/index on (key, entity_type) is gone', not exists (
  select 1 from pg_index i where i.indrelid = 'public.deal_field_definitions'::regclass and i.indisunique and not i.indisprimary and i.indexprs is null and i.indnatts <= 2));
select e2e.ok('index: deals(company_id, deleted_at) exists', exists (select 1 from pg_indexes where tablename = 'deals' and indexdef like '%(company_id, deleted_at)%'));

-- =============================== WORKSPACE MODE ===========================================================
select e2e.as_user('service_role') \g /dev/null
select e2e.eq('switch to workspace mode', public.set_rls_mode('workspace'), 'workspace');
reset role;

-- (1) workflow RPCs are scoped to the caller's workspace
select e2e.as_user('authenticated', :'mg') \g /dev/null
select e2e.passes('ws/manager: publish own-workspace workflow', $$select public.publish_workflow_version('00000000-0000-0000-0000-000000130601', 'mine')$$);
select e2e.raises('ws/manager: publish other-workspace workflow -> P0002', $$select public.publish_workflow_version('00000000-0000-0000-0000-000000130602', 'x')$$, 'P0002');
select e2e.raises('ws/manager: restore other-workspace workflow -> P0002', $$select public.restore_workflow_version('00000000-0000-0000-0000-000000130602', 1)$$, 'P0002');
select e2e.raises('ws/manager: rotate other-workspace webhook -> P0002', $$select public.rotate_workflow_webhook_token('00000000-0000-0000-0000-000000130602', true)$$, 'P0002');
select e2e.raises('ws/manager: disable other-workspace webhook -> P0002', $$select public.rotate_workflow_webhook_token('00000000-0000-0000-0000-000000130602', false)$$, 'P0002');
select e2e.raises('ws/manager: read other-workspace webhook token -> P0002', $$select * from public.get_workflow_webhook('00000000-0000-0000-0000-000000130602')$$, 'P0002');
select e2e.raises('ws/manager: unknown workflow -> P0002', $$select public.publish_workflow_version(gen_random_uuid(), 'x')$$, 'P0002');
select e2e.passes('ws/manager: restore own-workspace workflow', $$select public.restore_workflow_version('00000000-0000-0000-0000-000000130601', 1)$$);
select e2e.ok('ws/manager: rotate own-workspace webhook returns a token', (select length(public.rotate_workflow_webhook_token('00000000-0000-0000-0000-000000130601', true)) >= 32));
select e2e.eq('ws/manager: read own-workspace webhook', (select count(*) from public.get_workflow_webhook('00000000-0000-0000-0000-000000130601')), 1::bigint);
select e2e.passes('ws/manager: owner-less (legacy) workflow still reachable', $$select public.publish_workflow_version('00000000-0000-0000-0000-000000130603', 'legacy')$$);
reset role;
select e2e.ok('ws: other-workspace workflow untouched (only v1 + the open-mode v2, token intact, name not restored)', (select count(*) = 2 from public.workflow_versions where workflow_id = '00000000-0000-0000-0000-000000130602')
  and (select token = 'ws2-secret-token' from public.workflow_webhooks where workflow_id = '00000000-0000-0000-0000-000000130602'));
select e2e.as_user('authenticated', :'bm') \g /dev/null
select e2e.raises('ws2/manager: publish ws1 workflow -> P0002', $$select public.publish_workflow_version('00000000-0000-0000-0000-000000130601', 'x')$$, 'P0002');
select e2e.raises('ws2/manager: read ws1 webhook -> P0002', $$select * from public.get_workflow_webhook('00000000-0000-0000-0000-000000130601')$$, 'P0002');
select e2e.eq('ws2/manager: reads own webhook token', (select token from public.get_workflow_webhook('00000000-0000-0000-0000-000000130602')), 'ws2-secret-token');
reset role;
select e2e.as_user('authenticated', :'m1') \g /dev/null
select e2e.raises('ws/member: still denied by role (42501)', $$select public.publish_workflow_version('00000000-0000-0000-0000-000000130601', 'x')$$, '42501');
reset role;

-- (2) storage: deal-attachments / contact-documents scoped to deal / contact access
select e2e.as_user('authenticated', :'m1') \g /dev/null
select e2e.eq('ws/member: deal-attachments read limited to visible deals', e2e.cnt($$select 1 from storage.objects where bucket_id = 'deal-attachments'$$), 1::bigint);
select e2e.eq('ws/member: contact-documents read limited to visible contacts', e2e.cnt($$select 1 from storage.objects where bucket_id = 'contact-documents'$$), 1::bigint);
select e2e.passes('ws/member: write deal-attachments for visible deal', $$insert into storage.objects(bucket_id, name) values ('deal-attachments', '00000000-0000-0000-0000-000000130d01/new.pdf')$$);
select e2e.raises('ws/member: write deal-attachments for other-workspace deal denied', $$insert into storage.objects(bucket_id, name) values ('deal-attachments', '00000000-0000-0000-0000-000000130d90/no.pdf')$$, '42501');
select e2e.raises('ws/member: write deal-attachments with non-uuid path denied', $$insert into storage.objects(bucket_id, name) values ('deal-attachments', 'loose.pdf')$$, '42501');
select e2e.passes('ws/member: write contact-documents for visible contact', $$insert into storage.objects(bucket_id, name) values ('contact-documents', '00000000-0000-0000-0000-000000130c01/new.pdf')$$);
select e2e.raises('ws/member: write contact-documents for other-workspace contact denied', $$insert into storage.objects(bucket_id, name) values ('contact-documents', '00000000-0000-0000-0000-000000130c90/no.pdf')$$, '42501');
select e2e.eq('ws/member: delete other-workspace deal-attachment -> 0 rows', e2e.dml($$delete from storage.objects where bucket_id = 'deal-attachments' and name like '00000000-0000-0000-0000-000000130d90/%'$$), 0::bigint);
select e2e.eq('ws/member: delete other-workspace contact-document -> 0 rows', e2e.dml($$delete from storage.objects where bucket_id = 'contact-documents' and name like '00000000-0000-0000-0000-000000130c90/%'$$), 0::bigint);
select e2e.eq('ws/member: delete own-deal attachment', e2e.dml($$delete from storage.objects where bucket_id = 'deal-attachments' and name = '00000000-0000-0000-0000-000000130d01/new.pdf'$$), 1::bigint);
reset role;
select e2e.as_user('authenticated', :'m2') \g /dev/null
select e2e.eq('ws/other member: reads contact-documents of a colleague contact', e2e.cnt($$select 1 from storage.objects where bucket_id = 'contact-documents' and name like '00000000-0000-0000-0000-000000130c01/%'$$), 2::bigint);
select e2e.eq('ws/other member: cannot delete a colleague contact document', e2e.dml($$delete from storage.objects where bucket_id = 'contact-documents' and name like '00000000-0000-0000-0000-000000130c01/%'$$), 0::bigint);
reset role;
select e2e.as_user('authenticated', :'v1') \g /dev/null
select e2e.raises('ws/viewer: write deal-attachments denied', $$insert into storage.objects(bucket_id, name) values ('deal-attachments', '00000000-0000-0000-0000-000000130d01/v.pdf')$$, '42501');
select e2e.eq('ws/viewer: can read', e2e.cnt($$select 1 from storage.objects where bucket_id = 'deal-attachments'$$), 1::bigint);
reset role;
select e2e.as_user('authenticated', :'bn') \g /dev/null
select e2e.eq('ws2/member: deal-attachments only their workspace', e2e.cnt($$select 1 from storage.objects where bucket_id = 'deal-attachments'$$), 1::bigint);
select e2e.eq('ws2/member: contact-documents only their workspace', e2e.cnt($$select 1 from storage.objects where bucket_id = 'contact-documents'$$), 1::bigint);
reset role;
select e2e.as_user('anon') \g /dev/null
select e2e.eq('ws/anon: no access to private buckets', e2e.cnt($$select 1 from storage.objects where bucket_id in ('deal-attachments', 'contact-documents')$$), 0::bigint);
reset role;

-- (4) tasks: assignee + targets; notes: visible through any visible target (no recursion)
select e2e.as_user('authenticated', :'m1') \g /dev/null
select e2e.eq('ws/assignee: sees the standalone task assigned to them', e2e.cnt($$select 1 from public.tasks where id = '00000000-0000-0000-0000-000000130e11'$$), 1::bigint);
select e2e.eq('ws/member: sees task linked to a company of the workspace', e2e.cnt($$select 1 from public.tasks where id = '00000000-0000-0000-0000-000000130e12'$$), 1::bigint);
select e2e.eq('ws/member: does not see a colleague private standalone task', e2e.cnt($$select 1 from public.tasks where id = '00000000-0000-0000-0000-000000130e13'$$), 0::bigint);
select e2e.eq('ws/assignee: can complete the assigned task', e2e.dml($$update public.tasks set status = 'done' where id = '00000000-0000-0000-0000-000000130e11'$$), 1::bigint);
select e2e.eq('ws/member: cannot update a task that is merely visible via a target', e2e.dml($$update public.tasks set status = 'done' where id = '00000000-0000-0000-0000-000000130e12'$$), 0::bigint);
select e2e.eq('ws/member: cannot update an unrelated task', e2e.dml($$update public.tasks set status = 'done' where id = '00000000-0000-0000-0000-000000130e13'$$), 0::bigint);
select e2e.eq('ws/member: company-only note of a colleague is visible', e2e.cnt($$select 1 from public.notes where id = '00000000-0000-0000-0000-000000130b11'$$), 1::bigint);
select e2e.eq('ws/member: other-workspace company note invisible', e2e.cnt($$select 1 from public.notes where id = '00000000-0000-0000-0000-000000130b12'$$), 0::bigint);
select e2e.eq('ws/member: untargeted colleague note invisible', e2e.cnt($$select 1 from public.notes where id = '00000000-0000-0000-0000-000000130b13'$$), 0::bigint);
select e2e.eq('ws/member: note_targets select (no recursion) sees visible note targets', e2e.cnt($$select 1 from public.note_targets where note_id = '00000000-0000-0000-0000-000000130b11'$$), 1::bigint);
select e2e.eq('ws/member: task_targets select (no recursion)', e2e.cnt($$select 1 from public.task_targets where task_id = '00000000-0000-0000-0000-000000130e12'$$), 1::bigint);
select e2e.eq('ws/member: cannot edit a note visible only via a company target', e2e.dml($$update public.notes set title = 'hack' where id = '00000000-0000-0000-0000-000000130b11'$$), 0::bigint);
reset role;
select e2e.as_user('authenticated', :'bn') \g /dev/null
select e2e.eq('ws2/member: sees their company-only note', e2e.cnt($$select 1 from public.notes where id = '00000000-0000-0000-0000-000000130b12'$$), 1::bigint);
select e2e.eq('ws2/member: ws1 company note invisible', e2e.cnt($$select 1 from public.notes where id = '00000000-0000-0000-0000-000000130b11'$$), 0::bigint);
select e2e.eq('ws2/member: ws1 assigned/company tasks invisible', e2e.cnt($$select 1 from public.tasks where id in ('00000000-0000-0000-0000-000000130e11','00000000-0000-0000-0000-000000130e12')$$), 0::bigint);
reset role;
select e2e.as_user('authenticated', :'v1') \g /dev/null
select e2e.eq('ws/viewer: reads company-linked note', e2e.cnt($$select 1 from public.notes where id = '00000000-0000-0000-0000-000000130b11'$$), 1::bigint);
reset role;
select e2e.as_user('anon') \g /dev/null
select e2e.eq('ws/anon: no notes', e2e.cnt($$select 1 from public.notes$$), 0::bigint);
select e2e.eq('ws/anon: no tasks', e2e.cnt($$select 1 from public.tasks$$), 0::bigint);
reset role;

-- (5) merge_deals in workspace mode: keep = d7, merge = d8 (second note shared with a colleague deal d2)
insert into public.notes(id, deal_id, title, created_by) values ('00000000-0000-0000-0000-000000130b41', '00000000-0000-0000-0000-000000130d02', 'WMN', :'m2');
insert into public.note_targets(note_id, target_type, target_id) values
 ('00000000-0000-0000-0000-000000130b41', 'deal', '00000000-0000-0000-0000-000000130d02'),
 ('00000000-0000-0000-0000-000000130b41', 'deal', '00000000-0000-0000-0000-000000130d08'),
 ('00000000-0000-0000-0000-000000130b41', 'deal', '00000000-0000-0000-0000-000000130d07');
insert into public.tasks(id, deal_id, title, user_id) values ('00000000-0000-0000-0000-000000130e41', '00000000-0000-0000-0000-000000130d02', 'WMT', :'m2');
insert into public.task_targets(task_id, target_type, target_id) values
 ('00000000-0000-0000-0000-000000130e41', 'deal', '00000000-0000-0000-0000-000000130d02'),
 ('00000000-0000-0000-0000-000000130e41', 'deal', '00000000-0000-0000-0000-000000130d08');
select e2e.as_user('authenticated', :'bn') \g /dev/null
select e2e.raises('ws2/member: merge across workspaces still denied', $$select public.merge_deals('00000000-0000-0000-0000-000000130d07', array['00000000-0000-0000-0000-000000130d08']::uuid[])$$, '42501');
reset role;
select e2e.as_user('authenticated', :'m1') \g /dev/null
select e2e.passes('ws/member: merge_deals', $$select public.merge_deals('00000000-0000-0000-0000-000000130d07', array['00000000-0000-0000-0000-000000130d08']::uuid[])$$);
reset role;
select e2e.eq('ws merge: note targets deduped against survivor and repointed', (select array_agg(target_id order by target_id) from public.note_targets where note_id = '00000000-0000-0000-0000-000000130b41'), array['00000000-0000-0000-0000-000000130d02','00000000-0000-0000-0000-000000130d07']::uuid[]);
select e2e.eq('ws merge: task target repointed to the survivor', (select array_agg(target_id order by target_id) from public.task_targets where task_id = '00000000-0000-0000-0000-000000130e41'), array['00000000-0000-0000-0000-000000130d02','00000000-0000-0000-0000-000000130d07']::uuid[]);

-- (6) purge_deals in workspace mode: purged = da, survivor = db; note legacy-linked to da, targets (da, db)
update public.deals set deleted_at = now() where id = '00000000-0000-0000-0000-000000130d0a';
insert into public.notes(id, deal_id, title, created_by) values
 ('00000000-0000-0000-0000-000000130b51', '00000000-0000-0000-0000-000000130d0a', 'WPN-shared', :'m1'),
 ('00000000-0000-0000-0000-000000130b52', '00000000-0000-0000-0000-000000130d0a', 'WPN-only', :'m1');
insert into public.note_targets(note_id, target_type, target_id) values
 ('00000000-0000-0000-0000-000000130b51', 'deal', '00000000-0000-0000-0000-000000130d0a'),
 ('00000000-0000-0000-0000-000000130b51', 'deal', '00000000-0000-0000-0000-000000130d0b'),
 ('00000000-0000-0000-0000-000000130b52', 'deal', '00000000-0000-0000-0000-000000130d0a');
insert into public.tasks(id, deal_id, title, user_id) values
 ('00000000-0000-0000-0000-000000130e51', '00000000-0000-0000-0000-000000130d0a', 'WPT-shared', :'m1'),
 ('00000000-0000-0000-0000-000000130e52', '00000000-0000-0000-0000-000000130d0a', 'WPT-only', :'m1');
insert into public.task_targets(task_id, target_type, target_id) values
 ('00000000-0000-0000-0000-000000130e51', 'deal', '00000000-0000-0000-0000-000000130d0a'),
 ('00000000-0000-0000-0000-000000130e51', 'deal', '00000000-0000-0000-0000-000000130d0b'),
 ('00000000-0000-0000-0000-000000130e52', 'deal', '00000000-0000-0000-0000-000000130d0a');
select e2e.as_user('authenticated', :'bn') \g /dev/null
select e2e.raises('ws2/member: purging another workspace deal denied', $$select public.purge_deals(array['00000000-0000-0000-0000-000000130d0a']::uuid[])$$, '42501');
reset role;
select e2e.as_user('authenticated', :'m1') \g /dev/null
select e2e.eq('ws/member: purge_deals', public.purge_deals(array['00000000-0000-0000-0000-000000130d0a']::uuid[]), 1);
reset role;
select e2e.eq('ws purge: shared note survives on the other deal', (select deal_id from public.notes where id = '00000000-0000-0000-0000-000000130b51'), '00000000-0000-0000-0000-000000130d0b'::uuid);
select e2e.eq('ws purge: shared note keeps one target (the survivor)', (select array_agg(target_id) from public.note_targets where note_id = '00000000-0000-0000-0000-000000130b51'), array['00000000-0000-0000-0000-000000130d0b']::uuid[]);
select e2e.eq('ws purge: note with no surviving target deleted', (select count(*) from public.notes where id = '00000000-0000-0000-0000-000000130b52'), 0::bigint);
select e2e.eq('ws purge: shared task survives on the other deal', (select deal_id from public.tasks where id = '00000000-0000-0000-0000-000000130e51'), '00000000-0000-0000-0000-000000130d0b'::uuid);
select e2e.eq('ws purge: task with no surviving target deleted', (select count(*) from public.tasks where id = '00000000-0000-0000-0000-000000130e52'), 0::bigint);

-- (10) api_keys in workspace mode
select e2e.raises('ws: api key without workspace rejected in workspace mode', $$insert into public.api_keys(name, prefix, key_hash) values ('nows', 'p', 'h-nows3')$$, '23514');

-- (11) clone_deal(include_related) copies items linked only through targets (workspace mode, then open below)
insert into public.notes(id, title, created_by) values ('00000000-0000-0000-0000-000000130b61', 'CL-secondary-note', :'m1');
insert into public.note_targets(note_id, target_type, target_id) values ('00000000-0000-0000-0000-000000130b61', 'deal', '00000000-0000-0000-0000-000000130d0c');
insert into public.notes(id, deal_id, title, created_by) values ('00000000-0000-0000-0000-000000130b62', '00000000-0000-0000-0000-000000130d0c', 'CL-legacy-note', :'m1');
insert into public.note_targets(note_id, target_type, target_id) values ('00000000-0000-0000-0000-000000130b62', 'deal', '00000000-0000-0000-0000-000000130d0c');
insert into public.tasks(id, title, user_id) values ('00000000-0000-0000-0000-000000130e61', 'CL-secondary-task', :'m1');
insert into public.task_targets(task_id, target_type, target_id) values ('00000000-0000-0000-0000-000000130e61', 'deal', '00000000-0000-0000-0000-000000130d0c');
select e2e.as_user('authenticated', :'m1') \g /dev/null
select public.clone_deal('00000000-0000-0000-0000-000000130d0c', true) as clone1 \gset
reset role;
select e2e.eq('ws clone: secondary + legacy notes copied once each', (select count(*) from public.notes n where n.title in ('CL-secondary-note', 'CL-legacy-note') and n.id not in ('00000000-0000-0000-0000-000000130b61', '00000000-0000-0000-0000-000000130b62')), 2::bigint);
select e2e.eq('ws clone: copied notes target the NEW deal', (select count(*) from public.note_targets nt join public.notes n on n.id = nt.note_id where nt.target_type = 'deal' and nt.target_id = :'clone1'::uuid and n.title like 'CL-%'), 2::bigint);
select e2e.eq('ws clone: secondary task copied with a target on the new deal', (select count(*) from public.tasks k join public.task_targets tt on tt.task_id = k.id where k.title = 'CL-secondary-task' and tt.target_id = :'clone1'::uuid), 1::bigint);
select e2e.eq('ws clone: originals keep their links', (select count(*) from public.note_targets where target_id = '00000000-0000-0000-0000-000000130d0c'), 2::bigint);
select e2e.as_user('authenticated', :'bn') \g /dev/null
select e2e.raises('ws2/member: cannot clone a ws1 deal (hidden by RLS -> not found)', $$select public.clone_deal('00000000-0000-0000-0000-000000130d0c', true)$$, 'P0002');
reset role;

-- back to open mode: assignee/target visibility is open anyway; the open policies are unchanged
select e2e.as_user('service_role') \g /dev/null
select e2e.eq('rollback to open', public.set_rls_mode('open'), 'open');
reset role;
select e2e.as_user('authenticated', :'bn') \g /dev/null
select e2e.eq('open again: any signed-in user reads notes', e2e.cnt($$select 1 from public.notes where id = '00000000-0000-0000-0000-000000130b11'$$), 1::bigint);
reset role;
select e2e.as_user('authenticated', :'m1') \g /dev/null
select public.clone_deal('00000000-0000-0000-0000-000000130d0c', true) as clone2 \gset
reset role;
select e2e.eq('open clone: secondary note copied again (2 copies per title now)', (select count(*) from public.notes where title = 'CL-secondary-note'), 3::bigint);
select e2e.eq('open clone: copy targets the new deal', (select count(*) from public.note_targets nt join public.notes n on n.id = nt.note_id where nt.target_id = :'clone2'::uuid and n.title = 'CL-secondary-note'), 1::bigint);
select e2e.as_user('authenticated', :'bn') \g /dev/null
select e2e.eq('open again: storage read open', e2e.cnt($$select 1 from storage.objects where bucket_id = 'contact-documents'$$) >= 2, true);
reset role;

select case when to_regclass('public.contact_embeddings') is null
  then 'UNTESTED contact_embeddings open-mode authenticated read (pgvector not installed in this Postgres)'
  else e2e.ok('contact_embeddings: open-mode read policy includes authenticated', exists (select 1 from pg_policies where tablename = 'contact_embeddings' and policyname = 'contact_embeddings_select_open' and 'authenticated' = any(roles))) end;

rollback;

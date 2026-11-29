import path from 'node:path';
import fs from 'node:fs';
import { assert } from '../lib/util.mjs';
import { loadSchema, checkAudit } from '../lib/schemaCheck.mjs';

export const label = 'handlers vs migrations (table/column contract)';

/** Runs LAST (file name sorts after the others): every table/column any handler touched must exist in the migrations. */
export default async function ({ t, supa, REPO }) {
  const tables = loadSchema(path.join(REPO, 'supabase/migrations'));
  await t(`parsed ${tables.size} tables from migrations; audit has ${supa.audit.length} requests`, async () => { assert.ok(tables.size > 20); assert.ok(supa.audit.length > 50); });
  // Gaps owned by the SQL migrations (not fixable from netlify/functions). Remove an entry once a migration creates the table.
  const KNOWN_GAPS = [
  ];
  const all = checkAudit(supa.audit, tables);
  const problems = [];
  for (const p of all) {
    const gap = KNOWN_GAPS.find((g) => g.match.test(p));
    if (gap) t.skip(`known migration gap: ${p}`, gap.reason); else problems.push(p);
  }
  const seen = [...new Set(supa.audit.map((a) => a.table))].sort();
  await t(`all ${seen.length} touched tables/columns exist in supabase/migrations/*.sql`, async () => assert.deepEqual(problems, []));
  // tasks.status CHECK (migration 20260811000008): the stub rejects writes outside todo|in_progress|done (23514); producers must never emit the legacy values
  await t('tasks.status CHECK: the stub enforces todo|in_progress|done, and no task producer (functions / browser workflow engine) still writes open/pending/completed/closed', async () => {
    const hdr = { 'Content-Type': 'application/json', apikey: 'service-role-key', Authorization: 'Bearer service-role-key', Prefer: 'return=representation' };
    const bad = await fetch(`${supa.url}/rest/v1/tasks`, { method: 'POST', headers: hdr, body: JSON.stringify({ title: 'x', status: 'open' }) });
    assert.equal(bad.status, 400); assert.equal((await bad.json()).code, '23514');
    const good = await fetch(`${supa.url}/rest/v1/tasks`, { method: 'POST', headers: hdr, body: JSON.stringify({ title: 'x', status: 'todo' }) });
    assert.equal(good.status, 201);
    const files = [
      ...fs.readdirSync(path.join(REPO, 'netlify/functions')).filter((f) => /\.(ts|js)$/.test(f)).map((f) => path.join(REPO, 'netlify/functions', f)),
      path.join(REPO, 'src/services/workflowExecutionEngine.ts'),
    ];
    const offenders = [];
    for (const f of files) {
      const src = fs.readFileSync(f, 'utf8');
      for (const m of src.matchAll(/from\(['"]tasks['"]\)[\s\S]{0,200}?status:\s*['"](open|pending|completed|closed)['"]/g)) offenders.push(`${path.basename(f)}: ${m[0].replace(/\s+/g, ' ').slice(0, 80)}`);
      if (/table\s*=\s*['"]tasks['"][\s\S]{0,400}?status:\s*['"](open|pending|completed|closed)['"]/.test(src)) offenders.push(`${path.basename(f)}: create_task row`);
      if (/executeCreateTask[\s\S]{0,900}?status:\s*['"](open|pending|completed|closed)['"]/.test(src)) offenders.push(`${path.basename(f)}: executeCreateTask`);
    }
    assert.deepEqual(offenders, []);
  });
  t.note('tables touched', seen.join(', '));
}

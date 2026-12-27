/** HTTP check of the per-feature endpoints on the local AI server: catalog, one POST per task, alias, stream, error codes. */
const BASE = process.env.AI_BASE || 'http://127.0.0.1:8888';
let fail = 0;
const check = (ok, m) => { if (!ok) fail++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${m}`); };
const post = (p, body) => fetch(BASE + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) });

const cat = await (await fetch(`${BASE}/api/ai/tasks`)).json();
check(cat.ok && cat.tasks.length >= 30, `catalog lists ${cat.tasks?.length} tasks`);
check(Array.isArray(cat.endpoints) && cat.endpoints.length >= 10 && cat.endpoints.every((e) => e.path && e.methods?.length && e.description), `catalog lists ${cat.endpoints?.length} other AI endpoints`);
check(cat.tasks.every((t) => t.path === `/api/ai/tasks/${t.task}` && t.description), 'every task has its own path and a description');

for (const t of cat.tasks) {
  if (t.task === 'workspace_chat') continue; // needs a signed-in workspace
  const r = await post(t.path, { input: 'hello' });
  const j = await r.json().catch(() => ({}));
  check(r.status === 200 && j.ok && j.task === t.task && (!t.structured || (j.data && typeof j.data === 'object')), `POST ${t.path}`);
}

const alias = await (await post('/api/ai/tasks/email-sentiment', { input: 'great' })).json();
check(alias.ok && alias.task === 'email_sentiment', 'alias path resolves');

const s = await post('/api/ai/tasks/chat/stream', { input: 'hi' });
const txt = await s.text();
check(s.status === 200 && /event-stream/.test(s.headers.get('content-type')) && /"delta"/.test(txt) && /\[DONE\]/.test(txt), 'free-text task streams over SSE');
check((await post('/api/ai/tasks/email_sentiment/stream', { input: 'x' })).status === 400, 'structured task refuses /stream');
check((await post('/api/ai/tasks/nope', {})).status === 404, 'unknown task -> 404');
check((await post('/api/ai/tasks/chat', '{oops')).status === 400, 'bad JSON -> 400');
check((await fetch(`${BASE}/api/ai/tasks/chat`)).status === 405, 'GET on a task -> 405');
process.exit(fail ? 1 : 0);

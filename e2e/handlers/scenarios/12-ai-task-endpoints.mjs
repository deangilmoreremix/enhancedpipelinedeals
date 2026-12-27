import fs from 'node:fs';
import path from 'node:path';
import { assert, callV2, readSSE, jsonOf } from '../lib/util.mjs';

export const label = 'ai-tasks (one REST endpoint per AI feature)';

export default async function ({ t, openai, loadFunction, REPO }) {
  const tasks = (await loadFunction('ai-tasks')).default;
  const { TASKS, ALIASES } = await loadFunction('ai-gateway');
  const U = (p) => `http://localhost/api/ai/tasks${p}`;
  const lastResp = () => openai.last('/v1/responses').body;

  await t('ai-tasks: OPTIONS 204, auth required (401), GET catalog only', async () => {
    assert.equal((await callV2(tasks, { method: 'OPTIONS', url: U('') })).status, 204);
    for (const token of [null, 'bad']) assert.equal((await callV2(tasks, { method: 'GET', url: U(''), token })).status, 401);
    assert.equal((await callV2(tasks, { method: 'POST', url: U(''), body: {} })).status, 405);
    assert.equal((await callV2(tasks, { method: 'GET', url: U('/chat') })).status, 405);
  });

  await t('ai-tasks catalog lists every gateway task with its endpoint, aliases and capabilities', async () => {
    const r = await callV2(tasks, { method: 'GET', url: U('') });
    assert.equal(r.status, 200);
    const j = await jsonOf(r);
    assert.equal(j.ok, true);
    assert.deepEqual(j.tasks.map((x) => x.task).sort(), Object.keys(TASKS).sort());
    for (const x of j.tasks) {
      assert.equal(x.path, `/api/ai/tasks/${x.task}`);
      assert.equal(x.structured, !!TASKS[x.task].schema);
      assert.equal(x.streamable, !(TASKS[x.task].schema || TASKS[x.task].jsonObject));
      assert.equal(x.streamPath, x.streamable ? `${x.path}/stream` : null);
      assert.ok(x.description.length > 0, `${x.task} has a description`);
    }
    const sentiment = j.tasks.find((x) => x.task === 'email_sentiment');
    assert.ok(sentiment.aliases.includes('email-sentiment'));
    for (const [alias, target] of Object.entries(ALIASES)) assert.ok(j.tasks.find((x) => x.task === target).aliases.includes(alias), alias);
  });

  await t('ai-tasks: every task has a working POST endpoint (path decides the task; structured tasks return data)', async () => {
    for (const task of Object.keys(TASKS)) {
      if (task === 'workspace_chat') continue; // needs a signed-in workspace; covered by the workspace_chat scenario
      const r = await callV2(tasks, { url: U(`/${task}`), body: { input: 'hello', task: 'chat' } }); // body.task must be ignored
      const j = await jsonOf(r);
      assert.equal(r.status, 200, `${task}: ${JSON.stringify(j)}`);
      assert.equal(j.ok, true, task);
      assert.equal(j.task, task, `${task}: path wins over body.task`);
      if (TASKS[task].schema) assert.ok(j.data && typeof j.data === 'object', `${task}: structured data`);
      assert.equal(lastResp().model.length > 0, true);
    }
  });

  await t('ai-tasks: legacy aliases resolve to the same feature', async () => {
    const j = await jsonOf(await callV2(tasks, { url: U('/email-sentiment'), body: { input: 'great' } }));
    assert.equal(j.ok, true);
    assert.equal(j.task, 'email_sentiment');
  });

  await t('ai-tasks: unknown task 404 with the task list; bad JSON 400; extra path segments 404', async () => {
    const r = await callV2(tasks, { url: U('/nope'), body: {} });
    assert.equal(r.status, 404);
    assert.ok(Array.isArray((await jsonOf(r)).tasks));
    assert.equal((await callV2(tasks, { url: U('/chat'), body: '{oops' })).status, 400);
    assert.equal((await callV2(tasks, { url: U('/chat/other'), body: {} })).status, 404);
    assert.equal((await callV2(tasks, { url: U('/chat/stream/more'), body: {} })).status, 404);
  });

  await t('ai-tasks: unauthenticated POST is 401 before any model call', async () => {
    const before = openai.requests?.length;
    assert.equal((await callV2(tasks, { url: U('/chat'), body: { input: 'x' }, token: null })).status, 401);
    if (before !== undefined) assert.equal(openai.requests.length, before);
  });

  await t('ai-tasks: /{task}/stream streams free-text tasks as SSE with the task prompt; schema tasks are refused', async () => {
    openai.script(() => ({ text: 'Hello streaming world' }));
    const r = await callV2(tasks, { url: U('/chat/stream'), body: { input: 'hi' } });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'text/event-stream');
    const { frames } = await readSSE(r);
    assert.equal(frames.at(-1), '[DONE]');
    assert.equal(frames.filter((f) => f !== '[DONE]' && 'delta' in f).map((f) => f.delta).join(''), 'Hello streaming world');
    assert.match(lastResp().instructions, /SmartCRM/);
    const bad = await callV2(tasks, { url: U('/email_sentiment/stream'), body: { input: 'x' } });
    assert.equal(bad.status, 400);
  });

  await t('ai-tasks catalog also lists every other AI endpoint, and each one is served by a real function', async () => {
    const j = await jsonOf(await callV2(tasks, { method: 'GET', url: U('') }));
    assert.ok(Array.isArray(j.endpoints) && j.endpoints.length >= 10, 'endpoints listed');
    assert.equal(new Set(j.endpoints.map((e) => e.id)).size, j.endpoints.length, 'unique ids');
    const fnDir = path.join(REPO, 'netlify/functions');
    const files = fs.readdirSync(fnDir).filter((f) => /\.(ts|js)$/.test(f));
    const v1 = new Set(files.map((f) => f.replace(/\.(ts|js)$/, '')));
    const served = new Set();
    for (const f of files) {
      const src = fs.readFileSync(path.join(fnDir, f), 'utf8');
      for (const m of src.matchAll(/config\s*=\s*\{[^}]*path:\s*(\[[^\]]*\]|'[^']+')/g)) for (const q of m[1].matchAll(/'([^']+)'/g)) served.add(q[1].replace(/\/\*$/, ''));
    }
    const toml = fs.readFileSync(path.join(REPO, 'netlify.toml'), 'utf8');
    for (const m of toml.matchAll(/^from\s*=\s*"([^"]+)"/gm)) if (m[1] !== '/*') served.add(m[1]);
    for (const e of j.endpoints) {
      const fn = e.path.match(/^\/\.netlify\/functions\/([\w-]+)$/);
      assert.ok(fn ? v1.has(fn[1]) : served.has(e.path), `${e.id}: ${e.path} is not served by any function`);
      assert.ok(e.methods.length && e.description && e.request && e.response, `${e.id}: documented`);
      assert.ok(['gateway', 'stream', 'service'].includes(e.kind), `${e.id}: kind`);
    }
    for (const id of ['gateway', 'stream', 'embed', 'image', 'voice', 'compose-email', 'sdr-run', 'autopilot', 'skills', 'workflow-run']) assert.ok(j.endpoints.find((e) => e.id === id), id);
  });
}

#!/usr/bin/env node
/**
 * One-command AI end-to-end check (no API key needed):
 *   starts the local AI server (mock OpenAI unless OPENAI_API_KEY is set) + the Vite dev app,
 *   runs the offline smoke test and the browser checks, then shuts everything down.
 *   npm run test:ai:e2e
 */
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

const procs = [];
const start = (cmd, args, env = {}) => {
  const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...env } });
  let log = '';
  p.stdout.on('data', (d) => (log += d));
  p.stderr.on('data', (d) => (log += d));
  procs.push(p);
  return { p, log: () => log };
};
const run = (cmd, args, env = {}) =>
  new Promise((resolve) => {
    const p = spawn(cmd, args, { stdio: 'inherit', env: { ...process.env, ...env } });
    p.on('exit', (code) => resolve(code ?? 1));
  });
const until = async (fn, label, ms = 60000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try { if (await fn()) return; } catch { /* retry */ }
    await sleep(500);
  }
  throw new Error(`timed out waiting for ${label}`);
};
const up = (url) => async () => (await fetch(url)).status < 500;
const cleanup = () => procs.forEach((p) => { try { p.kill('SIGTERM'); } catch { /* gone */ } });
process.on('exit', cleanup);

let failed = 0;
try {
  const ai = start('node', ['scripts/dev-ai-server.mjs'], { AI_RATE_LIMIT_MULTIPLIER: '20' });
  const vite = start('npx', ['vite', '--port', '5173', '--host', '127.0.0.1'], {
    VITE_AI_GATEWAY_URL: 'http://127.0.0.1:8888/.netlify/functions/ai-gateway',
    VITE_AI_STREAM_URL: 'http://127.0.0.1:8888/api/ai/stream',
    VITE_AI_TASKS_URL: 'http://127.0.0.1:8888/api/ai/tasks',
  });
  // Second app instance with a (fake) Supabase URL so the signed-in calendar/email pages render; the browser script answers its REST calls itself.
  start('npx', ['vite', '--port', '5174', '--host', '127.0.0.1'], {
    VITE_SUPABASE_URL: 'http://127.0.0.1:54321',
    VITE_SUPABASE_ANON_KEY: 'e2e-anon',
    VITE_AI_GATEWAY_URL: 'http://127.0.0.1:8888/.netlify/functions/ai-gateway',
    VITE_AI_STREAM_URL: 'http://127.0.0.1:8888/api/ai/stream',
    VITE_AI_TASKS_URL: 'http://127.0.0.1:8888/api/ai/tasks',
  });
  await until(async () => (await fetch('http://127.0.0.1:8888/x', { method: 'OPTIONS' })).status === 204, 'AI server');
  await until(up('http://127.0.0.1:5173/'), 'Vite dev server');
  await until(up('http://127.0.0.1:5174/'), 'Vite dev server (Supabase-mocked)');
  const steps = [
    ['offline smoke (all gateway tasks, tools, streaming)', ['node', 'scripts/ai-smoke.mjs', '--offline']],
    ['browser: deal AI Toolkit', ['node', 'scripts/ai-ui-smoke.cjs', 'deal-1']],
    ['browser: contact toolkit + agent chat', ['node', 'scripts/ai-ui-smoke2.cjs']],
    ['browser: settings AI, views insights/export, deal management AI refresh', ['node', 'scripts/ai-ui-smoke3.cjs']],
    ['browser: Apps (video, heatmap, playbooks) + deal AI email composer', ['node', 'scripts/ai-ui-smoke5.cjs']],
    ['browser: calendar AI prep + email thread summary (Supabase mocked)', ['node', 'scripts/ai-ui-smoke4.cjs'], { APP_URL: 'http://127.0.0.1:5174' }],
    ['browser: deal AI assist / insights / assistant / pipeline', ['node', 'scripts/ai-ui-smoke6.cjs']],
    ['browser: AI goals, auto-enrich, SDR buttons, email draft, card toolbar', ['node', 'scripts/ai-ui-smoke7.cjs']],
    ['per-feature endpoints over HTTP', ['node', 'scripts/ai-endpoints-smoke.mjs']],
    ['browser: streaming over CORS', ['node', 'scripts/ai-stream-smoke.cjs']],
  ];
  for (const [name, [cmd, ...args], env] of steps) {
    console.log(`\n=== ${name} ===`);
    const code = await run(cmd, args, env);
    if (code) { failed++; console.log(`>>> FAILED: ${name}`); }
  }
  if (failed) console.log(`\nAI server log:\n${ai.log().slice(-1500)}`);
} catch (e) {
  failed++;
  console.error(e.message);
}
cleanup();
console.log(failed ? `\n${failed} step(s) failed` : '\nAll AI end-to-end checks passed');
process.exit(failed ? 1 : 0);

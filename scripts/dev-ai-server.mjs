#!/usr/bin/env node
/**
 * Local AI backend for development and key-less testing: serves the real Netlify AI functions (ai-gateway, ai-stream)
 * on http://127.0.0.1:8888 and, unless OPENAI_API_KEY is set, points them at scripts/mock-openai.mjs.
 *   node scripts/dev-ai-server.mjs            (mock OpenAI when no key; real OpenAI when OPENAI_API_KEY is set)
 *   VITE_AI_GATEWAY_URL=http://127.0.0.1:8888/.netlify/functions/ai-gateway VITE_AI_STREAM_URL=http://127.0.0.1:8888/api/ai/stream npm run dev
 */
import http from 'node:http';
import { build } from 'esbuild';
import { mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.env.AI_DEV_PORT) || 8888;

if (!process.env.OPENAI_API_KEY) {
  const { startMockOpenAI } = await import('./mock-openai.mjs');
  const { url } = await startMockOpenAI(0);
  process.env.OPENAI_BASE_URL = url;
  process.env.OPENAI_API_KEY = 'sk-offline-mock';
  console.log(`[dev-ai] no OPENAI_API_KEY: using the local Responses API stand-in at ${url}`);
}
process.env.AI_GATEWAY_ALLOW_UNAUTHENTICATED ??= 'true';

const cache = join(root, 'node_modules/.cache/ai-smoke');
mkdirSync(cache, { recursive: true });
const out = join(cache, 'dev-ai-entry.mjs');
await build({ entryPoints: [join(root, 'scripts/dev-ai-entry.ts')], outfile: out, bundle: true, platform: 'node', format: 'esm', target: 'node20', packages: 'external', absWorkingDir: root, logLevel: 'error' });
const { gateway, stream, tasks } = await import(pathToFileURL(out).href);

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type, Authorization', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' };

http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') { res.writeHead(204, CORS); return res.end(); }
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = Buffer.concat(chunks).toString();
  const url = req.url.split('?')[0];
  try {
    if (url === '/.netlify/functions/ai-gateway' || url === '/api/ai/gateway') {
      const r = await gateway({ httpMethod: req.method, headers: req.headers, body }, {});
      res.writeHead(r.statusCode, { ...CORS, ...r.headers });
      return res.end(r.body);
    }
    if (url === '/api/ai/tasks' || url.startsWith('/api/ai/tasks/')) {
      const r = await tasks(new Request(`http://localhost${req.url}`, { method: req.method, headers: req.headers, body: req.method === 'POST' ? body : undefined }));
      res.writeHead(r.status, { ...Object.fromEntries(Object.entries(CORS).map(([k, v]) => [k.toLowerCase(), v])), ...Object.fromEntries(r.headers) });
      if (!r.body) return res.end();
      const reader = r.body.getReader();
      for (;;) { const { done, value } = await reader.read(); if (done) break; res.write(value); }
      return res.end();
    }
    if (url === '/api/ai/stream') {
      const r = await stream(new Request(`http://localhost${url}`, { method: req.method, headers: req.headers, body: req.method === 'POST' ? body : undefined }));
      // Headers are case-insensitive: merge with lower-cased keys so a header is never sent twice (browsers reject a doubled Access-Control-Allow-Origin).
      res.writeHead(r.status, { ...Object.fromEntries(Object.entries(CORS).map(([k, v]) => [k.toLowerCase(), v])), ...Object.fromEntries(r.headers) });
      if (!r.body) return res.end();
      const reader = r.body.getReader();
      for (;;) { const { done, value } = await reader.read(); if (done) break; res.write(value); }
      return res.end();
    }
    res.writeHead(404, CORS); res.end('not found');
  } catch (e) {
    res.writeHead(500, { ...CORS, 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: String(e?.message || e) }));
  }
}).listen(port, '127.0.0.1', () => console.log(`[dev-ai] AI functions on http://127.0.0.1:${port}`));

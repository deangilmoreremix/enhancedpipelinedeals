/**
 * One REST endpoint per AI feature (Netlify Functions v2), all running on the OpenAI Responses API through the gateway.
 *
 *   GET  /api/ai/tasks                 catalog of every feature: task name, path, aliases, tier, structured/streamable/web search
 *   POST /api/ai/tasks/{task}          run a feature; body { input?, messages?, context?, contactId?, dealId?, tier?, ... }
 *                                      -> same JSON reply as the gateway: { ok, task, model, text, data, usage, id }
 *   POST /api/ai/tasks/{task}/stream   Server-Sent Events for free-text features (delegates to /api/ai/stream)
 *
 * {task} is a gateway task name or any of its legacy aliases. Auth, rate limiting, CRM context loading and strict structured
 * outputs are all the gateway's (rate limiting too: the delegate enforces it), so this file only routes.
 */
import { handler as gateway, TASKS, ALIASES, BASE } from './ai-gateway';
import streamHandler from './ai-stream';
import { authorize, CORS_HEADERS } from './_openai';

const JSON_HEADERS = { 'Content-Type': 'application/json', ...CORS_HEADERS };
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });

const PREFIX = '/api/ai/tasks';

/** Short human description: the task's system prompt without the shared preamble. */
const describe = (system: string) => system.replace(BASE, '').trim().replace(/\s+/g, ' ').slice(0, 200) || 'General SmartCRM assistant: free-form answers grounded in the context you send.';

export function catalog() {
  const aliasesOf = (t: string) => Object.entries(ALIASES).filter(([, v]) => v === t).map(([k]) => k);
  return Object.entries(TASKS).map(([task, def]) => ({
    task,
    path: `${PREFIX}/${task}`,
    streamPath: def.schema || def.jsonObject ? null : `${PREFIX}/${task}/stream`,
    aliases: aliasesOf(task),
    tier: def.tier,
    structured: !!def.schema,
    streamable: !(def.schema || def.jsonObject),
    webSearch: !!def.webSearch,
    description: describe(def.system),
  }));
}

export default async (req: Request): Promise<Response> => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS_HEADERS });
  const authHeader = req.headers.get('authorization') || undefined;
  if (!(await authorize(authHeader))) return reply(401, { ok: false, error: 'Unauthorized' });

  const url = new URL(req.url);
  const rest = url.pathname.startsWith(PREFIX) ? url.pathname.slice(PREFIX.length).replace(/^\/+|\/+$/g, '') : '';
  const [name, action, ...extra] = rest ? rest.split('/') : [];

  if (!name) {
    if (req.method !== 'GET') return reply(405, { ok: false, error: 'Method not allowed' });
    return reply(200, { ok: true, tasks: catalog() });
  }
  if (extra.length || (action && action !== 'stream')) return reply(404, { ok: false, error: 'Not found' });
  if (req.method !== 'POST') return reply(405, { ok: false, error: 'Method not allowed' });

  const task = ALIASES[name] || name;
  if (!TASKS[task]) return reply(404, { ok: false, error: `Unknown task: ${name}`, tasks: Object.keys(TASKS) });

  let body: Record<string, unknown>;
  try {
    const parsed = await req.json();
    body = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return reply(400, { ok: false, error: 'Invalid JSON body' });
  }
  body.task = task; // the path decides the task, never the body

  if (action === 'stream') {
    return streamHandler(new Request(new URL('/api/ai/stream', url), {
      method: 'POST',
      headers: req.headers,
      body: JSON.stringify(body),
    }));
  }

  const headers: Record<string, string> = {};
  req.headers.forEach((v, k) => { headers[k.toLowerCase()] = v; });
  const r: any = await gateway({ httpMethod: 'POST', headers, body: JSON.stringify(body) } as any, {} as any);
  return new Response(r.body ?? '', { status: r.statusCode ?? 200, headers: { ...JSON_HEADERS, ...(r.headers || {}) } });
};

export const config = { path: ['/api/ai/tasks', '/api/ai/tasks/*'] };

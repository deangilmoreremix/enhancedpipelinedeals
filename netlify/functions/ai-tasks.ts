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


export interface AIEndpointInfo {
  id: string;
  path: string;
  methods: string[];
  kind: 'gateway' | 'stream' | 'service';
  /** What the body / query carries. */
  request: string;
  /** What comes back. */
  response: string;
  streams: boolean;
  /** Needs the caller's Supabase rows (so it cannot run without a database). */
  needsDatabase: boolean;
  description: string;
}

/**
 * Every AI endpoint that is NOT one of the per-task routes: the generic gateway, the stream, and the separate services
 * (embeddings, images, voice, email composer, SDR agent, autopilot, skills, workflow runs). Paths are the public ones; the
 * contract test (e2e/handlers/scenarios/12-ai-task-endpoints.mjs) checks each one is actually served by a function.
 */
export const ENDPOINTS: AIEndpointInfo[] = [
  { id: 'gateway', path: '/api/ai/gateway', methods: ['POST'], kind: 'gateway', streams: false, needsDatabase: false,
    request: '{ task, input?, messages?, context?, dealId?, contactId?, tier?, tools?, ... } or { action: "status" }',
    response: '{ ok, task, text, data?, citations?, id }  (status: { ok, configured, tiers, tasks })',
    description: 'Generic gateway behind every task route. Also served at /.netlify/functions/ai-gateway.' },
  { id: 'stream', path: '/api/ai/stream', methods: ['POST'], kind: 'stream', streams: true, needsDatabase: false,
    request: '{ task?, input?, messages?, tools?, webSearch?, tier?, reasoningSummary? }',
    response: 'server-sent events: delta / reasoning / status / tool_call frames, then { done } and [DONE]',
    description: 'Real streaming from the Responses API for free-text tasks.' },
  { id: 'tasks', path: '/api/ai/tasks', methods: ['GET'], kind: 'gateway', streams: false, needsDatabase: false,
    request: '(none)', response: '{ ok, tasks[], endpoints[] }',
    description: 'This catalog. POST /api/ai/tasks/{task} runs one feature, POST /api/ai/tasks/{task}/stream streams it.' },
  { id: 'embed', path: '/api/ai/embed', methods: ['POST'], kind: 'service', streams: false, needsDatabase: true,
    request: '{ action: "index_contact", contactId } | { action: "search_contacts", query, limit? }',
    response: '{ ok, ... } (matches from match_contacts())',
    description: 'Contact embeddings (text-embedding-3-small) and semantic contact search.' },
  { id: 'image', path: '/api/ai/image', methods: ['POST'], kind: 'service', streams: false, needsDatabase: true,
    request: '{ action: "generate" | "edit", prompt, entityType?, entityId?, size?, quality?, background?, imageUrl?, mask? }',
    response: '{ ok, url }  (stored in the ai-images bucket)',
    description: 'Image generation and editing.' },
  { id: 'voice', path: '/api/ai/voice', methods: ['POST'], kind: 'service', streams: false, needsDatabase: true,
    request: '{ action: "speak", text, voice? } | { action: "transcribe", audioBase64 } | { action: "realtime_token" }',
    response: '{ url } | { text, languages } | { value, expires_at, model }',
    description: 'Text to speech, transcription and the ephemeral key for the realtime voice assistant.' },
  { id: 'compose-email', path: '/api/ai/compose-email', methods: ['POST'], kind: 'service', streams: true, needsDatabase: true,
    request: '{ contactId, dealId?, input?, personaId? }', response: 'server-sent events: data: {"content": "..."}',
    description: 'Streaming email composer grounded in the contact and deal rows.' },
  { id: 'sdr-run', path: '/api/sdr/run', methods: ['POST'], kind: 'service', streams: true, needsDatabase: true,
    request: '{ agentId, leadId, goal?, message?, stream?, resume? }',
    response: 'server-sent events: agent / delta / tool_called / handoff / approval_required / final / error',
    description: 'SDR agents (OpenAI Agents SDK) with human approval for sensitive tools.' },
  { id: 'autopilot', path: '/.netlify/functions/autopilot-run', methods: ['POST'], kind: 'service', streams: false, needsDatabase: true,
    request: '{ contactId }', response: '{ ... } (forwards to the autopilot trigger)',
    description: 'Runs the autopilot sequence for a contact.' },
  { id: 'skills', path: '/.netlify/functions/skills-api', methods: ['GET', 'POST'], kind: 'service', streams: false, needsDatabase: true,
    request: 'GET (list) | POST { skillId, contactId, goal? }', response: '{ skills[] } | { skillId, contactId, result }',
    description: 'Lists SDR agents and skills and runs one for a contact.' },
  { id: 'workflow-run', path: '/api/workflow/run', methods: ['POST'], kind: 'service', streams: false, needsDatabase: true,
    request: '{ action: "manual", workflowId, dealId } | { action: "rerun" | "resume", executionId }', response: '{ ok, ... }  (admin or manager role)',
    description: 'Runs a recorded workflow now; its ai_agent steps call the Responses API server-side.' },
];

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
    return reply(200, { ok: true, tasks: catalog(), endpoints: ENDPOINTS });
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

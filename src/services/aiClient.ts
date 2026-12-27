/**
 * Browser client for the server-side Responses API gateway
 * (netlify/functions/ai-gateway.ts). No OpenAI key ever reaches the browser.
 */
import { supabase } from '../lib/core/supabaseClient';
import { isDemoMode } from '../config/demoMode';

export type AITask =
  | 'chat'
  | 'contact_analyze'
  | 'lead_score'
  | 'email_compose'
  | 'web_research'
  | 'enrichment'
  | 'contact_public_enrichment'
  | 'company_public_enrichment'
  | 'social_discovery'
  | 'deal_analyze'
  | 'deal_automation'
  | 'contact_automation'
  | 'sales_coach'
  | 'transform_email'
  | 'case_study'
  | 'cta'
  | 'deal_risk'
  | 'playbooks'
  | 'video_script'
  | 'deal_assistant'
  | 'deal_goals'
  | 'workspace_chat'
  | 'email_sentiment'
  | 'email_summary'
  | 'agent_chat'
  | 'deal_predict'
  | 'deal_strategy'
  | 'call_script'
  | 'deal_health'
  | 'buying_signals'
  | 'duplicate_check'
  | 'meeting_prep'
  | 'view_insights'
  | 'thread_summary';

export interface AIToolCall {
  call_id: string;
  name: string;
  arguments: any;
}

export interface AICallOptions {
  input?: string | any[];
  messages?: Array<{ role: string; content: string }>;
  instructions?: string;
  context?: unknown;
  /** The gateway loads these rows from Supabase and adds them to the prompt context. */
  contactId?: string;
  dealId?: string;
  /** Web search bias: { country: 'US', city?, region?, timezone? } */
  userLocation?: { country?: string; city?: string; region?: string; timezone?: string };
  tier?: 'fast' | 'default' | 'deep' | string;
  effort?: 'none' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';
  maxOutputTokens?: number;
  temperature?: number;
  /** `chat` only: request a JSON object (instructions must mention JSON). */
  json?: boolean;
  /** Flat Responses function tools: { type:'function', name, description, parameters }. Executed by the caller. */
  tools?: any[];
  toolChoice?: any;
  /** Continue a stored response (send `function_call_output` items as `input`). */
  previousResponseId?: string;
  store?: boolean;
  signal?: AbortSignal;
}

export interface AIResult<T = any> {
  ok: boolean;
  task: string;
  model: string;
  id: string;
  /** Final text (`output_text`). */
  text: string;
  /** Parsed JSON for structured / json_object tasks. */
  data: T | null;
  usage: unknown;
  /** Function calls the model requested (execute, then continue with function_call_output). */
  tool_calls: AIToolCall[];
  /** Web sources used (url_citation annotations + consulted URLs) for search-backed tasks. */
  citations: Array<{ url: string; title: string | null }>;
}

export const AI_GATEWAY_URL: string =
  (import.meta as any).env?.VITE_AI_GATEWAY_URL || '/.netlify/functions/ai-gateway';

/** True streaming endpoint (Netlify Functions v2, netlify/functions/ai-stream.ts). The v1 gateway can only buffer. */
export const AI_STREAM_URL: string = (import.meta as any).env?.VITE_AI_STREAM_URL || '/api/ai/stream';

/** fetch() with the Supabase bearer token attached (for Netlify function calls). */
export async function authedFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers || {});
  const auth = await authHeader();
  if (auth.Authorization && !headers.has('Authorization')) headers.set('Authorization', auth.Authorization);
  return fetch(input, { ...init, headers });
}

export async function authHeader(): Promise<Record<string, string>> {
  let token: string | undefined;
  try {
    const { data } = await supabase.auth.getSession();
    token = data.session?.access_token;
  } catch {
    /* not signed in */
  }
  // Connected mode: functions require a real user JWT. The anon key is only a demo/unconfigured fallback.
  if (!token && isDemoMode()) token = (import.meta as any).env?.VITE_SUPABASE_ANON_KEY;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export class AIGatewayError extends Error {
  constructor(message: string, public status?: number) {
    super(message);
    this.name = 'AIGatewayError';
  }
}

export async function callAI<T = any>(task: AITask | string, opts: AICallOptions = {}): Promise<AIResult<T>> {
  const { signal, ...payload } = opts;
  const res = await fetch(AI_GATEWAY_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(await authHeader()) },
    body: JSON.stringify({ task, ...payload }),
    signal,
  });
  const body: any = await res.json().catch(() => ({}));
  if (!res.ok || body.ok === false) {
    throw new AIGatewayError(body.error || res.statusText || 'AI request failed', res.status);
  }
  return body as AIResult<T>;
}

export interface StreamDone {
  id: string;
  model: string;
  usage: unknown;
  citations: Array<{ url: string; title: string | null }>;
  incomplete?: string;
}

export interface StreamHandlers {
  /** Reasoning summary text (needs `reasoningSummary: true`). */
  onReasoning?: (delta: string) => void;
  /** Hosted tool progress, e.g. { tool: 'web_search', status: 'searching' }. */
  onStatus?: (s: { tool: string; status: string }) => void;
  /** The model asked for a client function. Run it, then continue with `previousResponseId` + a `function_call_output` input. */
  onToolCall?: (c: AIToolCall) => void;
  /** Final frame: response id (for `previousResponseId`), model, usage, citations. */
  onDone?: (d: StreamDone) => void;
}

/**
 * Streams a free-text task from the v2 streaming function (`/api/ai/stream`, Responses API `stream: true`).
 * Text deltas go to `onDelta`; the other event kinds go to `handlers`. Resolves with the full text.
 */
export async function streamAI(
  opts: AICallOptions & { task?: AITask | string; webSearch?: boolean; reasoningSummary?: boolean },
  onDelta: (delta: string) => void,
  handlers: StreamHandlers = {},
): Promise<string> {
  const { signal, ...payload } = opts;
  const res = await fetch(AI_STREAM_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(await authHeader()) },
    body: JSON.stringify(payload),
    signal,
  });
  if (!res.ok) {
    const body: any = await res.json().catch(() => ({}));
    throw new AIGatewayError(body.error || res.statusText, res.status);
  }
  const reader = res.body?.getReader();
  if (!reader) throw new AIGatewayError('Streaming not supported by this browser');
  const decoder = new TextDecoder();
  let buffer = '';
  let full = '';
  const handle = (frame: string) => {
    const line = frame.replace(/^data:\s*/, '').trim();
    if (!line || line === '[DONE]') return;
    let f: any;
    try {
      f = JSON.parse(line);
    } catch {
      return; // ignore malformed frame
    }
    if (f.error) throw new AIGatewayError(f.error);
    if (f.delta) {
      full += f.delta;
      onDelta(f.delta);
    } else if (f.reasoning) handlers.onReasoning?.(f.reasoning);
    else if (f.status) handlers.onStatus?.(f.status);
    else if (f.tool_call) handlers.onToolCall?.(f.tool_call);
    else if (f.done) handlers.onDone?.(f.done);
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const frames = buffer.split('\n\n');
    buffer = frames.pop() ?? '';
    frames.forEach(handle);
  }
  if (buffer.trim()) handle(buffer);
  return full;
}

/**
 * Tolerant JSON parse for free-text model replies: handles ```json fences and prose around the JSON.
 * (Tasks with a schema / json_object format already return clean JSON in `data`.)
 */
export function parseAIJson<T = any>(text: string): T {
  try {
    return JSON.parse(text) as T;
  } catch {
    const m = text.match(/\{[\s\S]*\}|\[[\s\S]*\]/);
    if (!m) throw new SyntaxError('AI response did not contain JSON');
    return JSON.parse(m[0]) as T;
  }
}


export interface AIStatus {
  configured: boolean;
  tiers: Record<'fast' | 'default' | 'deep', { model: string; effort: string }>;
  tasks: number;
}

/** Server-side AI configuration (is a key set, which model each tier uses). Does not call OpenAI. */
export async function getAIStatus(signal?: AbortSignal): Promise<AIStatus> {
  const res = await fetch(AI_GATEWAY_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(await authHeader()) },
    body: JSON.stringify({ action: 'status' }),
    signal,
  });
  const body: any = await res.json().catch(() => ({}));
  if (!res.ok || body.ok === false) throw new AIGatewayError(body.error || res.statusText || 'AI status request failed', res.status);
  return { configured: !!body.configured, tiers: body.tiers, tasks: Number(body.tasks) || 0 };
}

/** One tiny real round trip per tier; reports latency or the exact error. */
export async function testAITier(tier: 'fast' | 'default' | 'deep'): Promise<{ ok: boolean; ms: number; model?: string; error?: string }> {
  const t0 = Date.now();
  try {
    const r = await callAI('chat', { input: 'Reply with the single word OK.', tier, maxOutputTokens: 64 } as AICallOptions);
    return { ok: true, ms: Date.now() - t0, model: (r as any).model };
  } catch (e) {
    return { ok: false, ms: Date.now() - t0, error: (e as Error).message };
  }
}

export interface AITaskInfo {
  task: string;
  path: string;
  streamPath: string | null;
  aliases: string[];
  tier: 'fast' | 'default' | 'deep';
  structured: boolean;
  streamable: boolean;
  webSearch: boolean;
  description: string;
}

export interface AIEndpointInfo {
  id: string;
  path: string;
  methods: string[];
  kind: 'gateway' | 'stream' | 'service';
  request: string;
  response: string;
  streams: boolean;
  needsDatabase: boolean;
  description: string;
}

/** Base for the per-feature REST endpoints: POST {AI_TASKS_URL}/{task}[/stream], GET {AI_TASKS_URL} for the catalog. */
export const AI_TASKS_URL: string = (import.meta as any).env?.VITE_AI_TASKS_URL || '/api/ai/tasks';

async function fetchCatalog(signal?: AbortSignal): Promise<{ tasks: AITaskInfo[]; endpoints: AIEndpointInfo[] }> {
  const res = await fetch(AI_TASKS_URL, { headers: await authHeader(), signal });
  const body: any = await res.json().catch(() => ({}));
  if (!res.ok || body.ok === false) throw new AIGatewayError(body.error || res.statusText || 'AI task catalog request failed', res.status);
  if (!Array.isArray(body.tasks)) throw new AIGatewayError('AI task catalog is not available', res.status);
  return { tasks: body.tasks as AITaskInfo[], endpoints: Array.isArray(body.endpoints) ? (body.endpoints as AIEndpointInfo[]) : [] };
}

/** Every AI feature the server exposes, with its endpoint path. */
export async function listAITasks(signal?: AbortSignal): Promise<AITaskInfo[]> {
  return (await fetchCatalog(signal)).tasks;
}

/** The other AI endpoints (gateway, stream, embeddings, images, voice, email composer, SDR, autopilot, skills, workflow runs). */
export async function listAIEndpoints(signal?: AbortSignal): Promise<AIEndpointInfo[]> {
  return (await fetchCatalog(signal)).endpoints;
}

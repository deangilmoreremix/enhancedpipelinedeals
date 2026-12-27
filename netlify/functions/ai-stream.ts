/**
 * Streaming over the OpenAI Responses API (Netlify Functions v2: real streaming, not buffered).
 *
 * POST /api/ai/stream
 * Body: { task?, messages|input, context?, contactId?, dealId?, instructions?, tier?, effort?, maxOutputTokens?,
 *         tools?, toolChoice?, webSearch?, reasoningSummary?, previousResponseId?, store? }
 * `task` picks the gateway system prompt (free-text tasks only: schema / JSON tasks cannot stream usefully).
 *
 * SSE frames (one JSON object per `data:` line, terminated by `data: [DONE]`):
 *   {"delta": "..."}                         output_text delta
 *   {"reasoning": "..."}                     reasoning summary delta (when reasoningSummary: true)
 *   {"status": {"tool","status"}}            hosted tool progress (web_search searching / completed ...)
 *   {"tool_call": {call_id,name,arguments}}  the model asked for a client function (run it, then continue with
 *                                            previousResponseId + a function_call_output input item)
 *   {"done": {id,model,usage,citations,incomplete?}}
 *   {"error": "..."}
 */
import { authorize, rateLimited, respondStreamEvents, CORS_HEADERS, RespondOptions } from './_openai';
import { TASKS, clientTools, hasClientFunctionTools, loadCrmContext, buildInput } from './ai-gateway';

const JSON_HEADERS = { 'Content-Type': 'application/json', ...CORS_HEADERS };
const fail = (status: number, error: string) => new Response(JSON.stringify({ ok: false, error }), { status, headers: JSON_HEADERS });

export default async (req: Request): Promise<Response> => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (req.method !== 'POST') return fail(405, 'Method not allowed');
  const authHeader = req.headers.get('authorization') || undefined;
  if (!(await authorize(authHeader))) return fail(401, 'Unauthorized');
  if (rateLimited(req.headers.get('x-nf-client-connection-ip') || 'anon')) return fail(429, 'Rate limit exceeded');

  let body: any;
  try { body = await req.json(); } catch { return fail(400, 'Invalid JSON body'); }

  const task = String(body.task || 'chat');
  const def = TASKS[task];
  if (!def) return fail(400, `Unknown task: ${task}`);
  if (def.schema || def.jsonObject) return fail(400, `Task ${task} returns structured JSON; call /api/ai/gateway instead`);

  try {
    const crm = await loadCrmContext(body, authHeader);
    if (crm) body.context = { ...(body.context as object | undefined), ...crm };
  } catch (e) {
    console.warn('[ai-stream] CRM context load failed:', (e as Error).message);
  }

  const tools: any[] = [];
  if (def.webSearch || body.webSearch === true) {
    tools.push({ type: 'web_search', search_context_size: def.searchContext ?? 'medium', ...(body.userLocation ? { user_location: { type: 'approximate', ...body.userLocation } } : {}) });
  }
  tools.push(...(clientTools(body.tools) ?? []).filter((t) => t.type !== 'web_search' || !tools.length));

  const opts: RespondOptions = {
    tier: body.tier || def.tier,
    effort: body.effort,
    instructions: [def.system, body.instructions].filter(Boolean).join('\n\n'),
    input: buildInput(body),
    maxOutputTokens: Number(body.maxOutputTokens) || 2000,
    tools: tools.length ? tools : undefined,
    toolChoice: body.toolChoice,
    include: tools.some((t) => t.type === 'web_search') ? ['web_search_call.action.sources'] : undefined,
    previousResponseId: typeof body.previousResponseId === 'string' ? body.previousResponseId : undefined,
    store: typeof body.store === 'boolean' ? body.store : (typeof body.previousResponseId === 'string' || hasClientFunctionTools(body.tools)) ? true : undefined,
    reasoningSummary: body.reasoningSummary === true,
  };

  const enc = new TextEncoder();
  const frame = (o: unknown) => enc.encode(`data: ${JSON.stringify(o)}\n\n`);
  const readable = new ReadableStream({
    async start(controller) {
      try {
        for await (const ev of respondStreamEvents(opts)) {
          if (ev.type === 'delta') controller.enqueue(frame({ delta: ev.text }));
          else if (ev.type === 'reasoning') controller.enqueue(frame({ reasoning: ev.text }));
          else if (ev.type === 'status') controller.enqueue(frame({ status: { tool: ev.tool, status: ev.status } }));
          else if (ev.type === 'tool_call') controller.enqueue(frame({ tool_call: { call_id: ev.call_id, name: ev.name, arguments: ev.arguments } }));
          else if (ev.type === 'completed') {
            controller.enqueue(frame({ done: { id: ev.id, model: ev.model, usage: ev.usage ?? null, citations: ev.citations, ...(ev.incomplete ? { incomplete: ev.incomplete } : {}) } }));
          }
        }
      } catch (e: any) {
        controller.enqueue(frame({ error: e?.message || 'stream failed' }));
      }
      controller.enqueue(enc.encode('data: [DONE]\n\n'));
      controller.close();
    },
  });
  return new Response(readable, {
    headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', ...CORS_HEADERS },
  });
};

export const config = { path: '/api/ai/stream' };

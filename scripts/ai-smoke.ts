/**
 * AI smoke test: exercises every gateway task, tool calling and streaming against the real Responses API.
 * Run:  npm run test:ai                 (needs OPENAI_API_KEY)
 *       npm run test:ai -- --offline    (local Responses API stand-in: checks request shapes + SSE plumbing, NOT model quality)
 * Flags: --only=<regex>  --json  --verbose
 * Exit: 0 all passed, 1 failures, 2 no API key (and not --offline).
 */
import { handler as gateway, TASKS } from '../netlify/functions/ai-gateway';
import streamFn from '../netlify/functions/ai-stream';
import { MODEL_TIERS } from '../netlify/functions/_openai';

const args = process.argv.slice(2);
const flag = (n: string) => args.includes(`--${n}`);
const only = args.find((a) => a.startsWith('--only='))?.slice(7);
const offline = flag('offline');
const verbose = flag('verbose');

// ---------------------------------------------------------------------------------------------------------------------
// fixtures
// ---------------------------------------------------------------------------------------------------------------------
const contact = { id: 'c1', name: 'Dana Whitfield', title: 'VP Operations', company: 'Northwind Logistics', email: 'dana@northwind.example', industry: 'Logistics', status: 'qualified', interestLevel: 'high', notes: 'Asked about onboarding timeline; budget approved for Q3.' };
const deal = { id: 'd1', title: 'Northwind fleet analytics rollout', value: 48000, stage: 'proposal', probability: 55, priority: 'high', dueDate: '2026-03-31', notes: 'Legal review pending. Champion is Dana. Competitor: RouteIQ.' };
const email = 'Hi team, thanks for the demo. We loved the dashboards but the pricing is higher than RouteIQ and I need approval from finance by Friday. Can you send a revised quote and a security questionnaire? Dana';
const context = { contact, deal, recent_activity: [{ type: 'call', description: 'Discovery call, positive', created_at: '2026-01-10' }] };

const inputs: Record<string, Record<string, unknown>> = {
  email_sentiment: { input: email },
  buying_signals: { input: 'List the buying signals this contact data supports.', context },
  duplicate_check: { input: 'Are these two contacts the same person?', context: { record: { contact1: { name: 'Dana Lee', email: 'dana@northwind.example' }, contact2: { name: 'Dana L.', email: 'dana@northwind.example' } } } },
  email_summary: { input: `From: dana@northwind.example\nSubject: Revised quote\n\n${email}` },
  transform_email: { input: `Action: shorten\n\nEmail:\n${email}` },
  lead_score: { input: 'Mode: SQL', context },
  agent_chat: { messages: [{ role: 'user', content: 'What should I do next on this deal?' }], context: { agentPersonality: 'concise, upbeat', agentCapabilities: ['deal analysis'], record: context } },
  deal_assistant: { messages: [{ role: 'user', content: 'Should I raise the priority?' }], context },
  deal_predict: { input: 'Time horizon: 1month. Include confidence and factors.', context },
  deal_strategy: { input: 'Stage: proposal. Time constraint: urgent. Risk tolerance: low.', context },
  call_script: { input: 'Purpose: followup. Length: brief. Include objection handling.', context },
  deal_health: { input: 'Score the health of this deal.', context },
  meeting_prep: { input: 'Meeting: Pricing review\nLength: 30 minutes', context },
  view_insights: { input: 'Analyze this pipeline view.', context: { stages: [{ stage: 'proposal', deals: 3, value: 120000 }, { stage: 'negotiation', deals: 1, value: 48000 }], filters: [], overdue: 2 } },
  thread_summary: { input: `From: dana@northwind.example\n${email}\n\n---\n\nFrom: me\nSending the revised quote today.` },
  web_research: { input: 'Research Northwind Logistics (freight and fleet analytics buyer).', context },
  contact_public_enrichment: { input: 'Research this person.', context: { name: 'Satya Nadella', company: 'Microsoft', title: 'CEO', location: 'Redmond, WA' } },
  company_public_enrichment: { input: 'Research this company.', context: { name: 'Stripe', website: 'stripe.com' } },
  social_discovery: { input: 'Company: Stripe (stripe.com)' },
  workspace_chat: {},
};

// ---------------------------------------------------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------------------------------------------------
type Json = any;

/** Minimal JSON-Schema checker for the subset used by Structured Outputs (type, enum, properties, required, items). */
function validate(v: Json, s: Json, path = '$'): string[] {
  const errs: string[] = [];
  if (!s || typeof s !== 'object') return errs;
  const types = ([] as string[]).concat(s.type ?? []);
  if (types.length) {
    const actual = v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) && types.includes('integer') ? 'integer' : typeof v;
    if (!types.includes(actual)) return [`${path}: expected ${types.join('|')}, got ${actual}`];
  }
  if (s.enum && !s.enum.includes(v)) errs.push(`${path}: ${JSON.stringify(v)} not in enum`);
  if (v && typeof v === 'object' && !Array.isArray(v) && (s.properties || s.required)) {
    for (const k of s.required ?? []) if (!(k in v)) errs.push(`${path}.${k}: missing`);
    for (const k of Object.keys(v)) {
      if (s.properties && !(k in s.properties) && s.additionalProperties === false) errs.push(`${path}.${k}: unexpected`);
      else if (s.properties?.[k]) errs.push(...validate(v[k], s.properties[k], `${path}.${k}`));
    }
  }
  if (Array.isArray(v) && s.items) v.forEach((x, i) => errs.push(...validate(x, s.items, `${path}[${i}]`)));
  return errs;
}

async function gw(body: Json) {
  const res: any = await gateway({ httpMethod: 'POST', headers: { authorization: '' }, body: JSON.stringify(body) } as any, {} as any);
  const status = res.statusCode;
  let json: Json = {};
  try { json = JSON.parse(res.body || '{}'); } catch { /* keep {} */ }
  return { status, json, raw: res };
}

interface StreamResult { status: number; frames: Json[]; text: string; ms: number; firstDeltaMs: number | null; deltaCount: number; error?: string; body?: Json }
async function stream(body: Json): Promise<StreamResult> {
  const t0 = Date.now();
  const res = await streamFn(new Request('http://local/api/ai/stream', { method: 'POST', body: JSON.stringify(body) }));
  if (!res.ok || !res.headers.get('content-type')?.includes('event-stream')) {
    return { status: res.status, frames: [], text: '', ms: Date.now() - t0, firstDeltaMs: null, deltaCount: 0, body: await res.json().catch(() => ({})) };
  }
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let buf = '';
  const frames: Json[] = [];
  let first: number | null = null;
  let deltas = 0;
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    const parts = buf.split('\n\n');
    buf = parts.pop() ?? '';
    for (const p of parts) {
      const line = p.replace(/^data:\s*/, '').trim();
      if (!line || line === '[DONE]') continue;
      const f = JSON.parse(line);
      frames.push(f);
      if (f.delta) { deltas++; text += f.delta; first ??= Date.now() - t0; }
    }
  }
  return { status: res.status, frames, text, ms: Date.now() - t0, firstDeltaMs: first, deltaCount: deltas, error: frames.find((f) => f.error)?.error };
}

const assert = (c: unknown, msg: string) => { if (!c) throw new Error(msg); };

// ---------------------------------------------------------------------------------------------------------------------
// tests
// ---------------------------------------------------------------------------------------------------------------------
interface Case { name: string; group: string; run: () => Promise<string | void> }
const cases: Case[] = [];
const add = (group: string, name: string, run: Case['run']) => cases.push({ group, name, run });

// 1) model tiers: catches wrong model ids / unsupported effort values
for (const tier of Object.keys(MODEL_TIERS)) {
  add('tiers', `tier ${tier} (${MODEL_TIERS[tier as keyof typeof MODEL_TIERS].model})`, async () => {
    const r = await gw({ task: 'chat', input: 'Reply with the single word: pong', tier, maxOutputTokens: 200 });
    assert(r.status === 200 && r.json.ok, `HTTP ${r.status}: ${r.json.error}`);
    assert(r.json.text, 'empty text');
    return `served by ${r.json.model}, ${JSON.stringify(r.json.usage?.total_tokens ?? '?')} tokens`;
  });
}

// 2) every gateway task
for (const [name, def] of Object.entries<any>(TASKS)) {
  if (name === 'workspace_chat') continue; // needs a Supabase user; covered by its own tests
  add('tasks', name, async () => {
    const body = { task: name, ...(inputs[name] ?? { input: `Run the ${name} task for this record.`, context }), maxOutputTokens: 4000 };
    const r = await gw(body);
    assert(r.status === 200 && r.json.ok, `HTTP ${r.status}: ${r.json.error}`);
    if (def.schema) {
      assert(r.json.data, 'no parsed data (structured output did not parse)');
      const errs = validate(r.json.data, def.schema.schema);
      assert(!errs.length, `schema violations: ${errs.slice(0, 4).join('; ')}`);
    } else if (def.jsonObject) {
      assert(r.json.data && typeof r.json.data === 'object', 'json_object task returned no JSON');
    } else {
      assert(String(r.json.text).trim().length > 0, 'empty text');
    }
    if (def.webSearch) {
      assert(Array.isArray(r.json.citations), 'citations missing');
      if (def.requireSearch) assert(r.json.citations.length > 0, 'web_search required but no citations/sources returned');
    }
    return `${r.json.model}${def.webSearch ? `, ${r.json.citations.length} citations` : ''}`;
  });
}

// 3) client function tool round trip (flat tool, call_id -> function_call_output, previous_response_id)
const timeTool = { type: 'function', name: 'get_time', description: 'Get the current time in an IANA time zone.', parameters: { type: 'object', properties: { tz: { type: 'string' } }, required: ['tz'], additionalProperties: false }, strict: true };
add('tools', 'function call -> function_call_output round trip', async () => {
  const a = await gw({ task: 'chat', input: 'What time is it in Tokyo? Use the get_time tool.', tools: [timeTool], toolChoice: 'required', maxOutputTokens: 400 });
  assert(a.status === 200, `HTTP ${a.status}: ${a.json.error}`);
  const call = a.json.tool_calls?.[0];
  assert(call?.name === 'get_time' && call.call_id, `no get_time tool call (got ${JSON.stringify(a.json.tool_calls)})`);
  assert(typeof call.arguments === 'object', 'arguments should be parsed JSON');
  const b = await gw({
    task: 'chat', tools: [timeTool], previousResponseId: a.json.id, maxOutputTokens: 400,
    input: [{ type: 'function_call_output', call_id: call.call_id, output: JSON.stringify({ time: '2026-01-15T09:30:00+09:00' }) }],
  });
  assert(b.status === 200, `continuation HTTP ${b.status}: ${b.json.error}`);
  assert(String(b.json.text).trim(), 'continuation returned no text');
  return `call_id ${call.call_id} -> "${String(b.json.text).slice(0, 50).replace(/\n/g, ' ')}"`;
});
add('tools', 'tool_choice none returns text, no calls', async () => {
  const r = await gw({ task: 'chat', input: 'Say hello.', tools: [timeTool], toolChoice: 'none', maxOutputTokens: 200 });
  assert(r.status === 200 && !r.json.tool_calls.length && r.json.text, 'expected plain text without tool calls');
});

// 4) streaming (Responses API stream:true over SSE, real streaming function)
add('streaming', 'text deltas stream incrementally and end with a done frame', async () => {
  const s = await stream({ task: 'chat', input: 'Write four short sentences about why follow-ups matter in sales.', maxOutputTokens: 500 });
  assert(s.status === 200 && !s.error, `HTTP ${s.status} ${s.error ?? JSON.stringify(s.body)}`);
  assert(s.deltaCount >= 2, `only ${s.deltaCount} delta frame(s): output is not streaming`);
  const done = s.frames.find((f) => f.done)?.done;
  assert(done?.id && done.model, 'missing done frame {id, model}');
  assert(s.text.trim().length > 0, 'empty streamed text');
  if (!offline) assert((s.firstDeltaMs ?? s.ms) < s.ms * 0.9 || s.ms < 800, `first token at ${s.firstDeltaMs}ms of ${s.ms}ms: looks buffered`);
  return `${s.deltaCount} deltas, first at ${s.firstDeltaMs}ms, total ${s.ms}ms, ${JSON.stringify(done.usage?.total_tokens ?? '?')} tokens`;
});
add('streaming', 'reasoning summary frames (reasoningSummary: true)', async () => {
  const s = await stream({ task: 'chat', input: 'Is 17 prime? Answer briefly.', tier: 'deep', reasoningSummary: true, maxOutputTokens: 1500 });
  assert(s.status === 200 && !s.error, `HTTP ${s.status} ${s.error ?? ''}`);
  assert(s.text.trim(), 'no streamed text');
  const r = s.frames.filter((f) => f.reasoning).length;
  return `${r} reasoning frame(s)${r ? '' : ' (model returned no summary; not a failure)'}`;
});
add('streaming', 'web_search progress + citations stream', async () => {
  const s = await stream({ task: 'chat', webSearch: true, input: 'Search the web: what does Stripe sell? One sentence with a source.', maxOutputTokens: 1500 });
  assert(s.status === 200 && !s.error, `HTTP ${s.status} ${s.error ?? ''}`);
  assert(s.frames.some((f) => f.status?.tool === 'web_search'), 'no web_search status frames');
  const done = s.frames.find((f) => f.done)?.done;
  assert(done?.citations?.length > 0, 'done frame has no citations');
  return `${done.citations.length} citations`;
});
add('streaming', 'function tool_call frame', async () => {
  const s = await stream({ task: 'chat', input: 'What time is it in Tokyo? Use get_time.', tools: [timeTool], toolChoice: 'required', maxOutputTokens: 400 });
  assert(s.status === 200 && !s.error, `HTTP ${s.status} ${s.error ?? ''}`);
  const c = s.frames.find((f) => f.tool_call)?.tool_call;
  assert(c?.name === 'get_time' && c.call_id && typeof c.arguments === 'object', `no tool_call frame (${JSON.stringify(s.frames.slice(-3))})`);
  return `call_id ${c.call_id}`;
});
add('streaming', 'rejects schema tasks and unknown tasks with 400', async () => {
  const a = await stream({ task: 'lead_score', input: 'x' });
  const b = await stream({ task: 'nope', input: 'x' });
  assert(a.status === 400 && b.status === 400, `expected 400/400, got ${a.status}/${b.status}`);
});

// ---------------------------------------------------------------------------------------------------------------------
// runner
// ---------------------------------------------------------------------------------------------------------------------
async function main() {
  const results: Array<{ group: string; name: string; ok: boolean; ms: number; detail: string }> = [];
  const selected = cases.filter((c) => !only || new RegExp(only, 'i').test(`${c.group} ${c.name}`));
  console.log(`AI smoke test (${offline ? 'OFFLINE stand-in: shapes and plumbing only' : 'LIVE OpenAI'}) - ${selected.length} checks\n`);
  for (const c of selected) {
    const t0 = Date.now();
    let ok = true;
    let detail = '';
    try { detail = (await c.run()) || ''; } catch (e: any) { ok = false; detail = e?.message || String(e); }
    const ms = Date.now() - t0;
    results.push({ group: c.group, name: c.name, ok, ms, detail });
    if (!flag('json')) console.log(`${ok ? 'PASS' : 'FAIL'}  [${c.group}] ${c.name}  (${ms}ms)${detail && (!ok || verbose || true) ? `\n      ${detail}` : ''}`);
  }
  const failed = results.filter((r) => !r.ok);
  if (flag('json')) console.log(JSON.stringify({ offline, results }, null, 2));
  else console.log(`\n${results.length - failed.length}/${results.length} passed${failed.length ? `, ${failed.length} failed` : ''}`);
  process.exit(failed.length ? 1 : 0);
}
main();

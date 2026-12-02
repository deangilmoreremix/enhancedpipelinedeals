#!/usr/bin/env node
/**
 * Minimal local stand-in for POST /v1/responses so the AI smoke test can run without an API key
 * (`npm run test:ai -- --offline`). It is deliberately STRICT about request shape: it rejects the Chat Completions
 * parameters (`messages`, `max_tokens`, `response_format`, nested `function` tools) the way the real Responses API does,
 * and it answers structured-output requests with data generated from the schema, so schema/shape bugs show up.
 * It says nothing about model quality: real behaviour must still be checked with a real key.
 */
import http from 'node:http';

const sample = (s, key = '') => {
  if (!s || typeof s !== 'object') return null;
  if (s.enum) return s.enum[0];
  let t = s.type;
  if (Array.isArray(t)) t = t.find((x) => x !== 'null') ?? 'null';
  if (t === 'object') return Object.fromEntries(Object.entries(s.properties ?? {}).map(([k, v]) => [k, sample(v, k)]));
  if (t === 'array') return [sample(s.items, key)];
  if (t === 'number' || t === 'integer') return 42;
  if (t === 'boolean') return true;
  if (t === 'null') return null;
  return `sample ${key}`.trim();
};

const BAD_PARAMS = ['messages', 'max_tokens', 'max_completion_tokens', 'response_format', 'functions', 'function_call', 'n'];

export function respondTo(body) {
  for (const p of BAD_PARAMS) if (p in body) return { status: 400, error: `Unknown parameter: '${p}' (Chat Completions parameter; use the Responses API shape)` };
  if (!body.model) return { status: 400, error: "Missing required parameter: 'model'" };
  if (body.input === undefined) return { status: 400, error: "Missing required parameter: 'input'" };
  if (body.max_output_tokens !== undefined && body.max_output_tokens < 16) return { status: 400, error: 'max_output_tokens must be >= 16' };
  const effort = body.reasoning?.effort;
  if (effort && effort !== 'none' && ['temperature', 'top_p', 'logprobs'].some((k) => k in body)) {
    return { status: 400, error: 'temperature/top_p/logprobs are not supported with reasoning effort other than none' };
  }
  const tools = body.tools ?? [];
  for (const t of tools) {
    if (t.type === 'function' && (t.function || typeof t.name !== 'string')) return { status: 400, error: "Function tools must be flat: { type, name, description, parameters }" };
  }
  const fmt = body.text?.format;
  const items = Array.isArray(body.input) ? body.input : [];
  const hasToolOutput = items.some((i) => i?.type === 'function_call_output') || Boolean(body.previous_response_id && items.some((i) => i?.type === 'function_call_output'));
  const fnTool = tools.find((t) => t.type === 'function');
  const webTool = tools.find((t) => t.type === 'web_search');
  const id = `resp_mock_${Math.random().toString(36).slice(2, 10)}`;
  const out = [];
  let text = '';

  if (webTool) {
    out.push({ id: 'ws_1', type: 'web_search_call', status: 'completed', action: { type: 'search', query: 'q', sources: [{ type: 'url', url: 'https://example.com/a', title: 'Example A' }] } });
  }
  if (fnTool && !hasToolOutput && body.tool_choice !== 'none') {
    out.push({ id: 'fc_1', type: 'function_call', call_id: 'call_mock_1', name: fnTool.name, arguments: JSON.stringify({}), status: 'completed' });
  } else {
    if (fmt?.type === 'json_schema') {
      if (!fmt.name || !fmt.schema) return { status: 400, error: 'text.format json_schema needs name and schema' };
      text = JSON.stringify(sample(fmt.schema));
    } else if (fmt?.type === 'json_object') {
      const mentionsJson = /json/i.test(JSON.stringify(body.input) + (body.instructions ?? ''));
      if (!mentionsJson) return { status: 400, error: "'input' must contain the word 'json' in some form to use 'text.format' of type 'json_object'." };
      text = JSON.stringify({ ok: true, insights: ['mock'], risks: [], recommendations: [] });
    } else {
      text = hasToolOutput ? 'Tool result received.' : 'Mock reply from the Responses API stand-in.';
    }
    out.push({
      id: 'msg_1', type: 'message', role: 'assistant', status: 'completed',
      content: [{ type: 'output_text', text, annotations: webTool ? [{ type: 'url_citation', url: 'https://example.com/a', title: 'Example A' }] : [] }],
    });
  }
  const response = {
    id, object: 'response', status: 'completed', model: body.model, output: out, output_text: text,
    usage: { input_tokens: 10, output_tokens: 20, total_tokens: 30 },
  };
  return { status: 200, response };
}

const sse = (res, type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);

export function startMockOpenAI(port = 0) {
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      if (req.method !== 'POST' || !req.url.endsWith('/responses')) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: { message: `mock: no route ${req.method} ${req.url}` } }));
      }
      let body;
      try { body = JSON.parse(raw || '{}'); } catch { res.writeHead(400); return res.end('{"error":{"message":"bad json"}}'); }
      const r = respondTo(body);
      if (r.error) {
        res.writeHead(r.status, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: { message: r.error, type: 'invalid_request_error' } }));
      }
      const { response } = r;
      if (!body.stream) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify(response));
      }
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
      sse(res, 'response.created', { response: { ...response, status: 'in_progress', output: [], output_text: '' } });
      if (body.reasoning?.summary) sse(res, 'response.reasoning_summary_text.delta', { delta: 'Thinking about it. ' });
      response.output.forEach((item, i) => {
        if (item.type === 'web_search_call') {
          ['in_progress', 'searching', 'completed'].forEach((s) => sse(res, `response.web_search_call.${s}`, { output_index: i, item_id: item.id }));
        } else if (item.type === 'function_call') {
          sse(res, 'response.function_call_arguments.done', { output_index: i, item_id: item.id, arguments: item.arguments });
          sse(res, 'response.output_item.done', { output_index: i, item });
        } else if (item.type === 'message') {
          const words = (item.content[0].text || '').match(/\S+\s*/g) ?? [];
          words.forEach((w) => sse(res, 'response.output_text.delta', { output_index: i, content_index: 0, delta: w }));
        }
      });
      sse(res, 'response.completed', { response });
      res.end();
    });
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${server.address().port}/v1` })));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { url } = await startMockOpenAI(Number(process.env.PORT) || 4010);
  console.log(`mock OpenAI Responses API on ${url}`);
}

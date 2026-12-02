/** Browser check that /api/ai/stream streams incrementally across origins (CORS + SSE) and emits tool_call / status / done frames. */
const { chromium } = require('playwright');
const APP = process.env.APP_URL || 'http://127.0.0.1:5173';
const STREAM = process.env.STREAM_URL || 'http://127.0.0.1:8888/api/ai/stream';
(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || (require('fs').existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined) });
  const p = await b.newPage();
  await p.goto(APP, { waitUntil: 'domcontentloaded' });
  const r = await p.evaluate(async (url) => {
    const run = async (body) => {
      const t0 = performance.now();
      const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      const reads = [];
      let buf = '';
      const frames = [];
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        reads.push(Math.round(performance.now() - t0));
        buf += dec.decode(value, { stream: true });
        const parts = buf.split('\n\n'); buf = parts.pop();
        for (const x of parts) { const l = x.replace(/^data:\s*/, ''); if (l && l !== '[DONE]') frames.push(JSON.parse(l)); }
      }
      return { status: res.status, type: res.headers.get('content-type'), reads: reads.length, frames };
    };
    return {
      text: await run({ task: 'chat', input: 'hello', reasoningSummary: true }),
      search: await run({ task: 'chat', input: 'search', webSearch: true }),
      tool: await run({ task: 'chat', input: 'tool', tools: [{ type: 'function', name: 'get_time', description: 'd', parameters: { type: 'object', properties: {}, required: [] } }], toolChoice: 'required' }),
    };
  }, STREAM);
  let fail = 0;
  const check = (ok, m) => { if (!ok) fail++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${m}`); };
  check(r.text.status === 200 && /event-stream/.test(r.text.type), 'SSE content type over CORS');
  check(r.text.frames.filter(f => f.delta).length >= 2, `text arrives as ${r.text.frames.filter(f => f.delta).length} delta frames`);
  check(r.text.frames.some(f => f.reasoning), 'reasoning summary frame');
  check(!!r.text.frames.find(f => f.done)?.done?.id, 'done frame with response id');
  check(r.search.frames.some(f => f.status?.tool === 'web_search'), 'web_search status frames');
  check(r.search.frames.find(f => f.done)?.done?.citations?.length > 0, 'citations in done frame');
  check(r.tool.frames.some(f => f.tool_call?.name === 'get_time'), 'tool_call frame');
  await b.close();
  process.exit(fail ? 1 : 0);
})();

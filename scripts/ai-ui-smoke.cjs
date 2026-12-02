/**
 * Browser check of the deal AI Toolkit against the local AI server (scripts/dev-ai-server.mjs) and the dev app.
 *   node scripts/dev-ai-server.mjs &
 *   VITE_AI_GATEWAY_URL=http://127.0.0.1:8888/.netlify/functions/ai-gateway VITE_AI_STREAM_URL=http://127.0.0.1:8888/api/ai/stream npm run dev -- --port 5173 &
 *   node scripts/ai-ui-smoke.cjs deal-1
 */
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || (require('fs').existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined) });
  const p = await b.newPage({ viewport: { width: 1400, height: 1000 } });
  const errs = [], reqs = [];
  p.on('pageerror', e => errs.push('pageerror: ' + e.message));
  p.on('console', m => m.type() === 'error' && !/WebSocket/.test(m.text()) && errs.push('console: ' + m.text().slice(0, 200)));
  p.on('response', async r => { if (/8888/.test(r.url()) && r.request().method() === 'POST') reqs.push(`${r.status()} ${JSON.parse(r.request().postData()||'{}').task || 'stream'}`); });
  await p.goto((process.env.APP_URL || 'http://127.0.0.1:5173') + '/deals/' + (process.argv[2] || 'deal-1'), { waitUntil: 'networkidle' });
  await p.getByRole('button', { name: /AI Toolkit/ }).click();
  await p.waitForSelector('[aria-label="AI toolkit"]');
  const names = ['Win prediction','Deal strategy','Call script','Sales coach','Deal automation','Risk assessment','Goals'];
  for (const n of names) {
    const card = p.getByRole('region', { name: n, exact: true });
    await card.getByRole('button', { name: /Generate/ }).click();
    await card.getByRole('button', { name: /Regenerate/ }).waitFor({ timeout: 15000 });
    const alert = await card.getByRole('alert').count();
    if (alert) process.exitCode = 1;
    console.log(`${alert ? 'FAIL' : 'ok  '} ${n}: ${(await card.innerText()).replace(/\s+/g,' ').slice(0,150)}`);
  }
  await p.getByRole('region', { name: 'Win prediction' }).getByRole('button', { name: /Apply/ }).click();
  await p.waitForTimeout(500);
  console.log('after apply, probability text:', (await p.innerText('body')).match(/Probability[^%]{0,30}%?/i)?.[0]);
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT, fullPage: true });
  console.log('gateway calls:', reqs.join(', '));
  console.log('errors:', errs);
  if (errs.length) process.exitCode = 1;
  await b.close();
})();

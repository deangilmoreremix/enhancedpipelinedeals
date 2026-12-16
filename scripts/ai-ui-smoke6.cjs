/** Browser check of the remaining deal AI surfaces: AI assist (Overview), Insights tab, Assistant chat, kanban card AI and the sidebar goals button. */
const { chromium } = require('playwright');
const APP = process.env.APP_URL || 'http://127.0.0.1:5173';
(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || (require('fs').existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined) });
  const p = await b.newPage({ viewport: { width: 1400, height: 1000 } });
  const errs = [], calls = [];
  let fail = 0;
  const check = (ok, m) => { if (!ok) fail++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${m}`); };
  p.on('pageerror', e => errs.push('pageerror: ' + e.message));
  p.on('console', m => m.type() === 'error' && !/WebSocket|Failed to load resource|Error fetching/.test(m.text()) && errs.push('console: ' + m.text().slice(0, 200)));
  p.on('response', r => { if (/8888/.test(r.url()) && r.request().method() === 'POST') { let t = 'stream'; try { const j = JSON.parse(r.request().postData() || '{}'); t = j.task || j.action || 'stream'; } catch {} calls.push(`${r.status()} ${t}`); } });
  const tab = async (name) => p.evaluate((n) => { const bs = [...document.querySelectorAll('button')].filter(x => x.textContent.trim().startsWith(n) && x.textContent.trim().length < n.length + 12); (bs[0] || null)?.click(); return bs.length; }, name);

  await p.goto(`${APP}/deals/deal-1`, { waitUntil: 'networkidle' });

  // Overview: AI assist
  await p.getByRole('button', { name: /Summarize deal/ }).click();
  await p.waitForFunction(() => !/Summarize deal/.test('') && !document.querySelector('.animate-spin'), null, { timeout: 15000 }).catch(() => {});
  await p.waitForTimeout(800);
  check(calls.some(c => c === '200 deal_analyze'), 'Overview "Summarize deal" calls deal_analyze');
  await p.getByRole('button', { name: /Next best action/ }).click();
  await p.waitForTimeout(1200);
  check(calls.filter(c => c === '200 deal_analyze').length >= 2, 'Overview "Next best action" calls deal_analyze');

  // Insights tab
  check(await tab('AI Insights') > 0, 'Insights tab exists');
  const ins = p.getByRole('region', { name: 'AI insights' });
  await ins.waitFor({ timeout: 10000 });
  await ins.getByRole('button', { name: /Generate insights|Refresh/ }).click();
  await ins.getByRole('button', { name: /Refresh/ }).waitFor({ timeout: 15000 });
  check((await ins.getByRole('alert').count()) === 0, 'Insights tab renders a result without error');

  // Assistant chat
  check(await tab('Assistant') > 0, 'Assistant tab exists');
  const asst = p.getByRole('region', { name: 'Deal assistant' });
  await asst.waitFor({ timeout: 10000 });
  await asst.getByLabel('Message the deal assistant').fill('What should I do next?');
  const before = calls.filter(c => c === '200 deal_assistant').length;
  await asst.getByRole('button', { name: /Send/ }).click();
  await p.waitForFunction((n) => true, before);
  await p.waitForTimeout(1500);
  check(calls.filter(c => c === '200 deal_assistant').length > before, 'Assistant chat calls deal_assistant');
  check((await asst.innerText()).includes('What should I do next?'), 'Assistant shows the user message and reply area');
  check((await asst.getByRole('alert').count()) === 0, 'Assistant has no error alert');

  // Kanban card AI + pipeline
  await p.goto(`${APP}/`, { waitUntil: 'networkidle' });
  const btn = p.locator('button[aria-label="Analyze deal with AI"]').first();
  await btn.waitFor({ state: 'attached', timeout: 15000 });
  const pre = calls.length;
  await btn.evaluate(e => e.click()); // the button only shows on card hover
  for (let i = 0; i < 60 && !(calls.slice(pre).includes('200 deal_predict') && calls.slice(pre).includes('200 deal_risk')); i++) await p.waitForTimeout(250);
  await p.waitForTimeout(500);
  const mine = calls.slice(pre);
  check(mine.includes('200 deal_predict') && mine.includes('200 deal_risk'), `pipeline card Analyze calls deal_predict + deal_risk (${mine.join(', ')})`);
  check(!(await p.innerText('body')).includes('AI analysis failed'), 'pipeline card Analyze shows no failure message');

  check(!calls.includes('200 chat'), 'page load makes no paid model calls (status badge uses the status action)');
  console.log('gateway calls:', calls.join(', '));
  console.log('errors:', errs);
  if (errs.length) fail++;
  await b.close();
  process.exit(fail ? 1 : 0);
})();

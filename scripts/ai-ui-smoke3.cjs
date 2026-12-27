/**
 * Browser check (demo data, no Supabase) of the AI buttons on: Settings > AI, Views (AI insights + export menu) and the
 * deal Management tab (AI health / win probability refresh). Run by `npm run test:ai:e2e` against the mock Responses server.
 */
const { chromium } = require('playwright');
const APP = process.env.APP_URL || 'http://127.0.0.1:5173';
(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || (require('fs').existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined) });
  const p = await b.newPage({ viewport: { width: 1400, height: 1000 } });
  const errs = [], calls = [];
  let fail = 0;
  const check = (ok, msg) => { if (!ok) fail++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); };
  p.on('pageerror', e => errs.push('pageerror: ' + e.message));
  p.on('console', m => m.type() === 'error' && !/WebSocket|Failed to load resource|Error fetching/.test(m.text()) && errs.push('console: ' + m.text().slice(0, 200)));
  p.on('requestfailed', r => !/54321/.test(r.url()) && r.failure()?.errorText !== 'net::ERR_ABORTED' && errs.push(`request failed: ${r.url().slice(0, 100)} ${r.failure()?.errorText}`));
  p.on('response', r => { if (r.status() >= 400 && !/54321|\/api\/ai\/embed/.test(r.url())) errs.push(`HTTP ${r.status()} ${r.url().slice(0, 100)}`); });
  p.on('response', r => { if (/8888/.test(r.url()) && r.request().method() === 'POST') { let t = 'stream'; try { const j = JSON.parse(r.request().postData() || '{}'); t = j.task || j.action || 'stream'; } catch {} calls.push(`${r.status()} ${t}`); } });

  // ---- Settings > AI
  await p.goto(`${APP}/settings/ai`, { waitUntil: 'networkidle' });
  await p.getByTestId('ai-configured').waitFor({ timeout: 15000 });
  const tbl = (await p.getByRole('region', { name: 'AI settings' }).innerText()).replace(/\s+/g, ' ');
  check(/gpt-6-luna/.test(tbl) && /gpt-6\.1-sol/.test(tbl) && /gpt-6-astra/.test(tbl), 'settings AI shows the three tier models');
  check(/configured on the server/.test(tbl), 'settings AI reports the key as configured');
  await p.getByTestId('ai-endpoints').locator('summary').click();
  check(/\/api\/ai\/tasks\/deal_health/.test(await p.getByTestId('ai-endpoints').innerText()), 'settings AI lists the per-feature endpoints');
  await p.getByTestId('ai-services').locator('summary').click();
  check(/\/api\/ai\/embed/.test(await p.getByTestId('ai-services').innerText()) && /\/api\/sdr\/run/.test(await p.getByTestId('ai-services').innerText()), 'settings AI lists the other AI services');
  for (const tier of ['fast', 'default', 'deep']) {
    await p.getByTestId(`test-${tier}`).click();
    await p.getByRole('status').filter({ hasText: /OK ·/ }).first().waitFor({ timeout: 15000 }).catch(() => {});
    const okCount = await p.getByRole('status').filter({ hasText: /OK ·/ }).count();
    check(okCount >= 1, `settings AI: ${tier} connection test succeeds`);
  }
  check(calls.some(c => /200 status/.test(c)), 'settings AI calls the status action');

  // ---- Views: export menu, filter chips area, AI insights
  await p.goto(`${APP}/views`, { waitUntil: 'networkidle' });
  await p.getByRole('button', { name: 'Export' }).click();
  const items = await p.getByRole('menuitem').allInnerTexts();
  check(['CSV', 'XLSX', 'JSON', 'PDF'].every(f => items.includes(f)), `export menu lists formats (${items.join(',')})`);
  const [download] = await Promise.all([p.waitForEvent('download', { timeout: 15000 }).catch(() => null), p.getByRole('menuitem', { name: 'JSON' }).click()]);
  check(!!download, 'exporting JSON triggers a file download');
  await p.getByTestId('view-insights-btn').click();
  await p.getByTestId('view-insights').waitFor({ timeout: 15000 });
  const ins = (await p.getByTestId('view-insights').innerText()).replace(/\s+/g, ' ');
  check(!(await p.getByTestId('view-insights').getByRole('alert').count()) && /sample/i.test(ins), 'AI insights render a result from view_insights');
  check(calls.some(c => /200 view_insights/.test(c)), 'AI insights hit view_insights');

  // ---- Deal Management tab
  await p.goto(`${APP}/deals/deal-1`, { waitUntil: 'networkidle' });
  await p.getByRole('tab', { name: /Management/ }).click().catch(async () => p.getByText('Management', { exact: true }).first().click());
  await p.getByText('Win Probability').first().waitFor({ timeout: 15000 });
  const refreshes = p.getByRole('button', { name: 'Refresh' });
  check(await refreshes.count() >= 2, 'management tab shows health + probability refresh buttons');
  await refreshes.nth(0).click();
  await p.getByText(/Deal health updated by AI|AI health check unavailable/).first().waitFor({ timeout: 15000 }).catch(() => {});
  check(await p.getByText(/Deal health updated by AI/).count() > 0, 'AI health refresh succeeds');
  await p.waitForFunction(() => [...document.querySelectorAll('button')].filter(b => b.textContent.trim() === 'Refresh').length >= 2, null, { timeout: 15000 }).catch(() => {});
  await refreshes.nth(1).click();
  await p.getByText(/Win probability updated by AI|AI prediction unavailable/).first().waitFor({ timeout: 15000 }).catch(() => {});
  check(await p.getByText(/Win probability updated by AI/).count() > 0, 'AI win-probability refresh succeeds');
  check(calls.some(c => /200 deal_health/.test(c)) && calls.some(c => /200 deal_predict/.test(c)), 'management refresh hits deal_health and deal_predict');

  console.log('gateway calls:', calls.join(', '));
  check(errs.length === 0, `no console/page errors ${errs.length ? JSON.stringify(errs.slice(0, 4)) : ''}`);
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT, fullPage: true });
  await b.close();
  process.exit(fail ? 1 : 0);
})();

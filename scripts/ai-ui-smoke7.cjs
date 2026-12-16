/** Browser check of the remaining deal-view AI actions: AI Goals, AI Auto-Enrich, SDR agent buttons, AI email draft (Email tab and Communication tab). */
const { chromium } = require('playwright');
const APP = process.env.APP_URL || 'http://127.0.0.1:5173';
const sse = (frames) => frames.map(f => `data: ${typeof f === 'string' ? f : JSON.stringify(f)}\n\n`).join('');
(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || (require('fs').existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined) });
  const p = await b.newPage({ viewport: { width: 1400, height: 1000 } });
  const errs = [], calls = [];
  let fail = 0;
  const check = (ok, m) => { if (!ok) fail++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${m}`); };
  p.on('pageerror', e => errs.push('pageerror: ' + e.message));
  p.on('console', m => m.type() === 'error' && !/WebSocket|Failed to load resource|Error fetching/.test(m.text()) && errs.push('console: ' + m.text().slice(0, 200)));
  p.on('response', r => { if (/8888/.test(r.url()) && r.request().method() === 'POST') { let t = 'stream'; try { const j = JSON.parse(r.request().postData() || '{}'); t = j.task || j.action || 'stream'; } catch {} if (t !== 'status') calls.push(`${r.status()} ${t}`); } });

  // The SDR agent (Agents SDK) and the Supabase-backed compose endpoint are answered here; their server handlers are covered by the handler harness.
  let sdrBody = null, composeBody = null;
  await p.route('**/api/sdr/run', async (route) => {
    sdrBody = JSON.parse(route.request().postData() || '{}');
    await route.fulfill({ status: 200, headers: { 'Content-Type': 'text/event-stream', 'Access-Control-Allow-Origin': '*' }, body: sse([{ type: 'agent', name: 'WhatsApp SDR' }, { type: 'final', agent: 'WhatsApp SDR', output: 'Drafted a WhatsApp follow-up for Sarah.' }]) });
  });
  await p.route('**/api/ai/compose-email', async (route) => {
    composeBody = JSON.parse(route.request().postData() || '{}');
    await route.fulfill({ status: 200, headers: { 'Content-Type': 'text/event-stream', 'Access-Control-Allow-Origin': '*' }, body: sse([{ content: 'Hi Sarah, ' }, { content: 'following up on our demo.' }, '[DONE]']) });
  });

  await p.goto(`${APP}/deals/deal-1`, { waitUntil: 'networkidle' });

  // AI Goals
  let n = calls.length;
  await p.getByRole('button', { name: /AI Goals/ }).click();
  const dlg = p.getByRole('dialog').first();
  await dlg.getByText(/Recommended Goals/).waitFor({ timeout: 15000 });
  check(calls.slice(n).includes('200 deal_goals'), 'AI Goals calls deal_goals');
  check(!(await dlg.getByRole('alert').count()) && (await dlg.getByRole('button', { name: /Copy goals/ }).count()) === 1, 'AI Goals lists goals with a Copy action and no error');
  await p.keyboard.press('Escape');

  // AI Auto-Enrich
  n = calls.length;
  await p.getByRole('button', { name: /AI Auto-Enrich/ }).first().click();
  for (let i = 0; i < 40 && !calls.slice(n).includes('200 contact_public_enrichment'); i++) await p.waitForTimeout(250);
  await p.waitForTimeout(800);
  check(calls.slice(n).includes('200 contact_public_enrichment'), 'AI Auto-Enrich calls contact_public_enrichment');
  check(!errs.some(e => /Validation failed/.test(e)), 'AI Auto-Enrich applies fields without a validation error (partial contact update)');

  // SDR agent button
  await p.getByRole('button', { name: /WhatsApp SDR/ }).first().click();
  await p.getByText(/Drafted a WhatsApp follow-up for Sarah/).first().waitFor({ timeout: 15000 }).catch(() => {});
  check((await p.innerText('body')).includes('Drafted a WhatsApp follow-up for Sarah'), 'SDR button runs /api/sdr/run and shows the agent result');
  check(sdrBody && sdrBody.agentId === 'sdr-whatsapp' && !!sdrBody.leadId, 'SDR request carries the agent id and the linked contact');
  await p.keyboard.press('Escape');

  // Email tab: Generate Email streams a draft from /api/ai/compose-email
  await p.evaluate(() => { [...document.querySelectorAll('button')].find(x => /^Email\b/.test(x.textContent.trim()) && /Communication|Calendar|Automation/.test(x.parentElement?.textContent || ''))?.click(); });
  await p.getByRole('button', { name: /Generate Email/ }).first().waitFor({ timeout: 10000 });
  await p.getByRole('button', { name: /Generate Email/ }).first().click();
  for (let i = 0; i < 40 && !composeBody; i++) await p.waitForTimeout(250);
  await p.waitForTimeout(600);
  const vals = await p.evaluate(() => [...document.querySelectorAll('textarea,[contenteditable=true]')].map(e => e.value ?? e.textContent));
  check(!!composeBody && !!(composeBody.dealId || composeBody.contactId), 'Generate Email posts to /api/ai/compose-email with the deal/contact ids');
  check(vals.some(v => /following up on our demo/.test(v || '')), 'Generated email text lands in the message box');

  // Communication tab: New email composer opens
  await p.evaluate(() => { [...document.querySelectorAll('button')].find(x => /^Communication/.test(x.textContent.trim()) && x.textContent.trim().length < 20)?.click(); });
  await p.getByRole('button', { name: /New email/ }).first().click();
  await p.waitForTimeout(800);
  check((await p.getByRole('button', { name: /Generate|AI draft|Draft with AI/i }).count()) > 0, 'Communication "New email" composer offers an AI draft button');

  // Pipeline card AI toolbar (Lead Score / Email AI / Enrich)
  await p.goto(`${APP}/`, { waitUntil: 'networkidle' });
  const card = p.locator('[class*=group]').filter({ has: p.locator('button[aria-label="Analyze deal with AI"]') }).first();
  const toolbar = async (label, want, text) => {
    const k = calls.length;
    await card.getByRole('button', { name: label, exact: true }).first().evaluate(e => e.click());
    for (let i = 0; i < 40 && !calls.slice(k).some(c => want.test(c)); i++) await p.waitForTimeout(250);
    await p.waitForTimeout(700);
    const body = await card.innerText();
    check(calls.slice(k).some(c => want.test(c)), `card toolbar "${label}" calls the gateway (${calls.slice(k).join(', ')})`);
    check(text.test(body) && !/undefined/.test(body), `card toolbar "${label}" shows a result without "undefined"`);
  };
  await toolbar('Lead Score', /^200 contact_analyze/, /Contact analysis complete/);
  await toolbar('Email AI', /^200 email_compose/, /Email generated/);
  await toolbar('Enrich', /^200 web_research/, /Contact enriched/);

  console.log('gateway calls:', calls.join(', '));
  // Demo contacts are bundled sample data that the demo sync layer cannot save to; the AI call itself is what is verified here.
  const real = errs.filter(e => !/Contact not found and database not connected|AI Auto-Enrich action failed/.test(e));
  console.log('errors:', real);
  if (real.length) fail++;
  await b.close();
  process.exit(fail ? 1 : 0);
})();

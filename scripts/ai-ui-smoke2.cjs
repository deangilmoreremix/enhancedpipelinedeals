/** Browser check of contact AI toolkit, public research, and embedded agent chat. See ai-ui-smoke.cjs for setup. */
const { chromium } = require('playwright');
const APP = process.env.APP_URL || 'http://127.0.0.1:5173';
(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || (require('fs').existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined) });
  const p = await b.newPage({ viewport: { width: 1400, height: 1000 } });
  const errs = [], calls = [];
  let fail = 0;
  const check = (ok, msg) => { if (!ok) fail++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); };
  p.on('pageerror', e => errs.push('pageerror: ' + e.message));
  p.on('console', m => m.type() === 'error' && !/WebSocket|Failed to load resource/.test(m.text()) && errs.push('console: ' + m.text().slice(0, 200)));
  // /api/ai/embed (semantic search) needs Supabase + pgvector and is not served by the local AI server, so its 404 is ignored.
  p.on('requestfailed', r => !/54321/.test(r.url()) && r.failure()?.errorText !== 'net::ERR_ABORTED' && errs.push(`request failed: ${r.url().slice(0, 100)} ${r.failure()?.errorText}`));
  p.on('response', r => { if (r.status() >= 400 && !/54321|\/api\/ai\/embed/.test(r.url())) errs.push(`HTTP ${r.status()} ${r.url().slice(0, 100)}`); });
  p.on('response', r => { if (/8888/.test(r.url()) && r.request().method() === 'POST') { let t = 'stream'; try { t = JSON.parse(r.request().postData() || '{}').task || 'stream'; } catch {} calls.push(`${r.status()} ${t}`); } });

  // ---- contacts page: AI toolkit
  await p.goto(`${APP}/contacts/contact-1`, { waitUntil: 'networkidle' });
  const tk = p.getByRole('region', { name: 'Contact AI toolkit' });
  await tk.waitFor({ timeout: 15000 });
  const run = async (label, expectText) => {
    await tk.getByRole('button', { name: label }).click();
    await p.waitForFunction(([n]) => !document.querySelector('[aria-label="Contact AI toolkit"] .animate-spin'), [label], { timeout: 15000 });
    const alert = await tk.getByRole('alert').count();
    const text = (await tk.innerText()).replace(/\s+/g, ' ');
    check(!alert && expectText.test(text), `contact toolkit: ${label}`);
  };
  await run('Score lead', /\/100/);
  await run('Find social channels', /sample|No channels/i);
  await run('Research (web)', /sample findings|Sources:/i);
  await run('Nurture plan', /sample name/i);

  await p.getByRole('button', { name: /Research public info/ }).click();
  await p.waitForTimeout(2500);
  check(calls.some(c => /200 contact_public_enrichment/.test(c)), 'public research hits contact_public_enrichment');

  // the contacts list drawer shows the same toolkit
  await p.goto(`${APP}/contacts`, { waitUntil: 'networkidle' });
  await p.getByRole('row').filter({ hasText: 'Sarah Johnson' }).first().click().catch(async () => p.getByText('Sarah Johnson').first().click());
  check((await p.getByRole('region', { name: 'Contact AI toolkit' }).count()) > 0 || p.url().includes('/contacts/'), 'contact list opens a record with the AI toolkit or detail page');

  // ---- deal page: embedded agent chat
  await p.goto(`${APP}/deals/deal-1`, { waitUntil: 'networkidle' });
  const agentBtn = p.locator('button[title^="Chat with"]').first();
  check(await agentBtn.count() > 0, 'embedded agent buttons are shown');
  await agentBtn.click();
  const input = p.getByPlaceholder(/Ask .* about this deal|Ask /).first();
  await input.fill('What should I do next?');
  await input.press('Enter');
  await p.getByText(/Mock reply|sample response|sample/i).first().waitFor({ timeout: 15000 }).catch(() => {});
  const body = (await p.innerText('body')).replace(/\s+/g, ' ');
  check(body.includes('What should I do next?'), 'agent chat shows the user message');
  check(/sample response|sample/i.test(body) && !/could not reach the AI service/i.test(body), 'agent chat shows the agent reply from agent_chat');
  check(calls.some(c => /200 agent_chat/.test(c)), 'agent chat hits agent_chat');

  console.log('gateway calls:', calls.join(', '));
  check(errs.length === 0, `no console/page errors ${errs.length ? JSON.stringify(errs.slice(0, 4)) : ''}`);
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT, fullPage: true });
  await b.close();
  process.exit(fail ? 1 : 0);
})();

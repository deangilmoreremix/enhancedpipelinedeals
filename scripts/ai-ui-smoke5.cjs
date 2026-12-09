/** Browser check (demo data) of the Apps page AI tabs (Video, Heatmap, Playbooks) and the deal AI email composer helpers. */
const { chromium } = require('playwright');
const APP = process.env.APP_URL || 'http://127.0.0.1:5173';
(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || (require('fs').existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined) });
  const p = await b.newPage({ viewport: { width: 1400, height: 1000 } });
  const errs = [], calls = [], bodies = {};
  let fail = 0;
  const check = (ok, msg) => { if (!ok) fail++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); };
  p.on('pageerror', e => errs.push('pageerror: ' + e.message));
  p.on('console', m => m.type() === 'error' && !/WebSocket|Failed to load resource|Error fetching/.test(m.text()) && errs.push('console: ' + m.text().slice(0, 200)));
  p.on('requestfailed', r => !/54321/.test(r.url()) && r.failure()?.errorText !== 'net::ERR_ABORTED' && errs.push(`request failed: ${r.url().slice(0, 100)} ${r.failure()?.errorText}`));
  p.on('response', r => { if (r.status() >= 400 && !/54321|\/api\/ai\/embed|\/api\/ai\/compose-email/.test(r.url())) errs.push(`HTTP ${r.status()} ${r.url().slice(0, 100)}`); });
  p.on('response', r => { if (/8888/.test(r.url()) && r.request().method() === 'POST') { let t = 'stream'; try { const j = JSON.parse(r.request().postData() || '{}'); t = j.task || j.action || 'stream'; bodies[t] = j; } catch {} calls.push(`${r.status()} ${t}`); } });
  const firstOption = async (sel) => { const v = await sel.locator('option').evaluateAll(o => o.map(x => x.value).filter(Boolean)); return v[0]; };

  await p.goto(`${APP}/apps`, { waitUntil: 'networkidle' });

  // ---- Video agent: pick a contact (no UUID typing), generate script
  await p.getByRole('button', { name: 'Video agent' }).click().catch(async () => p.getByText('Video agent', { exact: true }).click());
  const vc = p.getByTestId('video-contact');
  await vc.waitFor({ timeout: 15000 });
  await p.waitForFunction(() => document.querySelectorAll('[data-testid="video-contact"] option').length > 1, null, { timeout: 15000 });
  await vc.selectOption(await firstOption(vc));
  await p.getByPlaceholder('https://your-landing-page.com/offer').fill('https://example.com/offer');
  await p.getByRole('button', { name: /Generate/i }).first().click();
  await p.waitForFunction(() => /sample/i.test(document.body.innerText) && !/⚠️/.test(document.body.innerText), null, { timeout: 15000 }).catch(() => {});
  const vtxt = (await p.innerText('body')).replace(/\s+/g, ' ');
  check(!/⚠️/.test(vtxt) && /sample/i.test(vtxt), 'video agent shows a generated script for the picked contact');
  check(calls.some(c => /200 video_script/.test(c)), 'video agent hits video_script');
  check(!!bodies.video_script && (bodies.video_script.context || bodies.video_script.contactId), 'video agent sends the contact as context (snapshot or id)');

  // ---- Heatmap
  await p.getByRole('button', { name: 'Heatmap' }).click().catch(async () => p.getByText('Heatmap', { exact: true }).click());
  const hd = p.getByTestId('heatmap-deal');
  await hd.waitFor({ timeout: 15000 });
  await p.waitForFunction(() => document.querySelectorAll('[data-testid="heatmap-deal"] option').length > 1, null, { timeout: 15000 });
  await hd.selectOption(await firstOption(hd));
  await p.getByRole('button', { name: 'Compute Deal Risk' }).click();
  await p.waitForFunction(() => /risk/i.test(document.body.innerText) && !/Analyzing Deal/.test(document.body.innerText), null, { timeout: 15000 }).catch(() => {});
  await p.waitForTimeout(500);
  const htxt = (await p.innerText('body')).replace(/\s+/g, ' ');
  check(!/⚠️/.test(htxt) && /sample/i.test(htxt), 'heatmap shows the AI risk result for the picked deal');
  check(calls.some(c => /200 deal_risk/.test(c)), 'heatmap hits deal_risk');
  check(!!bodies.deal_risk && !!bodies.deal_risk.context, 'heatmap sends the deal snapshot as context');

  // ---- Playbooks
  await p.getByRole('button', { name: 'Playbooks' }).click().catch(async () => p.getByText('Playbooks', { exact: true }).click());
  const pd = p.getByTestId('playbooks-deal');
  await pd.waitFor({ timeout: 15000 });
  await p.waitForFunction(() => document.querySelectorAll('[data-testid="playbooks-deal"] option').length > 1, null, { timeout: 15000 });
  await pd.selectOption(await firstOption(pd));
  await p.getByRole('button', { name: /Generate/i }).first().click();
  await p.waitForFunction(() => /sample/i.test(document.body.innerText) && !/⚠️/.test(document.body.innerText), null, { timeout: 15000 }).catch(() => {});
  const ptxt = (await p.innerText('body')).replace(/\s+/g, ' ');
  check(!/⚠️/.test(ptxt) && /sample/i.test(ptxt), 'playbooks render for the picked deal');
  check(calls.some(c => /200 playbooks/.test(c)), 'playbooks hit playbooks');
  // empty selection is rejected with a clear message
  await pd.selectOption('');
  await p.getByRole('button', { name: /Generate/i }).first().click();
  check(await p.getByText(/Select a contact or a deal/).count() > 0, 'playbooks refuse an empty selection');

  // ---- Deal AI email composer helpers
  await p.goto(`${APP}/deals/deal-1`, { waitUntil: 'networkidle' });
  // the deal view's tab strip: the 'Email' button that sits in the same container as the 'Management' tab
  await p.evaluate(() => {
    const btns = [...document.querySelectorAll('button')];
    const mgmt = btns.find(b => /Management/.test(b.textContent || ''));
    const tab = btns.find(b => (b.textContent || '').trim() === 'Email' && mgmt && b.parentElement && b.parentElement.contains(mgmt));
    if (!tab) throw new Error('Email tab not found');
    tab.click();
  });
  const ta = p.getByPlaceholder(/Start typing your email/);
  await ta.waitFor({ timeout: 15000 });
  await ta.fill('Hi Sarah, following up on our call. Pricing is attached and I would love to find a time this week.');
  const before = await ta.inputValue();
  await p.getByRole('button', { name: 'Shorten' }).click();
  await p.waitForFunction(b0 => document.querySelector('textarea') && document.querySelector('textarea').value !== b0, before, { timeout: 15000 }).catch(() => {});
  check((await ta.inputValue()) !== before, 'Shorten rewrites the draft');
  check(calls.some(c => /200 transform_email/.test(c)), 'Shorten hits transform_email');
  const afterShorten = await ta.inputValue();
  await p.getByRole('button', { name: 'Insert Case Study' }).click();
  await p.waitForFunction(b0 => document.querySelector('textarea').value.length > b0.length, afterShorten, { timeout: 15000 }).catch(() => {});
  check((await ta.inputValue()).length > afterShorten.length, 'Insert Case Study appends text');
  const afterCase = await ta.inputValue();
  await p.getByRole('button', { name: 'Insert CTA' }).click();
  await p.waitForFunction(b0 => document.querySelector('textarea').value.length > b0.length, afterCase, { timeout: 15000 }).catch(() => {});
  check((await ta.inputValue()).length > afterCase.length, 'Insert CTA appends text');
  check(calls.some(c => /200 case_study/.test(c)) && calls.some(c => /200 cta/.test(c)), 'composer hits case_study and cta');

  console.log('gateway calls:', calls.join(', '));
  check(errs.length === 0, `no console/page errors ${errs.length ? JSON.stringify(errs.slice(0, 4)) : ''}`);
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT, fullPage: true });
  await b.close();
  process.exit(fail ? 1 : 0);
})();

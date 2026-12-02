/**
 * Browser check of the calendar "AI prep" and email "Summarize thread with AI" buttons. These pages need a signed-in user
 * and Supabase rows, so this runs against a second Vite dev server (APP_URL, default :5174) whose VITE_SUPABASE_URL points
 * at http://127.0.0.1:54321, with every Supabase REST/auth call answered by Playwright route handlers (no real database).
 */
const { chromium } = require('playwright');
const APP = process.env.APP_URL || 'http://127.0.0.1:5174';
const SB = 'http://127.0.0.1:54321';
const NOW = Date.now();
const iso = (ms) => new Date(ms).toISOString();
const USER = { id: '11111111-1111-1111-1111-111111111111', aud: 'authenticated', role: 'authenticated', email: 'demo@example.test', app_metadata: {}, user_metadata: {}, created_at: iso(NOW) };
const SESSION = { access_token: 'e2e-token', refresh_token: 'e2e-refresh', token_type: 'bearer', expires_in: 360000, expires_at: Math.floor(NOW / 1000) + 360000, user: USER };
const EVENT = { id: 'ev1', deal_id: 'deal-1', title: 'Pricing review with Dana', description: 'Walk through the revised quote', start_time: iso(NOW + 86400000), end_time: iso(NOW + 86400000 + 3600000), timezone: 'UTC', attendees: [{ email: 'dana@northwind.example', name: 'Dana', status: 'accepted' }], status: 'confirmed', event_type: 'meeting', created_by: USER.id, created_at: iso(NOW), updated_at: iso(NOW) };
const THREAD = { id: 'th1', thread_id: 'th1', subject: 'Revised quote', participants: [{ email: 'dana@northwind.example', name: 'Dana' }], last_message_at: iso(NOW), message_count: 2, deal_id: 'deal-1', tags: [], status: 'active', priority_score: 0.5, created_at: iso(NOW), updated_at: iso(NOW) };
const EMAILS = [
  { id: 'e1', thread_id: 'th1', message_id: 'm1', from_email: 'dana@northwind.example', to_emails: ['me@example.test'], subject: 'Revised quote', body_text: 'Thanks for the demo. Pricing is above RouteIQ; I need finance approval by Friday. Can you send a revised quote?', sent_at: iso(NOW - 7200000), created_at: iso(NOW), ai_summary: 'Dana asks for a revised quote.' },
  { id: 'e2', thread_id: 'th1', message_id: 'm2', from_email: 'me@example.test', to_emails: ['dana@northwind.example'], subject: 'Re: Revised quote', body_text: 'Sending the revised quote today.', sent_at: iso(NOW - 3600000), created_at: iso(NOW) },
];
(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || (require('fs').existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined) });
  const ctx = await b.newContext({ viewport: { width: 1400, height: 1000 } });
  // supabase-js reads the session from this key (sb-<first label of the host>-auth-token); demo_mode keeps the bundled deals and the demo feature flags.
  await ctx.addInitScript(([s]) => { localStorage.setItem('sb-127-auth-token', JSON.stringify(s)); localStorage.setItem('demo_mode', '1'); }, [SESSION]);
  const p = await ctx.newPage();
  const errs = [], calls = [];
  let fail = 0;
  const check = (ok, msg) => { if (!ok) fail++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); };
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' };
  await p.route(`${SB}/**`, async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const path = new URL(req.url()).pathname;
    const json = (body, status = 200) => route.fulfill({ status, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (path.startsWith('/auth/v1/user')) return json(USER);
    if (path.startsWith('/auth/v1')) return json({ ...SESSION });
    const accept = req.headers()['accept'] || '';
    const single = /vnd\.pgrst\.object/.test(accept);
    let rows = [];
    if (path.endsWith('/calendar_events')) rows = [EVENT];
    else if (path.endsWith('/email_threads')) rows = [THREAD];
    else if (path.endsWith('/emails')) rows = EMAILS;
    if (req.method() !== 'GET') return json(single ? (rows[0] ?? {}) : rows);
    return single ? (rows[0] ? json(rows[0]) : json({ message: 'no rows', code: 'PGRST116' }, 406)) : json(rows);
  });
  p.on('pageerror', e => errs.push('pageerror: ' + e.message));
  p.on('console', m => m.type() === 'error' && !/WebSocket|Failed to load resource|Error fetching/.test(m.text()) && errs.push('console: ' + m.text().slice(0, 200)));
  p.on('response', r => { if (/8888/.test(r.url()) && r.request().method() === 'POST') { let t = 'stream'; try { const j = JSON.parse(r.request().postData() || '{}'); t = j.task || j.action || 'stream'; } catch {} calls.push(`${r.status()} ${t}`); } });

  // ---- Calendar: AI prep on a deal meeting
  await p.goto(`${APP}/calendar`, { waitUntil: 'networkidle' });
  await p.getByLabel('Select deal').selectOption('deal-1');
  await p.getByText('Pricing review with Dana').first().waitFor({ timeout: 15000 });
  await p.getByTestId('meeting-prep-btn').first().click();
  await p.getByTestId('meeting-prep').waitFor({ timeout: 15000 });
  const prep = (await p.getByTestId('meeting-prep').innerText()).replace(/\s+/g, ' ');
  check(/Goal:/.test(prep) && /Agenda/.test(prep) && /Talking points/.test(prep), 'AI prep renders goal, agenda and talking points');
  check(calls.some(c => /200 meeting_prep/.test(c)), 'AI prep hits meeting_prep');

  // ---- Email: thread summary
  await p.goto(`${APP}/email`, { waitUntil: 'networkidle' });
  await p.locator('#email-record').selectOption('deal:deal-1');
  await p.getByText('Revised quote').first().click();
  await p.getByTestId('thread-summary-btn').waitFor({ timeout: 15000 });
  await p.getByTestId('thread-summary-btn').click();
  await p.getByTestId('thread-summary').waitFor({ timeout: 15000 });
  const sum = (await p.getByTestId('thread-summary').innerText()).replace(/\s+/g, ' ');
  check(/Tone:/.test(sum) && /Next step:/.test(sum), 'thread summary renders summary, tone and next step');
  check(calls.some(c => /200 thread_summary/.test(c)), 'thread summary hits thread_summary');

  console.log('gateway calls:', calls.join(', '));
  check(errs.length === 0, `no console/page errors ${errs.length ? JSON.stringify(errs.slice(0, 4)) : ''}`);
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT, fullPage: true });
  await b.close();
  process.exit(fail ? 1 : 0);
})();

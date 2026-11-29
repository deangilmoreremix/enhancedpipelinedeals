import http from 'node:http';
import { createHmac } from 'node:crypto';
import { assert, callV2, jsonOf } from '../lib/util.mjs';

export const label = 'webhooks-test (outbound webhook test send)';

const PUBLIC_IP = '93.184.216.34'; // literal public address: passes the SSRF guard without DNS; global fetch is rerouted to the stub below
const hmac = (secret, body) => `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;

export default async function ({ t, supa, loadFunction }) {
  const mod = await loadFunction('webhooks-test');
  const fn = mod.default;
  const delivery = await loadFunction('_webhookDelivery');
  const call = (o = {}) => callV2(fn, { url: 'http://localhost/api/webhooks/test', ...o });

  // ---- stub receiver
  const seen = [];
  let mode = 'ok';
  const server = http.createServer(async (req, res) => {
    const chunks = []; for await (const c of req) chunks.push(c);
    seen.push({ method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks).toString('utf8') });
    if (mode === 'redirect') { res.writeHead(302, { Location: 'http://127.0.0.1:1/secret' }); return res.end(); }
    if (mode === 'big') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('x'.repeat(500_000)); }
    if (mode === 'hang') return; // never answers
    if (mode === 'fail') { res.writeHead(500); return res.end('boom'); }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ received: true }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const realFetch = globalThis.fetch;
  let routed = 0;
  globalThis.fetch = (input, init) => {
    const u = typeof input === 'string' ? input : input?.url ?? String(input);
    if (u.startsWith(`https://${PUBLIC_IP}`)) { routed++; return realFetch(u.replace(`https://${PUBLIC_IP}`, `http://127.0.0.1:${port}`), init); }
    return realFetch(input, init);
  };
  const seed = (rows) => supa.reset({ webhook_configurations: rows });
  const hook = (o = {}) => ({ id: 'wh-1', name: 'h', url: `https://${PUBLIC_IP}/hook`, method: 'POST', headers: {}, secret: 'topsecret', events: ['deal.updated'], ...o });

  try {
    await t('webhooks-test: config.path is /api/webhooks/test; anon / service / bad token -> 401; GET -> 405', async () => {
      assert.equal(mod.config.path, '/api/webhooks/test');
      seed([hook()]);
      for (const token of [null, 'anon-key', 'bad-jwt', 'service-role-key']) assert.equal((await call({ token, body: { id: 'wh-1' } })).status, 401, String(token));
      assert.equal((await call({ method: 'GET', token: 'admin-jwt' })).status, 405);
      assert.equal(seen.length, 0);
    });
    await t('webhooks-test: member / viewer -> 403 and nothing is sent', async () => {
      seed([hook()]);
      for (const token of ['good-jwt', 'viewer-jwt']) assert.equal((await call({ token, body: { id: 'wh-1' } })).status, 403, token);
      assert.equal(seen.length, 0);
    });
    await t('webhooks-test: manager/admin delivery: signed JSON test event, ok/status/ms/snippet returned', async () => {
      seed([hook({ headers: { 'X-Custom': 'abc', Host: 'evil.test', 'Content-Length': '1', 'X-Signature-256': 'forged', 'X-Webhook-Event': 'forged' } })]);
      mode = 'ok';
      const res = await call({ token: 'manager-jwt', body: { id: 'wh-1' } });
      assert.equal(res.status, 200);
      const j = await jsonOf(res);
      assert.equal(j.ok, true);
      assert.equal(j.status, 200);
      assert.equal(typeof j.ms, 'number');
      assert.equal(j.response_snippet, '{"received":true}');
      assert.equal(j.error, undefined);
      const r = seen.at(-1);
      assert.equal(r.method, 'POST');
      assert.equal(r.url, '/hook');
      const body = JSON.parse(r.body);
      assert.equal(body.event, 'webhook.test');
      assert.ok(body.id && !Number.isNaN(Date.parse(body.sent_at)));
      assert.deepEqual(body.data, { message: 'Test delivery' });
      assert.equal(r.headers['x-signature-256'], hmac('topsecret', r.body), 'HMAC over the raw body');
      assert.equal(r.headers['x-webhook-event'], 'webhook.test');
      assert.equal(r.headers['x-custom'], 'abc');
      assert.notEqual(r.headers.host, 'evil.test', 'Host cannot be overridden');
      assert.notEqual(r.headers['content-length'], '1');
      assert.equal(Number(r.headers['content-length']), Buffer.byteLength(r.body));
      const admin = await call({ token: 'admin-jwt', body: { id: 'wh-1' } });
      assert.equal((await jsonOf(admin)).ok, true);
    });
    await t('webhooks-test: method comes from the row (PUT); no secret -> no signature header; unsupported method -> 422', async () => {
      seed([hook({ method: 'PUT', secret: null }), hook({ id: 'wh-2', method: 'DELETE' })]);
      mode = 'ok';
      assert.equal((await jsonOf(await call({ token: 'admin-jwt', body: { id: 'wh-1' } }))).ok, true);
      assert.equal(seen.at(-1).method, 'PUT');
      assert.equal(seen.at(-1).headers['x-signature-256'], undefined);
      const n = seen.length;
      assert.equal((await call({ token: 'admin-jwt', body: { id: 'wh-2' } })).status, 422);
      assert.equal(seen.length, n);
    });
    await t('webhooks-test: SSRF guard rejects 127.0.0.1, localhost, 10.x, 169.254.169.254, [::1], mapped IPv6, http://, creds (422, no request)', async () => {
      const urls = ['https://127.0.0.1/h', 'https://localhost/h', 'https://10.1.2.3/h', 'https://169.254.169.254/latest/meta-data', 'https://192.168.0.5/h',
        'https://[::1]/h', 'https://[::ffff:127.0.0.1]/h', 'https://[::ffff:a00:1]/h', 'https://2130706433/h', 'http://93.184.216.34/h', 'https://user:pw@93.184.216.34/h', 'ftp://93.184.216.34/h', 'not a url', ''];
      const rows = urls.map((url, i) => hook({ id: `s${i}`, url }));
      const before = routed;
      for (let i = 0; i < urls.length; i++) {
        seed(rows); // also resets the rate-limit window
        const res = await call({ token: 'admin-jwt', body: { id: `s${i}` }, ip: `10.9.9.${i}` });
        assert.equal(res.status, 422, urls[i]);
        assert.equal((await jsonOf(res)).ok, false);
      }
      assert.equal(routed, before, 'no outbound request was attempted');
    });
    await t('webhooks-test: hostnames resolving to private addresses are rejected (resolver injected)', async () => {
      const bad = delivery.deliverTestEvent({ id: 'x', url: 'https://rebind.example/h', secret: 's' }, { resolveHost: async () => ['10.0.0.9'], fetchImpl: async () => { throw new Error('must not fetch'); } });
      await assert.rejects(bad, /private/);
      const mixed = delivery.deliverTestEvent({ id: 'x', url: 'https://rebind.example/h' }, { resolveHost: async () => ['93.184.216.34', '169.254.169.254'], fetchImpl: async () => { throw new Error('must not fetch'); } });
      await assert.rejects(mixed, /private/);
    });
    await t('webhooks-test: redirects are not followed (302 reported, Location never requested)', async () => {
      seed([hook()]);
      mode = 'redirect';
      const n = seen.length;
      const j = await jsonOf(await call({ token: 'admin-jwt', body: { id: 'wh-1' } }));
      assert.equal(j.ok, false);
      assert.equal(j.status, 302);
      assert.match(j.error, /Redirects are not followed/);
      assert.equal(seen.length, n + 1, 'only the original request was made');
    });
    await t('webhooks-test: non-2xx -> ok:false with status and snippet; response body capped (snippet <= 500 chars)', async () => {
      seed([hook()]);
      mode = 'fail';
      let j = await jsonOf(await call({ token: 'admin-jwt', body: { id: 'wh-1' } }));
      assert.deepEqual([j.ok, j.status, j.response_snippet], [false, 500, 'boom']);
      assert.match(j.error, /HTTP 500/);
      mode = 'big';
      j = await jsonOf(await call({ token: 'admin-jwt', body: { id: 'wh-1' } }));
      assert.equal(j.ok, true);
      assert.equal(j.response_snippet.length, 500);
    });
    await t('webhooks-test: timeout -> ok:false with a timeout error (5s default; 150ms here via deliverTestEvent)', async () => {
      mode = 'hang';
      const r = await delivery.deliverTestEvent(hook(), { timeoutMs: 150 });
      assert.equal(r.ok, false);
      assert.equal(r.status, null);
      assert.match(r.error, /Timed out/);
      assert.ok(r.ms >= 100 && r.ms < 2000);
      assert.equal(delivery.DELIVERY_TIMEOUT_MS, 5000);
      mode = 'ok';
    });
    await t('webhooks-test: missing/unknown id -> 422/404; the row is read with the caller JWT (RLS), not the service key', async () => {
      seed([hook()]);
      assert.equal((await call({ token: 'admin-jwt', body: {} })).status, 422);
      assert.equal((await call({ token: 'admin-jwt', body: '{nope' })).status, 422);
      assert.equal((await call({ token: 'admin-jwt', body: { id: 'nope' } })).status, 404);
      const reads = supa.requests({ method: 'GET', path: '/rest/v1/webhook_configurations' });
      assert.ok(reads.length > 0);
      assert.ok(reads.every((r) => /admin-jwt/.test(r.headers.authorization || '')), 'user client, not service role');
    });
    await t('webhooks-test: rate limited per user (10/min) -> 429; limiter failure -> 503', async () => {
      seed([hook()]);
      mode = 'ok';
      let last;
      for (let i = 0; i < 11; i++) last = await call({ token: 'manager-jwt', body: { id: 'wh-1' } });
      assert.equal(last.status, 429);
      seed([hook()]);
      supa.failNext('POST', '/rpc/check_rate_limit', 500);
      assert.equal((await call({ token: 'manager-jwt', body: { id: 'wh-1' } })).status, 503);
    });
    await t('webhooks-test: sanitizeHeaders drops framing/hop-by-hop/CRLF headers and keeps plain ones', async () => {
      const h = delivery.sanitizeHeaders({ 'X-A': '1', Host: 'x', 'content-length': '5', 'Transfer-Encoding': 'chunked', Connection: 'close', 'X-Bad': 'a\r\nInjected: 1', 'bad name': 'v', Authorization: 'Bearer abc' });
      assert.deepEqual(h, { 'x-a': '1', authorization: 'Bearer abc' });
    });
  } finally {
    globalThis.fetch = realFetch;
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
  }
}

/**
 * Outbound webhook test delivery (used by /api/webhooks/test). SSRF-guarded: https only, no credentials in the URL,
 * localhost / private / loopback / link-local / metadata addresses are refused (hostnames are resolved and every address is
 * checked), redirects are NOT followed, 5s timeout, response body capped. The request is signed with HMAC-SHA256 over the
 * raw body (`X-Signature-256: sha256=<hex>`). Known limit: the host is resolved once for the check and fetch resolves it again
 * (DNS rebinding window), same as the workflow HTTP step.
 */
import { createHmac, randomUUID } from 'node:crypto';
import { assertSafeUrl, isPrivateIp } from './_workflowSteps';

export const DELIVERY_TIMEOUT_MS = 5000;
export const MAX_BODY_BYTES = 64 * 1024;
export const SNIPPET_CHARS = 500;
const ALLOWED_METHODS = ['POST', 'PUT', 'PATCH'];
/** Headers a webhook row may never set (hop-by-hop / framing / ours). */
const BLOCKED_HEADERS = new Set([
  'host', 'content-length', 'transfer-encoding', 'connection', 'upgrade', 'te', 'trailer', 'keep-alive', 'expect',
  'x-signature-256', 'x-webhook-event', 'proxy-authorization', 'proxy-connection',
]);

export interface WebhookRow { id: string; url?: string | null; method?: string | null; headers?: unknown; secret?: string | null }
export interface DeliveryResult { ok: boolean; status: number | null; ms: number; response_snippet: string; error?: string }
export interface DeliveryDeps {
  resolveHost?: (host: string) => Promise<string[]>;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  /** Tests only: skip the URL guard (a local stub receiver is not https/public). Never set by the handler. */
  skipUrlGuard?: boolean;
}

export class UrlRejected extends Error {}

export const signBody = (secret: string, body: string): string => `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;

/** IPv4-mapped IPv6 in hex form (::ffff:7f00:1) is not understood by isPrivateIp; decode it. */
function hexMappedPrivate(host: string): boolean {
  const m = host.toLowerCase().match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (!m) return false;
  const hi = parseInt(m[1], 16), lo = parseInt(m[2], 16);
  return isPrivateIp(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
}

export async function guardUrl(raw: string, resolveHost?: (h: string) => Promise<string[]>): Promise<URL> {
  let url: URL;
  try {
    url = await assertSafeUrl(raw, resolveHost);
  } catch (e) {
    throw new UrlRejected((e as Error).message || 'URL rejected');
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (hexMappedPrivate(host)) throw new UrlRejected('Blocked: URL resolves to a private address');
  return url;
}

/** Custom headers from the row, minus anything that could break framing or forge our own headers. */
export function sanitizeHeaders(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const name = k.trim().toLowerCase();
    if (!/^[a-z0-9!#$%&'*+.^_`|~-]{1,64}$/.test(name) || BLOCKED_HEADERS.has(name)) continue;
    if (typeof v !== 'string' && typeof v !== 'number') continue;
    const value = String(v);
    if (value.length > 1024 || /[\r\n\0]/.test(value)) continue;
    out[name] = value;
  }
  return out;
}

async function readCapped(res: Response, maxBytes: number): Promise<string> {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    try { await reader.cancel(); } catch { /* already closed */ }
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c))).subarray(0, maxBytes).toString('utf8');
}

/** Sends the `webhook.test` event. Throws UrlRejected / Error('Unsupported method') before any network I/O. */
export async function deliverTestEvent(row: WebhookRow, deps: DeliveryDeps = {}): Promise<DeliveryResult> {
  const method = String(row.method || 'POST').toUpperCase();
  if (!ALLOWED_METHODS.includes(method)) throw new UrlRejected(`Unsupported method ${method} (use POST, PUT or PATCH)`);
  const url = deps.skipUrlGuard ? new URL(String(row.url)) : await guardUrl(String(row.url ?? ''), deps.resolveHost);

  const body = JSON.stringify({ event: 'webhook.test', id: randomUUID(), sent_at: new Date().toISOString(), data: { message: 'Test delivery' } });
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'user-agent': 'CRM-Webhooks/1.0',
    ...sanitizeHeaders(row.headers),
    'x-webhook-event': 'webhook.test',
  };
  if (row.secret) headers['x-signature-256'] = signBody(row.secret, body);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? DELIVERY_TIMEOUT_MS);
  const t0 = Date.now();
  try {
    const res = await (deps.fetchImpl ?? fetch)(url.toString(), { method, headers, body, redirect: 'manual', signal: controller.signal });
    const text = await readCapped(res, MAX_BODY_BYTES);
    const ms = Date.now() - t0;
    const snippet = text.slice(0, SNIPPET_CHARS);
    const redirected = res.status >= 300 && res.status < 400;
    const ok = res.status >= 200 && res.status < 300;
    return {
      ok, status: res.status, ms, response_snippet: snippet,
      ...(ok ? {} : { error: redirected ? `Redirects are not followed (HTTP ${res.status})` : `Endpoint answered HTTP ${res.status}` }),
    };
  } catch (e) {
    const ms = Date.now() - t0;
    const aborted = (e as Error)?.name === 'AbortError';
    return { ok: false, status: null, ms, response_snippet: '', error: aborted ? `Timed out after ${(deps.timeoutMs ?? DELIVERY_TIMEOUT_MS) / 1000}s` : `Request failed: ${(e as Error)?.message || 'network error'}` };
  } finally {
    clearTimeout(timer);
  }
}

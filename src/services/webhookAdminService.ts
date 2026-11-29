import { supabase, isSupabaseConfigured } from './supabaseService';
import { isDemoMode } from '../config/demoMode';
import { assertRowsAffected } from '../utils/rlsError';
import { authedFetch } from './aiClient';

/** Outbound webhooks (table webhook_configurations). Demo mode keeps them in memory. */
export interface OutboundWebhook {
  id: string;
  name: string;
  url: string;
  events: string[];
  secret: string;
  is_active: boolean;
}
export type OutboundWebhookInput = Omit<OutboundWebhook, 'id'>;

export const WEBHOOK_EVENTS = ['deal.created', 'deal.updated', 'deal.deleted', 'deal.stage_changed', 'contact.created', 'task.created'] as const;

export function validateWebhook(w: OutboundWebhookInput): string | null {
  if (!w.name.trim()) return 'Name is required.';
  try {
    const u = new URL(w.url.trim());
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname))) return 'URL must start with https://.';
  } catch { return 'Enter a valid URL.'; }
  if (w.events.length === 0) return 'Pick at least one event.';
  return null;
}

/** "abcd...wxyz" style mask; short secrets are fully hidden. */
export const maskSecret = (s: string): string => (!s ? 'not set' : s.length <= 8 ? '********' : `${s.slice(0, 2)}${'*'.repeat(6)}${s.slice(-2)}`);

let local: OutboundWebhook[] = [];
export const __resetLocalWebhooks = (): void => { local = []; };
const remote = (): boolean => isSupabaseConfigured && !isDemoMode();
const fromRow = (r: any): OutboundWebhook => ({ id: r.id, name: r.name ?? '', url: r.url ?? '', events: r.events ?? [], secret: r.secret ?? '', is_active: r.is_active !== false });

export async function listWebhooks(): Promise<OutboundWebhook[]> {
  if (!remote()) return local.map(w => ({ ...w }));
  const { data, error } = await supabase.from('webhook_configurations').select('id,name,url,events,secret,is_active').order('name');
  if (error) throw error;
  return (data ?? []).map(fromRow);
}

export async function saveWebhook(input: OutboundWebhookInput, id?: string): Promise<OutboundWebhook> {
  const row = { name: input.name.trim(), url: input.url.trim(), events: input.events, secret: input.secret || null, is_active: input.is_active, updated_at: new Date().toISOString() };
  if (!remote()) {
    const saved: OutboundWebhook = { id: id ?? `demo-hook-${Date.now()}`, ...input, name: row.name, url: row.url };
    local = id ? local.map(w => (w.id === id ? saved : w)) : [...local, saved];
    return saved;
  }
  if (id) {
    const { data, error } = await supabase.from('webhook_configurations').update(row).eq('id', id).select('id,name,url,events,secret,is_active');
    if (error) throw error;
    assertRowsAffected(data);
    return fromRow(data![0]);
  }
  const { data, error } = await supabase.from('webhook_configurations').insert(row).select('id,name,url,events,secret,is_active').single();
  if (error) throw error;
  return fromRow(data);
}

export async function deleteWebhook(id: string): Promise<void> {
  if (!remote()) { local = local.filter(w => w.id !== id); return; }
  const { data, error } = await supabase.from('webhook_configurations').delete().eq('id', id).select('id');
  if (error) throw error;
  assertRowsAffected(data);
}

/** Payload shown in the "test" preview. The browser never calls third-party endpoints itself (CORS, secret exposure). */
export function samplePayload(w: Pick<OutboundWebhook, 'events'>): Record<string, unknown> {
  return { event: w.events[0] ?? 'deal.updated', occurred_at: new Date().toISOString(), data: { id: 'sample-deal-id', title: 'Sample deal', stage: 'qualified' }, test: true };
}

/** Shown in demo mode / without a backend: nothing is sent, the payload is only previewed. */
export const TEST_SEND_UNAVAILABLE = 'Test send is not available in demo mode (there is no server to deliver from). The sample payload below is what a delivery contains.';

export const WEBHOOK_TEST_URL = '/api/webhooks/test';
export interface WebhookTestResult { ok: boolean; status: number | null; ms: number; response_snippet: string; error?: string }

/** True when a real delivery can be attempted (connected Supabase, not demo). */
export const canSendTest = (): boolean => remote();

/** Asks the server to deliver a signed `webhook.test` event to the saved webhook (the browser never calls the target itself). */
export async function sendTestWebhook(id: string): Promise<WebhookTestResult> {
  let res: Response;
  try {
    res = await authedFetch(WEBHOOK_TEST_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) });
  } catch (e) {
    return { ok: false, status: null, ms: 0, response_snippet: '', error: `Could not reach the server: ${e instanceof Error ? e.message : 'network error'}` };
  }
  let j: any = null;
  try { j = await res.json(); } catch { /* not json */ }
  if (!j || typeof j !== 'object') return { ok: false, status: null, ms: 0, response_snippet: '', error: `Unexpected response (HTTP ${res.status})` };
  const fallback = res.status === 401 ? 'Sign in again to send a test.' : res.status === 403 ? 'Only admins and managers can send a test.' : res.status === 429 ? 'Too many tests, wait a minute.' : `Test failed (HTTP ${res.status})`;
  return {
    ok: j.ok === true, status: typeof j.status === 'number' ? j.status : null, ms: typeof j.ms === 'number' ? j.ms : 0,
    response_snippet: typeof j.response_snippet === 'string' ? j.response_snippet : '',
    ...(j.ok === true ? {} : { error: typeof j.error === 'string' && j.error ? j.error : fallback }),
  };
}

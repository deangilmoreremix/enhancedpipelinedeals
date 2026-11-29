/**
 * Outbound webhook test send (Netlify Functions v2): POST /api/webhooks/test  { id }
 *   -> 200 { ok, status, ms, response_snippet, error? }   delivery result (ok=false when the endpoint failed / timed out)
 *   -> 422 { ok:false, error }                              URL / method refused by the SSRF guard
 * Requires a verified user JWT (no anon / service callers) with the admin or manager role. The webhook row is read with the
 * caller's own client (RLS applies). Rate limited per user.
 */
import { authUser, callerRole, userClient } from './_openai';
import { jsonResponse, rateAllowed, serviceDb } from './_platform';
import { UrlRejected, deliverTestEvent } from './_webhookDelivery';

const origin = process.env.ALLOWED_ORIGIN;
const cors: Record<string, string> = origin
  ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'Content-Type, Authorization', 'Access-Control-Allow-Methods': 'POST, OPTIONS' }
  : {};
const reply = (status: number, body: unknown) => jsonResponse(status, body, cors);

export default async (req: Request): Promise<Response> => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (req.method !== 'POST') return reply(405, { ok: false, error: 'Method not allowed' });

  const authHeader = req.headers.get('authorization') || undefined;
  const user = await authUser(authHeader);
  if (!user || user.demo || user.service) return reply(401, { ok: false, error: 'Unauthorized' });
  const role = await callerRole(authHeader);
  if (role !== 'admin' && role !== 'manager') return reply(403, { ok: false, error: 'Admin or manager role required' });

  const db = serviceDb();
  if (!db) return reply(500, { ok: false, error: 'SUPABASE_SERVICE_ROLE_KEY is not configured' });
  const allowed = await rateAllowed(db, `webhooks-test:${user.id}`, 10, 60, 'webhooks-test');
  if (allowed === null) return reply(503, { ok: false, error: 'Rate limit check unavailable' });
  if (!allowed) return reply(429, { ok: false, error: 'Rate limit exceeded' });

  const body = (await req.json().catch(() => null)) as { id?: unknown } | null;
  const id = body && typeof body.id === 'string' ? body.id.trim() : '';
  if (!id || id.length > 64) return reply(422, { ok: false, error: 'id is required' });

  const uc = userClient(authHeader);
  if (!uc) return reply(500, { ok: false, error: 'Supabase is not configured' });
  try {
    const { data, error } = await uc.from('webhook_configurations').select('id,url,method,headers,secret').eq('id', id).maybeSingle();
    if (error) throw error;
    if (!data) return reply(404, { ok: false, error: 'Webhook not found' });
    try {
      return reply(200, await deliverTestEvent(data as any));
    } catch (e) {
      if (e instanceof UrlRejected) return reply(422, { ok: false, error: e.message });
      throw e;
    }
  } catch (e: any) {
    console.error('[webhooks-test]', e?.message || e);
    return reply(500, { ok: false, error: 'Request failed' });
  }
};

export const config = { path: '/api/webhooks/test' };

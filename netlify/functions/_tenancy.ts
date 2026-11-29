/**
 * Tenancy helpers for handlers that run with the service role (RLS does not apply to them).
 *
 * rls_mode is the global flag in app_settings (setting_key 'rls_mode', user_id null; see migration 20260811000002).
 * SINGLE-TENANT RULE (decision): a workspace-less record / API key is only honoured when the flag is EXPLICITLY the string
 * 'open'. A missing row, any other value, or a failed read all count as "not open" (fail closed). The SQL function rls_mode()
 * defaults to 'open' when the row is missing; the server deliberately does not inherit that default.
 */

type AnyDb = { from: (t: string) => any };

export async function isExplicitOpenMode(db: AnyDb): Promise<boolean> {
  try {
    const { data, error } = await db.from('app_settings').select('setting_value').eq('setting_key', 'rls_mode').is('user_id', null)
      .order('updated_at', { ascending: false }).limit(1);
    if (error || !Array.isArray(data) || !data.length) return false;
    return data[0]?.setting_value === 'open';
  } catch {
    return false;
  }
}

/** Service-role twin of the SQL current_workspace_id() for an arbitrary user: latest unexpired role's workspace, else an owned workspace. */
export async function workspaceOfUser(db: AnyDb, userId: string | null | undefined): Promise<string | null> {
  if (!userId) return null;
  const { data: roles } = await db.from('user_roles').select('workspace_id,expires_at,assigned_at').eq('user_id', userId)
    .order('assigned_at', { ascending: false });
  const now = Date.now();
  const live = (Array.isArray(roles) ? roles : []).find((r: any) => r?.workspace_id && (!r.expires_at || Date.parse(r.expires_at) > now));
  if (live) return live.workspace_id as string;
  const { data: owned } = await db.from('workspaces').select('id').eq('owner_id', userId).order('created_at', { ascending: true }).limit(1);
  return Array.isArray(owned) && owned[0]?.id ? (owned[0].id as string) : null;
}

/** The workspace a workflow belongs to: its creator's workspace (deal_workflows has no workspace_id column). */
export async function workflowWorkspaceId(db: AnyDb, wf: { created_by?: string | null; user_id?: string | null }): Promise<string | null> {
  return (await workspaceOfUser(db, wf.created_by)) ?? (await workspaceOfUser(db, wf.user_id));
}

/**
 * May a service-role workflow run touch this deal? Same workspace as the workflow; an unscoped workflow may only touch unscoped
 * deals and only under the explicit single-tenant open mode.
 */
export async function dealInWorkflowWorkspace(db: AnyDb, wf: { created_by?: string | null; user_id?: string | null }, deal: { workspace_id?: string | null }): Promise<boolean> {
  const ws = await workflowWorkspaceId(db, wf);
  if (ws) return deal.workspace_id === ws;
  return !deal.workspace_id && (await isExplicitOpenMode(db));
}

/** Top-level template fields a run exposes from a deal (`{{title}}`...); the full row stays available as `{{record.*}}` only. */
const DEAL_TEMPLATE_FIELDS = ['id', 'title', 'value', 'stage', 'priority', 'probability', 'company', 'contact', 'company_id', 'contact_id', 'owner_id', 'close_date', 'due_date', 'currency_code', 'tags', 'notes'];
export function dealTemplateFields(deal: Record<string, unknown> | null | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (deal) for (const k of DEAL_TEMPLATE_FIELDS) if (k in deal) out[k] = deal[k];
  return out;
}

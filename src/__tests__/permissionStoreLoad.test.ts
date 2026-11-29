import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { chain } from '../test-utils/chain';

let results: Record<string, { data?: any; error?: any }> = {};
let built: Array<{ table: string; c: any }> = [];
jest.mock('../services/supabaseService', () => ({
  isSupabaseConfigured: true,
  supabase: {
    from: (t: string) => {
      const c: any = chain(results[t] ?? { data: null, error: null });
      built.push({ table: t, c });
      return c;
    },
    auth: { getSession: async () => ({ data: { session: null } }), onAuthStateChange: () => ({}) },
  },
}));

import { usePermissionStore } from '../store/permissionStore';

const ur = (name: string, permissions: unknown, ws = 'w1') => ({ workspace_id: ws, expires_at: null, roles: { name, permissions } });

beforeEach(() => { results = {}; built = []; usePermissionStore.getState().reset(); });

describe('permissionStore.load fetches roles.permissions', () => {
  it('asks for the role permissions and stores the saved list', async () => {
    results.user_roles = { data: [ur('member', ['view', 'create'])], error: null };
    await usePermissionStore.getState().load('u1', { force: true });
    const sel = built.find(b => b.table === 'user_roles')!.c.calls.find(([o]: [string]) => o === 'select');
    expect(String(sel[1][0])).toContain('permissions');
    const st = usePermissionStore.getState();
    expect(st.role).toBe('member');
    expect(st.permissions).toEqual(['view', 'create']);
  });

  it('empty / null permissions mean built-in defaults (null)', async () => {
    results.user_roles = { data: [ur('member', [])], error: null };
    await usePermissionStore.getState().load('u1', { force: true });
    expect(usePermissionStore.getState().permissions).toBeNull();
  });

  it('several roles: union of the lists, but any role with defaults means no narrowing (any-role semantics)', async () => {
    results.user_roles = { data: [ur('member', ['view']), ur('sales', ['edit'])], error: null };
    await usePermissionStore.getState().load('u1', { force: true });
    expect([...(usePermissionStore.getState().permissions as string[])].sort()).toEqual(['edit', 'view']);
    usePermissionStore.getState().reset();
    results.user_roles = { data: [ur('member', ['view']), ur('sales', null)], error: null };
    await usePermissionStore.getState().load('u1', { force: true });
    expect(usePermissionStore.getState().permissions).toBeNull();
  });

  it('no role row: member defaults, no narrowing', async () => {
    results.user_roles = { data: [], error: null };
    await usePermissionStore.getState().load('u1', { force: true });
    const st = usePermissionStore.getState();
    expect(st.role).toBe('member');
    expect(st.permissions).toBeNull();
  });
});

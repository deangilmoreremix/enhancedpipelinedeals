import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { render, screen } from '@testing-library/react';

jest.mock('../config/demoMode', () => ({ isDemoMode: () => true }));
jest.mock('../services/supabaseService', () => ({ supabase: {}, isSupabaseConfigured: false }));
jest.mock('../services/userDirectoryService', () => ({ usersFromDeals: () => [{ id: 'u1', name: 'Ann' }] }));
jest.mock('../store/dealRecordStore', () => ({ pushToast: jest.fn() }));

import { DB_ENFORCED_ACTIONS, PERMISSION_ACTIONS, ROLE_NAMES, isDbEnforced, roleCapability } from '../services/permissionService';
import { defaultPermissions } from '../services/roleAdminService';
import RolesSettings, { ENFORCEMENT_NOTE, effectivePermissions } from '../components/settings/RolesSettings';

const sql = fs.readFileSync(path.resolve(__dirname, '../../supabase/migrations/20260811000011_role_permissions.sql'), 'utf8');
const sqlList = (role: string): string[] => {
  const m = sql.match(new RegExp(`when '${role}' then p_action in \\(([^)]*)\\)`));
  return m ? [...m[1].matchAll(/'([a-z_]+)'/g)].map(x => x[1]).sort() : [];
};

describe('role permissions: client defaults match the database defaults (role_has_permission)', () => {
  it('member and viewer lists in the migration equal the permissionService defaults', () => {
    for (const r of ['member', 'viewer'] as const) expect(sqlList(r)).toEqual([...defaultPermissions(r)].sort());
  });
  it('manager = everything but manage_roles; admin = everything (as in the migration)', () => {
    expect(defaultPermissions('manager')).toEqual(PERMISSION_ACTIONS.filter(a => a !== 'manage_roles'));
    expect(sql).toMatch(/when 'manager' then p_action <> 'manage_roles'/);
    expect(sql).toMatch(/when 'admin' then true/);
    expect(ROLE_NAMES.every(r => roleCapability(r, 'view') !== false)).toBe(true);
  });
  it('every DB-gated action name used by the migration is a real PermissionAction', () => {
    const used = [...sql.matchAll(/_perm_install\('[a-z_]+',\s*'([a-z_]+)',\s*'([a-z_]+)',\s*'([a-z_]+)'\)/g)].flatMap(m => m.slice(1));
    expect(used.length).toBeGreaterThan(0);
    for (const a of used) expect(PERMISSION_ACTIONS as readonly string[]).toContain(a);
    expect(Object.keys(DB_ENFORCED_ACTIONS).every(a => (PERMISSION_ACTIONS as readonly string[]).includes(a))).toBe(true);
    expect(isDbEnforced('delete')).toBe(true);
    expect(isDbEnforced('export')).toBe(false);
  });
  it('a custom role without saved permissions shows the member defaults (same as the database)', () => {
    const r = { id: 'c', name: 'Sales', description: null, permissions: [], is_system_role: false, workspace_id: null };
    expect(effectivePermissions(r)).toEqual(defaultPermissions('member'));
  });
});

describe('RolesSettings copy', () => {
  it('explains workspace-mode enforcement and what open mode means', async () => {
    render(<RolesSettings canEdit />);
    const note = await screen.findByTestId('roles-enforcement-note');
    expect(note).toHaveTextContent(/In workspace mode the database enforces these permissions/);
    expect(note).toHaveTextContent(/In open mode \(the default\) the database does not check them/);
    expect(ENFORCEMENT_NOTE).toMatch(/never widen it/);
  });
});

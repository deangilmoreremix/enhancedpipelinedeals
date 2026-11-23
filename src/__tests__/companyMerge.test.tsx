import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';

const mockFrom = jest.fn();
const mockRpc = jest.fn();
let demo = false;
jest.mock('../config/demoMode', () => ({ isDemoMode: () => demo }));
jest.mock('../lib/core/supabaseClient', () => ({ isSupabaseConfigured: true, supabase: { from: (...a: unknown[]) => mockFrom(...a), rpc: (...a: unknown[]) => mockRpc(...a), auth: { getSession: async () => ({ data: { session: null } }) } } }));
jest.mock('../services/supabaseService', () => ({
  getSupabaseService: () => ({}), isSupabaseConfigured: true,
  supabase: { from: (...a: unknown[]) => mockFrom(...a), rpc: (...a: unknown[]) => mockRpc(...a), auth: { getSession: async () => ({ data: { session: null } }) } },
}));
jest.mock('../services/dataSyncService', () => ({ getDataSyncService: () => ({ isDatabaseConnected: () => false }) }));
jest.mock('../services/pipelineStageService', () => ({ getStages: jest.fn(() => Promise.resolve([])), subscribe: jest.fn(() => () => {}), DEFAULT_STAGES: [] }));

import {
  MergeError, findDuplicateCompanies, mergeCompanies, normalizeDomain, planMerge, scanDuplicateCompanies,
} from '../services/companyMergeService';
import DuplicateCompaniesDialog, { DuplicateCompaniesDialog as Named } from '../components/companies/DuplicateCompaniesDialog';
import { __resetLocalCompanies, create as createCompany } from '../services/companyService';
import { useDealStore } from '../store/dealStore';
import type { Company } from '../types';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const C = '33333333-3333-4333-8333-333333333333';

const co = (o: Partial<Company> & { id: string; name: string }): Company => ({ createdAt: new Date(), updatedAt: new Date(), ...o });

/** Table-aware PostgREST double: records every call and answers by (table, first op). */
function mockTables(answer: (table: string, ops: Array<[string, unknown[]]>) => { data?: any; error?: any }) {
  const calls: Array<{ table: string; ops: Array<[string, unknown[]]> }> = [];
  mockFrom.mockImplementation((table: string) => {
    const rec = { table, ops: [] as Array<[string, unknown[]]> };
    calls.push(rec);
    const b: any = new Proxy({}, {
      get(_t, p: string) {
        if (p === 'then') return (res: any, rej: any) => Promise.resolve(answer(rec.table, rec.ops)).then(res, rej);
        return (...a: unknown[]) => { rec.ops.push([p, a]); return b; };
      },
    });
    return b;
  });
  return calls;
}
const op = (c: { ops: Array<[string, unknown[]]> }, name: string) => c.ops.find(o => o[0] === name)?.[1];

beforeEach(() => { demo = false; localStorage.clear(); mockFrom.mockReset(); mockRpc.mockReset(); __resetLocalCompanies(); });

describe('planMerge', () => {
  it('copies only missing fields (first donor wins) and merges custom values without overwriting', () => {
    const survivor = co({ id: A, name: 'Acme', industry: 'SaaS', customFields: { tier: 'A' } });
    const l1 = co({ id: B, name: 'ACME Inc', industry: 'Other', website: 'acme.com', phone: '', customFields: { tier: 'B', region: 'EU' } });
    const l2 = co({ id: C, name: 'Acme Co', website: 'acme.io', phone: '555', size: '50' });
    const { patch, filled } = planMerge(survivor, [l1, l2]);
    expect(patch).toEqual({ website: 'acme.com', phone: '555', size: '50', customFields: { tier: 'A', region: 'EU' } });
    expect(filled.sort()).toEqual(['customFields', 'phone', 'size', 'website']);
    expect(planMerge(co({ id: A, name: 'x', industry: 'i' }), [co({ id: B, name: 'y', industry: 'j' })]).patch).toEqual({});
  });
});

describe('duplicate detection (remote RPCs)', () => {
  it('find_duplicate_companies passes p_name / p_domain / p_exclude', async () => {
    mockRpc.mockResolvedValueOnce({ data: [{ id: B, name: 'Acme', domain: 'acme.com', reason: 'name' }], error: null });
    const hits = await findDuplicateCompanies('Acme', 'acme.com', A);
    expect(mockRpc).toHaveBeenCalledWith('find_duplicate_companies', { p_name: 'Acme', p_domain: 'acme.com', p_exclude: A });
    expect(hits).toEqual([{ id: B, name: 'Acme', domain: 'acme.com', reason: 'name' }]);
    mockRpc.mockResolvedValueOnce({ data: [], error: null });
    await findDuplicateCompanies('Acme', undefined, 'local-co-acme');
    expect(mockRpc).toHaveBeenLastCalledWith('find_duplicate_companies', { p_name: 'Acme', p_domain: null, p_exclude: null });
    expect(await findDuplicateCompanies('  ', '')).toEqual([]);
  });

  it('scan_duplicate_companies maps groups', async () => {
    mockRpc.mockResolvedValueOnce({ data: [{ group_key: 'name:acme', ids: [A, B], names: ['Acme', 'ACME'], reason: 'name' }], error: null });
    expect(await scanDuplicateCompanies()).toEqual([{ key: 'name:acme', ids: [A, B], names: ['Acme', 'ACME'], reason: 'name' }]);
    mockRpc.mockResolvedValueOnce({ data: null, error: new Error('rpc down') });
    await expect(scanDuplicateCompanies()).rejects.toThrow('rpc down');
  });

  it('normalises domains like SQL norm_domain', () => {
    expect(normalizeDomain('https://www.Acme.com/path?x=1')).toBe('acme.com');
    expect(normalizeDomain(null)).toBe('');
  });
});

describe('mergeCompanies (remote, one merge_companies RPC)', () => {
  it('makes a single RPC call and no table writes; maps the counts', async () => {
    const calls = mockTables(() => ({ data: [], error: null }));
    mockRpc.mockResolvedValueOnce({ data: { merged: 2, deals: 4, contacts: 2 }, error: null });
    const res = await mergeCompanies(A, [B, C, B, A]);
    expect(mockRpc).toHaveBeenCalledTimes(1);
    expect(mockRpc).toHaveBeenCalledWith('merge_companies', { p_keep: A, p_merge_ids: [B, C] });
    expect(calls).toHaveLength(0);
    expect(res).toMatchObject({ survivorId: A, mergedIds: [B, C], relinkedDeals: 4, relinkedContacts: 2 });
  });

  it('a failed RPC is one MergeError that says nothing changed', async () => {
    mockRpc.mockResolvedValueOnce({ data: null, error: { code: 'P0002', message: 'one or more companies to merge were not found' } });
    const err = await mergeCompanies(A, [B]).catch(e => e);
    expect(err).toBeInstanceOf(MergeError);
    expect(err.message).toMatch(/not found/);
    expect(err.message).toMatch(/nothing was changed/i);
    expect(mockRpc).toHaveBeenCalledTimes(1);
    mockRpc.mockResolvedValueOnce({ data: null, error: { code: 'XX000', message: 'db down' } });
    await expect(mergeCompanies(A, [B])).rejects.toThrow(/db down. Nothing was changed/);
  });

  it('rethrows a permission denial untouched so the caller can toast it', async () => {
    const denied = { code: '42501', message: 'not allowed to merge company' };
    mockRpc.mockResolvedValueOnce({ data: null, error: denied });
    await expect(mergeCompanies(A, [B])).rejects.toBe(denied);
  });

  it('validates input before calling the database', async () => {
    await expect(mergeCompanies(A, [A])).rejects.toThrow('Pick at least one company');
    expect(mockRpc).not.toHaveBeenCalled();
  });
});

describe('local (demo) duplicates', () => {
  beforeEach(() => { demo = true; });

  it('scans by name / domain and merges: deals repointed, fields copied, duplicate removed', async () => {
    const keep = await createCompany('Acme Inc', { domain: 'acme.com' });
    const dupe = await createCompany('Acme Corp', { domain: 'www.acme.com', phone: '555' });
    await createCompany('Unrelated');
    const updateDeal = jest.fn(async () => ({}));
    useDealStore.setState({
      deals: { d1: { id: 'd1', company: 'Acme Corp', companyId: dupe.id, title: 'x', contact: '', value: 1, stage: 's', probability: 1, priority: 'low', createdAt: new Date(), updatedAt: new Date() } as any },
      updateDeal,
    } as any);
    const groups = await scanDuplicateCompanies();
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ reason: 'domain', names: expect.arrayContaining(['Acme Inc', 'Acme Corp']) });
    const res = await mergeCompanies(keep.id, [dupe.id]);
    expect(res).toMatchObject({ relinkedDeals: 1, filled: ['phone'] });
    expect(updateDeal).toHaveBeenCalledWith('d1', expect.objectContaining({ company: 'Acme Inc' }));
    expect(await scanDuplicateCompanies()).toEqual([]);
    expect(await findDuplicateCompanies('acme inc', null, 'nope')).toHaveLength(1);
  });
});

describe('DuplicateCompaniesDialog', () => {
  it('has named + default exports', () => { expect(Named).toBe(DuplicateCompaniesDialog); });

  it('lists groups, lets the user pick the survivor and merges after a confirm step (one RPC)', async () => {
    mockRpc.mockImplementation(async (fn: string) => {
      if (fn === 'scan_duplicate_companies') return { data: mockRpc.mock.calls.some(c => c[0] === 'merge_companies') ? [] : [{ group_key: 'name:acme', ids: [A, B], names: ['Acme', 'ACME Inc'], reason: 'name' }], error: null };
      if (fn === 'merge_companies') return { data: { merged: 1, deals: 3, contacts: 1 }, error: null };
      return { data: [], error: null };
    });
    const calls = mockTables(() => ({ data: [{ id: 'x' }], error: null }));
    const onMerged = jest.fn();
    render(<MemoryRouter><DuplicateCompaniesDialog isOpen onClose={jest.fn()} onMerged={onMerged} /></MemoryRouter>);
    const group = await screen.findByTestId('duplicate-group');
    expect(within(group).getByText('Same name')).toBeInTheDocument();
    fireEvent.click(within(group).getByRole('radio', { name: 'Keep ACME Inc' }));
    fireEvent.click(within(group).getByRole('button', { name: /Merge into selected/ }));
    // nothing happens until confirmed
    expect(mockRpc.mock.calls.some(c => c[0] === 'merge_companies')).toBe(false);
    expect(within(group).getByRole('alert')).toHaveTextContent(/Merge 1 duplicate into ACME Inc/);
    fireEvent.click(within(group).getByRole('button', { name: 'Confirm merge' }));
    await waitFor(() => expect(onMerged).toHaveBeenCalledWith(expect.objectContaining({ survivorId: B, mergedIds: [A], relinkedDeals: 3 })));
    expect(mockRpc).toHaveBeenCalledWith('merge_companies', { p_keep: B, p_merge_ids: [A] });
    expect(calls).toHaveLength(0);
    expect(await screen.findByText(/No duplicate companies found/)).toBeInTheDocument();
  });

  it('a failed merge toasts once, keeps the group and does not call onMerged (nothing changed)', async () => {
    mockRpc.mockImplementation(async (fn: string) => fn === 'scan_duplicate_companies'
      ? { data: [{ group_key: 'name:acme', ids: [A, B], names: ['Acme', 'ACME Inc'], reason: 'name' }], error: null }
      : { data: null, error: { code: 'P0002', message: 'one or more companies to merge were not found' } });
    const onMerged = jest.fn();
    render(<MemoryRouter><DuplicateCompaniesDialog isOpen onClose={jest.fn()} onMerged={onMerged} /></MemoryRouter>);
    const group = await screen.findByTestId('duplicate-group');
    fireEvent.click(within(group).getByRole('button', { name: /Merge into selected/ }));
    fireEvent.click(within(group).getByRole('button', { name: 'Confirm merge' }));
    await waitFor(() => expect(mockRpc.mock.calls.filter(c => c[0] === 'merge_companies')).toHaveLength(1));
    await waitFor(() => expect(within(group).queryByRole('button', { name: 'Confirm merge' })).not.toBeInTheDocument());
    expect(onMerged).not.toHaveBeenCalled();
    expect(screen.getAllByTestId('duplicate-group')).toHaveLength(1);
  });

  it('shows scan failures', async () => {
    mockRpc.mockResolvedValueOnce({ data: null, error: new Error('scan broke') });
    render(<MemoryRouter><DuplicateCompaniesDialog isOpen onClose={jest.fn()} /></MemoryRouter>);
    expect(await screen.findByRole('alert')).toHaveTextContent('scan broke');
  });
});

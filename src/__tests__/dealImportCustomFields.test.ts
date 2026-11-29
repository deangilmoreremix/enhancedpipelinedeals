jest.mock('../lib/core/supabaseClient', () => ({ isSupabaseConfigured: false, supabase: { auth: { getSession: async () => ({ data: { session: null } }) } } }));
jest.mock('../config/demoMode', () => ({ isDemoMode: () => true }));

import { autoMapHeaders, buildCustomFieldMap, importableCustomFields, normalizeRow, saveMappingPreference } from '../components/import/dealImportMapping';
import type { DealFieldDefinition } from '../types/customFields';

const def = (o: Partial<DealFieldDefinition> & Pick<DealFieldDefinition, 'key' | 'type'>): DealFieldDefinition => ({
  id: o.key, label: o.key, options: [], position: 0, groupName: null, isActive: true, ...o,
});
const defs = [
  def({ key: 'tier', label: 'Plan Tier', type: 'select', options: ['Gold', 'Silver'] }),
  def({ key: 'seats', type: 'number' }),
  def({ key: 'topics', type: 'multi_select', options: ['a', 'b'] }),
  def({ key: 'calc', type: 'formula', config: { formula: '1' } }),
  def({ key: 'gone', type: 'text', isActive: false }),
];
const ctx = { stages: [{ key: 's1', name: 'S1', probability: 10 } as any], stageResolution: {}, defaultStage: 's1', customFieldDefs: defs };

describe('import maps unknown headers to custom fields', () => {
  beforeEach(() => localStorage.clear());

  it('matches headers by label or key (formula / inactive excluded)', () => {
    expect(importableCustomFields(defs).map(d => d.key)).toEqual(['tier', 'seats', 'topics']);
    const mapping = autoMapHeaders(['Title', 'Plan Tier', 'SEATS', 'calc', 'gone', 'whatever'], false, defs);
    expect(mapping).toEqual(['title', 'cf:tier', 'cf:seats', '', '', '']);
    // without defs nothing changes
    expect(autoMapHeaders(['Title', 'Plan Tier'], false)).toEqual(['title', '']);
  });

  it('validates and stores custom values on the deal', () => {
    const mapping = ['title', 'cf:tier', 'cf:seats', 'cf:topics'] as const;
    const ok = normalizeRow(['Deal', 'gold', '1,200', 'a; b'], 1, [...mapping], ctx);
    expect(ok.errors).toEqual([]);
    expect(ok.deal?.customFields?.tier).toBe('Gold');
    expect(ok.deal?.customFields?.seats).toBe(1200);
    expect(ok.deal?.customFields?.topics).toEqual(['a', 'b']);
    const bad = normalizeRow(['Deal', 'Platinum', 'abc', ''], 2, [...mapping], ctx);
    expect(bad.deal).toBeUndefined();
    expect(bad.errors).toEqual(expect.arrayContaining(['Plan Tier: unknown option', 'seats must be a number']));
    const blank = normalizeRow(['Deal', '', '', ''], 3, [...mapping], ctx);
    expect(blank.deal?.customFields).toBeUndefined();
  });
});

describe('import custom-field hardening', () => {
  beforeEach(() => localStorage.clear());

  it('does not throw on definitions without options (legacy / localStorage)', () => {
    const legacy = { id: 'x', key: 'tier', label: 'Tier', type: 'select', position: 0, groupName: null, isActive: true } as unknown as DealFieldDefinition;
    const mapping = ['title', 'cf:tier'] as const;
    const r = normalizeRow(['Deal', 'Gold'], 1, [...mapping], { ...ctx, customFieldDefs: [legacy] });
    expect(r.errors.length).toBeGreaterThan(0); // no options -> unknown option, but no TypeError
    const text = { ...legacy, key: 'note2', type: 'text' } as DealFieldDefinition;
    expect(() => normalizeRow(['Deal', 'x'], 1, ['title', 'cf:note2'], { ...ctx, customFieldDefs: [text] })).not.toThrow();
  });

  it('resolves each definition once through a prebuilt map (no per-row re-filtering)', () => {
    const map = buildCustomFieldMap(defs);
    expect([...map.keys()]).toEqual(['cf:tier', 'cf:seats', 'cf:topics']);
    const spy = jest.fn((k: string) => map.get(k));
    const ctxMap = { ...ctx, customFieldDefs: undefined, customFieldMap: { get: spy } as unknown as Map<string, DealFieldDefinition> };
    for (let i = 0; i < 3; i++) normalizeRow(['D', 'Gold', '5', ''], i + 1, ['title', 'cf:tier', 'cf:seats', 'cf:topics'], ctxMap);
    expect(spy).toHaveBeenCalledTimes(9); // one lookup per mapped column per row, never a scan of the definitions
    expect(normalizeRow(['D', 'Gold'], 1, ['title', 'cf:tier'], { ...ctx, customFieldMap: map }).deal?.customFields?.tier).toBe('Gold');
  });

  it('contact / company definitions are never importable into a deal', () => {
    const foreign = [def({ key: 'cust', type: 'text', entityType: 'contact' }), def({ key: 'co', type: 'text', entityType: 'company' }), def({ key: 'dl', type: 'text', entityType: 'deal' })];
    expect(importableCustomFields(foreign).map(d => d.key)).toEqual(['dl']);
    expect(autoMapHeaders(['Title', 'cust', 'dl'], false, foreign)).toEqual(['title', '', 'cf:dl']);
    const r = normalizeRow(['D', 'v'], 1, ['title', 'cf:cust'], { ...ctx, customFieldDefs: foreign });
    expect(r.deal?.customFields).toBeUndefined();
  });

  it('custom label matching runs after built-in partial matches, so existing mappings do not change', () => {
    const d = [def({ key: 'acct', label: 'Deal Notes', type: 'text' })];
    expect(autoMapHeaders(['Title', 'Deal Notes'], false, d)).toEqual(['title', 'notes']);
    // a header no built-in claims (the exact 'Notes' column took notes) still becomes the custom column
    expect(autoMapHeaders(['Title', 'Deal Notes', 'Notes'], false, d)).toEqual(['title', 'cf:acct', 'notes']);
    expect(autoMapHeaders(['Title', 'Customer Tier'], false, [def({ key: 'ct', label: 'Customer Tier', type: 'text' })])).toEqual(['title', 'company']); // built-in partial 'customer' wins
  });

  it("saveMappingPreference skips untouched unmapped columns when told which were touched", () => {
    saveMappingPreference(['Title', 'Tier', 'Skip me'], ['title', '', ''], new Set([2]));
    expect(JSON.parse(localStorage.getItem('deal_import_mapping_v1')!)).toEqual({ title: 'title', skipme: '' });
  });
});

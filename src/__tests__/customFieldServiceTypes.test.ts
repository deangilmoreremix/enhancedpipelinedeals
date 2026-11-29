jest.mock('../services/supabaseService', () => ({ supabase: {}, isSupabaseConfigured: false }));
jest.mock('../config/demoMode', () => ({ isDemoMode: () => true }));

import { definitionFromRow, errMsg } from '../services/customFieldService';

describe('customFieldService typed helpers (no-explicit-any removal keeps behaviour)', () => {
  it('errMsg reads Error, message-bearing objects and falls back', () => {
    expect(errMsg(new Error('boom'))).toBe('boom');
    expect(errMsg({ message: 'pg error' })).toBe('pg error');
    expect(errMsg(null, 'fb')).toBe('fb');
    expect(errMsg(undefined)).toBe('Something went wrong');
    expect(errMsg({ message: 5 }, 'fb')).toBe('fb');
  });

  it('definitionFromRow normalises options from arrays of strings / objects and {choices}', () => {
    const base = { id: 'f1', key: 'k', type: 'select', position: '2' };
    expect(definitionFromRow({ ...base, options: ['a', { label: 'B' }, { value: 'c' }, {}, null] }).options).toEqual(['a', 'B', 'c']);
    expect(definitionFromRow({ ...base, options: { choices: ['x', 'y'], formula: '1+1' } })).toMatchObject({ options: ['x', 'y'], config: { formula: '1+1' }, position: 2, label: 'k', isActive: true, entityType: 'deal', groupName: null, createdBy: null });
    expect(definitionFromRow({ ...base, options: null, entity_type: 'company', is_active: false, group_name: 'G', created_by: 'u' })).toMatchObject({ options: [], entityType: 'company', isActive: false, groupName: 'G', createdBy: 'u' });
  });
});

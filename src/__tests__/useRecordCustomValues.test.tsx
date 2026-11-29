import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import { renderHook, act } from '@testing-library/react';

jest.mock('../services/customFieldService', () => ({
  // mirror the real remote-record behaviour: the record's own custom values
  recordCustomValues: (_et: string, _id: string, rec?: { customFields?: unknown }) => ({ ...((rec?.customFields as object) ?? {}) }),
  saveRecordValues: jest.fn(async (_et: string, _id: string, v: unknown) => v),
}));

import { useRecordCustomValues, stableStringify } from '../components/deals/fields/useRecordCustomValues';

type Rec = { customFields?: Record<string, unknown> };
const setup = (initial: Rec) =>
  renderHook(({ rec }: { rec: Rec }) => useRecordCustomValues('contact', 'c1', rec), { initialProps: { rec: initial } });

describe('useRecordCustomValues', () => {
  beforeEach(() => jest.clearAllMocks());

  it('stableStringify ignores key order at every level', () => {
    expect(stableStringify({ a: 1, b: { x: 1, y: [{ q: 1, p: 2 }] } })).toBe(stableStringify({ b: { y: [{ p: 2, q: 1 }], x: 1 }, a: 1 }));
    expect(stableStringify(undefined)).toBe('null');
  });

  it('a new-but-equal record object does not clobber an unsaved edit', async () => {
    const { result, rerender } = setup({ customFields: { tier: 'Gold', seats: 3 } });
    // optimistic save in flight / locally changed value
    let release!: () => void;
    const svc = jest.requireMock('../services/customFieldService') as { saveRecordValues: jest.Mock<any> };
    svc.saveRecordValues.mockImplementationOnce(() => new Promise(r => { release = () => r({}); }));
    let p!: Promise<void>;
    act(() => { p = result.current.save({ tier: 'Silver', seats: 3 }); });
    expect(result.current.values.tier).toBe('Silver');
    rerender({ rec: { customFields: { tier: 'Gold', seats: 3 } } }); // fresh object, same content
    expect(result.current.values.tier).toBe('Silver');
    await act(async () => { release(); await p; });
  });

  it('a reordered-key equal record does not clobber an unsaved edit either', async () => {
    const { result, rerender } = setup({ customFields: { tier: 'Gold', seats: 3 } });
    const svc = jest.requireMock('../services/customFieldService') as { saveRecordValues: jest.Mock<any> };
    let release!: () => void;
    svc.saveRecordValues.mockImplementationOnce(() => new Promise(r => { release = () => r({}); }));
    let p!: Promise<void>;
    act(() => { p = result.current.save({ tier: 'Silver', seats: 3 }); });
    rerender({ rec: { customFields: { seats: 3, tier: 'Gold' } } }); // same content, different key order
    expect(result.current.values.tier).toBe('Silver');
    await act(async () => { release(); await p; });
  });

  it('a record whose content really changed replaces the values', () => {
    const { result, rerender } = setup({ customFields: { tier: 'Gold' } });
    rerender({ rec: { customFields: { tier: 'Bronze' } } });
    expect(result.current.values.tier).toBe('Bronze');
  });
});

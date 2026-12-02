import { monthlyTrend, pctChange } from '../services/pipelineTrend';

const won = new Set(['won']);
const lost = new Set(['lost']);
const now = new Date(2026, 5, 15); // Jun 2026

describe('pipelineTrend', () => {
  it('aggregates real deals per month and is deterministic', () => {
    const deals = [
      { value: 100, stage: 'lead', createdAt: new Date(2026, 5, 2) },
      { value: 300, stage: 'won', createdAt: new Date(2026, 3, 1), updatedAt: new Date(2026, 4, 20) },
      { value: 50, stage: 'lost', createdAt: new Date(2026, 4, 5) },
    ];
    const a = monthlyTrend(deals, won, lost, now);
    expect(a).toEqual(monthlyTrend(deals, won, lost, now));
    expect(a.map(p => p.month)).toEqual(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun']);
    expect(a[5]).toMatchObject({ deals: 1, pipeline: 100, revenue: 0 });
    expect(a[4]).toMatchObject({ deals: 1, pipeline: 0, revenue: 300 });
    expect(a[3]).toMatchObject({ deals: 1, pipeline: 0, revenue: 0 });
  });

  it('pctChange returns null without a baseline', () => {
    expect(pctChange(10, 0)).toBeNull();
    expect(pctChange(150, 100)).toBe(50);
    expect(pctChange(90, 100)).toBe(-10);
  });
});

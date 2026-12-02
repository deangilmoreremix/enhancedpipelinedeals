/** Real month-by-month pipeline figures (replaces random chart data and hard-coded KPI deltas). Pure functions. */
export interface TrendDeal { value: number; stage: string; createdAt: Date | string; updatedAt?: Date | string }
export interface TrendPoint { month: string; revenue: number; deals: number; pipeline: number }

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const toDate = (v: Date | string | undefined) => (v ? new Date(v) : null);
export const monthIndex = (x: Date) => x.getFullYear() * 12 + x.getMonth();

/**
 * Last `months` calendar months ending at `now`:
 *  - deals    = deals created in the month
 *  - pipeline = value of OPEN deals created in the month
 *  - revenue  = value of WON deals last updated (closed) in the month
 */
export function monthlyTrend(
  deals: TrendDeal[], wonKeys: Set<string>, lostKeys: Set<string>, now = new Date(), months = 6,
): TrendPoint[] {
  const out: TrendPoint[] = [];
  for (let i = months - 1; i >= 0; i--) {
    const m = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const k = monthIndex(m);
    let count = 0, pipeline = 0, revenue = 0;
    for (const x of deals) {
      const created = toDate(x.createdAt);
      if (created && monthIndex(created) === k) {
        count++;
        if (!wonKeys.has(x.stage) && !lostKeys.has(x.stage)) pipeline += x.value || 0;
      }
      const closed = toDate(x.updatedAt) ?? created;
      if (wonKeys.has(x.stage) && closed && monthIndex(closed) === k) revenue += x.value || 0;
    }
    out.push({ month: MONTHS[m.getMonth()], revenue, deals: count, pipeline });
  }
  return out;
}

/** Percent change from prev to cur (1 decimal); null when there is no previous value to compare with. */
export function pctChange(cur: number, prev: number): number | null {
  if (!prev) return null;
  return Math.round(((cur - prev) / Math.abs(prev)) * 1000) / 10;
}

import type { Company } from '../../types';
import type { CustomFieldValue, DealFieldDefinition } from '../../types/customFields';
import { isComputedType } from '../../types/customFields';
import type { CompanyRollup } from '../../utils/rollups';
import { rollupValuesForDefs } from '../../utils/rollups';
import { computedForRecord, displayValue, customColumnKey, isCustomColumnKey, customKeyOf } from '../../utils/customFieldRecords';
import { recordCustomValues } from '../../services/customFieldService';
import type { ComputedFieldValue } from '../../utils/formula';
import { formatMoney } from '../../utils/currencyMicros';

export type BuiltinColumnKey = 'name' | 'domain' | 'industry' | 'owner' | 'contacts' | 'openDeals' | 'openValue' | 'wonValue' | 'lastActivity';
export type ColumnKey = BuiltinColumnKey | `cf:${string}`;

export interface BuiltinColumn { key: BuiltinColumnKey; label: string; numeric?: boolean }

export const BUILTIN_COLUMNS: BuiltinColumn[] = [
  { key: 'name', label: 'Name' },
  { key: 'domain', label: 'Domain' },
  { key: 'industry', label: 'Industry' },
  { key: 'owner', label: 'Owner' },
  { key: 'contacts', label: 'Contacts', numeric: true },
  { key: 'openDeals', label: 'Open deals', numeric: true },
  { key: 'openValue', label: 'Open deal value', numeric: true },
  { key: 'wonValue', label: 'Won value', numeric: true },
  { key: 'lastActivity', label: 'Last activity' },
];

export const DEFAULT_VISIBLE: BuiltinColumnKey[] = BUILTIN_COLUMNS.map(c => c.key);

/** Everything the table needs for one company (computed once per data change, not per render). */
export interface CompanyRow {
  company: Company;
  rollup: CompanyRollup | undefined;
  ownerName: string;
  stored: Record<string, CustomFieldValue>;
  computed: Record<string, ComputedFieldValue>;
}

export function buildRows(
  companies: Company[], rollups: Map<string, CompanyRollup>, defs: DealFieldDefinition[], ownerName: (id: string | undefined) => string,
): CompanyRow[] {
  const active = defs.filter(d => d.isActive);
  const hasComputed = active.some(d => isComputedType(d.type));
  return companies.map(company => {
    const rollup = rollups.get(company.id);
    const stored = recordCustomValues('company', company.id, company);
    const computed = hasComputed
      ? computedForRecord('company', defs, company as unknown as Record<string, unknown>, stored, rollupValuesForDefs(defs, rollup))
      : {};
    return { company, rollup, ownerName: ownerName(company.ownerId), stored, computed };
  });
}

export function matchesSearch(row: CompanyRow, q: string): boolean {
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  const c = row.company;
  return [c.name, c.domain, c.website, c.industry, row.ownerName].some(v => (v ?? '').toLowerCase().includes(needle));
}

type SortValue = string | number | null;

export function sortValue(row: CompanyRow, key: ColumnKey, defs: DealFieldDefinition[]): SortValue {
  if (isCustomColumnKey(key)) {
    const def = defs.find(d => d.key === customKeyOf(key));
    if (!def) return null;
    if (isComputedType(def.type)) {
      const c = row.computed[def.key];
      return !c || c.error || c.value === null || c.value === '' ? null : typeof c.value === 'number' ? c.value : String(c.value).toLowerCase();
    }
    const v = row.stored[def.key];
    if (v === null || v === undefined || v === '') return null;
    if (typeof v === 'number') return v;
    return Array.isArray(v) ? v.join(', ').toLowerCase() : String(v).toLowerCase();
  }
  switch (key) {
    case 'name': return row.company.name.toLowerCase();
    case 'domain': return (row.company.domain ?? row.company.website ?? '').toLowerCase() || null;
    case 'industry': return (row.company.industry ?? '').toLowerCase() || null;
    case 'owner': return row.ownerName.toLowerCase() || null;
    case 'contacts': return row.rollup?.contactCount ?? 0;
    case 'openDeals': return row.rollup?.openDealCount ?? 0;
    case 'openValue': return row.rollup?.openDealValue ?? 0;
    case 'wonValue': return row.rollup?.wonDealValue ?? 0;
    case 'lastActivity': return row.rollup?.lastActivity ? new Date(row.rollup.lastActivity).getTime() : null;
  }
}

/** Stable sort; empty values always sort last regardless of direction. */
export function sortRows(rows: CompanyRow[], key: ColumnKey, dir: 'asc' | 'desc', defs: DealFieldDefinition[]): CompanyRow[] {
  const keyed = rows.map((row, i) => ({ row, i, v: sortValue(row, key, defs) }));
  keyed.sort((a, b) => {
    if (a.v === null && b.v === null) return a.i - b.i;
    if (a.v === null) return 1;
    if (b.v === null) return -1;
    const cmp = typeof a.v === 'number' && typeof b.v === 'number' ? a.v - b.v : String(a.v).localeCompare(String(b.v), undefined, { numeric: true });
    return cmp !== 0 ? (dir === 'asc' ? cmp : -cmp) : a.i - b.i;
  });
  return keyed.map(k => k.row);
}

export function cellText(row: CompanyRow, key: BuiltinColumnKey): string {
  switch (key) {
    case 'name': return row.company.name;
    case 'domain': return row.company.domain ?? row.company.website ?? '';
    case 'industry': return row.company.industry ?? '';
    case 'owner': return row.ownerName;
    case 'contacts': return row.rollup ? String(row.rollup.contactCount) : '-';
    case 'openDeals': return row.rollup ? String(row.rollup.openDealCount) : '-';
    case 'openValue': return row.rollup ? formatMoney(row.rollup.openDealValue) : '-';
    case 'wonValue': return row.rollup ? formatMoney(row.rollup.wonDealValue) : '-';
    case 'lastActivity': {
      const v = row.rollup?.lastActivity;
      if (!v) return '-';
      const d = new Date(v);
      return isNaN(d.getTime()) ? '-' : d.toLocaleDateString();
    }
  }
}

export function customCellText(row: CompanyRow, def: DealFieldDefinition): string {
  return displayValue(def, row.stored[def.key], row.computed[def.key]);
}

export { customColumnKey, isCustomColumnKey, customKeyOf };

// ---- column visibility persistence (per-viewer convenience) ----
const COLS_KEY = 'companies_columns_v1';
export function loadVisibleColumns(): ColumnKey[] {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(COLS_KEY) : null;
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (Array.isArray(parsed)) {
      const keys = parsed.filter((k): k is ColumnKey => typeof k === 'string' && (BUILTIN_COLUMNS.some(c => c.key === k) || isCustomColumnKey(k)));
      if (keys.length > 0) return keys;
    }
  } catch { /* ignore */ }
  return DEFAULT_VISIBLE;
}
export function saveVisibleColumns(keys: ColumnKey[]): void {
  try { if (typeof localStorage !== 'undefined') localStorage.setItem(COLS_KEY, JSON.stringify(keys)); } catch { /* ignore */ }
}

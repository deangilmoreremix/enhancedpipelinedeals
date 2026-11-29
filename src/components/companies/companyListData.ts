import { supabase } from '../../services/supabaseService';
import { companyFromRow, isRemote, listLocal, normalizeName } from '../../services/companyService';
import { fetchCompanyRollups, localRollup } from '../../services/companyRollupService';
import type { Company, Deal } from '../../types';
import type { Contact } from '../../types/contact';
import type { CompanyRollup } from '../../utils/rollups';

/** Data access for the /companies list: all live companies, their rollups, and soft delete / restore. */

const PAGE = 1000;
const MAX_ROWS = 20000;
const HIDDEN_KEY = 'crm_companies_hidden_v1';

// ---- demo mode: "deleted" companies are hidden (local companies are derived from deals / contacts and cannot vanish) ----
function readHidden(): Set<string> {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(HIDDEN_KEY) : null;
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []);
  } catch { return new Set(); }
}
function writeHidden(set: Set<string>): void {
  try { if (typeof localStorage !== 'undefined') localStorage.setItem(HIDDEN_KEY, JSON.stringify([...set])); } catch { /* storage unavailable */ }
}

/** Every live company (connected: `companies` where deleted_at is null, paged; demo: local list minus hidden ones). */
export async function loadCompanies(): Promise<Company[]> {
  if (!isRemote()) {
    const hidden = readHidden();
    return listLocal().filter(c => !hidden.has(c.id));
  }
  const out: Company[] = [];
  for (let from = 0; from < MAX_ROWS; from += PAGE) {
    const { data, error } = await supabase.from('companies').select('*').is('deleted_at', null)
      .order('name', { ascending: true }).range(from, from + PAGE - 1);
    if (error) throw error;
    const rows = (data ?? []) as Array<Record<string, unknown>>;
    out.push(...rows.map(r => companyFromRow(r)));
    if (rows.length < PAGE) break;
  }
  return out;
}

/** Rollups for every company in ONE pass (RPC when connected, the same numbers computed locally otherwise). */
export function localRollups(
  companies: Company[], deals: Deal[], contacts: Contact[], stages: Array<{ key: string; isWon: boolean; isLost: boolean }>,
): Map<string, CompanyRollup> {
  const dealsById = new Map<string, Deal[]>();
  const dealsByName = new Map<string, Deal[]>();
  const push = (m: Map<string, Deal[]>, k: string, d: Deal) => { const l = m.get(k); if (l) l.push(d); else m.set(k, [d]); };
  for (const d of deals) {
    if (d.deletedAt) continue;
    if (d.companyId) push(dealsById, d.companyId, d);
    else if (normalizeName(d.company)) push(dealsByName, normalizeName(d.company), d);
  }
  const contactsById = new Map<string, Contact[]>();
  const contactsByName = new Map<string, Contact[]>();
  const pushC = (m: Map<string, Contact[]>, k: string, c: Contact) => { const l = m.get(k); if (l) l.push(c); else m.set(k, [c]); };
  for (const c of contacts) {
    const cid = (c as Contact & { companyId?: string }).companyId;
    if (cid) pushC(contactsById, cid, c);
    if (normalizeName(c.company)) pushC(contactsByName, normalizeName(c.company), c);
  }
  const out = new Map<string, CompanyRollup>();
  for (const co of companies) {
    const name = normalizeName(co.name);
    // same rule as listRelated(): deals by company id, or by name when the deal has no company id
    const related = [...(dealsById.get(co.id) ?? []), ...(name ? dealsByName.get(name) ?? [] : [])];
    const people = new Map<string, Contact>();
    [...(contactsById.get(co.id) ?? []), ...(name ? contactsByName.get(name) ?? [] : [])].forEach(c => people.set(c.id, c));
    out.set(co.id, localRollup(co.id, related, [...people.values()], stages));
  }
  return out;
}

export async function loadRollups(
  companies: Company[], deals: Deal[], contacts: Contact[], stages: Array<{ key: string; isWon: boolean; isLost: boolean }>,
): Promise<Map<string, CompanyRollup>> {
  if (isRemote()) return fetchCompanyRollups(null);
  return localRollups(companies, deals, contacts, stages);
}

/** Soft delete (deleted_at) in connected mode; hide in demo mode. Throws on failure so nothing is reported as deleted. */
export async function softDeleteCompanies(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  if (isRemote()) {
    const { error } = await supabase.from('companies').update({ deleted_at: new Date().toISOString() }).in('id', ids);
    if (error) throw error;
    return;
  }
  const hidden = readHidden();
  ids.forEach(id => hidden.add(id));
  writeHidden(hidden);
}

export async function restoreCompanies(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  if (isRemote()) {
    const { error } = await supabase.from('companies').update({ deleted_at: null }).in('id', ids);
    if (error) throw error;
    return;
  }
  const hidden = readHidden();
  ids.forEach(id => hidden.delete(id));
  writeHidden(hidden);
}

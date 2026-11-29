import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowDown, ArrowUp, Download, GitMerge, Plus, Search, Trash2 } from 'lucide-react';
import type { Company } from '../types';
import { useDealStore } from '../store/dealStore';
import { useContactStore } from '../store/contactStore';
import { useCompanyStore } from '../store/companyStore';
import { useUserDirectoryStore } from '../store/userDirectoryStore';
import { usePermissions } from '../hooks/usePermissions';
import { useFieldDefinitions } from '../components/deals/fields/useFieldDefinitions';
import DuplicateCompaniesDialog from '../components/companies/DuplicateCompaniesDialog';
import NewCompanyDialog from '../components/companies/NewCompanyDialog';
import ColumnChooser from '../components/companies/ColumnChooser';
import DealToasts from '../components/deals/DealToasts';
import { loadCompanies, loadRollups, localRollups, restoreCompanies, softDeleteCompanies } from '../components/companies/companyListData';
import {
  BUILTIN_COLUMNS, buildRows, cellText, customCellText, customColumnKey, customKeyOf, isCustomColumnKey, loadVisibleColumns,
  matchesSearch, saveVisibleColumns, sortRows, type BuiltinColumnKey, type ColumnKey,
} from '../components/companies/companyColumns';
import { BTN, BTN_DANGER, BTN_PRIMARY, CONTROL } from '../components/ui/buttonStyles';
import { pushToast } from '../store/dealRecordStore';
import { pushUndo } from '../services/undoService';
import { toastFailure } from '../utils/permissionToast';
import { isRemote } from '../services/companyService';
import { PageContainer, PageHeader } from './PageHeader';
import type { CompanyRollup } from '../utils/rollups';

const PAGE_SIZES = [25, 50, 100, 200];
type ExportFormat = 'csv' | 'xlsx' | 'json';
const MIME: Record<ExportFormat, string> = {
  csv: 'text/csv;charset=utf-8',
  json: 'application/json',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

const NUMERIC = new Set<string>(BUILTIN_COLUMNS.filter(c => c.numeric).map(c => c.key));

/** /companies - searchable, sortable list of companies with rollups and custom field columns. */
const CompaniesPage: React.FC = () => {
  const navigate = useNavigate();
  const { allowed } = usePermissions();
  const canCreate = allowed('create', 'company');
  const canDelete = allowed('delete', 'company');
  const canEdit = allowed('edit', 'company');
  const canExport = allowed('export', 'company');

  const dealsMap = useDealStore(s => s.deals);
  const stages = useDealStore(s => s.stages);
  const fetchDeals = useDealStore(s => s.fetchDeals);
  const contacts = useContactStore(s => s.contacts);
  const fetchContacts = useContactStore(s => s.fetchContacts);
  const createCompany = useCompanyStore(s => s.create);
  const users = useUserDirectoryStore(s => s.users);
  const loadUsers = useUserDirectoryStore(s => s.load);
  const { definitions } = useFieldDefinitions('company');
  const activeDefs = useMemo(() => [...definitions].filter(d => d.isActive).sort((a, b) => a.position - b.position), [definitions]);

  const [companies, setCompanies] = useState<Company[] | null>(null);
  const [rollups, setRollups] = useState<Map<string, CompanyRollup>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<{ key: ColumnKey; dir: 'asc' | 'desc' }>({ key: 'name', dir: 'asc' });
  const [visible, setVisible] = useState<ColumnKey[]>(() => loadVisibleColumns());
  const [pageSize, setPageSize] = useState(50);
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [newOpen, setNewOpen] = useState(false);
  const [dupOpen, setDupOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const exportRef = useRef<HTMLDivElement>(null);
  const remote = isRemote();

  useEffect(() => {
    if (Object.keys(useDealStore.getState().deals).length === 0) void fetchDeals();
    if (useContactStore.getState().contacts.length === 0) void fetchContacts();
    void loadUsers();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Loads companies then rollups. Demo companies are derived from deals / contacts, so those re-trigger it. */
  const reload = useCallback(async () => {
    setError(null);
    try {
      const list = await loadCompanies();
      setCompanies(list);
      const st = useDealStore.getState().stages;
      try {
        setRollups(await loadRollups(list, Object.values(useDealStore.getState().deals), useContactStore.getState().contacts, st));
      } catch (e) {
        setRollups(localRollups(list, Object.values(useDealStore.getState().deals), useContactStore.getState().contacts, st));
        pushToast('error', `Could not load company rollups: ${e instanceof Error ? e.message : 'unknown error'}`);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load companies');
      setCompanies(prev => prev ?? []);
    }
  }, []);

  const demoKey = remote ? 0 : Object.keys(dealsMap).length * 100000 + contacts.length;
  useEffect(() => { void reload(); }, [reload, demoKey, stages]);

  useEffect(() => {
    if (!exportOpen) return;
    const onDown = (e: MouseEvent) => { if (exportRef.current && !exportRef.current.contains(e.target as Node)) setExportOpen(false); };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [exportOpen]);

  const ownerName = useCallback((id: string | undefined) => (id ? users.find(u => u.id === id)?.name ?? '' : ''), [users]);
  const rows = useMemo(() => buildRows(companies ?? [], rollups, definitions, ownerName), [companies, rollups, definitions, ownerName]);
  const filtered = useMemo(() => sortRows(rows.filter(r => matchesSearch(r, query)), sort.key, sort.dir, activeDefs), [rows, query, sort, activeDefs]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, pageCount - 1);
  const pageRows = filtered.slice(safePage * pageSize, safePage * pageSize + pageSize);
  useEffect(() => { setPage(0); }, [query, pageSize, sort]);

  // Columns to render: built-ins in canonical order, then custom ones in definition order (only ACTIVE definitions)
  const columns = useMemo(() => {
    const out: Array<{ key: ColumnKey; label: string; numeric: boolean }> = [];
    BUILTIN_COLUMNS.forEach(c => { if (c.key === 'name' || visible.includes(c.key)) out.push({ key: c.key, label: c.label, numeric: !!c.numeric }); });
    activeDefs.forEach(d => { const k = customColumnKey(d.key) as ColumnKey; if (visible.includes(k)) out.push({ key: k, label: d.label, numeric: d.type === 'number' || d.type === 'rating' || d.type === 'rollup' }); });
    return out;
  }, [visible, activeDefs]);

  const setVisibleCols = (next: ColumnKey[]) => { setVisible(next); saveVisibleColumns(next); };
  const toggleSort = (key: ColumnKey) => setSort(s => (s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'asc' }));

  // ---- selection ----
  const pageIds = pageRows.map(r => r.company.id);
  const allOnPage = pageIds.length > 0 && pageIds.every(id => selected.has(id));
  const toggleOne = (id: string) => setSelected(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const togglePage = () => setSelected(s => { const n = new Set(s); pageIds.forEach(id => (allOnPage ? n.delete(id) : n.add(id))); return n; });
  const selectAllFiltered = () => setSelected(new Set(filtered.map(r => r.company.id)));
  // drop selections that are no longer in the data
  useEffect(() => {
    if (!companies) return;
    const live = new Set(companies.map(c => c.id));
    setSelected(s => (s.size === 0 || [...s].every(id => live.has(id)) ? s : new Set([...s].filter(id => live.has(id)))));
  }, [companies]);

  const bulkDelete = async () => {
    const ids = [...selected];
    if (ids.length === 0) return;
    setDeleting(true);
    try {
      await softDeleteCompanies(ids);
      setSelected(new Set());
      setConfirmDelete(false);
      await reload();
      pushUndo({
        label: `Deleted ${ids.length} compan${ids.length === 1 ? 'y' : 'ies'}`,
        undo: async () => { await restoreCompanies(ids); await reload(); },
      });
    } catch (e) {
      toastFailure(e, 'delete', 'company', `Could not delete companies: ${e instanceof Error ? e.message : 'unknown error'}. Nothing was changed.`);
    } finally {
      setDeleting(false);
    }
  };

  // ---- export (filtered rows, in the current order) ----
  const doExport = async (format: ExportFormat) => {
    setExportOpen(false);
    setExporting(true);
    try {
      const { exportService } = await import('../services/exportService');
      const list = filtered.map(r => r.company);
      const content = await exportService.exportCompanies(list, { format, includeMetadata: true, rollups, customFieldDefs: definitions });
      const filename = `companies-${new Date().toISOString().slice(0, 10)}.${format}`;
      if (format === 'xlsx') {
        const bin = atob(content);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        exportService.downloadFile(bytes as unknown as string, filename, MIME.xlsx);
      } else {
        exportService.downloadFile(format === 'csv' ? `﻿${content}` : content, filename, MIME[format]);
      }
      pushToast('success', `Exported ${list.length} compan${list.length === 1 ? 'y' : 'ies'} to ${format.toUpperCase()}`);
    } catch (e) {
      pushToast('error', `Export failed: ${e instanceof Error ? e.message : 'unknown error'}`);
    } finally {
      setExporting(false);
    }
  };

  const createNew = async (name: string, domain: string) => {
    const c = await createCompany(name, domain ? { domain } : {});
    pushToast('success', `Created ${c.name}`);
    navigate(`/companies/${c.id}`);
  };

  const loading = companies === null;
  const total = companies?.length ?? 0;
  const th = 'px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400';

  return (
    <PageContainer>
      <PageHeader
        title="Companies"
        subtitle={loading ? 'Loading...' : `${filtered.length} of ${total} compan${total === 1 ? 'y' : 'ies'}`}
        actions={
          <>
            {canEdit && (
              <button type="button" className={BTN} onClick={() => setDupOpen(true)}>
                <GitMerge className="h-4 w-4" aria-hidden />Find duplicate companies
              </button>
            )}
            {canCreate && (
              <button type="button" className={BTN_PRIMARY} onClick={() => setNewOpen(true)}>
                <Plus className="h-4 w-4" aria-hidden />New company
              </button>
            )}
          </>
        }
      />

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="relative min-w-[14rem] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" aria-hidden />
          <input
            type="search" value={query} onChange={e => setQuery(e.target.value)} aria-label="Search companies"
            placeholder="Search name, domain, industry or owner" className={`${CONTROL} w-full pl-9`}
          />
        </div>
        <ColumnChooser visible={visible} customDefs={activeDefs} onChange={setVisibleCols} />
        {canExport && (
          <div ref={exportRef} className="relative">
            <button type="button" className={BTN} aria-haspopup="true" aria-expanded={exportOpen} disabled={exporting || filtered.length === 0} onClick={() => setExportOpen(o => !o)}>
              <Download className="h-4 w-4" aria-hidden />{exporting ? 'Exporting...' : 'Export'}
            </button>
            {exportOpen && (
              <div role="menu" aria-label="Export format" className="absolute right-0 z-30 mt-1 w-36 rounded-lg border border-gray-200 bg-white py-1 shadow-lg dark:border-gray-700 dark:bg-gray-800">
                {(['csv', 'xlsx', 'json'] as const).map(f => (
                  <button key={f} type="button" role="menuitem" onClick={() => void doExport(f)}
                    className="block w-full px-3 py-1.5 text-left text-sm text-gray-800 hover:bg-gray-50 dark:text-gray-100 dark:hover:bg-gray-700">
                    {f === 'xlsx' ? 'XLSX' : f.toUpperCase()}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {canDelete && selected.size > 0 && (
        <div role="region" aria-label="Bulk actions" className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-900 dark:border-blue-800 dark:bg-blue-900/20 dark:text-blue-100">
          <span>{selected.size} selected</span>
          {selected.size < filtered.length && <button type="button" className="underline" onClick={selectAllFiltered}>Select all {filtered.length}</button>}
          <button type="button" className="underline" onClick={() => setSelected(new Set())}>Clear</button>
          <div className="ml-auto flex items-center gap-2">
            {confirmDelete ? (
              <>
                <span role="alert">Delete {selected.size} compan{selected.size === 1 ? 'y' : 'ies'}? Deals and contacts are kept.</span>
                <button type="button" className={BTN} disabled={deleting} onClick={() => setConfirmDelete(false)}>Cancel</button>
                <button type="button" className={BTN_DANGER} disabled={deleting} onClick={() => void bulkDelete()}>{deleting ? 'Deleting...' : 'Confirm delete'}</button>
              </>
            ) : (
              <button type="button" className={BTN_DANGER} onClick={() => setConfirmDelete(true)}><Trash2 className="h-4 w-4" aria-hidden />Delete selected</button>
            )}
          </div>
        </div>
      )}

      {error && (
        <div role="alert" className="mb-3 flex items-center gap-3 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800 dark:border-red-800 dark:bg-red-900/20 dark:text-red-200">
          <span>{error}</span>
          <button type="button" className={BTN} onClick={() => void reload()}>Retry</button>
        </div>
      )}

      {loading ? (
        <p role="status" className="py-16 text-center text-sm text-gray-600 dark:text-gray-300">Loading companies...</p>
      ) : filtered.length === 0 ? (
        <div className="rounded-xl border border-dashed border-gray-300 py-16 text-center dark:border-gray-600">
          <p role="status" className="text-sm text-gray-600 dark:text-gray-300">
            {total === 0 ? 'No companies yet.' : `No companies match "${query}".`}
          </p>
          {total === 0 && canCreate && <button type="button" className={`${BTN_PRIMARY} mt-3`} onClick={() => setNewOpen(true)}>New company</button>}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800">
          <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700" aria-label="Companies" aria-rowcount={filtered.length}>
            <thead className="bg-gray-50 dark:bg-gray-900/40">
              <tr>
                {canDelete && (
                  <th scope="col" className="w-10 px-3 py-2">
                    <input type="checkbox" aria-label="Select all companies on this page" checked={allOnPage} onChange={togglePage} className="h-4 w-4 rounded border-gray-300 text-blue-600 dark:border-gray-600" />
                  </th>
                )}
                {columns.map(c => {
                  const active = sort.key === c.key;
                  return (
                    <th key={c.key} scope="col" aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'} className={`${th} ${c.numeric ? 'text-right' : ''}`}>
                      <button type="button" onClick={() => toggleSort(c.key)} aria-label={`Sort by ${c.label}`} className="inline-flex items-center gap-1 uppercase tracking-wide hover:text-gray-900 dark:hover:text-white">
                        {c.label}
                        {active && (sort.dir === 'asc' ? <ArrowUp className="h-3 w-3" aria-hidden /> : <ArrowDown className="h-3 w-3" aria-hidden />)}
                      </button>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
              {pageRows.map(r => {
                const id = r.company.id;
                return (
                  <tr key={id} data-testid="company-row" onClick={() => navigate(`/companies/${id}`)}
                    className="cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-700/50" aria-selected={selected.has(id)}>
                    {canDelete && (
                      <td className="px-3 py-2" onClick={e => e.stopPropagation()}>
                        <input type="checkbox" aria-label={`Select ${r.company.name}`} checked={selected.has(id)} onChange={() => toggleOne(id)} className="h-4 w-4 rounded border-gray-300 text-blue-600 dark:border-gray-600" />
                      </td>
                    )}
                    {columns.map(c => {
                      const cls = `px-3 py-2 text-sm text-gray-700 dark:text-gray-200 ${c.numeric ? 'text-right tabular-nums' : ''}`;
                      if (c.key === 'name') {
                        return (
                          <td key={c.key} className="px-3 py-2 text-sm font-medium">
                            <Link to={`/companies/${id}`} onClick={e => e.stopPropagation()} className="text-blue-600 hover:underline dark:text-blue-400">{r.company.name}</Link>
                          </td>
                        );
                      }
                      if (isCustomColumnKey(c.key)) {
                        const def = activeDefs.find(d => d.key === customKeyOf(c.key));
                        return <td key={c.key} className={cls} data-col={c.key}>{def ? customCellText(r, def) : ''}</td>;
                      }
                      return <td key={c.key} className={cls} data-col={c.key}>{cellText(r, c.key as BuiltinColumnKey)}</td>;
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {!loading && filtered.length > 0 && (
        <nav aria-label="Pagination" className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm text-gray-600 dark:text-gray-300">
          <span>Showing {safePage * pageSize + 1}-{Math.min(filtered.length, (safePage + 1) * pageSize)} of {filtered.length}</span>
          <div className="flex items-center gap-2">
            <label className="flex items-center gap-1">
              Rows
              <select aria-label="Rows per page" value={pageSize} onChange={e => setPageSize(Number(e.target.value))} className={CONTROL}>
                {PAGE_SIZES.map(n => <option key={n} value={n}>{n}</option>)}
              </select>
            </label>
            <button type="button" className={BTN} disabled={safePage === 0} onClick={() => setPage(safePage - 1)}>Previous</button>
            <span>Page {safePage + 1} of {pageCount}</span>
            <button type="button" className={BTN} disabled={safePage >= pageCount - 1} onClick={() => setPage(safePage + 1)}>Next</button>
          </div>
        </nav>
      )}

      <NewCompanyDialog isOpen={newOpen} onClose={() => setNewOpen(false)} onCreate={createNew} />
      <DuplicateCompaniesDialog isOpen={dupOpen} onClose={() => setDupOpen(false)} onMerged={() => { void reload(); }} />
      <DealToasts />
    </PageContainer>
  );
};

export default CompaniesPage;

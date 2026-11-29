import React from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';

jest.mock('../config/demoMode', () => ({ isDemoMode: () => true }));
jest.mock('../lib/core/supabaseClient', () => ({ isSupabaseConfigured: false, supabase: { auth: { getSession: async () => ({ data: { session: null } }) } } }));
jest.mock('../services/dataSyncService', () => ({ getDataSyncService: () => ({ isDatabaseConnected: () => false }) }));
jest.mock('../services/pipelineStageService', () => ({ getStages: jest.fn(() => Promise.resolve([])), subscribe: jest.fn(() => () => {}), DEFAULT_STAGES: [] }));

let mockAllowed = true;
jest.mock('../hooks/usePermissions', () => ({
  usePermissions: () => ({ allowed: (action: string) => mockAllowed || action === 'view' || action === 'export' }),
}));

const mockExportCompanies = jest.fn(async () => 'id,name');
const mockDownload = jest.fn();
jest.mock('../services/exportService', () => ({
  exportService: { exportCompanies: (...a: unknown[]) => (mockExportCompanies as any)(...a), downloadFile: (...a: unknown[]) => mockDownload(...a) },
}));

import CompaniesPage from '../pages/CompaniesPage';
import { __resetLocalCompanies, create as createCompany } from '../services/companyService';
import { __resetDefinitionCache, createFieldDefinition } from '../services/customFieldService';
import { useDealStore } from '../store/dealStore';
import { useContactStore } from '../store/contactStore';
import { __resetUndo, __setUndoAutoHost, useUndoStore } from '../services/undoService';
import type { Deal } from '../types';

const deal = (id: string, company: string, value: number, stage: string): Deal => ({
  id, title: id, company, contact: '', value, stage, probability: 50, priority: 'low', createdAt: new Date(), updatedAt: new Date('2026-03-01T00:00:00Z'),
} as Deal);

const STAGES = [
  { id: 's1', key: 'open', name: 'Open', order: 0, isWon: false, isLost: false },
  { id: 's2', key: 'won', name: 'Won', order: 1, isWon: true, isLost: false },
] as any;

const renderPage = () => render(
  <MemoryRouter initialEntries={['/companies']}>
    <Routes>
      <Route path="/companies" element={<CompaniesPage />} />
      <Route path="/companies/:id" element={<h2>Company record</h2>} />
    </Routes>
  </MemoryRouter>,
);

const namesInOrder = () => screen.getAllByTestId('company-row').map(r => within(r).getAllByRole('link')[0].textContent);

beforeEach(async () => {
  mockAllowed = true;
  localStorage.clear(); __resetLocalCompanies(); __resetDefinitionCache(); __resetUndo(); __setUndoAutoHost(false);
  mockExportCompanies.mockClear(); mockDownload.mockClear();
  await createCompany('Acme', { domain: 'acme.com', industry: 'Software' });
  await createCompany('Beta Corp', { domain: 'beta.io', industry: 'Retail' });
  await createCompany('Zenith', { industry: 'Energy' });
  useDealStore.setState({
    stages: STAGES,
    deals: {
      d1: deal('d1', 'Acme', 1000, 'open'), d2: deal('d2', 'Acme', 500, 'open'), d3: deal('d3', 'Acme', 700, 'won'),
      d4: deal('d4', 'Beta Corp', 9000, 'open'),
    },
    fetchDeals: async () => undefined,
  } as any);
  useContactStore.setState({ contacts: [{ id: 'k1', name: 'Kim', company: 'Acme' }], fetchContacts: async () => undefined } as any);
});

describe('CompaniesPage', () => {
  it('renders companies with rollup columns computed like the company page', async () => {
    renderPage();
    await screen.findByText('Acme');
    const acme = screen.getAllByTestId('company-row').find(r => within(r).queryByText('Acme'))!;
    expect(acme.querySelector('[data-col="contacts"]')!.textContent).toBe('1');
    expect(acme.querySelector('[data-col="openDeals"]')!.textContent).toBe('2');
    expect(acme.querySelector('[data-col="openValue"]')!.textContent).toBe('$1,500');
    expect(acme.querySelector('[data-col="wonValue"]')!.textContent).toBe('$700');
    expect(acme.querySelector('[data-col="domain"]')!.textContent).toBe('acme.com');
    expect(screen.getByRole('button', { name: 'New company' })).toBeInTheDocument();
  });

  it('searches by name / domain / industry', async () => {
    renderPage();
    await screen.findByText('Acme');
    fireEvent.change(screen.getByLabelText('Search companies'), { target: { value: 'retail' } });
    expect(namesInOrder()).toEqual(['Beta Corp']);
    fireEvent.change(screen.getByLabelText('Search companies'), { target: { value: 'nothing-here' } });
    expect(screen.getByText(/No companies match/)).toBeInTheDocument();
  });

  it('sorts by column, toggling direction (numbers numerically, empty last)', async () => {
    renderPage();
    await screen.findByText('Acme');
    expect(namesInOrder()).toEqual(['Acme', 'Beta Corp', 'Zenith']);
    fireEvent.click(screen.getByRole('button', { name: 'Sort by Open deal value' }));
    expect(namesInOrder()).toEqual(['Zenith', 'Acme', 'Beta Corp']); // 0, 1500, 9000
    fireEvent.click(screen.getByRole('button', { name: 'Sort by Open deal value' }));
    expect(namesInOrder()).toEqual(['Beta Corp', 'Acme', 'Zenith']);
    expect(screen.getByRole('columnheader', { name: /Open deal value/ })).toHaveAttribute('aria-sort', 'descending');
    fireEvent.click(screen.getByRole('button', { name: 'Sort by Domain' }));
    expect(namesInOrder()).toEqual(['Acme', 'Beta Corp', 'Zenith']); // Zenith has no domain: last
  });

  it('custom fields are optional columns via the column chooser', async () => {
    await createFieldDefinition({ label: 'Tier', type: 'text' }, 'company');
    renderPage();
    await screen.findByText('Acme');
    expect(screen.queryByRole('columnheader', { name: /Tier/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Columns' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Tier' }));
    expect(await screen.findByRole('columnheader', { name: /Tier/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Domain' }));
    expect(screen.queryByRole('columnheader', { name: /Domain/ })).not.toBeInTheDocument();
  });

  it('selection and bulk delete (soft delete with an undo entry)', async () => {
    renderPage();
    await screen.findByText('Acme');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Zenith' }));
    expect(screen.getByText('1 selected')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Delete selected/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm delete' }));
    await waitFor(() => expect(screen.queryByText('Zenith')).not.toBeInTheDocument());
    expect(useUndoStore.getState().entries[0].label).toBe('Deleted 1 company');
    await act(async () => { await useUndoStore.getState().entries[0].undo!(); });
    expect(await screen.findByText('Zenith')).toBeInTheDocument();
  });

  it('select-all on the page then clear', async () => {
    renderPage();
    await screen.findByText('Acme');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select all companies on this page' }));
    expect(screen.getByText('3 selected')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(screen.queryByText('3 selected')).not.toBeInTheDocument();
  });

  it('exports the filtered rows through exportService.exportCompanies', async () => {
    renderPage();
    await screen.findByText('Acme');
    fireEvent.change(screen.getByLabelText('Search companies'), { target: { value: 'acme' } });
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'CSV' }));
    await waitFor(() => expect(mockExportCompanies).toHaveBeenCalledTimes(1));
    const [list, opts] = mockExportCompanies.mock.calls[0] as unknown as [Array<{ name: string }>, { format: string; rollups: Map<string, unknown> }];
    expect(list.map(c => c.name)).toEqual(['Acme']);
    expect(opts.format).toBe('csv');
    expect(opts.rollups.size).toBe(3);
    await waitFor(() => expect(mockDownload).toHaveBeenCalled());
    expect(mockDownload.mock.calls[0][1]).toMatch(/^companies-\d{4}-\d{2}-\d{2}\.csv$/);
  });

  it('viewer role is read-only: no create / delete / duplicates / selection, export still available', async () => {
    mockAllowed = false;
    renderPage();
    await screen.findByText('Acme');
    expect(screen.queryByRole('button', { name: 'New company' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Find duplicate companies/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: /Select/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Export' })).toBeInTheDocument();
  });

  it('opens the duplicate companies dialog', async () => {
    renderPage();
    await screen.findByText('Acme');
    fireEvent.click(screen.getByRole('button', { name: /Find duplicate companies/ }));
    expect(await screen.findByRole('dialog', { name: 'Find duplicate companies' })).toBeInTheDocument();
    expect(await screen.findByText(/No duplicate companies found/)).toBeInTheDocument();
  });

  it('new company warns about a duplicate, then creates anyway and opens the record', async () => {
    renderPage();
    await screen.findByText('Acme');
    fireEvent.click(screen.getByRole('button', { name: 'New company' }));
    fireEvent.change(screen.getByLabelText('Company name'), { target: { value: 'ACME' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create company' }));
    expect(await screen.findByTestId('duplicate-warning')).toHaveTextContent('Acme');
    fireEvent.click(screen.getByRole('button', { name: 'Create anyway' }));
    expect(await screen.findByRole('heading', { name: 'Company record' })).toBeInTheDocument();
  });

  it('row click opens the company page', async () => {
    renderPage();
    await screen.findByText('Beta Corp');
    fireEvent.click(screen.getAllByTestId('company-row')[1]);
    expect(await screen.findByRole('heading', { name: 'Company record' })).toBeInTheDocument();
  });

  it('paginates large lists', async () => {
    for (let i = 0; i < 120; i++) await createCompany(`Bulk ${String(i).padStart(3, '0')}`);
    renderPage();
    await screen.findByText('Acme');
    expect(screen.getAllByTestId('company-row')).toHaveLength(50);
    expect(screen.getByText(/Showing 1-50 of 123/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText(/Showing 51-100 of 123/)).toBeInTheDocument();
  });
});

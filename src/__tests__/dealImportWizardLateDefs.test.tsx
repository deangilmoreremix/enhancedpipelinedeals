import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';

jest.mock('../services/dataSyncService', () => ({ getDataSyncService: () => ({ isDatabaseConnected: () => false }) }));
jest.mock('../services/supabaseService', () => ({ getSupabaseService: () => ({}), supabase: {}, isSupabaseConfigured: false }));
jest.mock('../services/pipelineStageService', () => ({ getStages: jest.fn(() => Promise.resolve([])), subscribe: jest.fn(() => () => undefined), DEFAULT_STAGES: [] }));
jest.mock('../config/demoMode', () => ({ isDemoMode: () => true }));
jest.mock('../components/import/downloadFile', () => ({ downloadTextFile: jest.fn() }));
let mockDefs: any[] = [];
jest.mock('../components/deals/fields/useFieldDefinitions', () => ({
  useFieldDefinitions: () => ({ definitions: mockDefs }),
}));

import { DealImportWizard } from '../components/import/DealImportWizard';
import { useDealStore } from '../store/dealStore';

const def = (o: Record<string, unknown>) => ({ id: o.key, label: o.key, options: [], position: 0, groupName: null, isActive: true, entityType: 'deal', type: 'text', ...o });
const CSV = ['Deal Name,Plan Tier,Region', 'A,Gold,EU'].join('\n');
const fileOf = (text: string) => ({ name: 'd.csv', size: text.length, type: 'text/csv', text: async () => text }) as unknown as File;
const upload = async () => { await act(async () => { fireEvent.change(screen.getByTestId('import-file-input'), { target: { files: [fileOf(CSV)] } }); }); };
const saved = () => JSON.parse(localStorage.getItem('deal_import_mapping_v1') ?? '{}');

beforeEach(() => {
  localStorage.clear();
  mockDefs = [];
  useDealStore.setState({ deals: {}, stages: [], createDeal: jest.fn(), updateDeal: jest.fn(), addStage: jest.fn() });
});

describe('DealImportWizard: custom field definitions that load late', () => {
  it('maps unmapped custom columns when definitions arrive, without overriding manual changes', async () => {
    const { rerender } = render(<DealImportWizard isOpen onClose={jest.fn()} />);
    await upload();
    expect(await screen.findByLabelText('Map column Plan Tier')).toHaveValue('');
    // the user changes Region by hand before definitions arrive
    fireEvent.change(screen.getByLabelText('Map column Region'), { target: { value: 'notes' } });
    fireEvent.change(screen.getByLabelText('Map column Region'), { target: { value: '' } });
    mockDefs = [def({ key: 'tier', label: 'Plan Tier', type: 'select', options: ['Gold'] }), def({ key: 'region', label: 'Region' })];
    await act(async () => { rerender(<DealImportWizard isOpen onClose={jest.fn()} />); });
    expect(screen.getByLabelText('Map column Plan Tier')).toHaveValue('cf:tier');
    expect(screen.getByTestId('auto-custom-1')).toHaveTextContent('auto-matched');
    expect(screen.getByLabelText('Map column Region')).toHaveValue(''); // touched: stays as the user left it
  });

  it("does not persist '' for columns the user never touched", async () => {
    render(<DealImportWizard isOpen onClose={jest.fn()} />);
    await upload();
    await screen.findByLabelText('Map column Plan Tier');
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    fireEvent.click(await screen.findByRole('button', { name: /^Import/ }));
    await act(async () => { await Promise.resolve(); });
    expect(saved()['plantier']).toBeUndefined();
    expect(saved()['region']).toBeUndefined();
    expect(saved()['dealname']).toBe('title');
  });
});

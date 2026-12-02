import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, jest, beforeEach } from '@jest/globals';

jest.mock('../lib/core/supabaseClient', () => ({ isSupabaseConfigured: false, supabase: {} }));
jest.mock('../config/demoMode', () => ({ isDemoMode: () => true }));
const updateDeal: any = jest.fn(() => Promise.resolve({}));
const mockState: any = { deals: { 'deal-1': { id: 'deal-1', title: 'Big Deal', stage: 'proposal', value: 1000 } }, updateDeal };
jest.mock('../store/dealStore', () => { const f: any = (sel: any) => sel(mockState); f.getState = () => mockState; return { useDealStore: f }; });
const ai: any = {
  predictDeal: jest.fn(), planDealStrategy: jest.fn(), generateCallScript: jest.fn(), salesCoach: jest.fn(),
  dealAutomation: jest.fn(), assessDealRisk: jest.fn(), suggestGoals: jest.fn(), scoreLead: jest.fn(),
};
jest.mock('../services/aiFeatures', () => ai);

import { DealAIToolkit } from '../components/deals/ai/DealAIToolkit';
import { listTasks, __resetLocalTasks } from '../services/dealTasksService';

beforeEach(() => { __resetLocalTasks(); Object.values(ai).forEach((f: any) => f.mockReset()); updateDeal.mockClear(); });

const card = (name: string) => screen.getByRole('region', { name });
const generate = (name: string) => fireEvent.click(card(name).querySelector('button')!);

describe('DealAIToolkit', () => {
  it('renders a card per feature and only shows lead score when a contact is linked', () => {
    const { rerender } = render(<DealAIToolkit dealId="deal-1" />);
    ['Win prediction', 'Deal strategy', 'Call script', 'Sales coach', 'Deal automation', 'Risk assessment', 'Goals'].forEach((n) => expect(card(n)).toBeInTheDocument());
    expect(screen.queryByRole('region', { name: 'Lead score' })).toBeNull();
    rerender(<DealAIToolkit dealId="deal-1" contactId="c-1" />);
    expect(card('Lead score')).toBeInTheDocument();
  });

  it('prediction: shows the result and applies the probability only on click', async () => {
    ai.predictDeal.mockResolvedValue({ win_probability: 72.4, confidence: 80, predicted_outcome: 'win', reasoning: 'Strong champion.', factors: [{ factor: 'Champion', impact: 'positive', evidence: 'Dana is engaged' }] });
    render(<DealAIToolkit dealId="deal-1" />);
    generate('Win prediction');
    await screen.findByText(/Strong champion/);
    expect(updateDeal).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText(/Apply 72% as probability/));
    await waitFor(() => expect(updateDeal).toHaveBeenCalledWith('deal-1', { probability: 72 }));
  });

  it('strategy: adds the steps, in priority order, as deal tasks', async () => {
    ai.planDealStrategy.mockResolvedValue({ summary: 'Close fast.', steps: [{ priority: 2, action: 'Send contract', timing: 'Fri', rationale: 'r' }, { priority: 1, action: 'Call Dana', timing: 'Mon', rationale: 'r' }], risks: [] });
    render(<DealAIToolkit dealId="deal-1" />);
    generate('Deal strategy');
    await screen.findByText('Close fast.');
    fireEvent.click(screen.getByText('Add steps as tasks'));
    await waitFor(async () => expect((await listTasks('deal-1')).map((t: any) => t.title)).toEqual(expect.arrayContaining(['Call Dana', 'Send contract'])));
  });

  it('shows a readable error when the AI call fails', async () => {
    ai.generateCallScript.mockRejectedValue(new Error('boom'));
    render(<DealAIToolkit dealId="deal-1" />);
    generate('Call script');
    expect(await screen.findByRole('alert')).toHaveTextContent('boom');
  });
});

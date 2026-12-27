import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';

const getAIStatus = jest.fn();
const testAITier = jest.fn();
const listAITasks = jest.fn();
const listAIEndpoints = jest.fn();
jest.mock('../services/aiClient', () => ({ getAIStatus: (...a: unknown[]) => getAIStatus(...a), testAITier: (...a: unknown[]) => testAITier(...a), listAITasks: (...a: unknown[]) => listAITasks(...a), listAIEndpoints: (...a: unknown[]) => listAIEndpoints(...a) }));

import AISettings from '../components/settings/AISettings';

const tiers = { fast: { model: 'm-fast', effort: 'none' }, default: { model: 'm-def', effort: 'medium' }, deep: { model: 'm-deep', effort: 'high' } };

describe('AI settings tab', () => {
  beforeEach(() => { jest.clearAllMocks(); listAITasks.mockResolvedValue([]); listAIEndpoints.mockResolvedValue([]); });

  it('shows configured state, tier models and runs a connection test', async () => {
    getAIStatus.mockResolvedValue({ configured: true, tiers, tasks: 32 });
    testAITier.mockResolvedValue({ ok: true, ms: 120 });
    render(<AISettings />);
    expect(await screen.findByText('m-deep')).toBeInTheDocument();
    expect(screen.getByTestId('ai-configured')).toHaveTextContent('configured on the server');
    fireEvent.click(screen.getByTestId('test-fast'));
    await waitFor(() => expect(testAITier).toHaveBeenCalledWith('fast'));
    expect(await screen.findByText(/OK · 120 ms/)).toBeInTheDocument();
  });

  it('tells the admin when no key is configured and disables tests', async () => {
    getAIStatus.mockResolvedValue({ configured: false, tiers, tasks: 32 });
    render(<AISettings />);
    expect(await screen.findByText(/OPENAI_API_KEY/)).toBeInTheDocument();
    expect(screen.getByTestId('test-fast')).toBeDisabled();
  });

  it('shows the error when the service is unreachable', async () => {
    getAIStatus.mockRejectedValue(new Error('Unauthorized'));
    render(<AISettings />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Unauthorized');
  });

  it('lists the per-feature endpoints from the catalog', async () => {
    getAIStatus.mockResolvedValue({ configured: true, tiers, tasks: 2 });
    listAITasks.mockResolvedValue([
      { task: 'deal_health', path: '/api/ai/tasks/deal_health', streamPath: null, aliases: [], tier: 'default', structured: true, streamable: false, webSearch: false, description: 'd' },
      { task: 'chat', path: '/api/ai/tasks/chat', streamPath: '/api/ai/tasks/chat/stream', aliases: [], tier: 'default', structured: false, streamable: true, webSearch: false, description: 'c' },
    ]);
    render(<AISettings />);
    const box = await screen.findByTestId('ai-endpoints');
    expect(box).toHaveTextContent('API endpoints (2)');
    expect(box).toHaveTextContent('/api/ai/tasks/deal_health');
    expect(box).toHaveTextContent('/api/ai/tasks/chat');
    expect(box).toHaveTextContent('+ /stream');
  });

  it('lists the other AI services (embeddings, voice, SDR ...) with their paths', async () => {
    getAIStatus.mockResolvedValue({ configured: true, tiers, tasks: 2 });
    listAIEndpoints.mockResolvedValue([
      { id: 'embed', path: '/api/ai/embed', methods: ['POST'], kind: 'service', request: 'r', response: 's', streams: false, needsDatabase: true, description: 'Contact embeddings.' },
      { id: 'sdr-run', path: '/api/sdr/run', methods: ['POST'], kind: 'service', request: 'r', response: 's', streams: true, needsDatabase: true, description: 'SDR agents.' },
    ]);
    render(<AISettings />);
    const box = await screen.findByTestId('ai-services');
    expect(box).toHaveTextContent('Other AI services (2)');
    expect(box).toHaveTextContent('/api/ai/embed');
    expect(box).toHaveTextContent('/api/sdr/run');
    expect(box).toHaveTextContent('Streams (SSE)');
  });
});

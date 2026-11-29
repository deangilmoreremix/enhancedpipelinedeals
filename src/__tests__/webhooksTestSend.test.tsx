import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';

const authedFetch = jest.fn();
let remoteMode = true;
jest.mock('../services/aiClient', () => ({ authedFetch: (...a: unknown[]) => authedFetch(...a) }));
jest.mock('../services/supabaseService', () => ({ supabase: {}, get isSupabaseConfigured() { return remoteMode; } }));
jest.mock('../config/demoMode', () => ({ isDemoMode: () => !remoteMode }));
jest.mock('../components/settings/WorkflowWebhookTable', () => ({ WorkflowWebhookTable: () => null }));
jest.mock('../store/dealRecordStore', () => ({ pushToast: jest.fn() }));
jest.mock('../services/webhookAdminService', () => {
  const actual = jest.requireActual('../services/webhookAdminService');
  return { ...actual, listWebhooks: async () => [{ id: 'wh-1', name: 'CRM sync', url: 'https://hooks.example.com/x', events: ['deal.updated'], secret: 'abcdefghijkl', is_active: true }] };
});

import { WebhooksSettings } from '../components/settings/WebhooksSettings';
import { sendTestWebhook, TEST_SEND_UNAVAILABLE } from '../services/webhookAdminService';

const reply = (status: number, body: unknown) => ({ status, json: async () => body }) as unknown as Response;

beforeEach(() => { authedFetch.mockReset(); remoteMode = true; });

describe('sendTestWebhook', () => {
  it('POSTs {id} to /api/webhooks/test with the auth fetch and returns the delivery result', async () => {
    authedFetch.mockResolvedValue(reply(200, { ok: true, status: 204, ms: 31, response_snippet: '' }));
    const r = await sendTestWebhook('wh-1');
    expect(r).toEqual({ ok: true, status: 204, ms: 31, response_snippet: '' });
    const [url, init] = authedFetch.mock.calls[0];
    expect(url).toBe('/api/webhooks/test');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({ id: 'wh-1' });
  });
  it('maps endpoint failures, role errors and network errors to ok:false with a message', async () => {
    authedFetch.mockResolvedValueOnce(reply(200, { ok: false, status: 500, ms: 12, response_snippet: 'boom', error: 'Endpoint answered HTTP 500' }));
    expect(await sendTestWebhook('a')).toMatchObject({ ok: false, status: 500, error: 'Endpoint answered HTTP 500', response_snippet: 'boom' });
    authedFetch.mockResolvedValueOnce(reply(403, { ok: false, error: 'Admin or manager role required' }));
    expect(await sendTestWebhook('a')).toMatchObject({ ok: false, status: null, error: 'Admin or manager role required' });
    authedFetch.mockResolvedValueOnce({ status: 502, json: async () => { throw new Error('html'); } });
    expect((await sendTestWebhook('a')).error).toMatch(/HTTP 502/);
    authedFetch.mockRejectedValueOnce(new Error('offline'));
    expect((await sendTestWebhook('a')).error).toMatch(/offline/);
  });
});

describe('WebhooksSettings test send', () => {
  const open = async () => {
    render(<WebhooksSettings />);
    fireEvent.click(await screen.findByRole('button', { name: 'Test CRM sync' }));
  };

  it('shows a loading state, then status code, latency and response snippet', async () => {
    let resolve!: (r: Response) => void;
    authedFetch.mockReturnValue(new Promise<Response>(r => { resolve = r; }));
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Send test' }));
    expect(await screen.findAllByText('Sending...')).not.toHaveLength(0);
    resolve(reply(200, { ok: true, status: 200, ms: 42, response_snippet: '{"received":true}' }));
    const result = await screen.findByTestId('webhook-test-result');
    expect(result).toHaveTextContent('HTTP 200 in 42 ms');
    expect(within(result).getByText('{"received":true}')).toBeInTheDocument();
  });

  it('shows the error when delivery fails', async () => {
    authedFetch.mockResolvedValue(reply(422, { ok: false, error: 'Blocked: URL resolves to a private address' }));
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Send test' }));
    const result = await screen.findByTestId('webhook-test-result');
    expect(result).toHaveTextContent(/Failed/);
    expect(result).toHaveTextContent('private address');
  });

  it('demo mode keeps the honest unavailable message and offers no send button', async () => {
    remoteMode = false;
    await open();
    expect(await screen.findByText(TEST_SEND_UNAVAILABLE)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Send test/ })).toBeNull();
    await waitFor(() => expect(authedFetch).not.toHaveBeenCalled());
  });
});

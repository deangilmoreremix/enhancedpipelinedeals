/** @jest-environment node */
jest.mock('openai', () => ({ __esModule: true, default: class {} }));
jest.mock('@supabase/supabase-js', () => ({ createClient: jest.fn() }));
jest.mock('../lib/core/supabaseClient', () => ({ supabase: { auth: { getSession: async () => ({ data: { session: null } }) } } }));
jest.mock('../config/demoMode', () => ({ isDemoMode: () => false }));

process.env.OPENAI_API_KEY = 'test';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { clientTools } = require('../../netlify/functions/ai-gateway');
import { streamAI, AI_STREAM_URL } from '../services/aiClient';

describe('clientTools strict flag', () => {
  const params = { type: 'object', properties: {}, required: [] };
  it('sets strict explicitly (false by default) and honours strict:true', () => {
    const out = clientTools([
      { type: 'function', name: 'a', description: 'd', parameters: params },
      { type: 'function', name: 'b', description: 'd', parameters: params, strict: true },
      { type: 'web_search' },
    ]);
    expect(out[0].strict).toBe(false);
    expect(out[1].strict).toBe(true);
    expect(out[2]).toEqual({ type: 'web_search' });
  });
});

describe('streamAI', () => {
  const sse = (frames: string[]) => {
    const chunks = frames.map((f) => new TextEncoder().encode(f));
    let i = 0;
    return {
      ok: true,
      status: 200,
      body: { getReader: () => ({ read: async () => (i < chunks.length ? { done: false, value: chunks[i++] } : { done: true, value: undefined }) }) },
    };
  };

  it('uses the v2 streaming endpoint and accumulates deltas', async () => {
    const f = jest.fn().mockResolvedValue(sse(['data: {"delta":"Hel"}\n\n', 'data: {"delta":"lo"}\n\ndata: [DONE]\n\n']));
    (global as any).fetch = f;
    const got: string[] = [];
    const full = await streamAI({ messages: [{ role: 'user', content: 'hi' }] }, (d) => got.push(d));
    expect(f.mock.calls[0][0]).toBe(AI_STREAM_URL);
    expect(AI_STREAM_URL).toBe('/api/ai/stream');
    expect(full).toBe('Hello');
    expect(got).toEqual(['Hel', 'lo']);
  });

  it('throws on an error frame', async () => {
    (global as any).fetch = jest.fn().mockResolvedValue(sse(['data: {"error":"boom"}\n\n']));
    await expect(streamAI({ input: 'x' }, () => {})).rejects.toThrow('boom');
  });
});

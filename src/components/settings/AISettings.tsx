import React, { useCallback, useEffect, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { BTN_PRIMARY } from '../ui/buttonStyles';
import { getAIStatus, listAITasks, listAIEndpoints, testAITier, type AIStatus, type AITaskInfo, type AIEndpointInfo } from '../../services/aiClient';
import { CARD, SectionHeader } from './settingsUi';

type Tier = 'fast' | 'default' | 'deep';
type TestState = { busy?: boolean; ok?: boolean; ms?: number; error?: string; model?: string };

/** AI configuration as the server sees it, with a per-tier connection test. The OpenAI key itself lives only in the server environment. */
export const AISettings: React.FC<{ canEdit?: boolean }> = ({ canEdit = true }) => {
  const [status, setStatus] = useState<AIStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [endpoints, setEndpoints] = useState<AITaskInfo[]>([]);
  const [services, setServices] = useState<AIEndpointInfo[]>([]);
  const [tests, setTests] = useState<Partial<Record<Tier, TestState>>>({});

  const load = useCallback(async () => {
    setError(null);
    try { setStatus(await getAIStatus()); } catch (e) { setStatus(null); setError((e as Error).message); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { listAITasks().then(t => setEndpoints(Array.isArray(t) ? t : [])).catch(() => setEndpoints([])); }, []);
  useEffect(() => { listAIEndpoints().then(e => setServices(Array.isArray(e) ? e : [])).catch(() => setServices([])); }, []);

  const test = async (tier: Tier) => {
    setTests(t => ({ ...t, [tier]: { busy: true } }));
    const r = await testAITier(tier);
    setTests(t => ({ ...t, [tier]: r }));
  };

  return (
    <section aria-label="AI settings">
      <SectionHeader title="AI" description="Models and connection for every AI feature (OpenAI Responses API)." />
      <div className={CARD}>
        {error && <p role="alert" className="mb-3 text-sm text-red-600">Could not reach the AI service: {error}</p>}
        {status && (
          <p className="mb-4 text-sm text-gray-700 dark:text-gray-300" data-testid="ai-configured">
            {status.configured
              ? <>OpenAI is configured on the server. {status.tasks} AI tasks are available.</>
              : <>No OpenAI key is configured on the server. Set <code>OPENAI_API_KEY</code> in the Netlify environment to enable AI features.</>}
          </p>
        )}
        {status && (
          <table className="w-full text-left text-sm">
            <thead><tr className="text-gray-500"><th className="py-1 pr-3">Tier</th><th className="py-1 pr-3">Model</th><th className="py-1 pr-3">Reasoning</th><th className="py-1">Connection</th></tr></thead>
            <tbody>
              {(['fast', 'default', 'deep'] as Tier[]).map(t => {
                const st = tests[t];
                return (
                  <tr key={t} className="border-t border-gray-100 dark:border-gray-700">
                    <td className="py-2 pr-3 font-medium capitalize">{t}</td>
                    <td className="py-2 pr-3 font-mono">{status.tiers[t]?.model}</td>
                    <td className="py-2 pr-3">{status.tiers[t]?.effort}</td>
                    <td className="py-2">
                      <button type="button" className={BTN_PRIMARY} disabled={!canEdit || !status.configured || st?.busy} onClick={() => test(t)} data-testid={`test-${t}`}>
                        <Sparkles className="h-4 w-4" />{st?.busy ? 'Testing…' : 'Test'}
                      </button>
                      {st && !st.busy && (st.ok
                        ? <span className="ml-2 text-green-700" role="status">OK · {st.ms} ms</span>
                        : <span className="ml-2 text-red-600" role="alert">{st.error}</span>)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {endpoints.length > 0 && (
          <details className="mt-4" data-testid="ai-endpoints">
            <summary className="cursor-pointer text-sm font-medium">API endpoints ({endpoints.length})</summary>
            <p className="mt-2 text-xs text-gray-500">Each feature has its own endpoint: <code>POST</code> JSON with the signed-in user's bearer token. Free-text tasks also stream over SSE at the stream path.</p>
            <table className="mt-2 w-full text-left text-xs">
              <thead><tr className="text-gray-500"><th className="py-1 pr-3">Task</th><th className="py-1 pr-3">Endpoint</th><th className="py-1 pr-3">Tier</th><th className="py-1">Output</th></tr></thead>
              <tbody>
                {endpoints.map(e => (
                  <tr key={e.task} className="border-t border-gray-100 dark:border-gray-700" title={e.description}>
                    <td className="py-1 pr-3 font-medium">{e.task}</td>
                    <td className="py-1 pr-3 font-mono">{e.path}{e.streamPath && <span className="text-gray-400"> (+ /stream)</span>}</td>
                    <td className="py-1 pr-3">{e.tier}</td>
                    <td className="py-1">{e.structured ? 'JSON' : 'text'}{e.webSearch ? ' + web' : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        )}
        {services.length > 0 && (
          <details className="mt-4" data-testid="ai-services">
            <summary className="cursor-pointer text-sm font-medium">Other AI services ({services.length})</summary>
            <table className="mt-2 w-full text-left text-xs">
              <thead><tr className="text-gray-500"><th className="py-1 pr-3">Service</th><th className="py-1 pr-3">Endpoint</th><th className="py-1 pr-3">Methods</th><th className="py-1">Notes</th></tr></thead>
              <tbody>
                {services.map(e => (
                  <tr key={e.id} className="border-t border-gray-100 align-top dark:border-gray-700" title={`${e.request} → ${e.response}`}>
                    <td className="py-1 pr-3 font-medium">{e.id}</td>
                    <td className="py-1 pr-3 font-mono">{e.path}</td>
                    <td className="py-1 pr-3">{e.methods.join(', ')}</td>
                    <td className="py-1">{e.description}{e.streams ? ' Streams (SSE).' : ''}{e.needsDatabase ? ' Needs the database.' : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        )}
        <p className="mt-4 text-xs text-gray-500">Models are set with the <code>OPENAI_MODEL_FAST</code>, <code>OPENAI_MODEL_DEFAULT</code> and <code>OPENAI_MODEL_DEEP</code> environment variables.</p>
      </div>
    </section>
  );
};

export default AISettings;

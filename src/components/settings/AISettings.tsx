import React, { useCallback, useEffect, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { BTN_PRIMARY } from '../ui/buttonStyles';
import { getAIStatus, testAITier, type AIStatus } from '../../services/aiClient';
import { CARD, SectionHeader } from './settingsUi';

type Tier = 'fast' | 'default' | 'deep';
type TestState = { busy?: boolean; ok?: boolean; ms?: number; error?: string; model?: string };

/** AI configuration as the server sees it, with a per-tier connection test. The OpenAI key itself lives only in the server environment. */
export const AISettings: React.FC<{ canEdit?: boolean }> = ({ canEdit = true }) => {
  const [status, setStatus] = useState<AIStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tests, setTests] = useState<Partial<Record<Tier, TestState>>>({});

  const load = useCallback(async () => {
    setError(null);
    try { setStatus(await getAIStatus()); } catch (e) { setStatus(null); setError((e as Error).message); }
  }, []);
  useEffect(() => { void load(); }, [load]);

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
        <p className="mt-4 text-xs text-gray-500">Models are set with the <code>OPENAI_MODEL_FAST</code>, <code>OPENAI_MODEL_DEFAULT</code> and <code>OPENAI_MODEL_DEEP</code> environment variables.</p>
      </div>
    </section>
  );
};

export default AISettings;

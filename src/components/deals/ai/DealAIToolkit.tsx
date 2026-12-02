import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Wand2, Check } from 'lucide-react';
import { useDealStore } from '../../../store/dealStore';
import { aiErrorMessage, dealSnapshot } from '../../../services/dealAssistantService';
import { createTask } from '../../../services/dealTasksService';
import { pushToast } from '../../../store/dealRecordStore';
import * as ai from '../../../services/aiFeatures';
import type { RecordRef } from '../../../services/aiFeatures';

/** Runs one AI call with loading / error / abort handling. */
function useAITool<T>(run: (signal: AbortSignal) => Promise<T>) {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);
  const start = useCallback(async () => {
    abort.current?.abort();
    const ctrl = new AbortController();
    abort.current = ctrl;
    setLoading(true);
    setError(null);
    try {
      setData(await run(ctrl.signal));
    } catch (e) {
      if ((e as any)?.name !== 'AbortError') setError(aiErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [run]);
  return { data, loading, error, start, reset: () => setData(null) };
}

const Card: React.FC<{
  title: string;
  hint: string;
  loading: boolean;
  error: string | null;
  hasResult: boolean;
  onRun: () => void;
  controls?: React.ReactNode;
  actions?: React.ReactNode;
  children?: React.ReactNode;
}> = ({ title, hint, loading, error, hasResult, onRun, controls, actions, children }) => (
  <section aria-label={title} className="space-y-3 rounded-xl border border-gray-200 bg-white p-5 shadow-sm dark:border-gray-700 dark:bg-gray-800">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div>
        <h5 className="text-base font-semibold text-gray-900 dark:text-white">{title}</h5>
        <p className="text-xs text-gray-500 dark:text-gray-400">{hint}</p>
      </div>
      <div className="flex items-center gap-2">
        {controls}
        <button type="button" onClick={onRun} disabled={loading} className="inline-flex items-center gap-1 rounded-lg bg-purple-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-purple-700 disabled:opacity-50">
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wand2 className="h-4 w-4" />}{hasResult ? 'Regenerate' : 'Generate'}
        </button>
      </div>
    </div>
    {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
    {loading && <p role="status" className="text-sm text-gray-500 dark:text-gray-400">Working on it...</p>}
    {hasResult && !loading && <div className="space-y-3 text-sm text-gray-800 dark:text-gray-200">{children}{actions && <div className="flex flex-wrap gap-2 pt-1">{actions}</div>}</div>}
  </section>
);

const Bullets: React.FC<{ title?: string; items?: string[] }> = ({ title, items }) =>
  items && items.length ? (
    <div>
      {title && <h6 className="mb-1 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">{title}</h6>}
      <ul className="list-disc space-y-1 pl-5">{items.map((s, i) => <li key={i}>{s}</li>)}</ul>
    </div>
  ) : null;

const Btn: React.FC<{ onClick: () => void; disabled?: boolean; done?: boolean; children: React.ReactNode }> = ({ onClick, disabled, done, children }) => (
  <button type="button" onClick={onClick} disabled={disabled || done} className="inline-flex items-center gap-1 rounded-lg border border-gray-300 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-60 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-700">
    {done && <Check className="h-4 w-4 text-green-600" />}{children}
  </button>
);

/** Turns AI step lists into real deal tasks (wait steps are skipped; nothing is created until the user clicks). */
async function addAsTasks(dealId: string, titles: string[]): Promise<number> {
  let n = 0;
  for (const title of titles.filter(Boolean)) {
    await createTask(dealId, { title: title.slice(0, 200) });
    n++;
  }
  return n;
}

const select = 'rounded-lg border border-gray-300 bg-white px-2 py-1 text-sm dark:border-gray-600 dark:bg-gray-700 dark:text-white';

/**
 * AI Toolkit tab: one card per deal-level AI feature (prediction, strategy, call script, coaching, automation, risk, goals,
 * lead score). Every card calls its own Responses API gateway task through services/aiFeatures; nothing is changed on the deal
 * until the user clicks an action button (apply probability, add tasks).
 */
export const DealAIToolkit: React.FC<{ dealId: string; contactId?: string | null }> = ({ dealId, contactId }) => {
  const deal = useDealStore((s) => s.deals[dealId]);
  const updateDeal = useDealStore((s) => s.updateDeal);
  const ref = useCallback((signal: AbortSignal): RecordRef => ({ dealId, contactId: contactId ?? undefined, record: dealSnapshot(deal), signal }), [dealId, contactId, deal]);

  const [horizon, setHorizon] = useState<'1week' | '1month' | '3months'>('1month');
  const [timeC, setTimeC] = useState<'urgent' | 'normal' | 'flexible'>('normal');
  const [risk, setRisk] = useState<'low' | 'medium' | 'high'>('medium');
  const [purpose, setPurpose] = useState('followup');
  const [mode, setMode] = useState<'SQL' | 'PQL' | 'MQL'>('SQL');
  const [applied, setApplied] = useState<Record<string, boolean>>({});
  const mark = (k: string) => setApplied((a) => ({ ...a, [k]: true }));

  const predict = useAITool((s) => ai.predictDeal(ref(s), horizon));
  const strategy = useAITool((s) => ai.planDealStrategy(ref(s), { stage: deal?.stage, timeConstraint: timeC, riskTolerance: risk }));
  const script = useAITool((s) => ai.generateCallScript(ref(s), { purpose }));
  const coach = useAITool((s) => ai.salesCoach(ref(s)));
  const automation = useAITool((s) => ai.dealAutomation(ref(s)));
  const dealRisk = useAITool((s) => ai.assessDealRisk(ref(s)));
  const goals = useAITool((s) => ai.suggestGoals(ref(s)));
  const lead = useAITool((s) => ai.scoreLead({ contactId: contactId ?? undefined, signal: s }, mode));

  const addTasks = async (key: string, titles: string[]) => {
    try {
      const n = await addAsTasks(dealId, titles);
      mark(key);
      pushToast('success', `Added ${n} task${n === 1 ? '' : 's'} from the AI plan`);
    } catch (e) {
      pushToast('error', aiErrorMessage(e));
    }
  };

  if (!deal) return <p className="text-sm text-gray-500">Deal not found.</p>;
  const p = predict.data;
  const st = strategy.data;
  const sc = script.data;
  const co = coach.data;
  const au = automation.data;

  return (
    <div className="space-y-4" aria-label="AI toolkit">
      <Card
        title="Win prediction" hint="Probability, predicted outcome and the factors behind it"
        loading={predict.loading} error={predict.error} hasResult={!!p} onRun={() => void predict.start()}
        controls={<select aria-label="Prediction horizon" className={select} value={horizon} onChange={(e) => setHorizon(e.target.value as any)}><option value="1week">1 week</option><option value="1month">1 month</option><option value="3months">3 months</option></select>}
        actions={p && <Btn done={applied.prob} onClick={() => void updateDeal(dealId, { probability: Math.round(p.win_probability) }).then(() => mark('prob'))}>Apply {Math.round(p.win_probability)}% as probability</Btn>}
      >
        {p && (<>
          <p><strong>{Math.round(p.win_probability)}%</strong> chance to win · predicted <strong>{p.predicted_outcome}</strong> · confidence {Math.round(p.confidence)}%</p>
          <p>{p.reasoning}</p>
          <ul className="space-y-1">{p.factors.map((f, i) => <li key={i}><span className={f.impact === 'positive' ? 'text-green-600' : f.impact === 'negative' ? 'text-red-600' : 'text-gray-500'}>{f.impact === 'positive' ? '▲' : f.impact === 'negative' ? '▼' : '●'}</span> <strong>{f.factor}</strong> - {f.evidence}</li>)}</ul>
        </>)}
      </Card>

      <Card
        title="Deal strategy" hint="Prioritized next steps with timing, risks and mitigations"
        loading={strategy.loading} error={strategy.error} hasResult={!!st} onRun={() => void strategy.start()}
        controls={<>
          <select aria-label="Time constraint" className={select} value={timeC} onChange={(e) => setTimeC(e.target.value as any)}><option value="urgent">Urgent</option><option value="normal">Normal</option><option value="flexible">Flexible</option></select>
          <select aria-label="Risk tolerance" className={select} value={risk} onChange={(e) => setRisk(e.target.value as any)}><option value="low">Low risk</option><option value="medium">Medium risk</option><option value="high">High risk</option></select>
        </>}
        actions={st && <Btn done={applied.strategy} onClick={() => void addTasks('strategy', [...st.steps].sort((a, b) => a.priority - b.priority).map((x) => x.action))}>Add steps as tasks</Btn>}
      >
        {st && (<>
          <p>{st.summary}</p>
          <ol className="list-decimal space-y-1 pl-5">{[...st.steps].sort((a, b) => a.priority - b.priority).map((x, i) => <li key={i}><strong>{x.action}</strong> <span className="text-gray-500">({x.timing})</span> - {x.rationale}</li>)}</ol>
          <Bullets title="Risks" items={st.risks.map((r) => `${r.risk} → ${r.mitigation}`)} />
        </>)}
      </Card>

      <Card
        title="Call script" hint="Opening, discovery questions, talking points, objections and close"
        loading={script.loading} error={script.error} hasResult={!!sc} onRun={() => void script.start()}
        controls={<select aria-label="Call purpose" className={select} value={purpose} onChange={(e) => setPurpose(e.target.value)}>{['introduction', 'followup', 'discovery', 'objection', 'closing', 'nurture'].map((x) => <option key={x}>{x}</option>)}</select>}
        actions={sc && <Btn onClick={() => void navigator.clipboard?.writeText([sc.opening, ...sc.discovery_questions, ...sc.talking_points, sc.closing].join('\n\n'))}>Copy script</Btn>}
      >
        {sc && (<>
          <p><strong>Opening:</strong> {sc.opening}</p>
          <Bullets title="Discovery questions" items={sc.discovery_questions} />
          <Bullets title="Talking points" items={sc.talking_points} />
          <Bullets title="Objections" items={sc.objection_handling.map((o) => `"${o.objection}" → ${o.response}`)} />
          <p><strong>Close:</strong> {sc.closing}</p>
        </>)}
      </Card>

      <Card title="Sales coach" hint="Advice, talk tracks and objection responses for this deal" loading={coach.loading} error={coach.error} hasResult={!!co} onRun={() => void coach.start()}>
        {co && !co.summary && !co.advice?.length && !co.talkTracks?.length && !co.objections?.length && <p>The AI returned no coaching for this deal.</p>}
        {co && (<>
          {co.summary && <p>{co.summary}</p>}
          <Bullets title="Advice" items={co.advice} />
          <Bullets title="Talk tracks" items={co.talkTracks} />
          <Bullets title="Objections" items={co.objections?.map((o) => `"${o.objection}" → ${o.response}`)} />
        </>)}
      </Card>

      <Card
        title="Deal automation" hint="A multi-step follow-up sequence for this deal"
        loading={automation.loading} error={automation.error} hasResult={!!au} onRun={() => void automation.start()}
        actions={au && <Btn done={applied.automation} onClick={() => void addTasks('automation', au.steps.filter((s) => s.type !== 'wait').map((s) => `${s.name}: ${s.details}`))}>Add steps as tasks</Btn>}
      >
        {au && (<>
          <p><strong>{au.name}</strong> - {au.description}</p>
          <p className="text-xs text-gray-500">Trigger: {au.trigger} · Action: {au.action}</p>
          <ol className="list-decimal space-y-1 pl-5">{au.steps.map((s, i) => <li key={i}><span className="rounded bg-gray-100 px-1.5 py-0.5 text-xs uppercase dark:bg-gray-700">{s.type}</span> <strong>{s.name}</strong> - {s.details}{s.waitDays ? ` (wait ${s.waitDays}d)` : ''}</li>)}</ol>
        </>)}
      </Card>

      <Card title="Risk assessment" hint="Risk score, main reason and best next action" loading={dealRisk.loading} error={dealRisk.error} hasResult={!!dealRisk.data} onRun={() => void dealRisk.start()}>
        {dealRisk.data && (<>
          <p>Risk <strong className={dealRisk.data.risk_score >= 70 ? 'text-red-600' : dealRisk.data.risk_score >= 40 ? 'text-amber-600' : 'text-green-600'}>{Math.round(dealRisk.data.risk_score)}/100</strong></p>
          <p>{dealRisk.data.reason}</p>
          <p><strong>Next action:</strong> {dealRisk.data.next_action}</p>
        </>)}
      </Card>

      <Card
        title="Goals" hint="Specific, measurable goals grounded in this deal"
        loading={goals.loading} error={goals.error} hasResult={!!goals.data} onRun={() => void goals.start()}
        actions={goals.data?.goals.length ? <Btn done={applied.goals} onClick={() => void addTasks('goals', goals.data!.goals.map((g) => g.title))}>Add goals as tasks</Btn> : undefined}
      >
        {goals.data && (goals.data.goals.length ? <ul className="space-y-1">{goals.data.goals.map((g, i) => <li key={i}><strong>{g.title}</strong> - {g.rationale}</li>)}</ul> : <p>Not enough data on this deal to propose goals.</p>)}
      </Card>

      {contactId && (
        <Card
          title="Lead score" hint="Qualify the linked contact as SQL, PQL or MQL"
          loading={lead.loading} error={lead.error} hasResult={!!lead.data} onRun={() => void lead.start()}
          controls={<select aria-label="Qualification mode" className={select} value={mode} onChange={(e) => setMode(e.target.value as any)}><option>SQL</option><option>PQL</option><option>MQL</option></select>}
        >
          {lead.data && (<>
            <p><strong>{Math.round(lead.data.score)}/100</strong> · {lead.data.level}</p>
            <Bullets title="Why" items={lead.data.reasons} />
            <Bullets title="Next steps" items={lead.data.next_steps} />
          </>)}
        </Card>
      )}
    </div>
  );
};

export default DealAIToolkit;

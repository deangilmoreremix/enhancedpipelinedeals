/**
 * Typed client logic for every AI feature. One function per gateway task (netlify/functions/ai-gateway.ts), all going
 * through the server-side OpenAI Responses API. Components and services call these instead of hand-building payloads.
 *
 * Record context: pass `dealId` / `contactId` for saved records (the gateway loads the rows as the caller, so RLS applies);
 * pass `record` for unsaved / demo records, which is sent as context.
 */
import { callAI, AIResult, AIToolCall } from './aiClient';
import { canUseRemote } from './dealRecordShared';

export interface RecordRef {
  dealId?: string;
  contactId?: string;
  /** Snapshot sent as context (use for unsaved or demo records). */
  record?: unknown;
  signal?: AbortSignal;
}

const ids = (r: RecordRef) => ({
  ...(r.dealId && canUseRemote(r.dealId) ? { dealId: r.dealId } : {}),
  ...(r.contactId && canUseRemote(r.contactId) ? { contactId: r.contactId } : {}),
  ...(r.record !== undefined ? { context: { record: r.record } } : {}),
  signal: r.signal,
});

/** callAI + require parsed structured data. */
async function structured<T>(task: string, input: string, ref: RecordRef = {}, extra: Record<string, unknown> = {}): Promise<T> {
  const res = await callAI<T>(task, { input, ...ids(ref), ...extra });
  if (!res.data) throw new Error(`The AI returned no result for ${task.replace(/_/g, ' ')}.`);
  return res.data;
}

const arr = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const num = (v: unknown, d = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const str = (v: unknown, d = ''): string => (typeof v === 'string' ? v : d);

// ---- result types (mirror the schemas in ai-gateway.ts) ---------------------------------------------------------------

export interface ContactAnalysis { summary: string; score: number; next_action: string; risks: string[] }
export interface LeadScore { score: number; level: 'SQL' | 'PQL' | 'MQL'; reasons: string[]; next_steps: string[] }
export interface ComposedEmail { subject: string; body: string }
export interface DealRisk { risk_score: number; reason: string; next_action: string }
export interface DealGoals { goals: Array<{ title: string; rationale: string }> }
export interface DealPrediction {
  win_probability: number;
  confidence: number;
  predicted_outcome: 'win' | 'loss' | 'stalled';
  factors: Array<{ factor: string; impact: 'positive' | 'negative' | 'neutral'; evidence: string }>;
  reasoning: string;
}
export interface DealAnalysis { insights: string[]; risks: string[]; recommendations: string[]; suggestedNextSteps: string[]; probability: number; confidence: number; notes: string }
export interface BuyingSignals { recentActivity: string[]; contentInterests: string[]; budgetIndicators: string[]; timelineSignals: string[] }
export interface DuplicateCheck { analysis: string; confidence: number; recommended_action: 'merge' | 'keep_both' | 'skip' }
export interface DealHealth {
  health_score: number;
  summary: string;
  factors: Array<{ factor: string; impact: 'positive' | 'negative' | 'neutral'; detail: string }>;
}
export interface MeetingPrep { goal: string; agenda: Array<{ item: string; minutes: number }>; talking_points: string[]; questions: string[]; risks: string[] }
export interface ViewInsights { headline: string; insights: Array<{ title: string; detail: string; severity: 'info' | 'warning' | 'critical' }>; recommended_actions: string[] }
export interface ThreadSummary { summary: string; action_items: string[]; tone: 'positive' | 'neutral' | 'negative'; next_step: string }
export interface DealStrategy {
  summary: string;
  steps: Array<{ priority: number; action: string; timing: string; rationale: string }>;
  risks: Array<{ risk: string; mitigation: string }>;
}
export interface CallScript {
  opening: string;
  discovery_questions: string[];
  talking_points: string[];
  objection_handling: Array<{ objection: string; response: string }>;
  closing: string;
}
export interface AutomationPlan {
  name: string;
  description: string;
  trigger: string;
  action: string;
  steps: Array<{ type: 'email' | 'call' | 'task' | 'linkedin' | 'wait'; name: string; details: string; waitDays: number }>;
}
export interface SalesCoaching {
  advice?: string[];
  talkTracks?: string[];
  objections?: Array<{ objection: string; response: string }>;
  summary?: string;
}
export interface Playbooks {
  top_scripts: Array<{ title: string; script: string }>;
  objections: Array<{ objection: string; response: string }>;
  followups: Array<{ step: string; timing: string; message: string }>;
  summary: string;
}
export interface VideoScript { script: string; storyboard: Array<{ scene: string; narration: string; visual: string }> }
export interface SocialDiscovery {
  discoveredChannels?: Record<string, { url?: string; handle?: string; confidence?: number; verified?: boolean }>;
  brandedHashtags?: string[];
}
export interface WebResearch {
  findings: string[];
  citations: Array<{ url: string; title: string }>;
  recommendations: string[];
}
export interface EmailSentiment { score: number; magnitude: number; entities: Array<{ name: string; type: string }> }
export interface EmailSummary { summary: string; action_items: string[] }
export interface AgentReply {
  response: string;
  actions: Array<{ type: 'task' | 'email' | 'call' | 'note'; description: string }>;
  confidence: number;
}

function normalizePlan(d: AutomationPlan): AutomationPlan {
  return {
    name: str(d.name, 'Automation plan'),
    description: str(d.description),
    trigger: str(d.trigger),
    action: str(d.action),
    steps: arr<AutomationPlan['steps'][number]>(d.steps).map((x) => ({ ...x, type: x.type ?? 'task', name: str(x.name), details: str(x.details), waitDays: num(x.waitDays) })),
  };
}

// ---- general chat -----------------------------------------------------------------------------------------------------

export const chat = (messages: Array<{ role: string; content: string }>, opts: { tier?: 'fast' | 'default' | 'deep'; signal?: AbortSignal } = {}) =>
  callAI('chat', { messages, tier: opts.tier, signal: opts.signal }).then((r) => r.text);

// ---- contacts / leads -------------------------------------------------------------------------------------------------

export const analyzeContact = (ref: RecordRef) => structured<ContactAnalysis>('contact_analyze', 'Analyze this contact.', ref);

/** Lead qualification. `mode` picks the rubric: SQL (sales-ready), PQL (product-qualified) or MQL (marketing-qualified). */
export const scoreLead = (ref: RecordRef, mode: 'SQL' | 'PQL' | 'MQL' = 'SQL') =>
  structured<LeadScore>('lead_score', `Qualification mode: ${mode}. Score this lead.`, ref).then((d) => ({ ...d, score: num(d.score), reasons: arr<string>(d.reasons), next_steps: arr<string>(d.next_steps) }));

export const contactAutomation = (ref: RecordRef) =>
  structured<AutomationPlan>('contact_automation', 'Design a lead-nurturing sequence for this contact. Respond as JSON.', ref).then(normalizePlan);

/** Public, professional enrichment with web search; returns citations. */
export const enrichContactPublic = (ref: RecordRef) => callAI('contact_public_enrichment', { input: 'Research this person.', ...ids(ref) });
export const enrichCompanyPublic = (ref: RecordRef) => callAI('company_public_enrichment', { input: 'Research this company.', ...ids(ref) });
export const enrichRecord = (ref: RecordRef) =>
  structured<Record<string, unknown>>('enrichment', 'Enrich this record. Respond as JSON.', ref);
export const discoverSocialChannels = (company: string, website?: string, signal?: AbortSignal) =>
  structured<SocialDiscovery>('social_discovery', `Company: ${company}${website ? ` (${website})` : ''}. Respond as JSON.`, { signal });
export const webResearch = (query: string, ref: RecordRef = {}) =>
  callAI<WebResearch>('web_research', { input: query, ...ids(ref) });

// ---- email ------------------------------------------------------------------------------------------------------------

export const composeEmail = (
  ref: RecordRef,
  opts: { goal: string; tone?: string; extra?: string },
) => structured<ComposedEmail>('email_compose', `Goal: ${opts.goal}\nTone: ${opts.tone || 'professional'}${opts.extra ? `\n${opts.extra}` : ''}`, ref);
export const transformEmail = (email: string, action: string, ref: RecordRef = {}) =>
  structured<{ content: string }>('transform_email', `Action: ${action}\n\nEmail:\n${email}`, ref);
export const caseStudy = (ref: RecordRef) => structured<{ caseStudy: string }>('case_study', 'Write a relevant case study snippet.', ref);
export const callToAction = (ref: RecordRef, persona?: string) =>
  structured<{ cta: string }>('cta', `Write a call to action${persona ? ` for persona: ${persona}` : ''}.`, ref);
export const analyzeEmailSentiment = (text: string) => structured<EmailSentiment>('email_sentiment', text.slice(0, 8000));
export const summarizeEmail = (subject: string, from: string, body: string) =>
  structured<EmailSummary>('email_summary', `From: ${from}\nSubject: ${subject}\n\n${body.slice(0, 8000)}`);

// ---- deals ------------------------------------------------------------------------------------------------------------

export const assessDealRisk = (ref: RecordRef) => structured<DealRisk>('deal_risk', 'Assess the risk of this deal.', ref);
export const suggestGoals = (ref: RecordRef) =>
  structured<DealGoals>('deal_goals', 'Propose goals for this record. Respond as JSON.', ref).then((d) => ({ goals: arr<DealGoals['goals'][number]>(d.goals) }));
export const predictDeal = (ref: RecordRef, horizon: '1week' | '1month' | '3months' = '1month') =>
  structured<DealPrediction>('deal_predict', `Time horizon: ${horizon}. Include confidence and the key factors.`, ref).then((d) => ({
    ...d,
    win_probability: Math.max(0, Math.min(100, num(d.win_probability))),
    confidence: num(d.confidence),
    factors: arr<DealPrediction['factors'][number]>(d.factors),
    reasoning: str(d.reasoning),
  }));
export const analyzeDealData = (ref: RecordRef, prompt = 'Analyze this deal.') =>
  structured<DealAnalysis>('deal_analyze', prompt, ref).then((d) => ({
    insights: arr<string>(d.insights), risks: arr<string>(d.risks), recommendations: arr<string>(d.recommendations),
    suggestedNextSteps: arr<string>(d.suggestedNextSteps), probability: num(d.probability), confidence: num(d.confidence), notes: str(d.notes),
  }));
export const findBuyingSignals = (ref: RecordRef) =>
  structured<BuyingSignals>('buying_signals', 'List the buying signals this contact data supports.', ref).then((d) => ({
    recentActivity: arr<string>(d.recentActivity), contentInterests: arr<string>(d.contentInterests),
    budgetIndicators: arr<string>(d.budgetIndicators), timelineSignals: arr<string>(d.timelineSignals),
  }));
export const checkDuplicate = (contact1: unknown, contact2: unknown) =>
  structured<DuplicateCheck>('duplicate_check', 'Are these two contacts the same person?', { record: { contact1, contact2 } });
export const assessDealHealth = (ref: RecordRef) =>
  structured<DealHealth>('deal_health', 'Score the health of this deal.', ref).then((d) => ({
    summary: str(d.summary),
    health_score: Math.max(0, Math.min(100, num(d.health_score))),
    factors: arr<DealHealth['factors'][number]>(d.factors),
  }));
export const prepareMeeting = (ref: RecordRef, meeting: { title: string; start?: string; durationMinutes?: number; attendees?: string[] }) =>
  structured<MeetingPrep>('meeting_prep', `Meeting: ${meeting.title}${meeting.start ? `\nWhen: ${meeting.start}` : ''}${meeting.durationMinutes ? `\nLength: ${meeting.durationMinutes} minutes` : ''}${meeting.attendees?.length ? `\nAttendees: ${meeting.attendees.join(', ')}` : ''}`, ref).then((d) => ({
    goal: str(d.goal),
    agenda: arr<MeetingPrep['agenda'][number]>(d.agenda),
    talking_points: arr<string>(d.talking_points),
    questions: arr<string>(d.questions),
    risks: arr<string>(d.risks),
  }));
/** Insights on the current pipeline view. `summary` is a compact JSON-able description of what the user is looking at. */
export const analyzeView = (summary: Record<string, unknown>, signal?: AbortSignal) =>
  callAI<ViewInsights>('view_insights', { input: 'Analyze this pipeline view.', context: summary, signal }).then((r) => {
    const d = r.data;
    if (!d) throw new Error('The model returned no insights.');
    return { headline: str(d.headline), insights: arr<ViewInsights['insights'][number]>(d.insights), recommended_actions: arr<string>(d.recommended_actions) };
  });
export const summarizeThread = (messages: Array<{ from: string; date?: string; body: string }>) =>
  structured<ThreadSummary>('thread_summary', messages.map((m) => `From: ${m.from}${m.date ? ` (${m.date})` : ''}\n${m.body.slice(0, 3000)}`).join('\n\n---\n\n').slice(0, 16000)).then((d) => ({
    summary: str(d.summary),
    action_items: arr<string>(d.action_items),
    tone: d.tone ?? 'neutral',
    next_step: str(d.next_step),
  }));
export const planDealStrategy = (
  ref: RecordRef,
  opts: { stage?: string; timeConstraint?: 'urgent' | 'normal' | 'flexible'; riskTolerance?: 'low' | 'medium' | 'high' } = {},
) =>
  structured<DealStrategy>('deal_strategy', `Current stage: ${opts.stage || 'unspecified'}. Time constraint: ${opts.timeConstraint || 'normal'}. Risk tolerance: ${opts.riskTolerance || 'medium'}.`, ref).then((d) => ({
    ...d,
    summary: str(d.summary),
    steps: arr<DealStrategy['steps'][number]>(d.steps).map((x, i) => ({ ...x, priority: num(x.priority, i + 1) })),
    risks: arr<DealStrategy['risks'][number]>(d.risks),
  }));
export const generateCallScript = (
  ref: RecordRef,
  opts: { purpose?: string; length?: 'brief' | 'normal' | 'detailed'; objections?: boolean } = {},
) =>
  structured<CallScript>('call_script', `Purpose: ${opts.purpose || 'followup'}. Length: ${opts.length || 'normal'}. Include objection handling: ${opts.objections !== false}.`, ref).then((d) => ({
    opening: str(d.opening),
    discovery_questions: arr<string>(d.discovery_questions),
    talking_points: arr<string>(d.talking_points),
    objection_handling: arr<CallScript['objection_handling'][number]>(d.objection_handling),
    closing: str(d.closing),
  }));
export const dealAutomation = (ref: RecordRef) =>
  structured<AutomationPlan>('deal_automation', 'Design an automation sequence that progresses this deal. Respond as JSON.', ref).then(normalizePlan);
export const salesCoach = (ref: RecordRef, question?: string) =>
  structured<SalesCoaching>('sales_coach', `${question || 'Coach me on how to win this deal.'} Respond as JSON.`, ref).then((d) => ({
    summary: str(d.summary),
    advice: arr<string>(d.advice),
    talkTracks: arr<string>(d.talkTracks),
    objections: arr<NonNullable<SalesCoaching['objections']>[number]>(d.objections),
  }));
export const buildPlaybooks = (ref: RecordRef) => structured<Playbooks>('playbooks', 'Build playbooks for this record. Respond as JSON.', ref);
export const writeVideoScript = (ref: RecordRef, extra?: string) =>
  structured<VideoScript>('video_script', `Write the personalized video script.${extra ? `\n${extra}` : ''}`, ref);

// ---- agents / tool calling --------------------------------------------------------------------------------------------

export const agentChat = (
  messages: Array<{ role: 'user' | 'assistant'; content: string }>,
  agent: { personality?: string; capabilities?: string[] },
  ref: RecordRef = {},
) =>
  callAI<AgentReply>('agent_chat', {
    messages,
    ...ids(ref),
    context: { agentPersonality: agent.personality, agentCapabilities: agent.capabilities, record: ref.record },
  }).then((r) => {
    if (!r.data) throw new Error('The agent returned no reply.');
    return r.data;
  });

/**
 * Responses API function-calling loop in the browser: send tools, run the functions the model asks for, send their
 * outputs back with `previousResponseId`, repeat until the model answers (max `maxTurns`).
 */
export async function runWithTools(
  prompt: string,
  tools: Array<{ type: 'function'; name: string; description: string; parameters: Record<string, unknown>; strict?: boolean }>,
  handlers: Record<string, (args: any) => Promise<unknown> | unknown>,
  opts: { maxTurns?: number; signal?: AbortSignal; ref?: RecordRef } = {},
): Promise<AIResult> {
  let res = await callAI('chat', { input: prompt, tools, store: true, ...ids(opts.ref ?? {}), signal: opts.signal ?? opts.ref?.signal });
  for (let turn = 0; turn < (opts.maxTurns ?? 5) && res.tool_calls?.length; turn++) {
    const outputs = await Promise.all(
      res.tool_calls.map(async (c: AIToolCall) => {
        let output: unknown;
        try {
          const fn = handlers[c.name];
          if (!fn) throw new Error(`Unknown tool: ${c.name}`);
          output = await fn(c.arguments);
        } catch (e: any) {
          output = { error: e?.message || String(e) };
        }
        return { type: 'function_call_output', call_id: c.call_id, output: JSON.stringify(output) };
      }),
    );
    res = await callAI('chat', { input: outputs, tools, previousResponseId: res.id, signal: opts.signal });
  }
  return res;
}

export const AI_FEATURE_TASKS = [
  'chat', 'contact_analyze', 'lead_score', 'email_compose', 'transform_email', 'case_study', 'cta', 'deal_analyze', 'deal_risk',
  'deal_goals', 'deal_assistant', 'contact_automation', 'deal_automation', 'sales_coach', 'playbooks', 'video_script',
  'enrichment', 'social_discovery', 'web_research', 'contact_public_enrichment', 'company_public_enrichment', 'workspace_chat',
  'email_sentiment', 'email_summary', 'agent_chat', 'deal_predict', 'deal_strategy', 'call_script',
  'deal_health', 'meeting_prep', 'view_insights', 'thread_summary', 'buying_signals', 'duplicate_check',
] as const;

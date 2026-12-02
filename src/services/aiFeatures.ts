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
export const writeVideoScript = (ref: RecordRef) => structured<VideoScript>('video_script', 'Write the personalized video script.', ref);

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
] as const;

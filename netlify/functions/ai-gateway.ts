/**
 * AI gateway (Netlify function) — the single server-side entry point to OpenAI.
 * Replaces the deleted Supabase edge functions (ai-gateway, contact-analyzer,
 * email-generator, deal-analyzer, contact-automation, ai-enrichment,
 * social-discovery, deal-automation, sales-coach).
 *
 * POST /.netlify/functions/ai-gateway   (also /api/ai/gateway)
 * Body: { task, input?, instructions?, context?, tier?, effort?, stream? }
 * Reply: { ok, task, model, text, data, usage, id }
 *        or (stream: true) buffered text/event-stream of output_text deltas.
 */
import type { Handler } from '@netlify/functions';
import { runWorkspaceChat, cleanMessages, WORKSPACE_CHAT_SCHEMA, WORKSPACE_CHAT_SYSTEM } from './_workspaceChat';
import { CORS_HEADERS, MODEL_TIERS, json, respond, respondStream, RespondOptions, authorize, userClient, rateLimited } from './_openai';

type Obj = Record<string, unknown>;
const str = { type: 'string' };
const num = { type: 'number' };
const strArr = { type: 'array', items: str };
const nullableStr = { type: ['string', 'null'] };
const obj = (properties: Obj) => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});

interface TaskDef {
  tier: 'fast' | 'default' | 'deep';
  system: string;
  schema?: { name: string; schema: Obj };
  jsonObject?: boolean;
  webSearch?: boolean;
  /** Force the model to use web_search (tool_choice: required). */
  requireSearch?: boolean;
  searchContext?: 'low' | 'medium' | 'high';
}

export const BASE = 'You are the AI engine of SmartCRM, a sales CRM. Be concrete, concise and factual. Never invent data that is not in the provided context; say "unknown" instead.';

export const TASKS: Record<string, TaskDef> = {
  chat: { tier: 'default', system: BASE },
  contact_analyze: {
    tier: 'default',
    system: `${BASE} Analyze the contact and return an overall engagement score (0-100), a short summary, the single best next action and key risks.`,
    schema: {
      name: 'contact_analysis',
      schema: obj({ summary: str, score: num, next_action: str, risks: strArr }),
    },
  },
  lead_score: {
    tier: 'default',
    system: `${BASE} Score the lead 0-100 using the requested qualification mode (SQL, PQL or MQL) and give the level, reasons and next steps.`,
    schema: {
      name: 'lead_score',
      schema: obj({
        score: num,
        level: { type: 'string', enum: ['SQL', 'PQL', 'MQL'] },
        reasons: strArr,
        next_steps: strArr,
      }),
    },
  },
  email_compose: {
    tier: 'default',
    system: `${BASE} Write a personalized, concise sales email in the requested tone for the stated goal. No placeholders like [Name].`,
    schema: { name: 'email', schema: obj({ subject: str, body: str }) },
  },
  web_research: {
    tier: 'default',
    webSearch: true,
    system: `${BASE} Research the person/company using web search. Cite sources.`,
    schema: {
      name: 'web_research',
      schema: obj({
        findings: strArr,
        citations: { type: 'array', items: obj({ url: str, title: str }) },
        recommendations: strArr,
      }),
    },
  },
  enrichment: {
    tier: 'default',
    jsonObject: true,
    system: `${BASE} Enrich the provided contact/company record. Return a JSON object containing only fields you can infer with reasonable confidence (e.g. title, company, industry, companySize, location, website, linkedin, twitter, tags, notes, confidence 0-100, insights[]).`,
  },
  social_discovery: {
    tier: 'fast',
    jsonObject: true,
    system: `${BASE} Return JSON: {"discoveredChannels": {"<platform>": {"url","handle","confidence","verified"}}, "brandedHashtags": []} for the company. Only include channels you are reasonably sure exist.`,
  },
  deal_analyze: {
    tier: 'default',
    system: `${BASE} Analyze the deal from CONTEXT: insights, risks, recommendations, suggestedNextSteps (most important first), probability (0-100 win chance), confidence (0-100) and notes (a short summary). Only state what the data supports.`,
    schema: { name: 'deal_analysis', schema: obj({ insights: strArr, risks: strArr, recommendations: strArr, suggestedNextSteps: strArr, probability: num, confidence: num, notes: str }) },
  },
  deal_automation: {
    tier: 'default',
    system: `${BASE} Design one automation sequence that progresses the deal. Return a single JSON object: {"name": string, "description": string, "trigger": string, "action": string, "steps": [{"type": "email"|"call"|"task"|"linkedin"|"wait", "name": string, "details": string, "waitDays": number}]}. Keep 5-7 concrete steps.`,
    schema: {
      name: 'automation_plan',
      schema: obj({
        name: str,
        description: str,
        trigger: str,
        action: str,
        steps: {
          type: 'array',
          items: obj({ type: { type: 'string', enum: ['email', 'call', 'task', 'linkedin', 'wait'] }, name: str, details: str, waitDays: num }),
        },
      }),
    },
  },
  contact_automation: {
    tier: 'default',
    system: `${BASE} Design one lead-nurturing automation sequence for the contact. Return a single JSON object: {"name": string, "description": string, "trigger": string, "action": string, "steps": [{"type": "email"|"call"|"task"|"linkedin"|"wait", "name": string, "details": string, "waitDays": number}]}. Keep 5-7 concrete steps.`,
    schema: {
      name: 'automation_plan',
      schema: obj({
        name: str,
        description: str,
        trigger: str,
        action: str,
        steps: {
          type: 'array',
          items: obj({ type: { type: 'string', enum: ['email', 'call', 'task', 'linkedin', 'wait'] }, name: str, details: str, waitDays: num }),
        },
      }),
    },
  },
  sales_coach: {
    tier: 'default',
    system: `${BASE} Act as a sales coach. Return JSON with: advice[], talkTracks[], objections[{objection,response}], summary.`,
    schema: {
      name: 'sales_coaching',
      schema: obj({
        advice: strArr,
        talkTracks: strArr,
        objections: { type: 'array', items: obj({ objection: str, response: str }) },
        summary: str,
      }),
    },
  },
  contact_public_enrichment: {
    tier: 'default',
    webSearch: true,
    requireSearch: true,
    searchContext: 'medium',
    system: `${BASE} You research ONE specific person using web search and report only PUBLIC, PROFESSIONAL information.
Identity rules:
- Use the provided name, company, title, location and email domain to make sure you have the RIGHT person. If several people match and you cannot tell which is the contact, or nothing reliable is found, set found=false and leave fields null.
- Every non-null field must be supported by a source you actually found. Never guess, never fill gaps from general knowledge.
Privacy rules:
- Only professional/public information: role, employer, industry, public profile URLs (LinkedIn, X/Twitter, GitHub, personal/company website), city-level location, a one-line professional bio, and recent professional news.
- Do NOT return home addresses, personal phone numbers, personal emails, family, health, political, religious or other sensitive details.
confidence is 0-100 for identity match + data reliability.`,
    schema: {
      name: 'contact_public_enrichment',
      schema: obj({
        found: { type: 'boolean' },
        profile: obj({
          title: nullableStr, company: nullableStr, industry: nullableStr, location: nullableStr, bio: nullableStr,
          website: nullableStr, linkedin_url: nullableStr, twitter_url: nullableStr, github_url: nullableStr,
        }),
        company_info: obj({ website: nullableStr, industry: nullableStr, size: nullableStr, headquarters: nullableStr, description: nullableStr }),
        recent_news: { type: 'array', items: obj({ headline: str, url: str, date: nullableStr }) },
        confidence: num,
        notes: str,
      }),
    },
  },
  company_public_enrichment: {
    tier: 'default',
    webSearch: true,
    requireSearch: true,
    searchContext: 'medium',
    system: `${BASE} Research ONE company using web search and report only public, verifiable facts about it. If you cannot identify the company reliably, set found=false and leave fields null. Never guess; every non-null field must be supported by a source. confidence is 0-100.`,
    schema: {
      name: 'company_public_enrichment',
      schema: obj({
        found: { type: 'boolean' },
        name: nullableStr, website: nullableStr, industry: nullableStr, size: nullableStr, revenue: nullableStr,
        founded: nullableStr, headquarters: nullableStr, funding: nullableStr, description: nullableStr,
        competitors: strArr,
        confidence: num,
      }),
    },
  },
  transform_email: {
    tier: 'fast',
    system: `${BASE} Rewrite the email according to the requested action (e.g. shorten, lengthen, more formal, friendlier, fix grammar, add urgency). Keep facts unchanged. Return the full rewritten email in "content".`,
    schema: { name: 'email_transform', schema: obj({ content: str }) },
  },
  case_study: {
    tier: 'default',
    system: `${BASE} Write a short, credible customer-success paragraph relevant to the deal. Use ONLY facts present in the context; if no real customer facts are given, write a generic illustrative scenario and label it "Illustrative example".`,
    schema: { name: 'case_study', schema: obj({ caseStudy: str }) },
  },
  cta: {
    tier: 'fast',
    system: `${BASE} Write one clear, low-friction call-to-action sentence or two for the deal, matching the persona if given.`,
    schema: { name: 'cta', schema: obj({ cta: str }) },
  },
  deal_risk: {
    tier: 'default',
    system: `${BASE} Assess deal risk from the contact and deal context: risk_score 0-100 (higher = riskier), the main reason, and the single best next action.`,
    schema: { name: 'deal_risk', schema: obj({ risk_score: num, reason: str, next_action: str }) },
  },
  buying_signals: {
    tier: 'fast',
    system: `${BASE} Read the contact in CONTEXT and list buying signals that the data itself supports: recent activity, content interests, budget indicators and timeline signals. Use only the data provided. Return an empty array for any category with no evidence; never invent signals.`,
    schema: { name: 'buying_signals', schema: obj({ recentActivity: strArr, contentInterests: strArr, budgetIndicators: strArr, timelineSignals: strArr }) },
  },
  duplicate_check: {
    tier: 'fast',
    system: `${BASE} CONTEXT holds two contact records (contact1, contact2). Decide whether they are the same person. Give a brief analysis, a confidence from 0 to 1, and recommended_action: "merge" (same person), "keep_both" (different people or unclear) or "skip" (not enough data to compare).`,
    schema: { name: 'duplicate_check', schema: obj({ analysis: str, confidence: num, recommended_action: { type: 'string', enum: ['merge', 'keep_both', 'skip'] } }) },
  },
  playbooks: {
    tier: 'default',
    system: `${BASE} Build sales playbooks for this contact/deal. Return a single JSON object: {"top_scripts": [{"title","script"}], "objections": [{"objection","response"}], "followups": [{"step","timing","message"}], "summary": string}.`,
    schema: {
      name: 'playbooks',
      schema: obj({
        top_scripts: { type: 'array', items: obj({ title: str, script: str }) },
        objections: { type: 'array', items: obj({ objection: str, response: str }) },
        followups: { type: 'array', items: obj({ step: str, timing: str, message: str }) },
        summary: str,
      }),
    },
  },
  video_script: {
    tier: 'default',
    system: `${BASE} Write a 45-60 second personalized sales video script (first person, address the viewer by name if known, clear CTA) plus a scene-by-scene storyboard.`,
    schema: {
      name: 'video_script',
      schema: obj({ script: str, storyboard: { type: 'array', items: obj({ scene: str, narration: str, visual: str }) } }),
    },
  },
  deal_assistant: {
    tier: 'default',
    system: `${BASE} You are the in-record assistant for ONE deal. The deal, its contact and recent activity are in CONTEXT (JSON); read them before answering and ground every statement in them. Answer the user's latest message in "reply" (plain text, concise). When useful, PROPOSE changes as "suggestions" (max 5); you never apply anything yourself, the user reviews each card. Each suggestion: id (short unique slug), kind ("field_edit" or "next_step"), title (one line), rationale (why, citing context), field + value. For kind "field_edit", field MUST be one of: title, value, probability, priority, dueDate, notes, tags, and value is the new value as a string (value: plain number string; probability: 0-100; priority: high|medium|low; dueDate: YYYY-MM-DD; tags: comma separated). Never propose a stage change. For kind "next_step", set field and value to null. Return an empty suggestions array when nothing should change.`,
    schema: {
      name: 'deal_assistant',
      schema: obj({
        reply: str,
        suggestions: {
          type: 'array',
          items: obj({
            id: str,
            kind: { type: 'string', enum: ['field_edit', 'next_step'] },
            title: str,
            rationale: str,
            field: nullableStr,
            value: nullableStr,
          }),
        },
      }),
    },
  },
  email_sentiment: {
    tier: 'fast',
    system: `${BASE} Analyze the sentiment of the email text. score is -1 (very negative) to 1 (very positive), magnitude is 0 (flat) to 2 (emotionally strong). entities are the people, companies, products and dates actually mentioned.`,
    schema: {
      name: 'email_sentiment',
      schema: obj({
        score: num,
        magnitude: num,
        entities: { type: 'array', items: obj({ name: str, type: { type: 'string', enum: ['person', 'company', 'product', 'date', 'other'] } }) },
      }),
    },
  },
  deal_health: {
    tier: 'default',
    system: `${BASE} Score the health of the deal in CONTEXT (0-100, higher = healthier) from its stage, age, value, close date, activity, notes and contact engagement. List the factors that raise or lower the score, each grounded in the data, and give a one-sentence summary.`,
    schema: {
      name: 'deal_health',
      schema: obj({
        health_score: num,
        summary: str,
        factors: { type: 'array', items: obj({ factor: str, impact: { type: 'string', enum: ['positive', 'negative', 'neutral'] }, detail: str }) },
      }),
    },
  },
  meeting_prep: {
    tier: 'default',
    system: `${BASE} Prepare the user for the meeting described in the input about the deal/contact in CONTEXT: the meeting goal, a short time-boxed agenda, talking points tied to the data, discovery questions, and the risks or objections to expect.`,
    schema: {
      name: 'meeting_prep',
      schema: obj({
        goal: str,
        agenda: { type: 'array', items: obj({ item: str, minutes: num }) },
        talking_points: strArr,
        questions: strArr,
        risks: strArr,
      }),
    },
  },
  view_insights: {
    tier: 'default',
    system: `${BASE} CONTEXT (JSON) is a summary of the user's current pipeline view: counts and values per stage, the filters applied and a sample of deals. Report what stands out: a one-sentence headline, up to 5 insights (each with a severity of info, warning or critical) and up to 3 recommended actions. Use only the numbers in CONTEXT.`,
    schema: {
      name: 'view_insights',
      schema: obj({
        headline: str,
        insights: { type: 'array', items: obj({ title: str, detail: str, severity: { type: 'string', enum: ['info', 'warning', 'critical'] } }) },
        recommended_actions: strArr,
      }),
    },
  },
  thread_summary: {
    tier: 'fast',
    system: `${BASE} The input is an email thread (oldest first). Summarize where the conversation stands in 2-3 sentences, list open action items and questions, label the overall tone (positive, neutral or negative) and suggest the single best next step.`,
    schema: { name: 'thread_summary', schema: obj({ summary: str, action_items: strArr, tone: { type: 'string', enum: ['positive', 'neutral', 'negative'] }, next_step: str }) },
  },
  email_summary: {
    tier: 'fast',
    system: `${BASE} Summarize the email in one or two sentences, then list any explicit action items or questions asked of the recipient.`,
    schema: { name: 'email_summary', schema: obj({ summary: str, action_items: strArr }) },
  },
  agent_chat: {
    tier: 'default',
    system: `${BASE} You are an AI sales agent inside the CRM. CONTEXT (JSON) holds your name, personality, capabilities, the recent conversation and the record the user is looking at. Stay in character, answer the user's latest message concisely and ground statements in CONTEXT. You never change data yourself: propose follow-ups as "actions" (max 3, each a short imperative with a type of task, email, call or note). confidence is 0-1.`,
    schema: {
      name: 'agent_chat',
      schema: obj({
        response: str,
        actions: { type: 'array', items: obj({ type: { type: 'string', enum: ['task', 'email', 'call', 'note'] }, description: str }) },
        confidence: num,
      }),
    },
  },
  deal_predict: {
    tier: 'deep',
    system: `${BASE} Predict the outcome of the deal in CONTEXT for the requested time horizon. win_probability is 0-100, confidence 0-100. List the factors that push the outcome up or down, each grounded in the data.`,
    schema: {
      name: 'deal_prediction',
      schema: obj({
        win_probability: num,
        confidence: num,
        predicted_outcome: { type: 'string', enum: ['win', 'loss', 'stalled'] },
        factors: { type: 'array', items: obj({ factor: str, impact: { type: 'string', enum: ['positive', 'negative', 'neutral'] }, evidence: str }) },
        reasoning: str,
      }),
    },
  },
  deal_strategy: {
    tier: 'deep',
    system: `${BASE} Produce an optimized strategy to move the deal in CONTEXT forward given the stated stage, time constraint and risk tolerance. Give prioritized steps with owners' actions and timing, plus the main risks and how to mitigate them.`,
    schema: {
      name: 'deal_strategy',
      schema: obj({
        summary: str,
        steps: { type: 'array', items: obj({ priority: num, action: str, timing: str, rationale: str }) },
        risks: { type: 'array', items: obj({ risk: str, mitigation: str }) },
      }),
    },
  },
  call_script: {
    tier: 'default',
    system: `${BASE} Write a call script for the stated purpose and length, tailored to the contact in CONTEXT: opening, discovery questions, key talking points, a close, and (when requested) objection handling. Use only facts from CONTEXT.`,
    schema: {
      name: 'call_script',
      schema: obj({
        opening: str,
        discovery_questions: strArr,
        talking_points: strArr,
        objection_handling: { type: 'array', items: obj({ objection: str, response: str }) },
        closing: str,
      }),
    },
  },
  // Read-only workspace assistant: server-side read tools through the caller's RLS client, proposals the user must Apply (see _workspaceChat.ts).
  workspace_chat: { tier: 'default', system: WORKSPACE_CHAT_SYSTEM, schema: WORKSPACE_CHAT_SCHEMA },
  deal_goals: {
    tier: 'fast',
    system: `${BASE} Propose 3-5 specific, measurable, time-bound goals for the given contact, company or deal, based only on the record in CONTEXT (JSON). Each goal has a one-line title and a short rationale grounded in the data. If the record has too little data to ground goals, return fewer goals rather than inventing facts.`,
    schema: {
      name: 'deal_goals',
      schema: obj({ goals: { type: 'array', items: obj({ title: str, rationale: str }) } }),
    },
  },
};

// Accept friendly aliases used by older callers.
export const ALIASES: Record<string, string> = {
  'contact-analyze': 'contact_analyze',
  'contact-analyzer': 'contact_analyze',
  'lead-score': 'lead_score',
  'email-compose': 'email_compose',
  'email-generator': 'email_compose',
  'web-research': 'web_research',
  enrich: 'enrichment',
  'contact-public-enrichment': 'contact_public_enrichment',
  'public-enrichment': 'contact_public_enrichment',
  'ai-enrichment': 'enrichment',
  data_enrichment: 'enrichment',
  'social-discovery': 'social_discovery',
  'discover-channels': 'social_discovery',
  'deal-analyze': 'deal_analyze',
  'deal-analyzer': 'deal_analyze',
  'deal-automation': 'deal_automation',
  'contact-automation': 'contact_automation',
  'generate-automation': 'contact_automation',
  'sales-coach': 'sales_coach',
  transformEmail: 'transform_email',
  getCaseStudy: 'case_study',
  generateCTA: 'cta',
  'playbooks-ai': 'playbooks',
  'deal-heatmap': 'deal_risk',
  'video-agent': 'video_script',
  'deal-assistant': 'deal_assistant',
  'deal-goals': 'deal_goals',
  'workspace-chat': 'workspace_chat',
  'email-sentiment': 'email_sentiment',
  'email-summary': 'email_summary',
  'agent-chat': 'agent_chat',
  'deal-health': 'deal_health',
  'meeting-prep': 'meeting_prep',
  'view-insights': 'view_insights',
  'thread-summary': 'thread_summary',
  generate_agent_response: 'agent_chat',
  predict_deal_outcome: 'deal_predict',
  optimize_deal_strategy: 'deal_strategy',
  generate_call_script: 'call_script',
};

// Client-defined tools: flat Responses function tools only (+ hosted web_search). The client executes them.
export function clientTools(tools: unknown): any[] | undefined {
  if (!Array.isArray(tools) || !tools.length) return undefined;
  return tools
    .filter((t: any) => t && (t.type === 'web_search' || (t.type === 'function' && typeof t.name === 'string')))
    .slice(0, 64)
    // Always send `strict` explicitly. Omitting it makes the API try to normalize the schema to strict and fall back,
    // so the effective mode is implicit. Callers opt in with `strict: true` (their schema must then list every property
    // in `required`, use `additionalProperties: false` and give optional fields a null type); the default is non-strict.
    .map((t: any) => (t.type === 'function' ? { ...t, strict: t.strict === true } : t));
}

/**
 * A response that calls a client function tool is continued with previous_response_id + a function_call_output item, and the
 * API can only continue a *stored* response. So calls that offer the caller's own function tools are stored (store:false wins).
 */
export const hasClientFunctionTools = (tools: unknown): boolean => (clientTools(tools) ?? []).some((t: any) => t?.type === 'function');

// Optional server-side CRM context: callers may send contactId / dealId and the gateway loads the rows
// AS THE CALLER (anon key + the caller's JWT, so RLS applies) so prompts are grounded in rows the caller may see.
export async function loadCrmContext(body: Obj, authHeader: string | undefined): Promise<Obj | undefined> {
  if (!body.contactId && !body.dealId) return undefined;
  const db = userClient(authHeader);
  if (!db) throw new Error('SUPABASE_URL / SUPABASE_ANON_KEY are not configured; CRM context skipped');
  const out: Obj = {};
  let contactId = body.contactId as string | undefined;
  if (body.dealId) {
    const { data: deal } = await db.from('deals').select('*').eq('id', body.dealId as string).maybeSingle();
    if (deal) { out.deal = deal; contactId = contactId || (deal as any).contact_id; }
  }
  if (contactId) {
    const { data: contact } = await db.from('contacts').select('*').eq('id', contactId).maybeSingle();
    if (contact) out.contact = contact;
    const { data: activities } = await db.from('activities').select('type,description,created_at').eq('contact_id', contactId).order('created_at', { ascending: false }).limit(10);
    if (activities?.length) out.recent_activity = activities;
  }
  return Object.keys(out).length ? out : undefined;
}

export function buildInput(body: Obj): string | any[] {
  if (Array.isArray(body.messages)) return body.messages as any[];
  if (Array.isArray(body.input)) return body.input as any[]; // Responses input items (e.g. function_call_output)
  const parts: string[] = [];
  if (body.input) parts.push(typeof body.input === 'string' ? body.input : JSON.stringify(body.input));
  if (body.context) parts.push(`CONTEXT (JSON):\n${JSON.stringify(body.context, null, 2)}`);
  return parts.join('\n\n') || 'Proceed.';
}

async function handleWorkspaceChat(body: Obj, def: TaskDef, authHeader: string | undefined) {
  // messages: [{role, content}]; a plain `input` string is accepted as one user message
  let messages = cleanMessages(body.messages);
  if (!messages.length && typeof body.input === 'string' && body.input.trim()) messages = [{ role: 'user', content: body.input.trim().slice(0, 4000) }];
  if (!messages.length || messages[messages.length - 1].role !== 'user') {
    return json(400, { ok: false, error: 'messages must be a non-empty array of {role, content} ending with a user message' });
  }
  const ctx = (body.context && typeof body.context === 'object' ? body.context : {}) as Obj;
  const dealId = typeof ctx.dealId === 'string' && ctx.dealId ? ctx.dealId.slice(0, 100) : undefined;
  try {
    const r = await runWorkspaceChat({
      authHeader, messages, dealId,
      tier: (body.tier as string) || def.tier,
      effort: body.effort as any,
      extraInstructions: typeof body.instructions === 'string' ? body.instructions.slice(0, 2000) : undefined,
      maxOutputTokens: Math.min(Number(body.maxOutputTokens) || 4000, 8000),
    });
    const data = { reply: r.reply, proposals: r.proposals };
    return json(200, {
      ok: true, task: 'workspace_chat', model: r.model, id: r.id, text: r.reply, data, usage: r.usage ?? null,
      citations: [], tool_calls: r.toolCalls.map((c, i) => ({ call_id: `srv_${i}`, name: c.name, arguments: c.arguments, executed: true })),
    });
  } catch (e: any) {
    const status = typeof e?.status === 'number' && e.status >= 400 && e.status < 600 ? e.status : 500;
    return json(status, { ok: false, error: e?.message || 'AI request failed' });
  }
}

export const handler: Handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: CORS_HEADERS, body: '' };
  if (event.httpMethod !== 'POST') return json(405, { ok: false, error: 'Method not allowed' });

  if (!(await authorize(event.headers.authorization || event.headers.Authorization))) {
    return json(401, { ok: false, error: 'Unauthorized' });
  }
  const ip = event.headers['x-nf-client-connection-ip'] || event.headers['x-forwarded-for'] || 'anon';
  if (rateLimited(String(ip))) return json(429, { ok: false, error: 'Rate limit exceeded' });

  let body: Obj;
  try {
    body = JSON.parse(event.body || '{}');
  } catch {
    return json(400, { ok: false, error: 'Invalid JSON body' });
  }

  // Status probe: never calls OpenAI and never returns the key, only whether one is configured and which models each tier maps to.
  if (body.action === 'status') {
    return json(200, {
      ok: true,
      configured: !!process.env.OPENAI_API_KEY,
      tiers: Object.fromEntries(Object.entries(MODEL_TIERS).map(([k, v]) => [k, { model: v.model, effort: v.effort }])),
      tasks: Object.keys(TASKS).length,
    });
  }

  const requested = String(body.task || body.taskType || 'chat');
  const task = ALIASES[requested] || requested;
  const def = TASKS[task];
  if (!def) return json(400, { ok: false, error: `Unknown task: ${requested}`, tasks: Object.keys(TASKS) });

  if (task === 'workspace_chat') return handleWorkspaceChat(body, def, event.headers.authorization || event.headers.Authorization);

  try {
    const crm = await loadCrmContext(body, event.headers.authorization || event.headers.Authorization);
    if (crm) body.context = { ...(body.context as Obj | undefined), ...crm };
  } catch (e) {
    console.warn('[ai-gateway] CRM context load failed:', (e as Error).message);
  }

  const opts: RespondOptions = {
    tier: (body.tier as string) || def.tier,
    effort: body.effort as any,
    instructions: [def.system, body.instructions].filter(Boolean).join('\n\n'),
    input: buildInput(body),
    maxOutputTokens: Number(body.maxOutputTokens) || 4000,
    temperature: typeof body.temperature === 'number' ? body.temperature : undefined,
    jsonSchema: def.schema,
    jsonObject: def.jsonObject || (task === 'chat' && body.json === true),
    tools: def.webSearch
      ? [{ type: 'web_search', search_context_size: def.searchContext ?? 'medium', ...(body.userLocation ? { user_location: { type: 'approximate', ...(body.userLocation as Obj) } } : {}) }]
      : clientTools(body.tools),
    toolChoice: def.requireSearch ? 'required' : (body.toolChoice as any),
    include: def.webSearch ? ['web_search_call.action.sources'] : undefined,
    previousResponseId: typeof body.previousResponseId === 'string' ? body.previousResponseId : undefined,
    store: typeof body.store === 'boolean' ? body.store : (typeof body.previousResponseId === 'string' || hasClientFunctionTools(body.tools)) ? true : undefined,
  };
  // json_object mode requires the word "JSON" in the input/instructions (instructions mention it).

  try {
    if (body.stream === true && !def.schema && !def.jsonObject) {
      // Netlify v1 functions buffer responses, so this is a buffered SSE stream.
      let out = '';
      for await (const delta of respondStream(opts)) out += `data: ${JSON.stringify({ delta })}\n\n`;
      out += 'data: [DONE]\n\n';
      return {
        statusCode: 200,
        headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', ...CORS_HEADERS },
        body: out,
      };
    }
    const r = await respond(opts);
    return json(200, {
      ok: true,
      task,
      model: r.model,
      id: r.id,
      text: r.text,
      data: r.json ?? null,
      usage: r.usage ?? null,
      citations: r.citations,
      tool_calls: r.output
        .filter((i: any) => i.type === 'function_call')
        .map((i: any) => {
          let args: unknown = {};
          try { args = JSON.parse(i.arguments || '{}'); } catch { /* keep {} */ }
          return { call_id: i.call_id, name: i.name, arguments: args };
        }),
    });
  } catch (e: any) {
    const status = typeof e?.status === 'number' && e.status >= 400 && e.status < 600 ? e.status : 500;
    return json(status, { ok: false, error: e?.message || 'AI request failed' });
  }
};

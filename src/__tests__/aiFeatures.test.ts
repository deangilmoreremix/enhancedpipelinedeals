import { describe, it, expect, jest, beforeEach } from '@jest/globals';

jest.mock('../lib/core/supabaseClient', () => ({ isSupabaseConfigured: true, supabase: {} }));
jest.mock('../config/demoMode', () => ({ isDemoMode: () => false }));
const callAI: any = jest.fn();
jest.mock('../services/aiClient', () => ({ callAI: (...a: any[]) => callAI(...a), AIGatewayError: class extends Error {} }));

import * as ai from '../services/aiFeatures';

const UUID = '3f2b1c4e-5a6d-4e7f-8a9b-0c1d2e3f4a5b';
const ok = (data: any, extra: any = {}) => Promise.resolve({ ok: true, data, text: 'x', tool_calls: [], citations: [], ...extra });

beforeEach(() => callAI.mockReset());

describe('aiFeatures: every feature calls its gateway task', () => {
  const cases: Array<[string, () => Promise<unknown>, string]> = [
    ['analyzeContact', () => ai.analyzeContact({ contactId: UUID }), 'contact_analyze'],
    ['scoreLead', () => ai.scoreLead({ contactId: UUID }, 'PQL'), 'lead_score'],
    ['contactAutomation', () => ai.contactAutomation({ contactId: UUID }), 'contact_automation'],
    ['enrichRecord', () => ai.enrichRecord({ contactId: UUID }), 'enrichment'],
    ['discoverSocialChannels', () => ai.discoverSocialChannels('Stripe', 'stripe.com'), 'social_discovery'],
    ['composeEmail', () => ai.composeEmail({ contactId: UUID }, { goal: 'book a demo' }), 'email_compose'],
    ['transformEmail', () => ai.transformEmail('hi', 'shorten'), 'transform_email'],
    ['caseStudy', () => ai.caseStudy({ dealId: UUID }), 'case_study'],
    ['callToAction', () => ai.callToAction({ dealId: UUID }), 'cta'],
    ['analyzeEmailSentiment', () => ai.analyzeEmailSentiment('great'), 'email_sentiment'],
    ['summarizeEmail', () => ai.summarizeEmail('s', 'a@b.c', 'body'), 'email_summary'],
    ['assessDealRisk', () => ai.assessDealRisk({ dealId: UUID }), 'deal_risk'],
    ['suggestGoals', () => ai.suggestGoals({ dealId: UUID }), 'deal_goals'],
    ['predictDeal', () => ai.predictDeal({ dealId: UUID }, '3months'), 'deal_predict'],
    ['planDealStrategy', () => ai.planDealStrategy({ dealId: UUID }, { stage: 'proposal' }), 'deal_strategy'],
    ['generateCallScript', () => ai.generateCallScript({ dealId: UUID }, { purpose: 'discovery' }), 'call_script'],
    ['dealAutomation', () => ai.dealAutomation({ dealId: UUID }), 'deal_automation'],
    ['salesCoach', () => ai.salesCoach({ dealId: UUID }), 'sales_coach'],
    ['buildPlaybooks', () => ai.buildPlaybooks({ dealId: UUID }), 'playbooks'],
    ['writeVideoScript', () => ai.writeVideoScript({ dealId: UUID }), 'video_script'],
    ['assessDealHealth', () => ai.assessDealHealth({ dealId: UUID }), 'deal_health'],
    ['prepareMeeting', () => ai.prepareMeeting({ dealId: UUID }, { title: 'Demo' }), 'meeting_prep'],
    ['analyzeView', () => ai.analyzeView({ totalDeals: 3 }), 'view_insights'],
    ['findBuyingSignals', () => ai.findBuyingSignals({ record: { name: 'A' } }), 'buying_signals'],
    ['checkDuplicate', () => ai.checkDuplicate({ name: 'A' }, { name: 'B' }), 'duplicate_check'],
    ['summarizeThread', () => ai.summarizeThread([{ from: 'a@b.c', body: 'hi' }]), 'thread_summary'],
    ['agentChat', () => ai.agentChat([{ role: 'user', content: 'hi' }], { personality: 'warm' }, { dealId: UUID }), 'agent_chat'],
  ];

  it.each(cases)('%s -> %s', async (_n, call, task) => {
    callAI.mockImplementation(() => ok({ any: 'thing' }));
    await call();
    expect(callAI).toHaveBeenCalledTimes(1);
    expect(callAI.mock.calls[0][0]).toBe(task);
  });

  it('plain-result features (chat, research, enrichment) use their tasks', async () => {
    callAI.mockImplementation(() => ok(null, { text: 'hello' }));
    await ai.chat([{ role: 'user', content: 'hi' }]);
    await ai.webResearch('q');
    await ai.enrichContactPublic({ contactId: UUID });
    await ai.enrichCompanyPublic({ contactId: UUID });
    expect(callAI.mock.calls.map((c: any[]) => c[0])).toEqual(['chat', 'web_research', 'contact_public_enrichment', 'company_public_enrichment']);
  });

  it('every task in AI_FEATURE_TASKS is covered by a feature function', () => {
    const covered = new Set([...cases.map((c) => c[2]), 'chat', 'web_research', 'contact_public_enrichment', 'company_public_enrichment', 'deal_analyze', 'deal_assistant', 'workspace_chat']);
    // deal_analyze / deal_assistant live in dealAssistantService, workspace_chat in workspaceChatService
    expect(ai.AI_FEATURE_TASKS.filter((t) => !covered.has(t))).toEqual([]);
  });

  it('sends record ids only for saved (uuid) records and a snapshot as context otherwise', async () => {
    callAI.mockImplementation(() => ok({}));
    await ai.predictDeal({ dealId: UUID, record: { title: 'x' } });
    await ai.predictDeal({ dealId: 'demo-1', record: { title: 'x' } });
    expect(callAI.mock.calls[0][1]).toMatchObject({ dealId: UUID, context: { record: { title: 'x' } } });
    expect(callAI.mock.calls[1][1].dealId).toBeUndefined();
  });

  it('throws a readable error when a structured task returns no data', async () => {
    callAI.mockImplementation(() => ok(null));
    await expect(ai.predictDeal({ dealId: UUID })).rejects.toThrow(/no result for deal predict/);
  });
});

describe('runWithTools', () => {
  const tool = { type: 'function' as const, name: 'get_deal_value', description: 'd', parameters: { type: 'object', properties: {}, required: [] } };

  it('executes requested functions and continues with previousResponseId until the model answers', async () => {
    callAI
      .mockImplementationOnce(() => ok(null, { id: 'r1', tool_calls: [{ call_id: 'c1', name: 'get_deal_value', arguments: {} }] }))
      .mockImplementationOnce(() => ok(null, { id: 'r2', text: 'The deal is worth $5,000.', tool_calls: [] }));
    const handler = jest.fn(async () => ({ value: 5000 }));
    const res = await ai.runWithTools('How much is it worth?', [tool], { get_deal_value: handler });
    expect(handler).toHaveBeenCalledTimes(1);
    expect(res.text).toMatch(/5,000/);
    expect(callAI.mock.calls[1][1]).toMatchObject({
      previousResponseId: 'r1',
      input: [{ type: 'function_call_output', call_id: 'c1', output: JSON.stringify({ value: 5000 }) }],
    });
  });

  it('reports tool errors back to the model instead of throwing', async () => {
    callAI
      .mockImplementationOnce(() => ok(null, { id: 'r1', tool_calls: [{ call_id: 'c1', name: 'missing', arguments: {} }] }))
      .mockImplementationOnce(() => ok(null, { id: 'r2', text: 'sorry', tool_calls: [] }));
    await ai.runWithTools('x', [tool], {});
    expect(JSON.parse(callAI.mock.calls[1][1].input[0].output).error).toMatch(/Unknown tool/);
  });

  it('stops after maxTurns', async () => {
    callAI.mockImplementation(() => ok(null, { id: 'r', tool_calls: [{ call_id: 'c', name: 'get_deal_value', arguments: {} }] }));
    await ai.runWithTools('x', [tool], { get_deal_value: () => 1 }, { maxTurns: 2 });
    expect(callAI).toHaveBeenCalledTimes(3); // initial + 2 continuations
  });
});

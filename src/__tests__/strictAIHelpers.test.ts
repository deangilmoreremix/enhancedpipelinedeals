const analyzeContact = jest.fn();
const analyzeDealData = jest.fn();
const checkDuplicate = jest.fn();
jest.mock('../services/aiFeatures', () => ({
  analyzeContact: (...a: unknown[]) => analyzeContact(...a),
  analyzeDealData: (...a: unknown[]) => analyzeDealData(...a),
  checkDuplicate: (...a: unknown[]) => checkDuplicate(...a),
  composeEmail: jest.fn(),
}));
jest.mock('../services/aiGatewayService', () => ({ getAIGatewayService: () => ({}) }));

import { EnhancedOpenAIService } from '../services/enhancedOpenAIService';
import { contactDuplicateService } from '../services/contactDuplicateService';
import { getAIFunctionOrchestrator } from '../services/aiFunctionOrchestrator';
import { getEnhancedIntelligentAI } from '../services/enhancedIntelligentAIService';

const deal: any = { id: 'd1', title: 'Renewal', stage: 'proposal', value: 5000 };
const contact: any = { id: 'c1', name: 'Sarah', email: 's@x.com' };
const analysis = { insights: ['Champion engaged'], risks: ['No budget owner'], recommendations: ['Get a quote approved'], suggestedNextSteps: ['Call Friday', 'Send ROI one-pager'], probability: 62, confidence: 70, notes: 'Proposal out; waiting on finance.' };

describe('helpers use strict tasks and never invent output', () => {
  beforeEach(() => jest.clearAllMocks());

  it('deal summary / next actions / insights come from one deal_analyze shape', async () => {
    analyzeDealData.mockResolvedValue(analysis);
    const s = new EnhancedOpenAIService();
    expect(await s.generateDealSummary(deal)).toBe('Proposal out; waiting on finance.');
    expect(await s.suggestNextActions(deal)).toEqual(['Call Friday', 'Send ROI one-pager']);
    expect(await s.getInsights(deal)).toEqual(['Champion engaged', 'Risk: No budget owner']);
    expect(analyzeDealData).toHaveBeenCalledTimes(3);
    expect(analyzeDealData.mock.calls[0][0]).toEqual({ dealId: 'd1', record: deal });
  });

  it('contact insights use contact_analyze', async () => {
    analyzeContact.mockResolvedValue({ summary: 'Warm lead', score: 70, next_action: 'Book demo', risks: ['Competing vendor'] });
    expect(await new EnhancedOpenAIService().getInsights(contact)).toEqual(['Warm lead', 'Next action: Book demo', 'Risk: Competing vendor']);
  });

  it('failures reject (no canned summary, no heuristic score)', async () => {
    analyzeDealData.mockRejectedValue(new Error('gateway down'));
    analyzeContact.mockRejectedValue(new Error('gateway down'));
    const ai = getEnhancedIntelligentAI();
    await expect(ai.generateDealSummary(deal)).rejects.toThrow('gateway down');
    await expect(ai.suggestNextActions(deal)).rejects.toThrow('gateway down');
    await expect(ai.analyzeContact(contact)).rejects.toThrow('gateway down');
  });

  it('duplicate check maps duplicate_check to the aiInsights shape and rejects on failure', async () => {
    checkDuplicate.mockResolvedValue({ analysis: 'Same email and name', confidence: 0.93, recommended_action: 'merge' });
    const svc: any = contactDuplicateService;
    const a: any = { name: 'Dana', email: 'd@x.com' };
    expect(await svc.getAIAnalysis(a, a)).toEqual({ analysis: 'Same email and name', confidence: 0.93, recommendedAction: 'merge' });
    checkDuplicate.mockRejectedValue(new Error('down'));
    await expect(svc.getAIAnalysis(a, a)).rejects.toThrow('down');
  });

  it('comprehensive_deal_analysis makes one deal_analyze call and reports the model\'s own probability/confidence', async () => {
    analyzeDealData.mockResolvedValue(analysis);
    const r: any = await getAIFunctionOrchestrator().executeFunction('comprehensive_deal_analysis', { dealId: 'd1', dealData: deal }, { userId: 'u', componentId: 't', entityType: 'deal', entityId: 'd1', timestamp: Date.now() } as any);
    expect(r.success).toBe(true);
    expect(analyzeDealData).toHaveBeenCalledTimes(1);
    expect(r.data).toMatchObject({ summary: 'Proposal out; waiting on finance.', probability: 62, insights: ['Champion engaged'], risks: ['No budget owner'], recommendations: ['Get a quote approved'] });
    expect(r.metadata.confidence).toBeCloseTo(0.7);
  });

  it('comprehensive_deal_analysis reports failure instead of a default 50% probability', async () => {
    analyzeDealData.mockRejectedValue(new Error('gateway down'));
    const r: any = await getAIFunctionOrchestrator().executeFunction('comprehensive_deal_analysis', { dealId: 'd2', dealData: { ...deal, id: 'd2' } }, { userId: 'u', componentId: 't', entityType: 'deal', entityId: 'd1', timestamp: Date.now() } as any);
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/gateway down/);
  });
});

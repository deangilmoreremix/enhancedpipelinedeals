/**
 * OpenAI-backed contact/deal helpers. Every method calls a strict gateway task (structured output, enforced schema)
 * through src/services/aiFeatures.ts. There are no canned fallbacks: when the AI call fails the error propagates so the
 * UI can show it instead of presenting invented output as an analysis.
 */

import { Contact } from '../types/contact';
import { AIContactAnalysis } from '../types/contact';
import { getAIGatewayService } from './aiGatewayService';
import * as aiFeatures from './aiFeatures';

interface OpenAIService {
  analyzeContact: (contact: Contact, modelId?: string) => Promise<AIContactAnalysis>;
  generateEmail: (contact: Contact, context?: string, modelId?: string) => Promise<string>;
  getInsights: (record: any, modelId?: string) => Promise<string[]>;
  generateDealSummary: (dealData: any, modelId?: string) => Promise<string>;
  suggestNextActions: (dealData: any, modelId?: string) => Promise<string[]>;
  isAvailable: () => Promise<boolean>;
}

/** A deal record (as opposed to a contact) has a stage / value and no email address of its own. */
const looksLikeDeal = (r: any): boolean => !!r && (r.stage !== undefined || r.value !== undefined) && r.email === undefined;

class EnhancedOpenAIService implements OpenAIService {
  private gateway = getAIGatewayService();

  async isAvailable(): Promise<boolean> {
    try {
      const health = await this.gateway.healthCheck();
      return health.status === 'healthy' || health.status === 'degraded';
    } catch {
      return false;
    }
  }

  /** `contact_analyze`: score, summary, next action and risks. */
  async analyzeContact(contact: Contact, _modelId?: string): Promise<AIContactAnalysis> {
    const d = await aiFeatures.analyzeContact({ contactId: contact.id, record: contact });
    return {
      score: Math.min(100, Math.max(0, Math.round(d.score))),
      insights: d.summary ? [d.summary] : [],
      recommendations: d.next_action ? [d.next_action] : [],
      riskFactors: d.risks ?? [],
      reasoningPath: d.summary,
    };
  }

  /** `email_compose`: returns "Subject: ...\n\nbody". */
  async generateEmail(contact: Contact, context?: string, _modelId?: string): Promise<string> {
    const email = await aiFeatures.composeEmail(
      { contactId: contact.id, record: contact },
      { goal: context || 'General follow-up', tone: 'professional' },
    );
    return email.subject ? `Subject: ${email.subject}\n\n${email.body}` : email.body;
  }

  /** Insights for a deal (`deal_analyze`) or a contact (`contact_analyze`). */
  async getInsights(record: any, _modelId?: string): Promise<string[]> {
    if (looksLikeDeal(record)) {
      const d = await aiFeatures.analyzeDealData({ dealId: record.id, record });
      return [...d.insights, ...d.risks.map((r) => `Risk: ${r}`)];
    }
    const d = await aiFeatures.analyzeContact({ contactId: record?.id, record });
    return [d.summary, d.next_action ? `Next action: ${d.next_action}` : '', ...(d.risks ?? []).map((r) => `Risk: ${r}`)].filter(Boolean);
  }

  /** `deal_analyze` notes: a short written summary of where the deal stands. */
  async generateDealSummary(dealData: any, _modelId?: string): Promise<string> {
    const d = await aiFeatures.analyzeDealData({ dealId: dealData?.id, record: dealData }, 'Summarize this deal in 3-5 sentences: where it stands, key stakeholders, open risks.');
    return d.notes;
  }

  /** `deal_analyze` suggestedNextSteps, most important first. */
  async suggestNextActions(dealData: any, _modelId?: string): Promise<string[]> {
    const d = await aiFeatures.analyzeDealData({ dealId: dealData?.id, record: dealData }, 'What are the next best actions for this deal? Concrete and time-bound, most important first.');
    return d.suggestedNextSteps;
  }
}

export const useEnhancedOpenAI = (): OpenAIService => {
  return new EnhancedOpenAIService();
};

export { EnhancedOpenAIService };
export type { OpenAIService };

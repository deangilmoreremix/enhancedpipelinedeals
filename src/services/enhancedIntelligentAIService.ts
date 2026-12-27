/**
 * Thin facade over the OpenAI-backed helpers (src/services/enhancedOpenAIService.ts), which call strict gateway tasks.
 *
 * The model is chosen server-side from the task's tier, so there is no per-call model routing here, no retry on a
 * "fallback model" and no locally generated stand-in output: a failed AI call rejects and the caller shows the error.
 */

import { useEnhancedOpenAI } from './enhancedOpenAIService';

class EnhancedIntelligentAIService {
  private openai = useEnhancedOpenAI();

  /** Score, summary, next action and risks for a contact (`contact_analyze`). */
  analyzeContact(contact: any) {
    return this.openai.analyzeContact(contact);
  }

  /** Personalized email as "Subject: ...\n\nbody" (`email_compose`). */
  generateEmail(contact: any, context?: string) {
    return this.openai.generateEmail(contact, context);
  }

  /** Short written summary of a deal (`deal_analyze`). */
  generateDealSummary(dealData: any) {
    return this.openai.generateDealSummary(dealData);
  }

  /** Concrete next actions for a deal, most important first (`deal_analyze`). */
  suggestNextActions(dealData: any) {
    return this.openai.suggestNextActions(dealData);
  }

  /** Insights for a deal (`deal_analyze`) or a contact (`contact_analyze`). */
  getInsights(record: any) {
    return this.openai.getInsights(record);
  }
}

let enhancedIntelligentAI: EnhancedIntelligentAIService | null = null;

export const getEnhancedIntelligentAI = (): EnhancedIntelligentAIService => {
  if (!enhancedIntelligentAI) enhancedIntelligentAI = new EnhancedIntelligentAIService();
  return enhancedIntelligentAI;
};

export { EnhancedIntelligentAIService };

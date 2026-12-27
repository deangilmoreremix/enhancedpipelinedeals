import { useState } from 'react';
import { Contact } from '../types/contact';
import { AIContactAnalysis } from '../types/contact';
import { getEnhancedIntelligentAI } from '../services/enhancedIntelligentAIService';

interface SmartAIHook {
  smartScoreContact: (contactId: string, contact: Contact, priority: 'low' | 'medium' | 'high') => Promise<AIContactAnalysis>;
  isAnalyzing: boolean;
  isEnhanced: boolean;
}

export const useSmartAI = (): SmartAIHook => {
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const intelligentAI = getEnhancedIntelligentAI();

  const smartScoreContact = async (
    contactId: string, 
    contact: Contact, 
    priority: 'low' | 'medium' | 'high' = 'medium'
  ): Promise<AIContactAnalysis> => {
    setIsAnalyzing(true);
    
    try {
      // Strict `contact_analyze` through the facade. A failure rejects so callers (e.g. "AI Score All") count it as failed
      // instead of saving an invented score.
      const analysis = await intelligentAI.analyzeContact(contact);

      return {
        score: analysis.score,
        insights: analysis.insights || [],
        recommendations: analysis.recommendations || [],
        riskFactors: analysis.riskFactors || []
      };
    } finally {
      setIsAnalyzing(false);
    }
  };

  return {
    smartScoreContact,
    isAnalyzing,
    isEnhanced: true
  };
};
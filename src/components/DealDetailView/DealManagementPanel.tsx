import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Deal } from '../../types';
import { isFeatureEnabled } from '../../services/featureFlagService';
import { DealHealthService } from '../../services/dealHealthService';
import { DealProbabilityService } from '../../services/dealProbabilityService';
import DealHealthIndicator from '../deals/DealHealthIndicator';
import WinProbabilityCalculator from '../deals/WinProbabilityCalculator';
import DealTimeline from '../deals/DealTimeline';
import DealTemplates from '../deals/DealTemplates';
import { pushToast } from '../../store/dealRecordStore';
import * as aiFeatures from '../../services/aiFeatures';
import { aiErrorMessage, dealSnapshot } from '../../services/dealAssistantService';
import type { HealthFactor, ProbabilityFactor } from '../../types';

interface DealManagementPanelProps {
  deal: Deal;
  onUpdate: (id: string, updates: Partial<Deal>) => Promise<Deal>;
  linkedContactId?: string;
}

const DealManagementPanel: React.FC<DealManagementPanelProps> = ({
  deal,
  onUpdate,
  linkedContactId
}) => {
  const navigate = useNavigate();
  const [featuresEnabled, setFeaturesEnabled] = useState({
    deal_health: false,
    win_probability: false,
    deal_templates: false,
    deal_timeline: false
  });

  useEffect(() => {
    let alive = true;
    void Promise.all([
      isFeatureEnabled('deal_health_indicators'),
      isFeatureEnabled('win_probability_calculator'),
      isFeatureEnabled('deal_templates_phase3'),
      isFeatureEnabled('deal_timeline')
    ]).then(([dealHealth, winProbability, dealTemplates, dealTimeline]) => {
      if (alive) setFeaturesEnabled({ deal_health: dealHealth, win_probability: winProbability, deal_templates: dealTemplates, deal_timeline: dealTimeline });
    });
    return () => { alive = false; };
  }, []);

  // Scores are computed from the deal itself (stage, age, value, close date); a refresh recomputes and stores them.
  const healthFactors = deal.healthFactors?.length ? deal.healthFactors : DealHealthService.analyzeHealthFactors(deal);
  const healthScore = deal.healthScore ?? DealHealthService.calculateHealthScore(deal);
  const probabilityFactors = deal.probabilityFactors?.length ? deal.probabilityFactors : DealProbabilityService.analyzeProbabilityFactors(deal);
  const winProbability = deal.winProbability ?? DealProbabilityService.calculateWinProbability(deal);

  // Refresh asks the Responses-backed deal_health task; if that is unavailable the rule-based score is stored instead.
  const handleHealthRefresh = async () => {
    try {
      let updates: Partial<Deal>;
      let source = 'AI';
      try {
        const h = await aiFeatures.assessDealHealth({ dealId: deal.id, record: dealSnapshot(deal) });
        const scoreOf = { positive: 80, neutral: 50, negative: 20 } as const;
        updates = {
          healthScore: Math.round(h.health_score),
          healthFactors: h.factors.map((f, i): HealthFactor => ({
            id: `ai-${i}`,
            name: f.factor,
            category: 'progress',
            score: scoreOf[f.impact] ?? 50,
            weight: 1,
            description: f.detail,
            isPositive: f.impact !== 'negative',
            timestamp: new Date(),
          })),
        };
      } catch (aiError) {
        source = 'rules';
        pushToast('error', `AI health check unavailable (${aiErrorMessage(aiError)}); using rule-based score`);
        updates = {
          healthScore: DealHealthService.calculateHealthScore(deal),
          healthFactors: DealHealthService.analyzeHealthFactors(deal),
        };
      }
      await onUpdate(deal.id, updates);
      pushToast('success', source === 'AI' ? 'Deal health updated by AI' : 'Deal health recalculated');
    } catch (error) {
      pushToast('error', error instanceof Error ? `Could not refresh deal health: ${error.message}` : 'Could not refresh deal health');
    }
  };

  // Refresh asks the Responses-backed deal_predict task; if that is unavailable the rule-based score is stored instead.
  const handleProbabilityRefresh = async () => {
    try {
      let updates: Partial<Deal>;
      let source = 'AI';
      try {
        const p = await aiFeatures.predictDeal({ dealId: deal.id, record: dealSnapshot(deal) });
        const impactOf = { positive: 40, negative: -40, neutral: 0 } as const;
        const factors: ProbabilityFactor[] = p.factors.map((f, i) => ({
          id: `ai-${i}`,
          name: f.factor,
          category: 'internal',
          impact: impactOf[f.impact] ?? 0,
          confidence: Math.round(p.confidence),
          description: f.evidence,
          data: { source: 'deal_predict' },
          timestamp: new Date(),
        }));
        updates = { winProbability: Math.round(p.win_probability), probabilityFactors: factors };
      } catch (aiError) {
        source = 'rules';
        pushToast('error', `AI prediction unavailable (${aiErrorMessage(aiError)}); using rule-based score`);
        updates = {
          winProbability: DealProbabilityService.calculateWinProbability(deal),
          probabilityFactors: DealProbabilityService.analyzeProbabilityFactors(deal),
        };
      }
      await onUpdate(deal.id, updates);
      pushToast('success', source === 'AI' ? 'Win probability updated by AI' : 'Win probability recalculated');
    } catch (error) {
      pushToast('error', error instanceof Error ? `Could not refresh win probability: ${error.message}` : 'Could not refresh win probability');
    }
  };

  const handleTemplateApplied = (newDeal: Deal) => {
    pushToast('success', `Created "${newDeal.title ?? newDeal.company}" from the template`);
    navigate(`/deals/${newDeal.id}`);
  };

  if (!Object.values(featuresEnabled).some(enabled => enabled)) {
    return (
      <div className="p-8 text-center text-gray-500">
        <p>No management tools are enabled for this workspace.</p>
        <p className="text-sm mt-2">An administrator can turn them on with the deal_health_indicators, win_probability_calculator, deal_templates_phase3 and deal_timeline feature flags.</p>
      </div>
    );
  }

  return (
    <div className="space-y-6 p-6">
      {/* Deal Health Indicators */}
      {featuresEnabled.deal_health && (
        <DealHealthIndicator
          healthScore={healthScore}
          healthFactors={healthFactors}
          onRefresh={handleHealthRefresh}
        />
      )}

      {/* Win Probability Calculator */}
      {featuresEnabled.win_probability && (
        <WinProbabilityCalculator
          winProbability={winProbability}
          probabilityFactors={probabilityFactors}
          onRefresh={handleProbabilityRefresh}
        />
      )}

      {/* Deal Timeline */}
      {featuresEnabled.deal_timeline && (
        <DealTimeline
          dealId={deal.id}
          showFilters={true}
        />
      )}

      {/* Deal Templates */}
      {featuresEnabled.deal_templates && (
        <DealTemplates
          onTemplateApplied={handleTemplateApplied}
          contactId={linkedContactId}
          currentDeal={deal}
        />
      )}

    </div>
  );
};

export default DealManagementPanel;
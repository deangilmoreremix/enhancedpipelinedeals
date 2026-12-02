import React, { useState, useEffect } from 'react';
import { Contact } from '../../types/contact';
import { callAI } from '../../services/aiClient';
import { ContactAIToolkit } from './ContactAIToolkit';
import {
  Brain,
  Sparkles,
  Zap,
  Target,
  Calendar,
  Clock,
  AlertCircle,
  CheckCircle,
  TrendingUp,
  BarChart3,
  Mail,
  PhoneCall,
  MessageSquare,
  RefreshCw,
  ThumbsUp,
  ThumbsDown,
  HelpCircle,
  Bell,
  DollarSign
} from 'lucide-react';

interface AIInsightsPanelProps {
  contact: Contact;
}

interface Insight {
  id: string;
  type: 'action' | 'prediction' | 'observation' | 'risk' | 'opportunity' | 'status';
  title: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
  iconBg: string;
  priority: 'high' | 'medium' | 'low';
  createdAt: Date;
  accuracy?: number; // percentage
  confidence?: number; // percentage
  feedback?: 'positive' | 'negative';
  source?: string; // AI model that generated this
}

const RULES_SOURCE = 'Rules engine';

export const AIInsightsPanel: React.FC<AIInsightsPanelProps> = ({ contact }) => {
  const [insights, setInsights] = useState<Insight[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [activeCategory, setActiveCategory] = useState<'all' | 'action' | 'opportunity' | 'risk'>('all');
  const [aiProvider, setAiProvider] = useState<string>(RULES_SOURCE);
  const [aiError, setAiError] = useState<string | null>(null);

  useEffect(() => {
    // Generate insights based on contact data
    const generateInsights = async () => {
      setIsLoading(true);

      const generatedInsights: Insight[] = [];

      // Add insights based on contact data
      if (contact.interestLevel === 'hot') {
        generatedInsights.push({
          id: '1',
          type: 'opportunity',
          title: 'High Interest Level',
          description: 'Contact shows strong buying signals. Immediate follow-up recommended.',
          icon: Zap,
          iconBg: 'bg-yellow-500',
          priority: 'high',
          createdAt: new Date(),
          confidence: 92,
          source: RULES_SOURCE
        });
      }

      if (contact.status === 'lead') {
        generatedInsights.push({
          id: '2',
          type: 'action',
          title: 'Qualification Call Needed',
          description: 'Schedule a qualification call to move this lead into the prospect stage.',
          icon: PhoneCall,
          iconBg: 'bg-blue-500',
          priority: 'high',
          createdAt: new Date(),
          confidence: 85,
          source: RULES_SOURCE
        });
      }

      if (contact.status === 'prospect') {
        generatedInsights.push({
          id: '3',
          type: 'action',
          title: 'Proposal Opportunity',
          description: 'Contact is ready for a formal proposal based on engagement patterns.',
          icon: Mail,
          iconBg: 'bg-green-500',
          priority: 'medium',
          createdAt: new Date(),
          confidence: 78,
          source: RULES_SOURCE
        });
      }

      if (!contact.phone) {
        generatedInsights.push({
          id: '4',
          type: 'risk',
          title: 'Missing Phone Information',
          description: 'Phone number is missing. This may limit communication options.',
          icon: AlertCircle,
          iconBg: 'bg-red-500',
          priority: 'medium',
          createdAt: new Date(),
          confidence: 95,
          source: RULES_SOURCE
        });
      }

      if (contact.aiScore && contact.aiScore > 80) {
        generatedInsights.push({
          id: '5',
          type: 'prediction',
          title: 'High Conversion Potential',
          description: `${contact.aiScore}% likelihood of conversion. Focus resources on moving this contact through the pipeline.`,
          icon: TrendingUp,
          iconBg: 'bg-purple-500',
          priority: 'high',
          createdAt: new Date(),
          accuracy: contact.aiScore,
          source: RULES_SOURCE
        });
      }

      if (contact.sources.includes('Referral')) {
        generatedInsights.push({
          id: '6',
          type: 'opportunity',
          title: 'Referral-Based Lead',
          description: 'Referral leads have 30% higher close rates. Leverage the referral source in communications.',
          icon: Target,
          iconBg: 'bg-indigo-500',
          priority: 'medium',
          createdAt: new Date(),
          confidence: 88,
          source: RULES_SOURCE
        });
      }

      if (contact.industry) {
        generatedInsights.push({
          id: '7',
          type: 'observation',
          title: `${contact.industry} Industry Insights`,
          description: `Companies in the ${contact.industry} industry are currently facing challenges with digital transformation and cost reduction.`,
          icon: BarChart3,
          iconBg: 'bg-blue-600',
          priority: 'low',
          createdAt: new Date(),
          confidence: 82,
          source: RULES_SOURCE
        });
      }

      if (contact.lastConnected && contact.lastConnected.includes('week') || contact.lastConnected?.includes('month')) {
        generatedInsights.push({
          id: '8',
          type: 'risk',
          title: 'Contact Cooling Off',
          description: 'No recent contact. Reach out soon to maintain engagement.',
          icon: Clock,
          iconBg: 'bg-orange-500',
          priority: 'high',
          createdAt: new Date(),
          confidence: 89,
          source: RULES_SOURCE
        });
      }

      if (contact.title.toLowerCase().includes('cto') ||
          contact.title.toLowerCase().includes('chief') ||
          contact.title.toLowerCase().includes('director') ||
          contact.title.toLowerCase().includes('vp')) {
        generatedInsights.push({
          id: '9',
          type: 'opportunity',
          title: 'Senior Decision Maker',
          description: 'Contact has senior decision-making authority. Tailor communications to highlight ROI and strategic advantages.',
          icon: DollarSign,
          iconBg: 'bg-green-600',
          priority: 'high',
          createdAt: new Date(),
          confidence: 93,
          source: RULES_SOURCE
        });
      }

      setInsights(generatedInsights);
      setIsLoading(false);
    };

    generateInsights();
  }, [contact]);

  /** Asks the server AI gateway (OpenAI Responses API, task `contact_analyze`) for a fresh analysis of this contact. */
  const handleRefreshInsights = async () => {
    setIsRefreshing(true);
    setAiError(null);
    try {
      const result = await callAI<{ summary: string; score: number; next_action: string; risks: string[] }>('contact_analyze', {
        contactId: contact.id,
        instructions: 'Analyze this contact for the sales rep. Base the answer only on the provided contact record.',
        input: `Contact: ${[contact.firstName, contact.lastName].filter(Boolean).join(' ') || contact.name || contact.email || contact.id}`,
      });
      const d = result.data;
      if (!d) throw new Error('The AI returned no analysis');
      const aiInsight: Insight = {
        id: 'ai',
        type: 'action',
        title: 'AI recommended next action',
        description: `${d.next_action}. ${d.summary}${d.risks?.length ? ` Risks: ${d.risks.join('; ')}.` : ''}`,
        icon: Brain,
        iconBg: 'bg-purple-600',
        priority: d.score >= 70 ? 'high' : 'medium',
        createdAt: new Date(),
        confidence: Math.round(d.score),
        source: result.model,
      };
      setAiProvider(result.model);
      setInsights(prev => [aiInsight, ...prev.filter(i => i.id !== 'ai')]);
    } catch (e) {
      setAiError(e instanceof Error ? e.message : 'AI analysis failed');
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleFeedback = (id: string, feedback: 'positive' | 'negative') => {
    setInsights(prevInsights =>
      prevInsights.map(insight =>
        insight.id === id ? { ...insight, feedback } : insight
      )
    );
  };

  const filteredInsights = activeCategory === 'all'
    ? insights
    : insights.filter(insight => insight.type === activeCategory);

  const highPriorityInsights = filteredInsights.filter(i => i.priority === 'high');
  const mediumPriorityInsights = filteredInsights.filter(i => i.priority === 'medium');
  const lowPriorityInsights = filteredInsights.filter(i => i.priority === 'low');

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between mb-2">
        <h3 className="text-lg font-semibold text-gray-900 dark:text-white flex items-center">
          <Brain className="w-5 h-5 mr-2 text-purple-600 dark:text-purple-400" />
          AI Insights & Recommendations
        </h3>
        <button
          onClick={handleRefreshInsights}
          disabled={isRefreshing}
          className="flex items-center space-x-1 text-sm text-purple-600 dark:text-purple-400 font-medium hover:text-purple-800 dark:hover:text-purple-300 disabled:opacity-50"
        >
          <RefreshCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin' : ''}`} />
          <span>{isRefreshing ? 'Refreshing...' : 'Refresh'}</span>
        </button>
      </div>

      {/* AI Source Information */}
      <div className="bg-gradient-to-r from-purple-50 to-blue-50 dark:from-purple-900/20 dark:to-blue-900/20 rounded-lg p-3 border border-purple-200 dark:border-purple-700 flex items-center justify-between">
        <div className="flex items-center">
          <Sparkles className="w-4 h-4 text-purple-600 dark:text-purple-400 mr-2" />
          <span className="text-sm text-purple-900 dark:text-purple-100 font-medium">{aiProvider === RULES_SOURCE ? 'Insights from your CRM data. Refresh for an AI analysis.' : `AI analysis by ${aiProvider}`}</span>
          {aiError && <span className="ml-3 text-xs text-red-600 dark:text-red-400" role="alert">{aiError}</span>}
        </div>
        {contact.aiScore && (
          <div className="flex items-center bg-white dark:bg-gray-800 px-2 py-1 rounded-lg">
            <span className="text-xs font-medium mr-1 text-gray-700 dark:text-gray-300">Contact Score:</span>
            <span className={`text-xs font-bold ${
              contact.aiScore >= 80 ? 'text-green-600 dark:text-green-400' :
              contact.aiScore >= 60 ? 'text-blue-600 dark:text-blue-400' :
              contact.aiScore >= 40 ? 'text-yellow-600 dark:text-yellow-400' :
              'text-red-600 dark:text-red-400'
            }`}>
              {contact.aiScore}%
            </span>
          </div>
        )}
      </div>

      {/* Category Tabs */}
      <div className="flex space-x-2 border-b border-gray-200 dark:border-gray-700">
        {[
          { id: 'all', label: 'All Insights', count: insights.length },
          { id: 'action', label: 'Action Items', count: insights.filter(i => i.type === 'action').length },
          { id: 'opportunity', label: 'Opportunities', count: insights.filter(i => i.type === 'opportunity').length },
          { id: 'risk', label: 'Risks', count: insights.filter(i => i.type === 'risk').length }
        ].map((category) => (
          <button
            key={category.id}
            onClick={() => setActiveCategory(category.id as any)}
            className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${
              activeCategory === category.id
                ? 'border-purple-600 dark:border-purple-400 text-purple-600 dark:text-purple-400'
                : 'border-transparent text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-200 hover:border-gray-300 dark:hover:border-gray-600'
            }`}
          >
            {category.label} ({category.count})
          </button>
        ))}
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center py-20">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-purple-600"></div>
        </div>
      ) : filteredInsights.length === 0 ? (
        <div className="text-center py-12 bg-gray-50 dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700">
          <Brain className="w-12 h-12 text-gray-400 dark:text-gray-500 mx-auto mb-3" />
          <h4 className="text-lg font-medium text-gray-700 dark:text-gray-300 mb-2">No insights available</h4>
          <p className="text-sm text-gray-500 dark:text-gray-400 mb-4">
            AI hasn't generated any {activeCategory !== 'all' ? activeCategory : ''} insights for this contact yet.
          </p>
          <button
            onClick={handleRefreshInsights}
            className="px-4 py-2 bg-purple-600 text-white rounded-lg hover:bg-purple-700 transition-colors text-sm font-medium"
          >
            Generate Insights
          </button>
        </div>
      ) : (
        <div className="space-y-6">
          {/* High Priority Insights */}
          {highPriorityInsights.length > 0 && (
            <div>
              <h4 className="text-sm font-medium text-red-700 dark:text-red-400 uppercase tracking-wide mb-3 flex items-center">
                <AlertCircle className="w-4 h-4 mr-1" /> High Priority
              </h4>
              <div className="space-y-3">
                {highPriorityInsights.map((insight) => (
                  <InsightCard
                    key={insight.id}
                    insight={insight}
                    onFeedback={handleFeedback}
                  />
                ))}
              </div>
            </div>
          )}

          {/* Medium Priority Insights */}
          {mediumPriorityInsights.length > 0 && (
            <div>
              <h4 className="text-sm font-medium text-yellow-700 dark:text-yellow-400 uppercase tracking-wide mb-3 flex items-center">
                <Bell className="w-4 h-4 mr-1" /> Medium Priority
              </h4>
              <div className="space-y-3">
                {mediumPriorityInsights.map((insight) => (
                  <InsightCard
                    key={insight.id}
                    insight={insight}
                    onFeedback={handleFeedback}
                  />
                ))}
              </div>
            </div>
          )}

          {/* Low Priority Insights */}
          {lowPriorityInsights.length > 0 && (
            <div>
              <h4 className="text-sm font-medium text-green-700 dark:text-green-400 uppercase tracking-wide mb-3 flex items-center">
                <HelpCircle className="w-4 h-4 mr-1" /> Good to Know
              </h4>
              <div className="space-y-3">
                {lowPriorityInsights.map((insight) => (
                  <InsightCard
                    key={insight.id}
                    insight={insight}
                    onFeedback={handleFeedback}
                  />
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Action Summary */}
      <div className="bg-gray-50 dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 p-4">
        <h4 className="text-sm font-medium text-gray-700 dark:text-gray-300 mb-3">Suggested Next Steps</h4>
        <div className="space-y-2">
          {insights
            .filter(i => i.type === 'action')
            .map((action, index) => (
              <div key={index} className="flex items-start space-x-3">
                <div className="flex-shrink-0 mt-0.5">
                  <CheckCircle className="w-4 h-4 text-green-600 dark:text-green-400" />
                </div>
                <p className="text-sm text-gray-700 dark:text-gray-300">{action.description}</p>
              </div>
            ))}
          {insights.filter(i => i.type === 'action').length === 0 && (
            <p className="text-sm text-gray-500 dark:text-gray-400 italic">No action items currently recommended.</p>
          )}
        </div>
      </div>

      <ContactAIToolkit contact={contact} />
    </div>
  );
};

// Helper component for individual insights
const InsightCard: React.FC<{
  insight: Insight;
  onFeedback: (id: string, feedback: 'positive' | 'negative') => void;
}> = ({ insight, onFeedback }) => {
  const [expanded, setExpanded] = useState(false);

  const typeColors = {
    'action': 'bg-blue-50 dark:bg-blue-900/20 border-blue-200 dark:border-blue-700',
    'prediction': 'bg-purple-50 dark:bg-purple-900/20 border-purple-200 dark:border-purple-700',
    'observation': 'bg-green-50 dark:bg-green-900/20 border-green-200 dark:border-green-700',
    'risk': 'bg-red-50 dark:bg-red-900/20 border-red-200 dark:border-red-700',
    'opportunity': 'bg-yellow-50 dark:bg-yellow-900/20 border-yellow-200 dark:border-yellow-700',
    'status': 'bg-gray-50 dark:bg-gray-800 border-gray-200 dark:border-gray-700'
  };

  const typeLabels = {
    'action': 'Action Item',
    'prediction': 'Prediction',
    'observation': 'Observation',
    'risk': 'Risk Alert',
    'opportunity': 'Opportunity',
    'status': 'Status Update'
  };

  return (
    <div className={`rounded-lg border p-4 ${typeColors[insight.type]} transition-all duration-300 ${expanded ? 'shadow-md' : ''}`}>
      <div className="flex items-start">
        <div className={`${insight.iconBg} text-white p-2 rounded-lg mr-3 flex-shrink-0`}>
          <insight.icon className="h-4 w-4" />
        </div>

        <div className="flex-1 min-w-0">
          <div className="flex items-center justify-between">
            <h5 className="text-sm font-semibold text-gray-900 dark:text-white">{insight.title}</h5>
            <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-white dark:bg-gray-700 text-gray-700 dark:text-gray-300 border border-gray-200 dark:border-gray-600">
              {typeLabels[insight.type]}
            </span>
          </div>
  
          <p className="text-sm text-gray-700 dark:text-gray-300 mt-1">{insight.description}</p>

          {(insight.confidence || insight.accuracy) && (
            <div className="mt-2 flex items-center text-xs text-gray-600 dark:text-gray-400">
              {insight.confidence && (
                <div className="flex items-center">
                  <Brain className="w-3 h-3 mr-1" />
                  <span>{insight.confidence}% confidence</span>
                </div>
              )}
              {insight.accuracy && (
                <div className="flex items-center ml-3">
                  <Target className="w-3 h-3 mr-1" />
                  <span>{insight.accuracy}% accuracy</span>
                </div>
              )}
            </div>
          )}

          {expanded && (
            <div className="mt-3 pt-3 border-t border-gray-200 dark:border-gray-600">
              <div className="text-xs text-gray-500 dark:text-gray-400 flex items-center mb-2">
                <Calendar className="w-3 h-3 mr-1" />
                Generated {insight.createdAt.toLocaleDateString()} by {insight.source}
              </div>

              {insight.type === 'action' && (
                <div className="flex space-x-2 mt-2">
                  <button className="px-3 py-1 bg-blue-100 text-blue-700 text-xs font-medium rounded-md hover:bg-blue-200 transition-colors">
                    Schedule
                  </button>
                  <button className="px-3 py-1 bg-green-100 text-green-700 text-xs font-medium rounded-md hover:bg-green-200 transition-colors">
                    Mark Complete
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="flex items-center justify-between mt-3">
        <button
          onClick={() => setExpanded(!expanded)}
          className="text-xs text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-200"
        >
          {expanded ? 'Show less' : 'Show more'}
        </button>

        <div className="flex space-x-2">
          <button
            onClick={() => onFeedback(insight.id, 'positive')}
            className={`p-1 rounded-full ${
              insight.feedback === 'positive'
                ? 'bg-green-100 text-green-600'
                : 'bg-gray-100 text-gray-400 hover:text-gray-600'
            } transition-colors`}
            title="Helpful"
          >
            <ThumbsUp className="w-3 h-3" />
          </button>
          <button
            onClick={() => onFeedback(insight.id, 'negative')}
            className={`p-1 rounded-full ${
              insight.feedback === 'negative'
                ? 'bg-red-100 text-red-600'
                : 'bg-gray-100 text-gray-400 hover:text-gray-600'
            } transition-colors`}
            title="Not helpful"
          >
            <ThumbsDown className="w-3 h-3" />
          </button>
        </div>
      </div>
    </div>
  );
};
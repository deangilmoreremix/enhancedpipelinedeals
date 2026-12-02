import { supabase, isSupabaseConfigured } from './supabaseService';
import { isDemoMode } from '../config/demoMode';

/** Deal management flags that are always ON in demo mode (there is no feature_flags table to read). */
export const DEMO_ON_FLAGS: readonly string[] = [
  'deal_health_indicators', 'win_probability_calculator', 'deal_templates_phase3', 'deal_timeline',
  'twenty_calendar_phase6', 'deal_deadlines_calendar', 'calendar_meeting_scheduling', 'calendar_event_linking',
  'calendar_followup_reminders', 'calendar_conflict_detection', 'email_threading_auto_linking',
  'advanced_table_view', 'advanced_kanban_view', 'advanced_dashboard', 'advanced_calendar_view',
  'saved_views', 'custom_metrics', 'advanced_export', 'advanced_filtering',
];

export interface FeatureFlag {
  id: string;
  feature_key: string;
  enabled: boolean;
  rollout_percentage: number;
  description: string;
}

/**
 * Service for managing feature flags for gradual rollout of Twenty features
 */
export class FeatureFlagService {
  /**
   * Check if a feature is enabled for the current user/context
   */
  static async isFeatureEnabled(featureKey: string): Promise<boolean> {
    // Demo mode: the four deal management flags are on so the Management tab is not empty
    if (isDemoMode() && DEMO_ON_FLAGS.includes(featureKey)) {
      return true;
    }

    // If supabase client is not initialized, return false
    if (!isSupabaseConfigured) {
      return false;
    }

    try {
      const { data, error } = await supabase
        .from('feature_flags')
        .select('enabled, rollout_percentage')
        .eq('feature_key', featureKey)
        .single();

      if (error || !data) {
        // Silently return false for missing flags (not an error)
        return false;
      }

      // For now, simple enabled check - can extend with user-based rollout logic
      return data.enabled;
    } catch (error) {
      // Silently return false on any error
      return false;
    }
  }

  /**
   * Initialize default feature flags for Phase 8 Views & Reporting
   */
  static async initializeViewsReportingFlags(): Promise<void> {
    const defaultFlags = [
      {
        feature_key: 'advanced_table_view',
        enabled: true,
        rollout_percentage: 100,
        description: 'Advanced table view with custom columns, filtering, and sorting'
      },
      {
        feature_key: 'advanced_kanban_view',
        enabled: true,
        rollout_percentage: 100,
        description: 'Kanban board view with drag-and-drop and WIP limits'
      },
      {
        feature_key: 'advanced_dashboard',
        enabled: true,
        rollout_percentage: 100,
        description: 'Customizable dashboard with multiple widget types'
      },
      {
        feature_key: 'advanced_calendar_view',
        enabled: true,
        rollout_percentage: 100,
        description: 'Calendar view for date-based deal visualization'
      },
      {
        feature_key: 'saved_views',
        enabled: true,
        rollout_percentage: 100,
        description: 'Save and share custom view configurations'
      },
      {
        feature_key: 'custom_metrics',
        enabled: true,
        rollout_percentage: 100,
        description: 'User-defined KPIs and calculated metrics'
      },
      {
        feature_key: 'advanced_export',
        enabled: true,
        rollout_percentage: 100,
        description: 'Enhanced export capabilities (Excel, PDF, XML)'
      },
      {
        feature_key: 'advanced_filtering',
        enabled: true,
        rollout_percentage: 100,
        description: 'Complex filtering with AND/OR logic and multiple conditions'
      },
      {
        feature_key: 'export_templates',
        enabled: false,
        rollout_percentage: 0,
        description: 'Save and reuse export configurations'
      },
      {
        feature_key: 'scheduled_reports',
        enabled: false,
        rollout_percentage: 0,
        description: 'Automated report generation and delivery'
      }
    ];

    for (const flag of defaultFlags) {
      try {
        const { error } = await supabase
          .from('feature_flags')
          .upsert(flag, { onConflict: 'feature_key' });

        if (error) {
          console.warn(`Failed to initialize feature flag ${flag.feature_key}:`, error);
        }
      } catch (error) {
        console.warn(`Error initializing feature flag ${flag.feature_key}:`, error);
      }
    }
  }

  /**
   * Get all feature flags
   */
  static async getAllFeatureFlags(): Promise<FeatureFlag[]> {
    try {
      const { data, error } = await supabase
        .from('feature_flags')
        .select('*')
        .order('feature_key');

      if (error) throw error;
      return data || [];
    } catch (error) {
      console.error('Error fetching feature flags:', error);
      return [];
    }
  }

  /**
   * Update a feature flag
   */
  static async updateFeatureFlag(
    featureKey: string,
    updates: Partial<Pick<FeatureFlag, 'enabled' | 'rollout_percentage'>>
  ): Promise<boolean> {
    try {
      const { error } = await supabase
        .from('feature_flags')
        .update(updates)
        .eq('feature_key', featureKey);

      if (error) throw error;
      return true;
    } catch (error) {
      console.error('Error updating feature flag:', error);
      return false;
    }
  }
}

// Export convenience functions
/**
 * Accessor for the feature flag service (all operations are static on the class).
 */
export const getFeatureFlagService = (): typeof FeatureFlagService => FeatureFlagService;

export const isFeatureEnabled = FeatureFlagService.isFeatureEnabled;
export const getAllFeatureFlags = FeatureFlagService.getAllFeatureFlags;
export const updateFeatureFlag = FeatureFlagService.updateFeatureFlag;
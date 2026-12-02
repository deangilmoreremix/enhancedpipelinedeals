-- Enable the Calendar (Phase 6) and Email threading features by default so the deal Calendar/Email
-- panels render instead of the "coming soon" placeholder. Idempotent; admins can still switch them off.
insert into public.feature_flags (feature_key, enabled, rollout_percentage, description) values
  ('twenty_calendar_phase6', true, 100, 'Calendar integration: events, meetings and deal deadlines'),
  ('calendar_meeting_scheduling', true, 100, 'Schedule meetings from a deal'),
  ('calendar_event_linking', true, 100, 'Link calendar events to deals and contacts'),
  ('deal_deadlines_calendar', true, 100, 'Show deal deadlines on the calendar'),
  ('calendar_followup_reminders', true, 100, 'Follow-up reminders'),
  ('calendar_conflict_detection', true, 100, 'Detect overlapping events'),
  ('calendar_privacy_security', true, 100, 'Calendar privacy controls'),
  ('email_threading_auto_linking', true, 100, 'Thread emails and auto-link them to deals and contacts')
on conflict (feature_key) do nothing;

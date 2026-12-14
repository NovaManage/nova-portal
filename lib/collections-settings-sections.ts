/**
 * Collections setup is broken into sections, each its own part (owner, Nov 2026; lib/permissions/pages.ts).
 * Which settings each section holds: the save writes only the sections the person may change
 * (lib/collections-actions saveSettings), and the setup screen makes the rest read-only, from this one map.
 * Testing holds no setting of the row itself: its test tenant is saved by the server (setTestTenant), so
 * Edit on Testing alone never writes any other setting (owner, Nov 18: "nothing else changes").
 */
export const SETTING_SECTIONS: Readonly<Record<string, readonly string[]>> = {
  'collections.settings.timeline': ['review_day', 'review_friday_to_monday', 'min_balance', 'quit_days', 'validity_days',
    'reinstatement_wait_days', 'prequit_days', 'quit_from', 'excluded_codes', 'location_ids', 'excluded_properties', 'performance_excluded_properties',
    'paid_threshold'],
  'collections.settings.people': ['lead_email', 'supervisor_email', 'attorney_email', 'marshal_email', 'email_cc'],
  'collections.settings.letters': ['ntq_template_name', 'reinstatement_template_name', 'ntq_fee', 'letter_merge_path', 'letter_profiles',
    'right_to_counsel_path'],
  'collections.settings.payments': ['online_refs', 'alloc_lookback_days', 'alloc_auto_fix', 'rm_tenant_url', 'calls_per_run'],
  'collections.settings.automation': ['automation_on', 'ai_on'],
};

/** The section a setting belongs to, or null. */
export const sectionOf = (field: string): string | null =>
  Object.entries(SETTING_SECTIONS).find(([, fs]) => fs.includes(field))?.[0] ?? null;

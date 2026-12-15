/**
 * Compliance setup is broken into sections, each its own part (owner, Nov 2026; lib/permissions/pages.ts).
 * Which settings each holds: the save writes only the sections the person may change
 * (lib/compliance-actions saveComplianceSettings), and the database refuses the rest too
 * (private.guard_settings_sections, scripts/sql/2026-11-25-permissions-review-fixes.sql).
 */
export const COMPLIANCE_SECTIONS: Readonly<Record<string, readonly string[]>> = {
  'compliance.settings.move_outs': ['inspect_days', 'move_out_templates', 'excluded_properties'],
  'compliance.settings.technicians': ['open_limit', 'stale_days', 'min_to_rank', 'exclude_techs'],
};

/*
 * Compliance: AppWork's make-ready board is not used at Nova (owner, Nov 16, 2026), so the portal
 * no longer reads it (PR #57) and keeps no copy of it.
 *
 *   - compliance_move_outs.make_ready: the stored copy of each move-out's make-ready. Empty and
 *     unread since #57; dropped.
 *   - Its permission field (compliance.move_outs.compliance_move_outs.make_ready): removed from the
 *     catalog. Template grants and per-person settings for it go with it (ON DELETE CASCADE).
 *
 * ORDER: after 2026-11-19-property-scope-their-part.sql, and only once the code that no longer
 * names the column is live (it is: lib/compliance-run.ts stopped writing it).
 * After applying: run scripts/sql/check-security.sql.
 */
begin;

delete from public.perm_catalog where key = 'compliance.move_outs.compliance_move_outs.make_ready';

alter table public.compliance_move_outs drop column if exists make_ready;

commit;

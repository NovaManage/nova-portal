/*
 * One property foundation, phase 1, follow-up (Dec 15 2026; docs/property-foundation-plan.md).
 *
 * collections_cases logs every column but a list, for anyone (2026-11 change log). property_id is filled
 * by a trigger from the case's Rent Manager short code, like property_short and property_name beside it,
 * which are not logged; so it joins that list, or each automatic stamp would read as a change on
 * Administration › Change log. The back-fill in 2027-01-23-property-foundation.sql had already written
 * one such line per case (no person, a property_id set from nothing): they are removed.
 * Apply after 2027-01-23-property-foundation.sql.
 */
begin;

drop trigger if exists collections_cases_log on public.collections_cases;
create trigger collections_cases_log after insert or delete or update on public.collections_cases
  for each row execute function private.log_listed_changes('except', 'anyone', 'owed_now', 'rent', 'refreshed_at',
    'audit', 'audit_at', 'audit_ok', 'checks', 'auto', 'rm_sync', 'calls_synced_at', 'signed_ntq', 'updated_at', 'name',
    'location_name', 'tenant_display_id', 'property_short', 'property_name', 'property_id', 'unit', 'manager_name');

delete from public.change_log
 where table_name = 'collections_cases' and field_name = 'property_id' and operation = 'UPDATE'
   and changed_by is null and old_value is null;

commit;

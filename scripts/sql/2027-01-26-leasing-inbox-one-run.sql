/*
 * Leasing: one inbox run at a time, and the readers' progress markers kept out of the change log
 * (consistency sweep B5, Dec 15 2026; docs/portal-consistency-plan.md).
 *
 * 1. The leasing inbox is read every five minutes and a run may take up to 300 seconds (the read, then the
 *    automatic replies and the 24-month reading). Nothing stopped two runs overlapping, so the same emails
 *    could be read, archived and answered twice. Like leasing_research_runs, a unique index on the running
 *    row lets only one start; lib/leasing-inbox.ts finds the other `busy` and stops quietly, and first marks
 *    a run left running for over ten minutes (a server that stopped it) as failed. Any such run left from
 *    before is marked failed here, or the index could not be built.
 *
 * 2. leasing_settings.email_read_until and phone_read_until are where the email and call readers have got
 *    to, written every five minutes by the server. private.log_changes logged each write as a change to
 *    Leasing setup (checked on the test project: one change_log row per marker per write). The trigger now
 *    logs every column but those two, and the rows they already wrote are removed.
 */
begin;

update public.leasing_inbox_runs
   set status = 'failed', error = coalesce(error, 'The server stopped this run before it finished.'), finished_at = coalesce(finished_at, now())
 where status = 'running';

create unique index if not exists leasing_inbox_runs_one on public.leasing_inbox_runs ((true)) where status = 'running';

drop trigger if exists leasing_settings_log on public.leasing_settings;
create trigger leasing_settings_log after insert or delete or update on public.leasing_settings
  for each row execute function private.log_listed_changes('except', 'anyone', 'email_read_until', 'phone_read_until');

delete from public.change_log
 where table_name = 'leasing_settings' and field_name in ('email_read_until', 'phone_read_until');

commit;

/*
 * Leasing: tell someone when the scheduled inbox read fails (owner, Dec 15 2026: when it fails, the automatic
 * replies and the 24-month reading wait for the next run, and "notify me when that happens so I can fix it,
 * so there's data for every day").
 *
 * The email goes to whoever holds the Overseer job (security_check_recipients(), as the weekly security check
 * and the Collections Performance run do), once per New York day however many runs fail. inbox_alert_day is
 * the day it was last sent: a run claims the day with one conditional update (only one run can win it) before
 * sending, and gives it back if no email went. Written by the server only; it is kept out of the change log
 * like the readers' progress markers. Apply after 2027-01-26-leasing-inbox-one-run.sql.
 */
begin;

alter table public.leasing_settings add column if not exists inbox_alert_day date;

drop trigger if exists leasing_settings_log on public.leasing_settings;
create trigger leasing_settings_log after insert or delete or update on public.leasing_settings
  for each row execute function private.log_listed_changes('except', 'anyone', 'email_read_until', 'phone_read_until', 'inbox_alert_day');

commit;

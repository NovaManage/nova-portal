-- Leasing: the showings already on the leasing Google Calendar come into the portal (owner, Dec 7 2026:
-- "There are currently a lot of scheduled events on the Leasing calendar can you bring them in to the
-- portal? ... you will also be able to see which agents we have based on who has scheduled showings and
-- match them to their unit and prospect"). lib/leasing-calendar-import.ts.

-- A renter first met on the calendar (a showing booked by phone before the portal) is a lead from it.
alter table public.leasing_leads drop constraint if exists leasing_leads_source_check;
alter table public.leasing_leads add constraint leasing_leads_source_check
  check (source in ('zillow', 'phone', 'text', 'email', 'walk_in', 'referral', 'other_site', 'other', 'calendar'));

-- Each calendar event is one showing, however often it is read.
create unique index if not exists leasing_showings_google_event on public.leasing_showings (google_event_id) where google_event_id is not null;

-- The calendar read is a reader like the others, shown on Leasing setup.
alter table public.leasing_job_runs drop constraint if exists leasing_job_runs_job_check;
alter table public.leasing_job_runs add constraint leasing_job_runs_job_check
  check (job in ('phone', 'outcomes', 'email', 'texts', 'calendar'));

-- "Read the inbox now" became "Read everything now" on Leasing setup: same key and rights, every reader.
update public.perm_catalog set label = 'Read everything now',
  description = 'Reads now what the portal reads every few minutes: Zillow’s emails (archived when archiving is on), the leasing calendar’s showings, calls, emails and texts with leads and their earlier ones, and Rent Manager’s outcomes.'
  where key = 'leasing.read_inbox';

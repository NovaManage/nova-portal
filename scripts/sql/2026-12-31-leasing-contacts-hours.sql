/*
 * Leasing: every email, call, text and voicemail with a lead on its timeline, and each agent's working
 * hours (owner, Dec 7 2026: "I want all emails to show not only the Zillow email"; "Check all older leads
 * for phone calls, texts, emails and fill them in"; "Go ahead with Webhook"; "a month view calendar for
 * that agent ... And an option to see only available slots").
 *
 *   leasing_events.email           the whole email behind a timeline entry (from, to, subject, text), kept
 *                                  when it is read, so "Show the whole email" works on every email.
 *   leasing_leads.history_*_at     when the lead's calls, emails and texts from before it came into the
 *                                  portal (or before the readers ran) were looked up, once per lead.
 *   leasing_agents.hours           the agent's working hours by weekday ({"mon": ["10:00", "17:00"], ...});
 *                                  a day left out is a day off. Free showing times are these hours, less
 *                                  the agent's showings and the calendar's busy times.
 *   leasing_settings.voicemail_mailbox  where Telebroad emails voicemails with their transcripts (blank:
 *                                  the leasing inbox).
 *   leasing_settings.email_read_until   how far the email reader has read the leasing mailbox.
 *   leasing_job_runs.job           adds 'email' (the mailbox read) and 'texts' (Telebroad's texts read).
 *
 * Texts arrive from Telebroad's AccountSMS webhook (/api/webhooks/telebroad, guarded by
 * TELEBROAD_WEBHOOK_SECRET) and go on the lead's timeline once (leasing_events.ext_id 'tbsms:<id>').
 */
begin;

alter table public.leasing_events add column if not exists email jsonb
  check (email is null or (jsonb_typeof(email) = 'object' and length(email::text) <= 60000));

alter table public.leasing_leads add column if not exists history_calls_at timestamptz;
alter table public.leasing_leads add column if not exists history_emails_at timestamptz;
alter table public.leasing_leads add column if not exists history_texts_at timestamptz;

alter table public.leasing_agents add column if not exists hours jsonb
  check (hours is null or (jsonb_typeof(hours) = 'object' and length(hours::text) <= 1000));
grant insert (hours), update (hours) on public.leasing_agents to authenticated;

alter table public.leasing_settings add column if not exists voicemail_mailbox text
  check (voicemail_mailbox is null or length(voicemail_mailbox) <= 200);
alter table public.leasing_settings add column if not exists email_read_until timestamptz;
grant insert (voicemail_mailbox), update (voicemail_mailbox) on public.leasing_settings to authenticated;

alter table public.leasing_job_runs drop constraint if exists leasing_job_runs_job_check;
alter table public.leasing_job_runs add constraint leasing_job_runs_job_check check (job in ('phone', 'outcomes', 'email', 'texts'));

commit;

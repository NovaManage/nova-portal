-- Leasing: what was said on a call from a number that isn't a lead, and a text's way into Telebroad
-- (owner, Dec 8 2026: "The Calls from numbers that aren't leads should always be visible on the Today's
-- page ... I need more information on each of these calls the content of the call and the link to
-- Telebroad"; a text "doesn't have the link to Telebroad").
--
--   leasing_calls.transcript      Telebroad's AI summary of the call, looked for as a lead's calls are
--                                 (lib/leasing-summaries.ts): {done, tries, summary, bullets}.
--   leasing_settings.telebroad_text_link   where a text conversation opens in Telebroad, with {phone}
--                                 (the renter's number) and {line} (ours); set on Leasing setup.
--
-- No new table, policy or grant: leasing_calls' select grant is table-wide and only the service client
-- writes the summary; leasing_settings' select and update grants already cover every column.

alter table public.leasing_calls
  add column if not exists transcript jsonb;

alter table public.leasing_settings
  add column if not exists telebroad_text_link text;

comment on column public.leasing_calls.transcript is
  'Telebroad''s AI summary of the call: {done: yes|none, tries, summary, bullets}. Written by the five-minute read.';
comment on column public.leasing_settings.telebroad_text_link is
  'Where a text conversation opens in Telebroad: {phone} is the renter''s number, {line} ours.';

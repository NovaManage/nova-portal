-- Leasing: texts, emails, notes and a lead's message written in Spanish show in English, with the
-- original under them (owner, Dec 8 2026: "We need the translation here too for any Spanish, we already
-- have it for the payroll notes").
--
-- The translating is the tubs' and the time-card review's translator (lib/translate.ts, Nova's Apps
-- Script). The English is kept beside the words it was made from, so each is sent once, ever:
--   {"of": sha256 of the words, "text": the English, "lang": what the translator detected}
-- It counts only while "of" is still the hash of the words. Words looked at and found English already
-- are marked {"lang": "en"} (no "of"), so the five-minute read doesn't look at them again.
--
-- No new table, policy or grant: both columns sit on tables whose policies and table-level grants
-- already cover every column. Display only: nothing is decided from the English.

alter table public.leasing_events
  add column if not exists english jsonb;

alter table public.leasing_leads
  add column if not exists message_english jsonb;

comment on column public.leasing_events.english is
  'The body in English, {of, text, lang}; counts only while "of" is the sha256 of the body. {lang: en} once found English already. Display only.';
comment on column public.leasing_leads.message_english is
  'The message in English, {of, text, lang}; counts only while "of" is the sha256 of the message. {lang: en} once found English already. Display only.';

-- The five-minute read looks for words not looked at yet.
create index if not exists leasing_events_english_todo on public.leasing_events (at desc)
  where english is null and body is not null;

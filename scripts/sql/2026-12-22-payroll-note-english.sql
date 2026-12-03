-- Payroll: a time-card review note written in Spanish shows in English, with the original under it.
--
-- The reviewer often passes on the tech's own words from the punch, in Spanish. The tubs already read
-- those through the translator (lib/translate.ts, Nova's Apps Script); the time-card review now does
-- too. The English is kept beside the note it was made from, so a note is sent once, ever:
--   note_english  {"of": sha256 of the note, "text": the English, "lang": what the translator detected}
-- It counts only while "of" is still the hash of the note: a note changed since shows as written until
-- it is translated again, with no write path having to clear it.
--
-- No new table, policy or grant: the column sits on payroll_exception_reviews, whose policies and
-- table-level grants already cover every column, and its readers are unchanged (all pay, or through the
-- reader after the area check). The English is shown only to someone who sees the note itself.

alter table public.payroll_exception_reviews
  add column if not exists note_english jsonb;

comment on column public.payroll_exception_reviews.note_english is
  'The note in English, {of, text, lang}; counts only while "of" is the sha256 of the note. Display only.';

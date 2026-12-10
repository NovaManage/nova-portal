/*
 * Leasing: the inbox reader also lists emails in the leasing inbox that are not from Zillow and might be a renter
 * writing in (owner, Dec 9 2026: a lead that came in by email never reached the portal). They are kept with the
 * reason 'other' and the start of their text, so Leasing today can show what each says.
 * Applied once; never edited afterwards.
 */
alter table public.leasing_inbox_skipped drop constraint if exists leasing_inbox_skipped_reason_check;
alter table public.leasing_inbox_skipped add constraint leasing_inbox_skipped_reason_check
  check (reason in ('not_a_lead', 'unreadable', 'other'));
alter table public.leasing_inbox_skipped add column if not exists snippet text;

-- Payroll: the office can reopen a reviewer's "not an error" with a note saying why (owner, Dec 1 2026).
--
-- Reopening used to delete the answer, so the item came back to the reviewer with nothing to say why.
-- Now a reopen keeps the row as status 'reopened' (read everywhere as open: the state falls through to
-- Open / Sent) and carries the office's note for the reviewer, who wrote it and when. The note is kept
-- when the reviewer answers again, so both sides still see what was asked; a later reopen replaces it.
--
-- No new table, policy or grant: the columns sit on payroll_exception_reviews, whose policies and
-- table-level grants already cover every column. Its readers are unchanged (all pay, or through the
-- reader after the area check). The note is stored with its amounts already taken out (maskPay), because
-- it is written to the reviewer, who sees no money.

alter table public.payroll_exception_reviews
  add column if not exists reopen_note text,
  add column if not exists reopened_by uuid references auth.users(id) on delete set null,
  add column if not exists reopened_at timestamptz;

alter table public.payroll_exception_reviews drop constraint if exists payroll_exception_reviews_status_check;
alter table public.payroll_exception_reviews add constraint payroll_exception_reviews_status_check
  check (status = any (array['ok', 'fixed', 'not_error', 'reopened']));

comment on column public.payroll_exception_reviews.reopen_note is
  'The office''s note to the reviewer when it reopened a "not an error", amounts taken out. Shown to the reviewer.';

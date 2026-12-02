/*
 * Collections: the monthly review after its first real use (Carmen's feedback, Nov 2026).
 *
 *   - A tenant a later read no longer lists (paid in full, an open case, evicted) leaves the
 *     list, whatever was decided short of a NTQ or an intake: left_on and left_reason say when
 *     and why. Nothing is deleted, so the row keeps its history; a later read that lists the
 *     tenant again clears both.
 *   - life_event: a death, a move-out the tenant reports, or a notice to vacate, read from the
 *     notes. A death or a move-out turns the suggestion to "move them out in Rent Manager"; a
 *     notice to vacate is only flagged (it gives Nova no right to the unit).
 *
 * Only columns: the table keeps its row level security, policies and table-level grants.
 */
begin;

alter table public.collections_reviews
  add column if not exists left_on date,
  add column if not exists left_reason text,
  add column if not exists life_event jsonb;

commit;

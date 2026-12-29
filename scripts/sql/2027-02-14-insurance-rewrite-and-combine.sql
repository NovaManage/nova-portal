-- Insurance: a rewritten policy can be saved, and one offer can take in up to ten other policies (owner, Dec 29 2026).
--
-- 1. A rewritten policy keeps the day its cover moved, in the same fields a cancellation uses. The check on those
--    fields allowed them on a cancelled policy only, so every rewrite was refused. Both now need the day and the
--    basis; any other policy has no day.
-- 2. A master policy took in more policies than one offer could name. The number is MAX_COMBINE in
--    lib/renewal-package.ts; the two are kept the same.
begin;

alter table public.policies drop constraint if exists cancellation_fields_together;
alter table public.policies add constraint cancellation_fields_together check (
  (status not in ('cancelled', 'rewritten') and cancellation_date is null)
  or (status in ('cancelled', 'rewritten') and cancellation_date is not null and cancellation_basis is not null));

alter table public.renewal_quotes drop constraint if exists renewal_quotes_combine_list;
alter table public.renewal_quotes add constraint renewal_quotes_combine_list
  check (combine_with is null or (jsonb_typeof(combine_with) = 'array' and jsonb_array_length(combine_with) between 1 and 10));

commit;

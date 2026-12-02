-- B1216CMLT2601316 and P-001-001000552-01 cover Willard Square Condominium: one big building at
-- 34 and 50 Willard, with no breakdown between the two addresses (owner, Nov 26 2026). Each policy
-- becomes one line on Willard Square Condominium, whose owning entity is Hart4 LLC (owner), for its
-- whole premium, and its twelve accruals are laid out again with the portal's own rule (even
-- twelfths in cents, the remainder in the last month: lib/accrual generatePremiumAccrual), as if it
-- had gone live that way. The other line, and its accruals, go. On B1216 that line is 50 Willard,
-- "removed" on the policy's first day with $0.00 written off, which left a write-off and its
-- reversal on top of its schedule; that removal is marked undone, since it no longer applies.
--
-- Live data only: on any other database the policies are not there and nothing happens. Checked
-- inside: every policy's lines and accruals tie to its premium to the cent, or it all rolls back.
-- Every row changed or removed is kept by the change log.
do $$
declare
  ws uuid := (select id from public.properties where name = 'Willard Square Condominium' and parent_property_id is not null);
  hart4 uuid := (select id from public.entities where name = 'Hart4 LLC');
  r record; kept uuid; others uuid[]; gone uuid[]; total numeric; s numeric; n int;
begin
  for r in select * from (values
      ('P-001-001000552-01', '804a168d-a845-4c00-8e9a-7e5bd12eabc8'::uuid, 4275.83, 4275.87),
      ('B1216CMLT2601316',   '7f4ba64b-e5b5-4642-bc3d-672ab21d1cb6'::uuid,  153.59,  153.63))
    as v(policy_number, kept_id, monthly, last_month)
  loop
    select p.total_premium into total from public.policies p where p.policy_number = r.policy_number;
    if total is null or ws is null or hart4 is null then continue; end if;   -- not this database
    kept := r.kept_id;
    select array_agg(a.id) into others from public.policy_allocations a
      join public.policies p on p.id = a.policy_id
     where p.policy_number = r.policy_number and a.id <> kept;

    select array_agg(id) into gone from public.accrual_entries where allocation_id = any(others);
    delete from public.accrual_entries where allocation_id = any(others);
    delete from public.policy_allocations where id = any(others);
    update public.policy_allocations
       set property_id = ws, entity_id = hart4, premium = total, ended_date = null,
           endorsement_note = 'One line for Willard Square Condominium (34 and 50 Willard), Nov 26 2026'
     where id = kept;
    update public.accrual_entries
       set property_id = ws, entity_id = hart4,
           amount = case when period_month = (select max(period_month) from public.accrual_entries
                                               where allocation_id = kept and source = 'schedule')
                         then r.last_month else r.monthly end
     where allocation_id = kept and source = 'schedule' and category = 'premium';

    -- The actions' records of the rows they made no longer name rows that are gone.
    update public.policy_actions pa
       set accrual_ids = (select coalesce(array_agg(x), '{}') from unnest(pa.accrual_ids) x where not x = any(coalesce(gone, '{}'))),
           allocation_ids = (select coalesce(array_agg(x), '{}') from unnest(pa.allocation_ids) x where not x = any(coalesce(others, '{}')))
     where pa.policy_id = (select id from public.policies where policy_number = r.policy_number);
    update public.policy_actions set undone_at = now()
     where policy_id = (select id from public.policies where policy_number = r.policy_number)
       and kind = 'remove_property' and undone_at is null;

    select sum(premium), count(*) into s, n from public.policy_allocations where policy_id = (select id from public.policies where policy_number = r.policy_number);
    if s <> total or n <> 1 then raise exception '% lines do not tie: % on % line(s), premium %', r.policy_number, s, n, total; end if;
    select sum(amount) into s from public.accrual_entries where policy_id = (select id from public.policies where policy_number = r.policy_number);
    if s <> total then raise exception '% accruals do not tie: % against %', r.policy_number, s, total; end if;
  end loop;
end $$;

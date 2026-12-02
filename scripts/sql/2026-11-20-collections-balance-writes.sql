/*
 * Collections: a case's balance is written only by the portal from Rent Manager, or by someone
 * with Edit on "Balances and ledger" (owner, Nov 2026; security review follow-up to H2).
 *
 * A case's balance at the NTQ, what is owed now and the rent are hidden from anyone without
 * Balances and ledger (2026-11-25-permissions-column-parts.sql): they can't read them. But the
 * column grants still let anyone with Edit on Cases write them, so someone who may not see a
 * tenant's balance could still set it (and the NTQ, its fee and the attorney's file carry it).
 *
 * Now a signed-in session may set or change those three columns only with Edit on
 * collections.cases.balances. The figures come from Rent Manager, so the portal writes them with
 * its own server client after its own checks (opening a case, adding one by hand, reissuing,
 * the test case, the refresh from Rent Manager), which this trigger lets through: auth.uid() is
 * null there. Nothing is typed by a person.
 *
 * Unchanged for anyone today: Balances and ledger follows Cases unless it is set lower, so
 * everyone with Edit on Cases keeps writing them until someone's Balances and ledger is lowered.
 */
begin;

create or replace function private.guard_case_balances()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- The portal's server client and the database's own jobs: the figures come from Rent Manager.
  if auth.uid() is null then return new; end if;
  if private.can('collections.cases.balances', 'edit') then return new; end if;
  if tg_op = 'INSERT' then
    if new.balance_at_ntq is not null or new.owed_now is not null or new.rent is not null then
      raise exception 'Only someone with Edit on Balances and ledger can set a case''s balance or rent.'
        using errcode = 'insufficient_privilege';
    end if;
  elsif (new.balance_at_ntq, new.owed_now, new.rent) is distinct from (old.balance_at_ntq, old.owed_now, old.rent) then
    raise exception 'Only someone with Edit on Balances and ledger can change a case''s balance or rent.'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_case_balances() from public, anon, authenticated;

drop trigger if exists collections_cases_guard_balances on public.collections_cases;
create trigger collections_cases_guard_balances before insert or update on public.collections_cases
  for each row execute function private.guard_case_balances();

commit;

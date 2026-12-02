-- How a renewal quote is offered (owner, Nov 25 2026): as the policy is held today, as one package
-- with another policy on the same property, or (for a package) as separate property and liability
-- policies. Quotes offered differently are compared fairly (lib/renewal-package.ts comparablePremium)
-- and the new policy is entered the way the chosen quote was offered.
--
-- On renewal_quotes, which has no hidden columns: its grants and row rules (Renewals › Quotes and
-- premiums) cover the new columns. Apply after 2026-12-05-insurance-renewal-steps.sql.

alter table public.renewal_quotes
  add column if not exists structure text not null default 'same',
  add column if not exists package_with_policy_id uuid references public.policies(id) on delete set null,
  add column if not exists structure_parts jsonb;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'renewal_quotes_structure_check') then
    alter table public.renewal_quotes add constraint renewal_quotes_structure_check
      check (structure in ('same', 'package', 'separate'));
  end if;
end $$;

comment on column public.renewal_quotes.structure is
  'same: as the policy is held today; package: one package with package_with_policy_id; separate: a package offered as separate policies (structure_parts).';
comment on column public.renewal_quotes.structure_parts is
  'For a separate offer: [{type_code, premium}], one per new policy; premium is their total.';

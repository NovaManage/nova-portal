-- Every way a renewal quote has been offered (owner, Dec 14 2026). Until now a quote could be offered
-- as today, as one package with another policy on the same property, or a package as separate
-- property and liability policies. Nova has also been offered:
--   * two policies with no property in common combined into one (Berkley's two GL policies through
--     MGI as one GL; an umbrella and an excess as one umbrella; a flood and its excess as one flood);
--   * some properties of another policy brought onto this one;
--   * a policy divided in two by its properties (a broker's advice: keep locations apart so a loss
--     on one is not charged to the others);
--   * the policy's properties added to a policy already in force instead of renewing it (2-8
--     Baldwin onto the Lexington master, priced against a Trisura master).
--
-- structure = 'package' now means combined with other policies into one: combine_with lists each
-- other policy and, when only some of its properties come, which ones; combined_type_code is the
-- kind of the one policy. package_with_policy_id stays as the first of them, for what already reads it.
-- structure = 'separate' parts may each carry property_ids (a policy divided by its properties).
-- structure = 'onto' names the policy in force in onto_policy_id; the premium is the yearly added premium.
--
-- On renewal_quotes, which has no hidden columns and table-level grants: its row rules (Renewals ›
-- Quotes and premiums) and grants cover the new columns. Apply after 2026-12-06-insurance-quote-structure.sql.

alter table public.renewal_quotes
  add column if not exists combine_with jsonb,
  add column if not exists combined_type_code text,
  add column if not exists onto_policy_id uuid references public.policies(id) on delete set null;

alter table public.renewal_quotes drop constraint if exists renewal_quotes_structure_check;
alter table public.renewal_quotes add constraint renewal_quotes_structure_check
  check (structure in ('same', 'package', 'separate', 'onto'));

-- An offer onto a policy in force names that policy; combined, at least one other policy.
alter table public.renewal_quotes drop constraint if exists renewal_quotes_onto_named;
alter table public.renewal_quotes add constraint renewal_quotes_onto_named
  check (structure <> 'onto' or onto_policy_id is not null);
alter table public.renewal_quotes drop constraint if exists renewal_quotes_combine_list;
alter table public.renewal_quotes add constraint renewal_quotes_combine_list
  check (combine_with is null or (jsonb_typeof(combine_with) = 'array' and jsonb_array_length(combine_with) between 1 and 5));

create index if not exists renewal_quotes_combine_with_idx on public.renewal_quotes using gin (combine_with jsonb_path_ops);

comment on column public.renewal_quotes.structure is
  'same: as the policy is held today; package: combined with other policies into one (combine_with); separate: divided into separate policies (structure_parts, by kind or by property); onto: added to a policy in force (onto_policy_id).';
comment on column public.renewal_quotes.combine_with is
  'For a combined offer: [{policy_id, property_ids}], each other policy it takes in; property_ids null when the whole policy comes, else the properties that come.';
comment on column public.renewal_quotes.combined_type_code is
  'For a combined offer: the policy type code of the one policy (BOP for a property and a liability policy, GL for two GL policies).';
comment on column public.renewal_quotes.onto_policy_id is
  'For an offer onto a policy in force: that policy. The premium is the yearly added premium.';
comment on column public.renewal_quotes.structure_parts is
  'For a separate offer: [{type_code, premium, carrier_id, carrier_name, property_ids}], one per new policy; property_ids null when it carries every property; premium is their total.';

-- Owner, Dec 16 2026: Payroll gets the same property filter as every other module, "make sure none of the
-- special property setups, for example SBM groups, get messed up with this".
--
-- So this only fills payroll_properties.property_id, a column nothing in a pay run reads: the short name
-- stays the key every run, bill, posting, department and SBM trade goes by, and Payroll's own portfolio
-- text is not touched. The id comes from the Payroll link confirmed on Administration › Properties (the
-- same tie Commission already reads), so Payroll's lists can be filtered by location, portfolio, group
-- and property like the rest. A short name with no confirmed link (Hartford Towers' "not a property")
-- keeps no id.
--
-- docs/property-foundation-plan.md, phase 3, first step; the rest (portfolio text into groups, invoice
-- targets by id) waits for the replayed runs.

begin;

create or replace function private.property_for_payroll(short text) returns uuid
language sql stable security definer set search_path = public as $$
  select l.property_id from property_links l
   where short is not null and l.system = 'payroll' and l.status = 'confirmed' and l.ext_id = short
   limit 1;
$$;
revoke all on function private.property_for_payroll(text) from public, anon;
grant execute on function private.property_for_payroll(text) to authenticated, service_role;

-- A row written with its short name gets the id; the short name stays the key.
create or replace function private.payroll_property_id() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.property_id := private.property_for_payroll(new.short_name);
  return new;
end $$;

drop trigger if exists payroll_properties_property_id on public.payroll_properties;
create trigger payroll_properties_property_id before insert or update of short_name, property_id on public.payroll_properties
  for each row execute function private.payroll_property_id();

-- A link confirmed, moved or undone on Administration › Properties carries over.
create or replace function private.payroll_links_follow() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(new.system, old.system) = 'payroll' then
    update payroll_properties pp set property_id = private.property_for_payroll(pp.short_name)
     where pp.short_name in (new.ext_id, old.ext_id)
       and pp.property_id is distinct from private.property_for_payroll(pp.short_name);
  end if;
  return null;
end $$;

drop trigger if exists property_links_payroll on public.property_links;
create trigger property_links_payroll after insert or update or delete on public.property_links
  for each row execute function private.payroll_links_follow();

update payroll_properties pp set property_id = private.property_for_payroll(pp.short_name)
 where pp.property_id is distinct from private.property_for_payroll(pp.short_name);

commit;

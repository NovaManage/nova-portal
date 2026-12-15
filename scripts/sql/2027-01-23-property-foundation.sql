/*
 * One property foundation, phase 1 (owner, Dec 15 2026; docs/property-foundation-plan.md).
 *
 * Every record names its property by property_id -> properties: the Rent Manager property, or the part
 * it is known to sit in. A record that came with an outside key (Rent Manager's short code or name,
 * AppWork's id) keeps that key, and a trigger fills property_id from it with the one shared resolver,
 * so no write path can miss it. Until now Collections and move-outs found their property again on every
 * read, by short code in one place and by name in another, and a rename in Rent Manager broke the
 * name-keyed ones.
 *
 * This file:
 *   - private.property_for_rm(location, PropertyID, short code, name) and private.property_for_appwork(id):
 *     the resolvers (lib/property-foundation.ts `propertyForRm` is the same rule in code). Never across
 *     locations; a name or a code two properties share in a location is no answer.
 *   - property_id on collections_cases, collections_reviews, collections_alloc_groups and
 *     compliance_move_outs (with Rent Manager's PropertyID and UnitID, which the move-outs read used to
 *     throw away), filled by a trigger and back-filled.
 *   - compliance_mr_cards: property_id filled on every write from its AppWork property (it was only set
 *     by the full board read, so a card refreshed alone had none).
 *   - When a property is tied, renamed in Rent Manager, or an AppWork link is confirmed, rows still
 *     without a property are stamped again.
 *
 * Scope is unchanged here: the tables keep their `<table>_scope` policies (rm_code_ok / rm_name_ok /
 * aw_property_id). Phase 2 moves them to property_ok(property_id) once every writer is on it.
 * Apply after 2027-01-22-leasing-showing-gap.sql. Run check-security.sql after.
 */
begin;

-- ---------------------------------------------------------------- the resolvers

create or replace function private.name_key(s text) returns text
language sql immutable set search_path = public as $$
  select regexp_replace(lower(replace(coalesce(s, ''), '&', ' and ')), '[^a-z0-9]+', '', 'g');
$$;

-- The portal property for a Rent Manager record, in its own location only: by PropertyID, else the
-- short code, else the name. A code or name two Rent Manager properties share in one location is no answer.
create or replace function private.property_for_rm(loc integer, rm_id integer, short text, nm text) returns uuid
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select p.id from properties p where loc is not null and rm_id is not null
        and p.rm_location_id = loc and p.rm_property_id = rm_id),
    (select min(p.id::text)::uuid from rm_properties r
        join properties p on p.rm_location_id = r.location_id and p.rm_property_id = r.property_id
       where loc is not null and nullif(trim(short), '') is not null
         and r.location_id = loc and upper(trim(r.short_name)) = upper(trim(short))
      having count(*) = 1),
    (select min(p.id::text)::uuid from rm_properties r
        join properties p on p.rm_location_id = r.location_id and p.rm_property_id = r.property_id
       where loc is not null and private.name_key(nm) <> ''
         and r.location_id = loc and private.name_key(r.name) = private.name_key(nm)
      having count(*) = 1));
$$;

-- AppWork names its properties its own way; a link confirmed on Administration › Properties ties one.
create or replace function private.property_for_appwork(aw bigint) returns uuid
language sql stable security definer set search_path = public as $$
  select l.property_id from property_links l
   where aw is not null and l.system = 'appwork' and l.status = 'confirmed' and l.ext_id = aw::text
   limit 1;
$$;

revoke all on function private.name_key(text), private.property_for_rm(integer, integer, text, text),
  private.property_for_appwork(bigint) from public, anon;
grant execute on function private.name_key(text), private.property_for_rm(integer, integer, text, text),
  private.property_for_appwork(bigint) to authenticated, service_role;

-- ---------------------------------------------------------------- the columns

alter table public.collections_cases        add column if not exists property_id uuid references public.properties(id) on delete set null;
alter table public.collections_reviews      add column if not exists property_id uuid references public.properties(id) on delete set null;
alter table public.collections_alloc_groups add column if not exists property_id uuid references public.properties(id) on delete set null;
alter table public.compliance_move_outs     add column if not exists property_id uuid references public.properties(id) on delete set null,
                                            add column if not exists rm_property_id integer,
                                            add column if not exists rm_unit_id integer;
create index if not exists collections_cases_property_idx        on public.collections_cases (property_id);
create index if not exists collections_reviews_property_idx      on public.collections_reviews (property_id);
create index if not exists collections_alloc_groups_property_idx on public.collections_alloc_groups (property_id);
create index if not exists compliance_move_outs_property_idx     on public.compliance_move_outs (property_id);
create index if not exists compliance_mr_cards_property_idx      on public.compliance_mr_cards (property_id);

-- collections_cases is read column by column (some columns are hidden parts, lib/permissions/columns.ts):
-- a new column must be granted, or every read naming it fails (check-security.sql rule 12).
grant select (property_id) on public.collections_cases to authenticated;

-- The registers read cases through collections_cases_seen, written column for column from the table
-- (2026-12-02-collections-cases-seen-fast.sql): written again here, the same way, so it has property_id.
do $$
declare cols text;
begin
  select string_agg(case when h.col is null then format('t.%I', a.attname)
                         else format('h.%I::%s as %I', a.attname, format_type(a.atttypid, a.atttypmod), a.attname) end,
                    ', ' order by a.attnum)
    into cols
    from pg_attribute a left join private.hidden_columns h on h.tbl = 'collections_cases' and h.col = a.attname
   where a.attrelid = 'public.collections_cases'::regclass and a.attnum > 0 and not a.attisdropped;
  execute format('create or replace view public.collections_cases_seen with (security_invoker = on) as select %s '
    || 'from public.collections_cases t left join private.hidden_collections_cases_all() h on h.id = t.id', cols);
end $$;
revoke all on public.collections_cases_seen from anon;
grant select on public.collections_cases_seen to authenticated, service_role;

-- ---------------------------------------------------------------- the triggers

-- On a new row with no property, or when its outside key changes and the write didn't set the property
-- itself, the property is found again. A property the writer set (a part it knows) stands.
create or replace function private.fill_property_rm() returns trigger
language plpgsql security definer set search_path = public as $$
declare found uuid;
begin
  if tg_op = 'INSERT' and new.property_id is not null then return new; end if;
  if tg_op = 'UPDATE' then
    if new.property_id is distinct from old.property_id then return new; end if;
    if new.property_id is not null
       and (to_jsonb(new) -> 'location_id', to_jsonb(new) -> 'property_short', to_jsonb(new) -> 'property_name',
            to_jsonb(new) -> 'property', to_jsonb(new) -> 'rm_property_id')
       is not distinct from
           (to_jsonb(old) -> 'location_id', to_jsonb(old) -> 'property_short', to_jsonb(old) -> 'property_name',
            to_jsonb(old) -> 'property', to_jsonb(old) -> 'rm_property_id') then
      return new;
    end if;
  end if;
  found := private.property_for_rm(
    (to_jsonb(new) ->> 'location_id')::integer,
    (to_jsonb(new) ->> 'rm_property_id')::integer,
    to_jsonb(new) ->> 'property_short',
    coalesce(to_jsonb(new) ->> 'property_name', to_jsonb(new) ->> 'property'));
  if found is not null or tg_op = 'UPDATE' then new.property_id := found; end if;
  return new;
end;
$$;

create or replace function private.fill_property_appwork() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.property_id is null or (tg_op = 'UPDATE' and new.aw_property_id is distinct from old.aw_property_id
                                  and new.property_id is not distinct from old.property_id) then
    new.property_id := coalesce(private.property_for_appwork(new.aw_property_id), case when tg_op = 'INSERT' then new.property_id end);
  end if;
  return new;
end;
$$;
revoke all on function private.fill_property_rm(), private.fill_property_appwork() from public, anon;

drop trigger if exists collections_cases_property on public.collections_cases;
create trigger collections_cases_property before insert or update on public.collections_cases
  for each row execute function private.fill_property_rm();
drop trigger if exists collections_reviews_property on public.collections_reviews;
create trigger collections_reviews_property before insert or update on public.collections_reviews
  for each row execute function private.fill_property_rm();
drop trigger if exists collections_alloc_groups_property on public.collections_alloc_groups;
create trigger collections_alloc_groups_property before insert or update on public.collections_alloc_groups
  for each row execute function private.fill_property_rm();
drop trigger if exists compliance_move_outs_property on public.compliance_move_outs;
create trigger compliance_move_outs_property before insert or update on public.compliance_move_outs
  for each row execute function private.fill_property_rm();
drop trigger if exists compliance_mr_cards_property on public.compliance_mr_cards;
create trigger compliance_mr_cards_property before insert or update on public.compliance_mr_cards
  for each row execute function private.fill_property_appwork();

-- ---------------------------------------------------------------- stamping again

-- Rows that had no property yet get one when the property list can answer them: a property tied or
-- renamed, a Rent Manager short code or name read, an AppWork link confirmed. Rows that have one keep
-- it: a property's id doesn't change when Rent Manager renames it.
create or replace function private.stamp_properties() returns void
language plpgsql security definer set search_path = public as $$
begin
  update collections_cases        set property_id = private.property_for_rm(location_id, null, property_short, property_name) where property_id is null;
  update collections_reviews      set property_id = private.property_for_rm(location_id, null, property_short, property_name) where property_id is null;
  update collections_alloc_groups set property_id = private.property_for_rm(location_id, null, property_short, property_name) where property_id is null;
  update compliance_move_outs     set property_id = private.property_for_rm(location_id, rm_property_id, null, property) where property_id is null;
  update compliance_mr_cards      set property_id = private.property_for_appwork(aw_property_id) where property_id is null and aw_property_id is not null;
end;
$$;
revoke all on function private.stamp_properties() from public, anon;

create or replace function private.stamp_properties_after() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform private.stamp_properties();
  return null;
end;
$$;
revoke all on function private.stamp_properties_after() from public, anon;

drop trigger if exists properties_stamp on public.properties;
create trigger properties_stamp after insert or update of rm_location_id, rm_property_id, name on public.properties
  for each statement execute function private.stamp_properties_after();
drop trigger if exists rm_properties_stamp on public.rm_properties;
create trigger rm_properties_stamp after insert or update of short_name, name on public.rm_properties
  for each statement execute function private.stamp_properties_after();
drop trigger if exists property_links_stamp on public.property_links;
create trigger property_links_stamp after insert or update of status, property_id on public.property_links
  for each statement execute function private.stamp_properties_after();

-- ---------------------------------------------------------------- back-fill

select private.stamp_properties();

commit;

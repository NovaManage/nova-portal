/*
 * Collections: a case keeps its Rent Manager unit, and sits in the part its unit is in
 * (owner, Dec 15 2026; docs/portal-consistency-plan.md B3, docs/property-foundation-plan.md §3.4).
 *
 *   - rm_unit_id on collections_cases and collections_reviews: Rent Manager's UnitID, which the morning
 *     read had and threw away. Kept so a case can be joined to its unit.
 *   - private.part_for_rm_unit(location, PropertyID, UnitID, unit name): the database's one resolver for
 *     "which part of a Rent Manager property is this unit in". It reads the unit's place from
 *     leasing_units (Leasing already places every Rent Manager unit in its part), by location and UnitID,
 *     else by the unit's name under the same Rent Manager property; if neither answers, the Rent Manager
 *     property itself (private.property_for_rm). Never across locations. Other modules reuse it.
 *   - The cases' and reviews' fill trigger uses it, so Carriage-Regency's cases sit in Forest & Hawthorne,
 *     50 Willard, 34 Willard and its other parts. A group that holds the property still counts them:
 *     a group holding a property holds its parts (matchesPick, private.scoped_property_ids_for).
 *   - collections_mail_log already has its key as the primary key: the morning email now claims that
 *     key before it sends (lib/collections-run.ts `once`), so two runs can never both send.
 *   - collections-docs: a delete policy (Edit on the case parts that upload, plus the property limit
 *     the bucket's scope policy already holds), so a served NTQ that turned out to be another tenant's
 *     can be removed; and a size and type limit on the bucket.
 *   - Hartford Towers (location 14) is not managed (owner, Dec 15 2026): taken out of the saved
 *     locations Collections reads, as it was from the default in lib/collections.ts.
 *
 * Apply after 2027-01-25-property-foundation-security-check.sql. Run check-security.sql after.
 */
begin;

-- ---------------------------------------------------------------- the unit

alter table public.collections_cases   add column if not exists rm_unit_id integer;
alter table public.collections_reviews add column if not exists rm_unit_id integer;

-- collections_cases is read column by column (lib/permissions/columns.ts): granted as property_id is.
grant select (rm_unit_id) on public.collections_cases to authenticated;

-- The registers read cases through collections_cases_seen, written column for column from the table
-- (2027-01-23-property-foundation.sql): written again, the same way, so it has rm_unit_id.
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

-- ---------------------------------------------------------------- the resolver

-- The part a Rent Manager unit sits in, else its Rent Manager property. A unit name two parts share
-- under one property is no answer (the property is). Only a place under the same Rent Manager property
-- counts, so a stale or wrong unit row can never move a case to another property.
create or replace function private.part_for_rm_unit(loc integer, rm_id integer, unit_id integer, unit_name text) returns uuid
language sql stable security definer set search_path = public as $$
  with top as (select private.property_for_rm(loc, rm_id, null, null) as id),
  under as (
    -- The top property and every part under it, at any depth.
    with recursive t(id) as (select id from top where id is not null
                             union select p.id from properties p join t on p.parent_property_id = t.id)
    select id from t)
  select coalesce(
    (select lu.property_id from leasing_units lu
      where loc is not null and unit_id is not null and lu.rm_location_id = loc and lu.rm_unit_id = unit_id
        and lu.property_id in (select id from under)
      order by lu.gone_at nulls first limit 1),
    (select min(lu.property_id::text)::uuid from leasing_units lu
      where loc is not null and rm_id is not null and private.name_key(unit_name) <> ''
        and lu.rm_location_id = loc and lu.rm_property_id = rm_id
        and private.name_key(lu.name) = private.name_key(unit_name)
        and lu.property_id in (select id from under)
     having count(distinct lu.property_id) = 1),
    (select id from top));
$$;
revoke all on function private.part_for_rm_unit(integer, integer, integer, text) from public, anon;
grant execute on function private.part_for_rm_unit(integer, integer, integer, text) to authenticated, service_role;

-- A case or review: its Rent Manager property by short code or name (it carries no PropertyID), then
-- the part its unit is in.
create or replace function private.collections_place(loc integer, short text, nm text, unit_id integer, unit_name text) returns uuid
language sql stable security definer set search_path = public as $$
  select case when top.id is null then null
              else coalesce(private.part_for_rm_unit(loc, p.rm_property_id, unit_id, unit_name), top.id) end
    from (select private.property_for_rm(loc, null, short, nm) as id) top
    left join properties p on p.id = top.id;
$$;
revoke all on function private.collections_place(integer, text, text, integer, text) from public, anon;
grant execute on function private.collections_place(integer, text, text, integer, text) to authenticated, service_role;

-- ---------------------------------------------------------------- the trigger

-- On every write, unless the writer set the property itself: placed again when its keys (location,
-- property, unit) change, when it has no property, or when it still sits at the Rent Manager property
-- itself, so a case is moved into its part as soon as Leasing knows the unit (the morning read
-- writes every open case).
create or replace function private.fill_property_collections() returns trigger
language plpgsql security definer set search_path = public as $$
declare found uuid;
begin
  if tg_op = 'INSERT' and new.property_id is not null then return new; end if;
  if tg_op = 'UPDATE' then
    if new.property_id is distinct from old.property_id then return new; end if;
    if new.property_id is not null
       and (new.location_id, new.property_short, new.property_name, new.unit, new.rm_unit_id)
           is not distinct from (old.location_id, old.property_short, old.property_name, old.unit, old.rm_unit_id)
       and exists (select 1 from properties p where p.id = new.property_id and p.parent_property_id is not null) then
      return new;
    end if;
  end if;
  found := private.collections_place(new.location_id, new.property_short, new.property_name, new.rm_unit_id, new.unit);
  if found is not null or tg_op = 'UPDATE' then new.property_id := found; end if;
  return new;
end;
$$;
revoke all on function private.fill_property_collections() from public, anon;

drop trigger if exists collections_cases_property on public.collections_cases;
create trigger collections_cases_property before insert or update on public.collections_cases
  for each row execute function private.fill_property_collections();
drop trigger if exists collections_reviews_property on public.collections_reviews;
create trigger collections_reviews_property before insert or update on public.collections_reviews
  for each row execute function private.fill_property_collections();

-- Stamping again (2027-01-23-property-foundation.sql), carried whole: cases and reviews are placed
-- in their part.
create or replace function private.stamp_properties() returns void
language plpgsql security definer set search_path = public as $$
begin
  update collections_cases        set property_id = private.collections_place(location_id, property_short, property_name, rm_unit_id, unit) where property_id is null;
  update collections_reviews      set property_id = private.collections_place(location_id, property_short, property_name, rm_unit_id, unit) where property_id is null;
  update collections_alloc_groups set property_id = private.property_for_rm(location_id, null, property_short, property_name) where property_id is null;
  update compliance_move_outs     set property_id = private.property_for_rm(location_id, rm_property_id, null, property) where property_id is null;
  update compliance_mr_cards      set property_id = private.property_for_appwork(aw_property_id) where property_id is null and aw_property_id is not null;
end;
$$;
revoke all on function private.stamp_properties() from public, anon;

-- Back-fill: every case and review that sits at its Rent Manager property, or has none, is placed again.
update public.collections_cases c
   set property_id = private.collections_place(c.location_id, c.property_short, c.property_name, c.rm_unit_id, c.unit)
 where c.property_id is null
    or not exists (select 1 from public.properties p where p.id = c.property_id and p.parent_property_id is not null);
update public.collections_reviews r
   set property_id = private.collections_place(r.location_id, r.property_short, r.property_name, r.rm_unit_id, r.unit)
 where r.property_id is null
    or not exists (select 1 from public.properties p where p.id = r.property_id and p.parent_property_id is not null);

-- ---------------------------------------------------------------- the documents

-- Size and type: PDFs, photos and scans, and Word (the letter templates).
update storage.buckets
   set file_size_limit = 26214400,
       allowed_mime_types = array['application/pdf', 'image/png', 'image/jpeg', 'image/heic', 'image/heif', 'image/webp',
                                  'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document']
 where id = 'collections-docs';

-- Removing a file: Edit on the parts that upload them. The bucket's scope policy (collections_docs_scope,
-- for every command) still limits it to the person's properties.
drop policy if exists "collections docs delete" on storage.objects;
create policy "collections docs delete" on storage.objects for delete to authenticated
  using (bucket_id = 'collections-docs'
         and (select private.can_any(array['collections.cases.details', 'collections.cases.filings'], 'edit')));

-- ---------------------------------------------------------------- Hartford Towers

-- Location 14 is no longer managed: out of the locations the review and the allocation check read.
update public.collections_settings set location_ids = array_remove(location_ids, 14) where 14 = any(location_ids);

commit;

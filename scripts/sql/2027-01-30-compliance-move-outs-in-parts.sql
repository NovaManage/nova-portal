/*
 * Compliance: a move-out sits in the part its unit is in (consistency sweep B4 follow-up; owner, Dec 15 2026;
 * docs/property-foundation-plan.md §3.4).
 *
 *   - private.compliance_move_out_place(location, PropertyID, UnitID, unit name, property name): the move-out's
 *     Rent Manager property (by PropertyID, else its name in that location), then the part its unit is in
 *     through the shared resolver private.part_for_rm_unit (2027-01-26-collections-unit-parts.sql), never
 *     across locations. A move-out whose unit no part claims stays at its Rent Manager property.
 *   - compliance_move_outs gets its own fill trigger with it (private.fill_property_rm stays as it is for
 *     collections_alloc_groups, which has no unit). As for cases: placed again when its keys change, when it
 *     has no property, or while it still sits at the Rent Manager property, so it moves into its part once
 *     Leasing knows the unit (the morning read rewrites the move-outs it reads).
 *   - private.stamp_properties() carried whole from 2027-01-26-collections-unit-parts.sql, with the move-outs
 *     line using the new place.
 *   - Back-fill: every move-out at its Rent Manager property, or with none, is placed again.
 *
 * A group that holds the property still counts the move-out (a group holding a property holds its parts),
 * so filters by portfolio keep their counts. Apply after 2027-01-26-collections-unit-parts.sql and
 * 2027-01-28-compliance-move-out-places.sql. Run check-security.sql after.
 */
begin;

create or replace function private.compliance_move_out_place(loc integer, rm_id integer, unit_id integer, unit_name text, prop_name text) returns uuid
language sql stable security definer set search_path = public as $$
  select case when top.id is null then null
              else coalesce(private.part_for_rm_unit(loc, coalesce(rm_id, p.rm_property_id), unit_id, unit_name), top.id) end
    from (select private.property_for_rm(loc, rm_id, null, prop_name) as id) top
    left join properties p on p.id = top.id;
$$;
revoke all on function private.compliance_move_out_place(integer, integer, integer, text, text) from public, anon;
grant execute on function private.compliance_move_out_place(integer, integer, integer, text, text) to authenticated, service_role;

create or replace function private.fill_property_move_out() returns trigger
language plpgsql security definer set search_path = public as $$
declare found uuid;
begin
  if tg_op = 'INSERT' and new.property_id is not null then return new; end if;
  if tg_op = 'UPDATE' then
    if new.property_id is distinct from old.property_id then return new; end if;
    if new.property_id is not null
       and (new.location_id, new.rm_property_id, new.property, new.unit, new.rm_unit_id)
           is not distinct from (old.location_id, old.rm_property_id, old.property, old.unit, old.rm_unit_id)
       and exists (select 1 from properties p where p.id = new.property_id and p.parent_property_id is not null) then
      return new;
    end if;
  end if;
  found := private.compliance_move_out_place(new.location_id, new.rm_property_id, new.rm_unit_id, new.unit, new.property);
  if found is not null or tg_op = 'UPDATE' then new.property_id := found; end if;
  return new;
end;
$$;
revoke all on function private.fill_property_move_out() from public, anon;

drop trigger if exists compliance_move_outs_property on public.compliance_move_outs;
create trigger compliance_move_outs_property before insert or update on public.compliance_move_outs
  for each row execute function private.fill_property_move_out();

-- Stamping again, carried whole from 2027-01-26-collections-unit-parts.sql: move-outs are placed in their part too.
create or replace function private.stamp_properties() returns void
language plpgsql security definer set search_path = public as $$
begin
  update collections_cases        set property_id = private.collections_place(location_id, property_short, property_name, rm_unit_id, unit) where property_id is null;
  update collections_reviews      set property_id = private.collections_place(location_id, property_short, property_name, rm_unit_id, unit) where property_id is null;
  update collections_alloc_groups set property_id = private.property_for_rm(location_id, null, property_short, property_name) where property_id is null;
  update compliance_move_outs     set property_id = private.compliance_move_out_place(location_id, rm_property_id, rm_unit_id, unit, property) where property_id is null;
  update compliance_mr_cards      set property_id = private.property_for_appwork(aw_property_id) where property_id is null and aw_property_id is not null;
end;
$$;
revoke all on function private.stamp_properties() from public, anon;

-- Back-fill: every move-out that sits at its Rent Manager property, or has none, is placed again.
update public.compliance_move_outs m
   set property_id = private.compliance_move_out_place(m.location_id, m.rm_property_id, m.rm_unit_id, m.unit, m.property)
 where m.property_id is null
    or not exists (select 1 from public.properties p where p.id = m.property_id and p.parent_property_id is not null);

commit;

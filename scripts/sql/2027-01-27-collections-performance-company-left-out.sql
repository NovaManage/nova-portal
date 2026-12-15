/*
 * Collections › Performance: the management company's own properties stay off the figures (owner, Dec 15 2026).
 *
 * Until 2027-01-26 the Performance engine left them out by name in code (a list of its own: "nova realty
 * management", "south montgomery", "sbm general"). Since Performance counts each property under its
 * portfolio group (lib/collections-dashboard.ts dashboardPlaces), and the "Nova Realty" portfolio group on
 * live holds Nova Realty Management LLC, that property would have been counted. Nothing in the portal marks
 * a property as the company's own, so they go on the setting made for this, Collections setup › Left out of
 * Performance (`collections_settings.performance_excluded_properties`, "location:PropertyID"), as data, not
 * code. When the shared exclusion every module uses exists (workstream B6), these move to it.
 *
 * Only Rent Manager properties that are portal properties are added (one that isn't a portal property is
 * already left out); each by its own location and PropertyID, never across locations. Adding a key twice
 * is harmless: the list is made distinct. Safe to run again.
 *
 * Apply on live before the deploy of #85, after 2027-01-26-collections-unit-parts.sql.
 */
begin;

update public.collections_settings s
   set performance_excluded_properties = (
     select coalesce(array_agg(distinct k order by k), '{}')
       from (select unnest(coalesce(s.performance_excluded_properties, '{}')) as k
             union
             select r.location_id || ':' || r.property_id
               from public.rm_properties r
               join public.properties p on p.rm_location_id = r.location_id and p.rm_property_id = r.property_id
              where r.name ilike 'nova realty management%'
                 or r.name ilike 'south montgomery%'
                 or r.name ilike 'sbm general%') x);

-- What was left out, to check by eye before committing.
select performance_excluded_properties from public.collections_settings;

commit;

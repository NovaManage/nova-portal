/*
  The permission and property-limit checks, worked out once per query instead of once per row.

  Written and applied Nov 24 2026; dated after the files it builds on (the property scope and
  column-parts files, 2026-12-02-collections-cases-seen-fast.sql), so this folder applies in order.

  Why (owner, Nov 24 2026: "fix the property-limited and insurance slowdowns"): row level security
  and the hidden-column views call small functions for every row:
    - private.shows(part), "may this request see this field", asked by private.hidden_policies,
      hidden_claims, hidden_policy_allocations, hidden_renewal_cycles and seen_case_auto for every
      row of policies_seen, v_policy_list, v_coverage_gaps and the rest: about 0.5 ms each time as a
      signed-in person, several times a row;
    - private.rm_code_ok, rm_name_ok, property_ok, appwork_ok, payroll_ok, policy_ok, and through them
      case_ok, review_ok, tenant_ok, claim_ok, notice_ok, rec_ok, letter_ok, tub_order_ok: for
      someone limited to certain properties, every row of collections cases, reviews, events, calls,
      move-outs, tub jobs, claims and notices worked out the person's whole property list again
      (the recursive property list, Rent Manager codes and names) before answering for that one row,
      and case_ok, review_ok and tenant_ok looked the row's case, review or tenant up again too.

  What changes: nothing about who sees what. Each of these answers is kept for the rest of the
  current statement, keyed by the statement's start time and the request's own claims (who is
  asking, as what). Inside one statement the database reads one snapshot, so the answer could not
  change anyway; the next statement (the next request, or the next query of the same request) asks
  again. The property lists are kept as arrays and a row is checked with = ANY, which is what
  "IN (SELECT ...)" did for it. Every policy text is unchanged.

  Checked before applying, in one transaction that would have rolled back on any difference: every
  table with a property-limit policy (its visible rows) and every view in public (every row and
  column) hashed for every profile and the service role, before and after; on the test project also
  with temporary limits of each kind (a property, a Rent Manager location, a property group) on
  existing profiles, rolled back.
*/

-- ---------------------------------------------------------------- the memo
-- What this statement, for this request, has already been told. A value is kept as
-- "<key>#<answer>" in a transaction-local setting; one from another statement or another
-- person's claims never matches the key and is worked out again.
create or replace function private.memo_key() returns text
language sql stable set search_path = public as $$
  select statement_timestamp()::text || '|' || md5(coalesce(current_setting('request.jwt.claims', true), ''));
$$;

create or replace function private.memo_get(name text) returns text
language plpgsql stable set search_path = public as $$
declare v text := current_setting('nova.memo_' || name, true); k text := private.memo_key() || '#';
begin
  if v is not null and left(v, length(k)) = k then return substr(v, length(k) + 1); end if;
  return null;
end $$;

create or replace function private.memo_put(name text, val text) returns text
language plpgsql volatile set search_path = public as $$
begin
  perform set_config('nova.memo_' || name, private.memo_key() || '#' || coalesce(val, ''), true);
  return val;
end $$;

revoke all on function private.memo_key() from public, anon, authenticated;
revoke all on function private.memo_get(text) from public, anon, authenticated;
revoke all on function private.memo_put(text, text) from public, anon, authenticated;

-- ---------------------------------------------------------------- field parts
create or replace function private.shows(part text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare v text; r boolean;
begin
  -- The server's own client sees every field, as before.
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') = 'service_role' then
    return true;
  end if;
  v := private.memo_get('shows_' || md5(part));
  if v is not null then return v = 't'; end if;
  r := coalesce(private.can(part, 'view'), false);
  perform private.memo_put('shows_' || md5(part), case when r then 't' else 'f' end);
  return r;
end $$;

-- ---------------------------------------------------------------- property limits
create or replace function private.scope_all() returns boolean
language plpgsql stable security definer set search_path = public as $$
declare v text; r boolean;
begin
  v := private.memo_get('scope_all');
  if v is not null then return v = 't'; end if;
  r := coalesce(private.scope_all_for(auth.uid()), false);
  perform private.memo_put('scope_all', case when r then 't' else 'f' end);
  return r;
end $$;

-- The person's lists, once per statement. Codes and names are "<location>:<CODE>" (the location is
-- a number, so the first colon always ends it).
create or replace function private.scoped_property_array() returns uuid[]
language plpgsql stable security definer set search_path = public as $$
declare v text; a uuid[];
begin
  v := private.memo_get('props');
  if v is not null then return v::uuid[]; end if;
  select coalesce(array_agg(x), '{}') into a from private.scoped_property_ids() as x;
  perform private.memo_put('props', a::text);
  return a;
end $$;

create or replace function private.scoped_rm_location_array() returns integer[]
language plpgsql stable security definer set search_path = public as $$
declare v text; a integer[];
begin
  v := private.memo_get('rm_locs');
  if v is not null then return v::integer[]; end if;
  select coalesce(array_agg(x), '{}') into a from private.scoped_rm_locations() as x;
  perform private.memo_put('rm_locs', a::text);
  return a;
end $$;

create or replace function private.scoped_rm_code_keys() returns text[]
language plpgsql stable security definer set search_path = public as $$
declare v text; a text[];
begin
  v := private.memo_get('rm_codes');
  if v is not null then return v::text[]; end if;
  select coalesce(array_agg(c.location_id::text || ':' || c.key), '{}') into a from private.scoped_rm_codes() c where c.key is not null;
  perform private.memo_put('rm_codes', a::text);
  return a;
end $$;

create or replace function private.scoped_rm_name_keys() returns text[]
language plpgsql stable security definer set search_path = public as $$
declare v text; a text[];
begin
  v := private.memo_get('rm_names');
  if v is not null then return v::text[]; end if;
  select coalesce(array_agg(c.location_id::text || ':' || c.key), '{}') into a from private.scoped_rm_names() c where c.key is not null;
  perform private.memo_put('rm_names', a::text);
  return a;
end $$;

create or replace function private.scoped_appwork_array() returns bigint[]
language plpgsql stable security definer set search_path = public as $$
declare v text; a bigint[];
begin
  v := private.memo_get('aw');
  if v is not null then return v::bigint[]; end if;
  select coalesce(array_agg(x), '{}') into a from private.scoped_appwork_ids() as x;
  perform private.memo_put('aw', a::text);
  return a;
end $$;

create or replace function private.scoped_payroll_short_array() returns text[]
language plpgsql stable security definer set search_path = public as $$
declare v text; a text[];
begin
  v := private.memo_get('shorts');
  if v is not null then return v::text[]; end if;
  select coalesce(array_agg(x), '{}') into a from private.scoped_payroll_shorts() as x where x is not null;
  perform private.memo_put('shorts', a::text);
  return a;
end $$;

revoke all on function private.scoped_property_array() from public, anon;
revoke all on function private.scoped_rm_location_array() from public, anon;
revoke all on function private.scoped_rm_code_keys() from public, anon;
revoke all on function private.scoped_rm_name_keys() from public, anon;
revoke all on function private.scoped_appwork_array() from public, anon;
revoke all on function private.scoped_payroll_short_array() from public, anon;
grant execute on function private.scoped_property_array(), private.scoped_rm_location_array(), private.scoped_rm_code_keys(),
  private.scoped_rm_name_keys(), private.scoped_appwork_array(), private.scoped_payroll_short_array() to authenticated;

-- The row checks, the same tests against the kept lists. A null location or code matches nothing,
-- as before (a row it decides is not shown).
create or replace function private.rm_code_ok(loc integer, code text) returns boolean
language sql stable security definer set search_path = public as $$
  select private.scope_all()
      or loc = any(private.scoped_rm_location_array())
      or (loc::text || ':' || upper(code)) = any(private.scoped_rm_code_keys());
$$;

create or replace function private.rm_name_ok(loc integer, name text) returns boolean
language sql stable security definer set search_path = public as $$
  select private.scope_all()
      or loc = any(private.scoped_rm_location_array())
      or (loc::text || ':' || upper(name)) = any(private.scoped_rm_name_keys());
$$;

create or replace function private.property_ok(pid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select private.scope_all() or pid = any(private.scoped_property_array());
$$;

create or replace function private.appwork_ok(aw bigint) returns boolean
language sql stable security definer set search_path = public as $$
  select private.scope_all() or aw = any(private.scoped_appwork_array());
$$;

create or replace function private.payroll_ok(short text) returns boolean
language sql stable security definer set search_path = public as $$
  select private.scope_all() or upper(short) = any(private.scoped_payroll_short_array());
$$;

create or replace function private.policy_ok(pid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select private.scope_all() or exists (
    select 1 from policy_allocations a where a.policy_id = pid and a.property_id = any(private.scoped_property_array()));
$$;

-- Collections' own: the person's cases, reviews and tenants, once per statement, so a collections event,
-- call or Rent Manager write is checked against a list instead of looking its case up again for every row.
-- (Read here with the owner's rights, as case_ok and review_ok always read them.)
create or replace function private.scoped_case_id_array() returns uuid[]
language plpgsql stable security definer set search_path = public as $$
declare v text; a uuid[];
begin
  v := private.memo_get('cases');
  if v is not null then return v::uuid[]; end if;
  select coalesce(array_agg(c.id), '{}') into a from collections_cases c
   where c.location_id = any(private.scoped_rm_location_array())
      or (c.location_id::text || ':' || upper(c.property_short)) = any(private.scoped_rm_code_keys());
  perform private.memo_put('cases', a::text);
  return a;
end $$;

create or replace function private.scoped_review_id_array() returns uuid[]
language plpgsql stable security definer set search_path = public as $$
declare v text; a uuid[];
begin
  v := private.memo_get('reviews');
  if v is not null then return v::uuid[]; end if;
  select coalesce(array_agg(r.id), '{}') into a from collections_reviews r
   where r.location_id = any(private.scoped_rm_location_array())
      or (r.location_id::text || ':' || upper(r.property_short)) = any(private.scoped_rm_code_keys());
  perform private.memo_put('reviews', a::text);
  return a;
end $$;

-- "<location>:<tenant>" for every tenant with a case or a review the person may see.
create or replace function private.scoped_tenant_keys() returns text[]
language plpgsql stable security definer set search_path = public as $$
declare v text; a text[];
begin
  v := private.memo_get('tenants');
  if v is not null then return v::text[]; end if;
  select coalesce(array_agg(distinct k), '{}') into a from (
    select r.location_id::text || ':' || r.tenant_id::text as k from collections_reviews r
     where r.tenant_id is not null and r.id = any(private.scoped_review_id_array())
    union
    select c.location_id::text || ':' || c.tenant_id::text from collections_cases c
     where c.tenant_id is not null and c.id = any(private.scoped_case_id_array())) x;
  perform private.memo_put('tenants', a::text);
  return a;
end $$;

revoke all on function private.scoped_case_id_array() from public, anon;
revoke all on function private.scoped_review_id_array() from public, anon;
revoke all on function private.scoped_tenant_keys() from public, anon;
grant execute on function private.scoped_case_id_array(), private.scoped_review_id_array(), private.scoped_tenant_keys() to authenticated;

create or replace function private.case_ok(cid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select private.scope_all() or coalesce(cid = any(private.scoped_case_id_array()), false);
$$;

create or replace function private.review_ok(rid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select private.scope_all() or coalesce(rid = any(private.scoped_review_id_array()), false);
$$;

create or replace function private.tenant_ok(loc integer, tid integer) returns boolean
language sql stable security definer set search_path = public as $$
  select private.scope_all()
      or loc = any(private.scoped_rm_location_array())
      or coalesce((loc::text || ':' || tid::text) = any(private.scoped_tenant_keys()), false);
$$;

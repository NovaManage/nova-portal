/*
 * The weekly security check's rules, proven on planted violations (owner, Nov 2026). TEST project only.
 * One transaction that ends by raising RESULTS(...), so it always rolls back and leaves nothing behind.
 *
 * As the database is, every rule passes. Then, inside the transaction: a table without row level
 * security (1), a view without security_invoker (2), a table naming a property with no _scope policy
 * (8), a write rule View meets (11), a function that really reads the old role (10), and a table read
 * column by column with a column nobody granted and nothing hides on purpose (12, the gap that hid
 * every open invitation on live, Nov 25 2026). Also two
 * that only MENTION the old role, in a comment and in a quoted string, which rule 10 must not flag
 * (it flagged private.shows for a comment on live, and private.security_check() for its own pattern).
 * Each must show up in exactly its rule, and rule 10 must name only the function that reads the role.
 * Rule 13 (2027-01-26-shared-change-log.sql): the two write-granted tables with no change-log trigger fail it
 * (new tables are granted to signed-in people by default); one with a change-log trigger and one on
 * private.change_log_exempt do not.
 */
do $$
declare before text; after text; want text := '1,2,8,10,11,12,13'; r10 text; r12 text; r13 text;
begin
  select string_agg(rule::text, ',' order by rule) into before from private.security_check() where not ok;
  if before is not null then raise exception 'RESULTS(fail): rules already failing before any plant: %', before; end if;

  create table public.zz_plant_norls (id int);
  create view public.zz_plant_view as select 1 as x;
  create table public.zz_plant_w (id int, property_id uuid references public.properties(id));
  alter table public.zz_plant_w enable row level security;
  grant select, update on public.zz_plant_w to authenticated;
  create policy zz_w on public.zz_plant_w for update to authenticated using (private.can('insurance.policies', 'view'));
  create table public.zz_plant_cols (id int, shown text, forgotten text);
  alter table public.zz_plant_cols enable row level security;
  revoke all on public.zz_plant_cols from anon, authenticated;
  grant select (id, shown) on public.zz_plant_cols to authenticated;
  create table public.zz_plant_logged (id uuid primary key, name text);
  alter table public.zz_plant_logged enable row level security;
  grant select, insert, update on public.zz_plant_logged to authenticated;
  create trigger zz_plant_logged_log after insert or update or delete on public.zz_plant_logged
    for each row execute function private.log_keyed_changes('except', 'people', 'id');
  create table public.zz_plant_exempt (id int);
  alter table public.zz_plant_exempt enable row level security;
  grant select, insert on public.zz_plant_exempt to authenticated;
  insert into private.change_log_exempt (tbl, kind, why) values ('zz_plant_exempt', 'progress', 'A planted table.');
  create function private.zz_plant_comment() returns boolean language sql as $f$
    -- not the old profiles.role (owner's rule)
    select true; $f$;
  create function private.zz_plant_string() returns text language sql as $f$
    select 'current_role_is|has_module|module_access|role::text, it''s only words'::text; $f$;
  -- PL/pgSQL, whose body isn't checked when it is made: profiles.role itself is gone (2026-11-26-drop-old-roles.sql),
  -- and a SQL function reading it can't be created any more. Rule 10 reads the code, so it is caught the same.
  create function private.zz_plant_reads_role() returns boolean language plpgsql as $f$
    begin return (select p.role = 'admin' from public.profiles p limit 1); end $f$;

  select string_agg(rule::text, ',' order by rule) into after from private.security_check() where not ok;
  select detail into r10 from private.security_check() where rule = 10;
  select detail into r12 from private.security_check() where rule = 12;
  select detail into r13 from private.security_check() where rule = 13;
  raise exception 'RESULTS(%): planted rules failed: % (want %); rule 10 found: %; rule 12 found: %; rule 13 found: %',
    case when after = want and r10 = 'Functions deciding by the old role: private.zz_plant_reads_role'
              and r12 like '%: zz_plant_cols.forgotten'
              and r13 like '%: zz_plant_norls, zz_plant_w' then 'all ok' else 'fail' end,
    after, want, r10, r12, r13;
end $$;

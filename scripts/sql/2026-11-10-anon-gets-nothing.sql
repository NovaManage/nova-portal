/*
  anon gets nothing.

  Nearly every table and view carried full grants to anon (SELECT, INSERT, UPDATE,
  DELETE, TRUNCATE…). Row level security was the only thing between a signed-out
  caller and the data, and TRUNCATE is not subject to row level security at all.
  Nothing in the app reads a table signed out: the two things a signed-out visitor
  needs (an invitation's name, a reset link) are functions.

  - anon loses every privilege on every table and view in public, except the
    syd_* board, which is reached with its own key and keeps what it has.
  - authenticated loses TRUNCATE, REFERENCES and TRIGGER, which no page uses.
  - Tables made from now on are not granted to anon by default.
*/
do $$
declare r record;
begin
  for r in
    select c.oid::regclass as rel
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('r', 'v', 'm', 'p')
       and c.relname not like 'syd\_%'
  loop
    execute format('revoke all on %s from anon', r.rel);
    execute format('revoke truncate, references, trigger on %s from authenticated', r.rel);
  end loop;
end $$;

alter default privileges for role postgres in schema public revoke all on tables from anon;
alter default privileges for role postgres in schema public
  revoke truncate, references, trigger on tables from authenticated;

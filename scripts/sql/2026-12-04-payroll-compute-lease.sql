/*
  A claim on working out a pay run's stored state, so two servers never do the same work at once.

  Written and applied Nov 24 2026 (owner: "fix ... the two separate server issue").

  lib/payroll-cache cached() already works a run out once at a time on one server. Vercel runs the
  portal on several servers at once, and each could still work the same run out for the same stamp
  at the same moment: after a change, every open tab and the watcher on different servers did, which
  is how a 3-second guide became 158 seconds on Nov 24 2026. Now the first to ask claims it here; the
  others wait for its stored copy (payroll_run_cache) and work it out themselves only if none comes.

  A claim lasts at most two minutes: a server that stops half way never holds anyone up for longer.
  The table is read and written only through the two functions below, which only the server's own
  client (service_role) may call: the same client that reads and writes payroll_run_cache.
*/

create table if not exists private.payroll_compute_leases (
  -- "<kind>|<run id>|<audience>|<stamp>": one working-out of one stored state.
  key text primary key,
  -- Who holds it: a random id for one working-out, so only the holder lets it go early.
  holder text not null,
  until timestamptz not null
);
alter table private.payroll_compute_leases enable row level security;
revoke all on private.payroll_compute_leases from public, anon, authenticated;

/* true: the claim is the caller's (it was free, had run out, or is already theirs). false: someone
   else is working it out right now. */
create or replace function public.payroll_compute_claim(k text, who text, secs integer default 120)
returns boolean language plpgsql security definer set search_path = public as $$
declare got integer;
begin
  insert into private.payroll_compute_leases as l (key, holder, until)
  values (k, who, now() + make_interval(secs => least(greatest(secs, 5), 120)))
  on conflict (key) do update set holder = excluded.holder, until = excluded.until
   where l.until < now() or l.holder = excluded.holder;
  get diagnostics got = row_count;
  -- Claims long run out are of no use to anyone.
  delete from private.payroll_compute_leases where until < now() - interval '1 hour';
  return got > 0;
end $$;

create or replace function public.payroll_compute_release(k text, who text)
returns void language sql security definer set search_path = public as $$
  delete from private.payroll_compute_leases where key = k and holder = who;
$$;

revoke all on function public.payroll_compute_claim(text, text, integer) from public, anon, authenticated;
revoke all on function public.payroll_compute_release(text, text) from public, anon, authenticated;
grant execute on function public.payroll_compute_claim(text, text, integer) to service_role;
grant execute on function public.payroll_compute_release(text, text) to service_role;

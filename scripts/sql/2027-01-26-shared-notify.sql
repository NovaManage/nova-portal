/*
  One way to send a notice once (portal consistency sweep B6, Dec 15 2026; lib/notify/send.ts sendOnce).

  notify_sent holds one row per notice and address: the claim taken before the email goes, given back
  when it fails. Two runs at once can't both send (the primary key stops the second), and a failed send
  is tried again next time. Payroll's payroll_notifications_sent works this way for a pay run; this is
  the same for everything else (the weekly security check, the Collections Dashboard's morning email,
  and each module as it moves over: docs/portal-consistency-plan.md).

  Server only: the service-role client writes it after the caller's own check. Row level security is on
  with no policy, and signed-in people hold nothing on it, so no part of the permission catalog owns it
  (like cron_calls). It has no change-log trigger because nobody can write it (check-security rule 15).

  Apply on the test project, then the live project, and run check-security.sql after each.
*/
begin;

create table if not exists public.notify_sent (
  key text not null,
  address text not null,
  sent_at timestamptz not null default now(),
  primary key (key, address)
);
comment on table public.notify_sent is 'One row per notice and address sent (or being sent): lib/notify/send.ts sendOnce. Server only.';
alter table public.notify_sent enable row level security;
revoke all on public.notify_sent from public, anon, authenticated;
grant select, insert, delete on public.notify_sent to service_role;

commit;

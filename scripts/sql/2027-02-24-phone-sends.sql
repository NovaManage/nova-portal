/*
 * What a resident asks the receptionist to send them (owner, Jan 1 2027; lib/phone-sends): an account statement,
 * their lease, where their repairs stand, or the ways to pay. She saves the request, and /api/cron/phone-watch
 * emails it to the address Rent Manager has for that apartment's resident. Server only, like the other phone tables.
 */
begin;

create table if not exists public.phone_sends (
  id              bigint generated always as identity primary key,
  what            text not null check (what in ('statement', 'lease', 'repairs', 'payment_options')),
  caller_name     text,
  callback_number text,
  street_address  text not null,
  city            text,
  unit            text,
  status          text not null default 'new' check (status in ('new', 'sent', 'needs_person', 'test')),
  note            text,
  created_at      timestamptz not null default now(),
  processed_at    timestamptz
);
create index if not exists phone_sends_status_idx on public.phone_sends (status, created_at);
alter table public.phone_sends enable row level security;
revoke all on public.phone_sends from public, anon, authenticated;
grant select, insert, update, delete on public.phone_sends to service_role;

-- Empty: nothing is sent. "resident": to the email on file. An email address: everything goes there, to try it out.
alter table public.phone_settings add column if not exists sends_to text;

commit;

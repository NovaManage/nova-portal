/*
 * What the receptionist tells someone looking to rent (owner, Jan 1 2027; lib/phone-apartments): one row, the
 * apartments Leasing offers by building and bedrooms, and how to apply. Filled every 20 minutes with the accounts
 * by /api/cron/phone-directory. The server's only, like the other phone tables. phone_sends gains the application link.
 */
begin;

create table if not exists public.phone_apartments (
  id         boolean primary key default true check (id),
  apartments jsonb not null default '[]',
  facts      jsonb not null default '{}',
  read_at    timestamptz not null
);
alter table public.phone_apartments enable row level security;
revoke all on public.phone_apartments from public, anon, authenticated;
grant select, insert, update, delete on public.phone_apartments to service_role;

alter table public.phone_sends drop constraint if exists phone_sends_what_check;
alter table public.phone_sends add constraint phone_sends_what_check check (what in ('statement', 'lease', 'repairs', 'payment_options', 'app_setup', 'cashpay', 'office', 'apply'));

commit;

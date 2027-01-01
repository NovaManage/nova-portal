/*
 * What a resident sees on an email the receptionist sent them (owner, Jan 1 2027; lib/phone-sends): it comes from
 * their own manager, or from the service address, sent by the mailbox allowed to use it. And what the tenant app
 * asks for: the company code and each location's community name. The values are typed into the row, never here.
 */
begin;
alter table public.phone_settings add column if not exists service_email text;
alter table public.phone_settings add column if not exists service_mailbox text;
alter table public.phone_settings add column if not exists app_code text;
alter table public.phone_settings add column if not exists communities jsonb not null default '{}';
commit;

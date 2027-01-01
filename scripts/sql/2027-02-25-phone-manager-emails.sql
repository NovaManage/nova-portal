/*
 * Where a resident's reply to something the receptionist sent goes (owner, Jan 1 2027; lib/phone-sends): each
 * manager's name as Rent Manager has it, to their email. The names and addresses are typed into the row, never here.
 */
begin;
alter table public.phone_settings add column if not exists manager_emails jsonb not null default '{}';
commit;

/*
 * A caller can have the open apartments texted, or emailed to a tenant's address on file (owner's test call, Jan 1
 * 2027: "can you send me the available units?"). details: what they are looking for (place, size, town, rent).
 */
begin;
alter table public.phone_sends add column if not exists details jsonb;
alter table public.phone_sends drop constraint if exists phone_sends_what_check;
alter table public.phone_sends add constraint phone_sends_what_check check (what in ('statement', 'lease', 'repairs', 'payment_options', 'app_setup', 'cashpay', 'office', 'apply', 'apartments'));
commit;

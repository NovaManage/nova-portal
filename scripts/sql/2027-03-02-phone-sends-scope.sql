/*
 * phone_sends names a tenant since 2027-02-27, so it says who may read it like phone_accounts does: nobody signed
 * in, even if a grant is ever added (check-security.sql rule 8). Nothing changes today; the table had no grants.
 */
drop policy if exists phone_sends_scope on public.phone_sends;
create policy phone_sends_scope on public.phone_sends as restrictive for all to authenticated using (false) with check (false);

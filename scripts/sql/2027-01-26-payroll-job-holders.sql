/*
 * Payroll: who holds the payroll jobs on Permissions › Jobs, for Payroll's emails (consistency plan B2).
 *
 * Payroll sent the exception reviewer's email to payroll_settings.review_email and the approver's link to
 * tovi_email / tovi_name, so changing a job's holder on Permissions › Jobs changed nothing. Payroll now asks
 * this function first and falls back to the old setting only while a job has nobody.
 *
 * job_assignments is readable only with Permissions › Jobs, and profiles' emails are not every payroll
 * user's to read, so this is a security definer function that returns only the payroll jobs' holders,
 * and only to the server's own client or someone who can see a payroll page. Same rule as
 * security_check_recipients / inventory_lead_recipients: a person with an account while they are active,
 * else the job's outside address (the approver can be someone without an account).
 */
create or replace function public.payroll_job_holders()
returns table (job_key text, email text, name text)
language sql stable security definer set search_path = public as $$
  select j.job_key,
         coalesce(case when p.active then p.email end, j.external_email),
         coalesce(case when p.active then p.full_name end, j.external_name)
    from job_assignments j left join profiles p on p.id = j.profile_id
   where j.job_key in ('exception_reviewer', 'run_preparer', 'approver', 'overseer')
     and coalesce(case when p.active then p.email end, j.external_email) is not null
     and (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') = 'service_role'
          or private.can_any(array['payroll.overview', 'payroll.runs', 'payroll.setup'], 'view'));
$$;
revoke all on function public.payroll_job_holders() from public, anon;
grant execute on function public.payroll_job_holders() to authenticated, service_role;

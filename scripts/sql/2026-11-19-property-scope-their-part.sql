/*
 * Permissions, part 4 (property scope), step 4: a limited person sees THEIR PART of Pay runs,
 * Policies, Renewals, Insurance reports and Collections performance, instead of nothing
 * (owner, Nov 2026).
 *
 * Until now those areas were closed to anyone limited to certain properties (limited_cap
 * 'none', 2026-11-17-property-scope-whole-areas.sql), because their records cover every
 * property at once. The portal can now show a limited person only their properties' part of
 * them (lib/permissions/scope-part, lib/insurance-part, lib/payroll-part,
 * lib/collections-performance-data performancePart), so they get a new cap, 'part':
 *
 *   - Their level is at most View, and every action in the area is refused: exactly as the
 *     'view' cap does (private.capped). Nothing they can change grows.
 *   - In code, every check of these areas refuses a limited person (refusal() in
 *     lib/permissions/server.ts) unless the reader says it shows only their part, having cut
 *     what it read down to their scope. So a page or route that reads the area whole keeps
 *     refusing them.
 *   - In the database, nothing whole becomes readable to them: every table below holds a
 *     whole policy's (or renewal's) figures, words or files, and is made readable only by
 *     people with no limit — the same rule the mixed tables already have (cash_events,
 *     finance_agreement_policies, change_log, every payroll_* run table, the collections
 *     dashboard runs). The views over them are security_invoker, so they return nothing to a
 *     limited person either. What stays readable with their own session is what is already
 *     theirs by property: policy_allocations, accrual_entries and their own policy_finance_terms
 *     (by their allocation), policy_notices, claims and the rest, each by its own _scope rule.
 *     The descriptive words of their policies (number, type, carrier, dates, state) and their
 *     renewals' stage are read for them on the server, after the area check, never an amount.
 *
 * Unlimited people are unaffected: every rule below is `scope_all()` first.
 *
 * ORDER: this goes after 2026-11-17-property-scope*.sql and
 * 2026-11-18-rm-property-source.sql, which made the caps and _scope rules it changes. And
 * apply it only once the code that ships with it is live. The code alone changes
 * nothing for anyone (the areas are still closed to limited people); this file alone would let
 * older code read these areas whole for them with the service client.
 *
 * After applying: run scripts/sql/check-security.sql.
 */
begin;

/* ------------------------------------------------------------------ the cap */

do $$
declare c text;
begin
  for c in select conname from pg_constraint
            where conrelid = 'public.perm_catalog'::regclass and contype = 'c'
              and pg_get_constraintdef(oid) like '%limited_cap%' loop
    execute format('alter table public.perm_catalog drop constraint %I', c);
  end loop;
end $$;
alter table public.perm_catalog add constraint perm_catalog_limited_cap_check
  check (limited_cap in ('none', 'view', 'part'));

-- 'view' and 'part' cap an area or field at View and refuse its actions; anything else
-- (including a cap this function doesn't know) closes it. Same answers as before for 'none'
-- and 'view'.
create or replace function private.capped(lvl text, cap text, kind text)
returns text language sql immutable as $$
  select case when cap is null then lvl
              when cap in ('view', 'part') and kind <> 'action' then case when lvl = 'edit' then 'view' else lvl end
              else 'none' end;
$$;

update public.perm_catalog set limited_cap = 'part'
 where kind = 'area' and key in ('payroll.runs', 'insurance.policies', 'insurance.renewals', 'insurance.reports',
                                 'collections.performance');

/* ---------------------------------------------- whole policies: unlimited only */

-- A policy's own row (its total premium, taxes, fees, notes), its documents, its ledger
-- manifests and links, and everything about its renewal (quotes, comparisons, broker emails,
-- briefs, tasks) are for every property on it. Before this file a limited person could not
-- read them at all (no Policies, no Renewals); they still can't.
do $$
declare t text;
begin
  foreach t in array array[
    'policies', 'policy_documents', 'policy_actions', 'policy_links',
    'renewal_cycles', 'renewal_reminders_sent', 'renewal_quotes', 'renewal_briefs', 'renewal_comparisons',
    'renewal_events', 'renewal_side_by_side', 'renewal_tasks', 'quote_comparisons', 'broker_emails',
    'quote_documents', 'quote_exclusions', 'quote_revisions', 'quote_standards', 'quote_sublimits'] loop
    execute format('drop policy if exists %I on public.%I', t || '_scope', t);
    execute format('create policy %I on public.%I as restrictive for all to authenticated '
      || 'using ((select private.scope_all())) with check ((select private.scope_all()))', t || '_scope', t);
  end loop;
end $$;

-- Policy files (declarations, schedules, quotes) list every property on the policy.
drop policy if exists policy_docs_scope on storage.objects;
create policy policy_docs_scope on storage.objects as restrictive for all to authenticated
  using (bucket_id <> 'policy-documents' or (select private.scope_all()))
  with check (bucket_id <> 'policy-documents' or (select private.scope_all()));

commit;

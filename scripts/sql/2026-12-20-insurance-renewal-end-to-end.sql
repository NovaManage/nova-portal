/*
 * Renewals end to end (owner, Dec 2 2026). The renewal audit found steps that started but never
 * finished; the owner approved every fix:
 *
 *   quote_review_answers    the broker's answer to each point of a quote's review: confirmed, corrected
 *                           (the corrected fact is written to the quote itself), accepted as it is with a
 *                           reason, or still open. An answered point stops counting as one to check.
 *   renewal_quotes.policy_check
 *                           the issued policy checked against the chosen quote, kept apart from the binder's
 *                           check (bind_check): checking one overwrote the other.
 *   broker_email_kind       quote_questions (the questions on a quote) and bind_correction (asking for a
 *                           corrected binder or policy), so each is followed up until it is answered.
 *   policy_coverage_terms   what was agreed for a policy at its renewal (the chosen quote's exclusions,
 *                           sub-limits, standards, additional insured and the broker's answers), so next
 *                           year's review starts from it.
 *   renewal_learnings       what the renewals show about how Nova chooses and what it accepts, and the
 *                           changes to Our standards that follow from it, each kept until someone applies
 *                           or dismisses it.
 *   the checklist           three new lines: other brokers told, the issued policy checked, and the new
 *                           policy finished and live.
 */
begin;

/* ------------------------------------------------------------- answers to a quote's review */

create table if not exists public.quote_review_answers (
  id           uuid primary key default gen_random_uuid(),
  quote_id     uuid not null references public.renewal_quotes(id) on delete cascade,
  -- Which point (lib/renewal-review.ts gives each one a key: excl:list, std:<id>, sub:<id>, ai, cover, …).
  point_key    text not null,
  -- The point as it read when it was answered, so the answer still makes sense after the point is gone.
  point_text   text not null,
  outcome      text not null check (outcome in ('confirmed', 'corrected', 'accepted', 'open')),
  -- The corrected fact, when the broker corrected it: { amount } for a sub-limit, { status } for a
  -- standard, { value } for additional insured, { coverage } for cover, { excluded } for an exclusion.
  value        jsonb,
  note         text,
  -- The questions email it answers, when there was one.
  email_id     uuid references public.broker_emails(id) on delete set null,
  answered_at  timestamptz not null default now(),
  answered_by  uuid,
  unique (quote_id, point_key)
);
alter table public.quote_review_answers enable row level security;
drop policy if exists quote_review_answers_read on public.quote_review_answers;
create policy quote_review_answers_read on public.quote_review_answers for select to authenticated
  using ((select private.can_any(array['insurance.renewals.quotes'], 'view')));
drop policy if exists quote_review_answers_insert on public.quote_review_answers;
create policy quote_review_answers_insert on public.quote_review_answers for insert to authenticated
  with check ((select private.can('insurance.renewals.quotes', 'edit')));
drop policy if exists quote_review_answers_update on public.quote_review_answers;
create policy quote_review_answers_update on public.quote_review_answers for update to authenticated
  using ((select private.can('insurance.renewals.quotes', 'edit')))
  with check ((select private.can('insurance.renewals.quotes', 'edit')));
drop policy if exists quote_review_answers_delete on public.quote_review_answers;
create policy quote_review_answers_delete on public.quote_review_answers for delete to authenticated
  using ((select private.can('insurance.renewals.quotes', 'edit')));
-- A whole renewal's records are for people with no property limit, as the rest of quote_* are.
drop policy if exists quote_review_answers_scope on public.quote_review_answers;
create policy quote_review_answers_scope on public.quote_review_answers as restrictive for all to authenticated
  using ((select private.scope_all())) with check ((select private.scope_all()));
grant select, insert, update, delete on public.quote_review_answers to authenticated;
revoke all on public.quote_review_answers from anon;

/* ------------------------------------------------------------- the issued policy's own check */

alter table public.renewal_quotes add column if not exists policy_check jsonb;
alter table public.renewal_quotes add column if not exists policy_checked_at timestamptz;
alter table public.renewal_quotes add column if not exists policy_checked_by uuid;
-- Signed-in people hold select and update on the whole of renewal_quotes, so the new columns need no grant of their own.

/* ------------------------------------------------------------- two more kinds of broker email */

alter type public.broker_email_kind add value if not exists 'quote_questions';
alter type public.broker_email_kind add value if not exists 'bind_correction';

/* ------------------------------------------------------------- what was agreed, kept on the policy */

create table if not exists public.policy_coverage_terms (
  policy_id          uuid primary key references public.policies(id) on delete cascade,
  quote_id           uuid references public.renewal_quotes(id) on delete set null,
  cycle_id           uuid references public.renewal_cycles(id) on delete set null,
  -- [{ id, name }] each exclusion on the chosen quote
  exclusions         jsonb not null default '[]',
  -- [{ id, name, amount }] each sub-limit as agreed (null amount: not stated)
  sublimits          jsonb not null default '[]',
  -- [{ id, name, status }] met / not_met / null (not shown)
  standards          jsonb not null default '[]',
  additional_insured boolean,
  -- [{ point, outcome, note, at }] the broker's answers to the review
  answers            jsonb not null default '[]',
  recorded_at        timestamptz not null default now(),
  recorded_by        uuid
);
alter table public.policy_coverage_terms enable row level security;
drop policy if exists policy_coverage_terms_read on public.policy_coverage_terms;
create policy policy_coverage_terms_read on public.policy_coverage_terms for select to authenticated
  using ((select private.can_any(array['insurance.policies.details', 'insurance.renewals.quotes', 'insurance.renewals.work'], 'view')));
drop policy if exists policy_coverage_terms_insert on public.policy_coverage_terms;
create policy policy_coverage_terms_insert on public.policy_coverage_terms for insert to authenticated
  with check ((select private.can('insurance.policies.details', 'edit')));
drop policy if exists policy_coverage_terms_update on public.policy_coverage_terms;
create policy policy_coverage_terms_update on public.policy_coverage_terms for update to authenticated
  using ((select private.can('insurance.policies.details', 'edit')))
  with check ((select private.can('insurance.policies.details', 'edit')));
drop policy if exists policy_coverage_terms_delete on public.policy_coverage_terms;
create policy policy_coverage_terms_delete on public.policy_coverage_terms for delete to authenticated
  using ((select private.can('insurance.policies.details', 'edit')));
drop policy if exists policy_coverage_terms_scope on public.policy_coverage_terms;
create policy policy_coverage_terms_scope on public.policy_coverage_terms as restrictive for all to authenticated
  using ((select private.scope_all())) with check ((select private.scope_all()));
grant select, insert, update, delete on public.policy_coverage_terms to authenticated;
revoke all on public.policy_coverage_terms from anon;

/* ------------------------------------------------------------- learning from the renewals */

create table if not exists public.renewal_learnings (
  id           uuid primary key default gen_random_uuid(),
  made_at      timestamptz not null default now(),
  made_by      uuid,
  -- How many renewals and quotes it was drawn from.
  renewals     int not null default 0,
  quotes       int not null default 0,
  -- What Claude read in them: how Nova chooses, what it accepts, what it asks about.
  summary      text,
  -- The counts it was drawn from (lib/renewal-learning learnFacts), shown beside the suggestions.
  facts        jsonb,
  -- [{ id, kind, action, target_id, name, proposed, why, evidence, status, decided_at, decided_by }]
  suggestions  jsonb not null default '[]',
  model        text,
  cost         numeric
);
alter table public.renewal_learnings enable row level security;
drop policy if exists renewal_learnings_read on public.renewal_learnings;
create policy renewal_learnings_read on public.renewal_learnings for select to authenticated
  using ((select private.can_any(array['insurance.renewals.standards'], 'view')));
drop policy if exists renewal_learnings_insert on public.renewal_learnings;
create policy renewal_learnings_insert on public.renewal_learnings for insert to authenticated
  with check ((select private.can('insurance.renewals.standards', 'edit')));
drop policy if exists renewal_learnings_update on public.renewal_learnings;
create policy renewal_learnings_update on public.renewal_learnings for update to authenticated
  using ((select private.can('insurance.renewals.standards', 'edit')))
  with check ((select private.can('insurance.renewals.standards', 'edit')));
drop policy if exists renewal_learnings_delete on public.renewal_learnings;
create policy renewal_learnings_delete on public.renewal_learnings for delete to authenticated
  using ((select private.can('insurance.renewals.standards', 'edit')));
-- Drawn from every renewal, so only for people with no property limit.
drop policy if exists renewal_learnings_scope on public.renewal_learnings;
create policy renewal_learnings_scope on public.renewal_learnings as restrictive for all to authenticated
  using ((select private.scope_all())) with check ((select private.scope_all()));
grant select, insert, update, delete on public.renewal_learnings to authenticated;
revoke all on public.renewal_learnings from anon;

/* ------------------------------------------------------------- the checklist's new lines */

create or replace function private.seed_renewal_tasks() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into renewal_tasks (cycle_id, sort, label, detail, auto_key) values
    -- 1. Ask the current broker
    (new.id,  10, 'Expiring policy document on file',
     'The quotes are compared with it, and a broker can''t quote like for like without it.', 'policy_doc'),
    (new.id,  40, 'Current broker asked for their best quote, loss runs and market list', null, 'incumbent_asked'),
    -- 2. The current broker's quotes
    (new.id,  50, 'Current broker''s quote or quotes received', null, 'incumbent_quoted'),
    (new.id,  55, 'Five years of loss runs filed on the policy',
     'Kept on the policy, so next year''s renewal finds them.', 'loss_runs'),
    (new.id,  60, 'Market list received from the current broker',
     'Which carriers they approached, so other brokers don''t go to the same ones.', 'market_list'),
    (new.id,  65, 'Their quotes compared with the expiring policy', null, 'incumbent_compared'),
    (new.id,  70, 'Other brokers asked for competing quotes (or not shopped further)', null, 'others_asked'),
    -- 3. Other brokers' quotes
    (new.id,  80, 'Other brokers'' quotes received', null, 'others_quoted'),
    (new.id,  90, 'Every quote compared with the expiring policy and the others', null, 'coverage_compared'),
    (new.id,  95, 'Every quote reviewed with its broker: every point answered', null, 'quotes_reviewed'),
    -- 4. Chance to beat
    (new.id, 100, 'Current broker given the chance to beat a cheaper quote', null, 'match_not_needed'),
    -- 5. Choose
    (new.id, 110, 'Best quote chosen, with the reason', null, 'decided'),
    -- 6. Bind and finish
    (new.id, 120, 'Bound, and the new policy entered', null, 'bound'),
    (new.id, 125, 'Binder checked against the quote', null, 'bind_checked'),
    (new.id, 130, 'Binder received from the broker',
     'Proof the cover is in force while the policy itself is being issued.', 'binder_received'),
    (new.id, 135, 'Other brokers told they were not chosen', null, 'others_told'),
    (new.id, 140, 'Issued policy received and filed', null, 'policy_received'),
    (new.id, 142, 'Issued policy checked against the quote', null, 'policy_checked'),
    (new.id, 145, 'New policy finished and live', 'Its payments are on the schedule only once it is live.', 'policy_live');
  return new;
end;
$$;
revoke all on function private.seed_renewal_tasks() from public, anon, authenticated;

-- Renewals still open get the new lines; finished ones keep their checklist as their record.
update renewal_tasks t set label = 'Every quote reviewed with its broker: every point answered'
  from renewal_cycles c where c.id = t.cycle_id and c.closed_at is null and t.sort = 95;
insert into renewal_tasks (cycle_id, sort, label, detail, auto_key)
select c.id, v.sort, v.label, v.detail, v.auto_key
  from renewal_cycles c
  cross join (values (135, 'Other brokers told they were not chosen', null, 'others_told'),
                     (142, 'Issued policy checked against the quote', null, 'policy_checked'),
                     (145, 'New policy finished and live', 'Its payments are on the schedule only once it is live.', 'policy_live'))
       as v(sort, label, detail, auto_key)
 where c.closed_at is null
   and not exists (select 1 from renewal_tasks t where t.cycle_id = c.id and t.sort = v.sort);

commit;

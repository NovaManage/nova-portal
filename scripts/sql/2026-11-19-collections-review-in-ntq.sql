/*
 * Collections: the monthly review kicks off the NTQ (owner, Nov 2026).
 *
 *   - The review runs on the 15th, moved to the Monday after when it falls on a weekend,
 *     and on a Friday too unless Setup says otherwise (review_friday_to_monday).
 *   - Section 8 tenants (a Section 8 recurring charge) are not on the 15th's review. They
 *     have a run of their own the next weekday (collections_cycles.kind = 'section8'), and
 *     every one goes to the attorney as an intake.
 *   - An intake: a NTQ case the attorney does from the start, from an intake Nova fills
 *     out (collections_cases.intake; collections_reviews.decision 'intake'). The eviction
 *     is started in Rent Manager; no NTQ letter, no fee, no marshal.
 *   - Each review row keeps the promises found in the notes checked against the payments
 *     (promise_checks), the history-note attachments read and judged (attachments), and,
 *     for a tenant skipped last month, why (skipped_before).
 *
 * Only columns and constraints: the tables keep their row level security, policies and
 * table-level grants, which cover new columns.
 */
begin;

alter table public.collections_settings
  add column if not exists review_friday_to_monday boolean not null default true;

alter table public.collections_cycles
  add column if not exists kind text not null default 'regular';
alter table public.collections_cycles drop constraint if exists collections_cycles_kind_check;
alter table public.collections_cycles add constraint collections_cycles_kind_check check (kind in ('regular', 'section8'));
-- One run of each kind a month (was one a month).
alter table public.collections_cycles drop constraint if exists collections_cycles_month_key;
alter table public.collections_cycles drop constraint if exists collections_cycles_month_kind_key;
alter table public.collections_cycles add constraint collections_cycles_month_kind_key unique (month, kind);

alter table public.collections_reviews
  add column if not exists s8_tenant boolean not null default false,
  add column if not exists promise_checks jsonb not null default '[]'::jsonb,
  add column if not exists attachments jsonb not null default '[]'::jsonb,
  add column if not exists skipped_before jsonb;
alter table public.collections_reviews drop constraint if exists collections_reviews_decision_check;
alter table public.collections_reviews add constraint collections_reviews_decision_check
  check (decision = any (array['ntq', 'wait', 'skip', 'intake']));

alter table public.collections_cases
  add column if not exists intake boolean not null default false;

commit;

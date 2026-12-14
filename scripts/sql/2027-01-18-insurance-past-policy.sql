/*
 * Insurance: a past policy, for the record (owner, Dec 14 2026).
 *
 * A claim needs a policy, and a lawsuit can arrive years after the term it is about, for a policy that
 * ended before the portal tracked it. Such a policy is entered for the record only: kept so its claims
 * have a term to sit on and so it can be linked as the earlier term of a policy the portal tracks. The
 * owner asked for no portal start date ("let the user add policies dated back as early as they want");
 * instead a past policy must end on or before the start of the earliest policy linked as its successor.
 *
 *   policies.record_only   true for a past policy. It is always a draft (is_draft), so every place that
 *                          posts money, schedules payments, opens renewals or estimates them already
 *                          leaves it out, and it can never go live: the check below refuses
 *                          is_draft = false on it (goLive refuses first, in plain words).
 *
 * Links (policy_links) that touch a past policy are checked here, not only on screen:
 *   - a past policy that came before another ends on or before the other's effective date (a term ends
 *     on the day the next one starts);
 *   - a past policy never comes after a policy the portal tracks;
 *   - changing a past policy's dates is checked against its links the same way.
 *
 * Views: policies_seen and v_policy_list carry record_only (added at the end, so nothing reading them
 * changes); v_policy_list says 'past' for it instead of 'draft'; v_import_completeness leaves it out, so
 * it is not on the Worklist or in the renewals' list of drafts still missing fields.
 *
 * The column is granted with the other policy columns (they are granted column by column), and listed in
 * lib/permissions/columns.ts under Policies › Details. Applied to the test project and then live.
 */
begin;

alter table public.policies add column if not exists record_only boolean not null default false;

alter table public.policies drop constraint if exists policies_record_only_is_draft;
alter table public.policies add constraint policies_record_only_is_draft
  check (not record_only or is_draft);

grant select (record_only), insert (record_only), update (record_only) on public.policies to authenticated;

-- Why a link between these two policies can't stand, or null. Reads both policies whatever the person
-- may see (security definer), so a link is never let through because one side was hidden.
create or replace function private.past_policy_link_problem(pred uuid, succ uuid) returns text
language plpgsql stable security definer set search_path = public as $$
declare p record; s record;
begin
  select policy_number, expiration_date, record_only into p from policies where id = pred;
  select policy_number, effective_date, record_only into s from policies where id = succ;
  if p is null or s is null then return null; end if;
  if s.record_only and not p.record_only then
    return format('%s is a past policy, for the record: it can''t come after %s, which the portal tracks.',
      s.policy_number, p.policy_number);
  end if;
  if p.record_only and p.expiration_date > s.effective_date then
    return format('%s is a past policy, for the record, so it has to end by %s, when %s starts. It ends %s.',
      p.policy_number, to_char(s.effective_date, 'FMMonth FMDD, YYYY'), s.policy_number,
      to_char(p.expiration_date, 'FMMonth FMDD, YYYY'));
  end if;
  return null;
end;
$$;

create or replace function private.check_past_policy_link() returns trigger
language plpgsql security definer set search_path = public as $$
declare why text;
begin
  why := private.past_policy_link_problem(new.predecessor_id, new.successor_id);
  if why is not null then raise exception '%', why; end if;
  return new;
end;
$$;

drop trigger if exists policy_links_past_policy on public.policy_links;
create trigger policy_links_past_policy before insert or update on public.policy_links
  for each row execute function private.check_past_policy_link();

-- A past policy's dates (or a policy's start, when a past policy comes before it) changed: every link
-- touching it must still hold.
create or replace function private.check_past_policy_dates() returns trigger
language plpgsql security definer set search_path = public as $$
declare l record; why text;
begin
  if new.effective_date is not distinct from old.effective_date
     and new.expiration_date is not distinct from old.expiration_date
     and new.record_only is not distinct from old.record_only then
    return new;
  end if;
  for l in select predecessor_id, successor_id from policy_links
            where predecessor_id = new.id or successor_id = new.id loop
    why := private.past_policy_link_problem(l.predecessor_id, l.successor_id);
    if why is not null then raise exception '%', why; end if;
  end loop;
  return new;
end;
$$;

drop trigger if exists policies_past_policy_dates on public.policies;
create trigger policies_past_policy_dates after update on public.policies
  for each row execute function private.check_past_policy_dates();

create or replace view public.policies_seen with (security_invoker = on) as
 SELECT t.id,
    t.policy_number,
    t.carrier_id,
    t.brokerage_id,
    t.broker_contact_id,
    t.policy_type_id,
    t.effective_date,
    t.expiration_date,
    h.total_premium,
    t.pay_type,
    t.status,
    t.cancellation_date,
    t.cancellation_basis,
    h.expected_refund,
    h.actual_refund_amount,
    t.refund_received_date,
    t.notes,
    t.created_at,
    t.created_by,
    t.updated_at,
    t.updated_by,
    t.is_draft,
    t.source_row,
    h.taxes_and_fees,
    t.record_only
   FROM (policies t
     LEFT JOIN LATERAL private.hidden_policies(t.id) h(total_premium, expected_refund, actual_refund_amount, taxes_and_fees) ON (true));

create or replace view public.v_policy_list with (security_invoker = on) as
 SELECT pol.id,
    pol.policy_number,
    pol.effective_date,
    pol.expiration_date,
    (private.hidden_policies(pol.id)).total_premium AS total_premium,
    (private.hidden_policies(pol.id)).taxes_and_fees AS taxes_and_fees,
    pol.pay_type,
    pol.status,
    pol.is_draft,
    pol.source_row,
    pol.notes,
    c.name AS carrier,
    b.name AS brokerage,
    pt.code AS policy_type,
    (pt.category)::text AS category,
    (pol.expiration_date - CURRENT_DATE) AS days_to_expiry,
        CASE
            WHEN pol.record_only THEN 'past'::text
            WHEN pol.is_draft THEN 'draft'::text
            WHEN (pol.status = 'rewritten'::policy_status) THEN 'rewritten'::text
            WHEN (pol.status = 'cancelled'::policy_status) THEN 'cancelled'::text
            WHEN (pol.expiration_date < CURRENT_DATE) THEN 'expired'::text
            WHEN (pol.effective_date > CURRENT_DATE) THEN 'upcoming'::text
            ELSE 'in force'::text
        END AS effective_status,
    (EXISTS ( SELECT 1
           FROM policy_links l
          WHERE (l.predecessor_id = pol.id))) AS has_successor,
    pol.record_only
   FROM (((policies pol
     LEFT JOIN carriers c ON ((c.id = pol.carrier_id)))
     LEFT JOIN brokerages b ON ((b.id = pol.brokerage_id)))
     JOIN policy_types pt ON ((pt.id = pol.policy_type_id)));

create or replace view public.v_import_completeness with (security_invoker = on) as
 SELECT pol.id AS policy_id,
    pol.source_row,
    pol.policy_number,
    c.name AS carrier,
    pt.code AS policy_type,
    pol.effective_date,
    (private.hidden_policies(pol.id)).total_premium AS total_premium,
    pol.is_draft,
    array_remove(ARRAY[
        CASE
            WHEN (pol.pay_type IS NULL) THEN 'pay type'::text
            ELSE NULL::text
        END,
        CASE
            WHEN (EXISTS ( SELECT 1
               FROM policy_allocations pa
              WHERE ((pa.policy_id = pol.id) AND ((private.hidden_policy_allocations(pa.id)).premium IS NULL)))) THEN 'premium breakdown per property'::text
            ELSE NULL::text
        END,
        CASE
            WHEN ((pol.pay_type = 'financed'::pay_type) AND (NOT (EXISTS ( SELECT 1
               FROM policy_finance_terms ft
              WHERE (ft.active AND ((ft.policy_id = pol.id) OR (EXISTS ( SELECT 1
                       FROM finance_agreement_policies m
                      WHERE ((m.finance_terms_id = ft.id) AND (m.policy_id = pol.id)))))))))) THEN 'finance terms'::text
            ELSE NULL::text
        END,
        CASE
            WHEN ((pol.pay_type = 'carrier_installment'::pay_type) AND (NOT (EXISTS ( SELECT 1
               FROM cash_events ce
              WHERE (ce.policy_id = pol.id))))) THEN 'installment schedule'::text
            ELSE NULL::text
        END,
        CASE
            WHEN (NOT (EXISTS ( SELECT 1
               FROM policy_documents d
              WHERE ((d.policy_id = pol.id) AND d.active AND (d.kind = 'policy'::document_kind))))) THEN 'policy document'::text
            ELSE NULL::text
        END,
        CASE
            WHEN ((pol.policy_number IS NULL) OR (pol.policy_number ~~ 'UNKNOWN-%'::text)) THEN 'policy number'::text
            ELSE NULL::text
        END,
        CASE
            WHEN (pol.carrier_id IS NULL) THEN 'carrier'::text
            ELSE NULL::text
        END], NULL::text) AS missing
   FROM ((policies pol
     LEFT JOIN carriers c ON ((c.id = pol.carrier_id)))
     JOIN policy_types pt ON ((pt.id = pol.policy_type_id)))
  WHERE (NOT pol.record_only);

commit;

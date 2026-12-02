-- Insurance renewals, owner's changes of Nov 25 2026.
--
-- 1. Loss runs are kept on the policy (a document kind of their own), so next year's
--    renewal, or anyone looking back, finds them on the policy and its earlier terms.
-- 2. Every quote's exclusions are confirmed by a person, with the broker, before it is
--    relied on: who confirmed them, when, and what was said.
-- 3. When a policy is bound, the binder (or the issued policy) is checked against the
--    quote that was chosen; the check is kept on that quote.
-- 4. Every portal email to a broker is copied to the office mailbox (BCC), so it shows
--    up there; the copy address is kept with the email.
--
-- The new columns are on tables with no hidden columns (renewal_quotes, broker_emails),
-- so their existing grants and row rules cover them: Renewals › Quotes and premiums for
-- the quote, Renewals › Renewal work for the email.

alter type public.document_kind add value if not exists 'loss_runs';

alter table public.renewal_quotes
  add column if not exists exclusions_confirmed_at timestamptz,
  add column if not exists exclusions_confirmed_by uuid,
  add column if not exists exclusions_note text,
  add column if not exists bind_check jsonb,
  add column if not exists bind_checked_at timestamptz,
  add column if not exists bind_checked_by uuid;

comment on column public.renewal_quotes.exclusions_confirmed_at is
  'When a person confirmed with the broker that the exclusions recorded are all of them (none stated included).';
comment on column public.renewal_quotes.bind_check is
  'The binder or issued policy compared with this (chosen) quote: {source, file_name, items:[{item, quoted, bound, status}], accepted, note}.';

alter table public.broker_emails
  add column if not exists copied_to text[];

comment on column public.broker_emails.copied_to is
  'Addresses the portal copied (BCC) on the email, normally the office mailbox. Empty when it was sent outside the portal.';

-- 5. A property moved from one policy onto another mid-term links the two policies, so
--    each leads to the other (owner, Nov 25 2026). It is not a renewal: the policy it left
--    goes on, so the link is kept out of the chain of terms (v_policy_chain), and nothing
--    treats the policy it left as renewed or replaced. Compared as text so the view can be
--    made in the same run as the new value.
alter type public.link_kind add value if not exists 'property_move';

create or replace view public.v_policy_chain with (security_invoker = on) as
 WITH RECURSIVE roots AS (
         SELECT p.id AS root_id
           FROM policies p
          WHERE (NOT (EXISTS ( SELECT 1
                   FROM policy_links l
                  WHERE l.successor_id = p.id AND l.kind::text <> 'property_move')))
        ), chain AS (
         SELECT r.root_id,
            r.root_id AS id,
            0 AS generation
           FROM roots r
        UNION ALL
         SELECT c.root_id,
            l.successor_id,
            (c.generation + 1)
           FROM (chain c
             JOIN policy_links l ON (l.predecessor_id = c.id AND l.kind::text <> 'property_move'))
          WHERE (c.generation < 12)
        )
 SELECT DISTINCT chain.root_id,
    chain.generation,
    pol.id AS policy_id,
    pol.policy_number,
    pol.effective_date,
    pol.expiration_date,
    (private.hidden_policies(pol.id)).total_premium AS total_premium,
    pol.status,
    car.name AS carrier,
    pt.code AS policy_type
   FROM (((chain
     JOIN policies pol ON ((pol.id = chain.id)))
     LEFT JOIN carriers car ON ((car.id = pol.carrier_id)))
     JOIN policy_types pt ON ((pt.id = pol.policy_type_id)));

-- 6. The check that a live policy's property shares add up to its premium (a deferred trigger on
--    policy_allocations) read policies.total_premium as the signed-in person. Since the premium
--    became a hidden column (2026-11-25-permissions-column-parts.sql) nobody signed in can read it,
--    so every new, changed or removed property line failed with "permission denied for table
--    policies" (found Nov 25 2026 entering a renewal's new policy): renewing, entering the new
--    policy from a renewal, adding or removing a property, editing the breakdown. The check runs
--    with the owner's rights now; it only reads and refuses, and nobody can call it directly.
alter function public.assert_allocations_tie() security definer set search_path = public, pg_temp;
revoke execute on function public.assert_allocations_tie() from public, anon, authenticated;

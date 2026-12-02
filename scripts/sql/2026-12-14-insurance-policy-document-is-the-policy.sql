-- The policy document check counts only the issued policy (owner, Nov 26 2026).
-- SSP2000417's "policy document" item cleared when its binder was attached: any active file on the
-- policy counted. A binder is temporary, and a quote, invoice or loss runs isn't the policy either;
-- the item stays until a file filed as Policy / dec pages (kind 'policy') is attached. The policy
-- record's checklist, the renewal and the morning renewal run use the same rule.
-- Otherwise the view is as 2026-12-09 left it.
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
              WHERE ft.active AND (ft.policy_id = pol.id
                 OR EXISTS ( SELECT 1 FROM finance_agreement_policies m
                              WHERE m.finance_terms_id = ft.id AND m.policy_id = pol.id)))))) THEN 'finance terms'::text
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
     JOIN policy_types pt ON ((pt.id = pol.policy_type_id)));

-- Hartford Towers is no longer managed by Nova (owner, Nov 2026): no commission is paid there,
-- so the commission run no longer makes a bill for it. The fortnightly run already bills none.
update public.payroll_bill_groups set active = false where key = 'commission_ht' and run_type = 'commission';

-- How a return premium comes back as money (owner, Nov 26 2026): a refund check, a credit taken
-- off the next installments, or the installments re-set (lib/return-premium.ts). Each is one
-- action on the policy's Activity, so it can be undone whole like the others.
alter type public.policy_action_kind add value if not exists 'return_premium';

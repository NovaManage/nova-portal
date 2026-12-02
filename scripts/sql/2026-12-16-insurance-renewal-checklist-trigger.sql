-- The renewal checklist's trigger gets the owner's six steps, and the stray copy goes (Nov 30 2026).
--
-- 2026-12-08-insurance-renewal-checklist.sql meant to replace the function that writes a new
-- renewal's checklist, but it wrote public.seed_renewal_tasks(). The trigger on renewal_cycles
-- (renewal_cycles_seed_tasks) calls private.seed_renewal_tasks(), so:
--   * a renewal opened since then would still get the old checklist (statement of values, loss
--     runs at 20, no 65/95/125), and
--   * public.seed_renewal_tasks() was a new function with the owner's rights that anyone, signed
--     out too, held EXECUTE on (Postgres gives every new function to PUBLIC). The weekly check's
--     rule 6 named it on live on Nov 30 2026. It is a trigger function, so it can't actually be
--     run outside a trigger, but nothing should be left callable that way.
--
-- The trigger function stays security definer: opening a renewal must write its checklist whatever
-- the opener can write on renewal_tasks, and the scheduler opens renewals too. Nobody but the owner
-- holds EXECUTE on it; a trigger fires without its caller needing EXECUTE.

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
    (new.id,  95, 'Every quote reviewed with its broker, exclusions first', null, 'quotes_reviewed'),
    -- 4. Chance to beat
    (new.id, 100, 'Current broker given the chance to beat a cheaper quote', null, 'match_not_needed'),
    -- 5. Choose
    (new.id, 110, 'Best quote chosen, with the reason', null, 'decided'),
    -- 6. Bind and finish
    (new.id, 120, 'Bound, and the new policy entered', null, 'bound'),
    (new.id, 125, 'Binder checked against the quote', null, 'bind_checked'),
    (new.id, 130, 'Binder received from the broker',
     'Proof the cover is in force while the policy itself is being issued.', 'binder_received'),
    (new.id, 140, 'Issued policy received and filed', null, 'policy_received');
  return new;
end;
$$;
revoke all on function private.seed_renewal_tasks() from public, anon, authenticated;

-- Fails, rather than drops a trigger with it, if anything has come to use the stray copy.
drop function if exists public.seed_renewal_tasks();

-- A renewal opened between 2026-12-08 and this file got the old checklist; bring any still open up
-- to the six steps, as 2026-12-08 did for the ones open then. Finished renewals keep theirs as their
-- record. Each statement does nothing on a renewal that already has the new checklist.
delete from renewal_tasks t using renewal_cycles c
 where c.id = t.cycle_id and c.closed_at is null and t.sort = 30 and t.label = 'Statement of values / schedule confirmed';

update renewal_tasks t set sort = 55, auto_key = 'loss_runs',
       label = 'Five years of loss runs filed on the policy',
       detail = 'Kept on the policy, so next year''s renewal finds them.'
  from renewal_cycles c
 where c.id = t.cycle_id and c.closed_at is null and t.sort = 20;

update renewal_tasks t set label = v.label, auto_key = v.auto_key
  from renewal_cycles c,
       (values (10, 'Expiring policy document on file', 'policy_doc'),
               (40, 'Current broker asked for their best quote, loss runs and market list', 'incumbent_asked'),
               (50, 'Current broker''s quote or quotes received', 'incumbent_quoted'),
               (60, 'Market list received from the current broker', 'market_list'),
               (70, 'Other brokers asked for competing quotes (or not shopped further)', 'others_asked'),
               (80, 'Other brokers'' quotes received', 'others_quoted'),
               (90, 'Every quote compared with the expiring policy and the others', 'coverage_compared'),
               (100, 'Current broker given the chance to beat a cheaper quote', 'match_not_needed'),
               (110, 'Best quote chosen, with the reason', 'decided'),
               (140, 'Issued policy received and filed', 'policy_received')) as v(sort, label, auto_key)
 where c.id = t.cycle_id and c.closed_at is null and t.sort = v.sort
   and (t.label is distinct from v.label or t.auto_key is distinct from v.auto_key);

insert into renewal_tasks (cycle_id, sort, label, auto_key)
select c.id, v.sort, v.label, v.auto_key
  from renewal_cycles c
  cross join (values (65, 'Their quotes compared with the expiring policy', 'incumbent_compared'),
                     (95, 'Every quote reviewed with its broker, exclusions first', 'quotes_reviewed'),
                     (125, 'Binder checked against the quote', 'bind_checked')) as v(sort, label, auto_key)
 where c.closed_at is null
   and not exists (select 1 from renewal_tasks t where t.cycle_id = c.id and t.sort = v.sort);

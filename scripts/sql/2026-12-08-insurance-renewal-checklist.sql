-- The renewal checklist follows the owner's six steps (Nov 25 2026), and the statement of values
-- check is gone (owner, Nov 26 2026). The ticks the page reads by number keep their meaning:
--   40 the current broker asked · 55 loss runs (was 20) · 60 market list
--   70 other brokers asked, or not shopped further · 100 the current broker's chance to beat
-- Items the portal can see for itself carry an auto_key (app/renewals/[id]/RenewalFlow.tsx).

-- Kept as it was: runs with the owner's rights, so opening a renewal can write its checklist.
create or replace function public.seed_renewal_tasks() returns trigger
language plpgsql security definer set search_path = public as $$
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

-- The renewals already under way: the statement of values goes, loss runs move to step 2 (55),
-- the other items take their new words, and the new ones are added. Finished renewals keep their
-- checklist as it was, as their record.
delete from renewal_tasks t using renewal_cycles c
 where c.id = t.cycle_id and c.closed_at is null and t.sort = 30 and t.label = 'Statement of values / schedule confirmed';

update renewal_tasks set sort = 55, auto_key = 'loss_runs',
       label = 'Five years of loss runs filed on the policy',
       detail = 'Kept on the policy, so next year''s renewal finds them.'
 where sort = 20;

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
 where c.id = t.cycle_id and c.closed_at is null and t.sort = v.sort;

insert into renewal_tasks (cycle_id, sort, label, auto_key)
select c.id, v.sort, v.label, v.auto_key
  from renewal_cycles c
  cross join (values (65, 'Their quotes compared with the expiring policy', 'incumbent_compared'),
                     (95, 'Every quote reviewed with its broker, exclusions first', 'quotes_reviewed'),
                     (125, 'Binder checked against the quote', 'bind_checked')) as v(sort, label, auto_key)
 where c.closed_at is null
   and not exists (select 1 from renewal_tasks t where t.cycle_id = c.id and t.sort = v.sort);

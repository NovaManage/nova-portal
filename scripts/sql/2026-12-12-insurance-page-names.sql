-- Insurance's pages renamed (owner, Nov 26 2026): the Overview and the Worklist are one page, Today;
-- Analytics and History are one page, Reports; Lists, with every other insurance setting, is Setup.
-- Names and descriptions only: the keys, parts and everyone's access are unchanged.
update public.perm_catalog set label = 'Today',
  description = 'What needs someone now, the drafts and gaps to finish, what insurance costs, and where coverage falls short.'
 where key = 'insurance.overview';
update public.perm_catalog set label = 'Reports' where key = 'insurance.analytics';
update public.perm_catalog set label = 'Setup',
  description = 'Properties and what Rent Manager says of them, groups, carriers, brokers, policy types and accounts.'
 where key = 'insurance.lists';

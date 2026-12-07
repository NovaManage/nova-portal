-- Leasing: the "Read everything now" action's description, shortened to one line (the catalog's rule:
-- at most 140 characters), kept in step with lib/permissions/pages.ts.
update public.perm_catalog
   set description = 'Reads Zillow’s emails, the leasing calendar, calls, emails, texts and Rent Manager’s outcomes now, not at the next scheduled read.'
 where key = 'leasing.read_inbox';

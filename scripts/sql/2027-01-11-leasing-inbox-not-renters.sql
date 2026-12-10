/*
 * Leasing: the inbox's other emails, narrowed to renters (owner, Dec 10 2026: they were mostly tenants, the outside
 * leasing agents, housing agencies and vendors), and messages from the website's contact form made into leads.
 *  - leasing_settings.not_renter_senders: domains and addresses Leasing setup lists as never renters; an email
 *    from one is never listed for a person. Covered by the table-wide select and update grants.
 *  - leasing_inbox_skipped.why: why an email was left off the list ('tenant', 'sender'), so a run can be checked.
 *  - leasing_leads.source 'website': a lead from the contact form.
 * Applied once; never edited afterwards.
 */
alter table public.leasing_settings add column if not exists not_renter_senders text[] not null default '{}'
  check (cardinality(not_renter_senders) <= 500);
alter table public.leasing_inbox_skipped add column if not exists why text;
alter table public.leasing_leads drop constraint if exists leasing_leads_source_check;
alter table public.leasing_leads add constraint leasing_leads_source_check
  check (source in ('zillow', 'phone', 'text', 'email', 'walk_in', 'referral', 'other_site', 'other', 'calendar', 'website'));

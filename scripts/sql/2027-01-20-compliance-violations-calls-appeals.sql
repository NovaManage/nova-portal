/*
  Compliance › Violations and Section 8: calling for the re-inspection, appeals of a citation, and the
  city's own records (owner, Dec 14 2026).

  - A case whose work is done is flagged to call the inspector (city) or the agency (Section 8) to come
    re-inspect: inspectors often don't come back on the due date by themselves. Each call is dated
    (compliance_vio_cases.reinspect_requested_on, now "called for re-inspection") and goes on the
    timeline; a call with no date set after call_again_days asks for another.
  - A citation for a missed due date can be appealed within appeal_days (10) of the citation. While the
    work isn't complete, the case asks for the appeal to be filed, then tracks it: filed, hearing,
    decision and the fine after it.
  - Each sender may have a link to look a case up in its own records (Hartford: Accela Citizen Access),
    with {address} and {ref} filled in from the case.
  - Calls with an inspector's or agency's number are read from Telebroad (read only); a link to a call
    in Telebroad, and to the calls with a number, comes from these settings.

  Columns only; the tables' row level security and grants (whole-table) already cover them.
*/

alter table public.compliance_vio_cases
  add column if not exists appeal_filed_on date,
  add column if not exists appeal_hearing_on date,
  add column if not exists appeal_result text check (appeal_result in ('won', 'reduced', 'lost', 'withdrawn')),
  add column if not exists appeal_decided_on date,
  add column if not exists appeal_fine_cents bigint check (appeal_fine_cents >= 0),
  add column if not exists appeal_note text check (length(appeal_note) <= 2000);

alter table public.compliance_vio_issuers
  add column if not exists lookup_link text check (lookup_link ~ '^https://');

alter table public.compliance_vio_settings
  add column if not exists appeal_days int not null default 10 check (appeal_days between 1 and 90),
  add column if not exists call_again_days int not null default 7 check (call_again_days between 1 and 60),
  add column if not exists telebroad_call_link text check (telebroad_call_link ~ '^https://'),
  add column if not exists telebroad_number_link text check (telebroad_number_link ~ '^https://');

-- Hartford's public records search, by the case's street address.
update public.compliance_vio_issuers
   set lookup_link = 'https://aca-prod.accela.com/HARTFORD/Cap/GlobalSearchResults.aspx?isNewQuery=yes&QueryText={address}'
 where kind = 'city' and lookup_link is null and name ilike '%hartford%';

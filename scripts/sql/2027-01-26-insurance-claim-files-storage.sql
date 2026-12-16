-- Insurance (B1 of the consistency sweep), security fix: claim and recommendation files follow their own
-- permissions, not the policy documents' (Dec 15 2026).
--
-- The policy-documents bucket holds four kinds of file, by folder:
--   claims/<claim id>/...     a claim's files                 (claim_documents)
--   recs/<rec id>/...         a recommendation's files        (recommendation_documents)
--   quotes/..., policies/..., <policy id>/...  policy and renewal files (policy_documents, quote_documents,
--                                                             document_readings)
--
-- Before this, one read rule covered the whole bucket: View on Policies › Documents, Recommendations ›
-- Letters or Renewals. So anyone with Letters or Renewals could download every claim's files through the
-- storage API, past the claim's redaction, while someone with only Claims could not open their own claim's
-- files. Uploads to claims/ and recs/ needed Policies › Documents.
--
-- Now each folder needs its own part:
--   claims/  Claims › Documents          (view to read, edit to upload or replace)
--   recs/    Recommendations › Recommendations (the part that owns recommendation_documents)
--   other    the rule as it was (policy files: Policies › Documents, Letters or Renewals to read;
--            Policies › Documents edit to upload)
-- The restrictive policy_docs_scope (a person limited to certain properties gets nothing from the bucket)
-- stays as it is. signedDocumentUrl (lib/actions.ts) also signs only a path a document row they may see holds.

begin;

-- The folder rule is written into each policy (the permission check reads each policy's own catalog keys). Each
-- permission is a (select …), so Postgres works it out once per query, not once per file: bare in the CASE it ran
-- for every row of storage.objects and made every storage read slow (the security tests timed out).
drop policy if exists "policy docs read" on storage.objects;
create policy "policy docs read" on storage.objects for select to authenticated
  using (bucket_id = 'policy-documents' and (case
    when name like 'claims/%' then (select private.can('insurance.claims.documents', 'view'))
    when name like 'recs/%' then (select private.can('insurance.recommendations.items', 'view'))
    else (select private.can_any(array['insurance.policies.documents', 'insurance.recommendations.letters', 'insurance.renewals.work'], 'view'))
  end));

drop policy if exists "policy docs insert" on storage.objects;
create policy "policy docs insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'policy-documents' and (case
    when name like 'claims/%' then (select private.can('insurance.claims.documents', 'edit'))
    when name like 'recs/%' then (select private.can('insurance.recommendations.items', 'edit'))
    else (select private.can('insurance.policies.documents', 'edit'))
  end));

drop policy if exists "policy docs update" on storage.objects;
create policy "policy docs update" on storage.objects for update to authenticated
  using (bucket_id = 'policy-documents' and (case
    when name like 'claims/%' then (select private.can('insurance.claims.documents', 'edit'))
    when name like 'recs/%' then (select private.can('insurance.recommendations.items', 'edit'))
    else (select private.can('insurance.policies.documents', 'edit'))
  end))
  with check (bucket_id = 'policy-documents' and (case
    when name like 'claims/%' then (select private.can('insurance.claims.documents', 'edit'))
    when name like 'recs/%' then (select private.can('insurance.recommendations.items', 'edit'))
    else (select private.can('insurance.policies.documents', 'edit'))
  end));

commit;

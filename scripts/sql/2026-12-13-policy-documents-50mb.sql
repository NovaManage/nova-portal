-- Policy documents up to 50 MB (owner, Nov 26 2026).
--
-- BP10000552's policy could not be attached: the bucket refused anything over 25 MB, and a
-- carrier's full policy with every form and schedule, scanned, is often more. 50 MB is the
-- project's own ceiling for one upload on the current plan; a bigger file is refused in the
-- browser before it is sent, with what to do (lib/doc-limit.ts).
update storage.buckets set file_size_limit = 52428800 where id = 'policy-documents';

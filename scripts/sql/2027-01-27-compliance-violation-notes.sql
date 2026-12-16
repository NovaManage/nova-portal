-- Compliance › Violations: a case's notes in one place (consistency sweep, Compliance workstream).
--
-- A case kept notes twice: the 4,000-character compliance_vio_cases.notes field (edited in The case's
-- details) and the note events of its history (Add a note). The history is the one place now: the
-- portal no longer writes the notes field, and what it held moves into a note event here.
--
-- Who wrote it and when are not kept for the field (it could be edited by anyone with Edit, any day),
-- so the event is dated when the case was filed and given to whoever filed it, the closest the
-- database knows. Apply after the portal that stops writing the field is live, so nothing typed in
-- between is left behind; running it again moves only what is still in the field.

insert into public.compliance_vio_events (case_id, at, by, kind, text)
select c.id, c.created_at, c.created_by, 'note', left(btrim(c.notes), 4000)
  from public.compliance_vio_cases c
 where c.notes is not null and btrim(c.notes) <> '';

update public.compliance_vio_cases set notes = null where notes is not null;

comment on column public.compliance_vio_cases.notes is
  'No longer written (Jan 2027): a case''s notes are its note events (compliance_vio_events, kind note). Kept empty until it is dropped.';

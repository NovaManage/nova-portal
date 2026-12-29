-- Compliance › Violations: a flagged unit can be accepted as it is, with a reason (owner, Dec 29 2026).
--
-- A case is flagged when it has no Rent Manager unit (a letter about the whole building), or when its unit is
-- not the one its letter names. A person fixes the unit, or accepts it here and says why; the flag then goes.
-- Changing the case's unit or address takes the acceptance off, since it was about what was there before.
begin;

alter table public.compliance_vio_cases
  add column if not exists unit_ok_why text,
  add column if not exists unit_ok_at timestamptz,
  add column if not exists unit_ok_by uuid references auth.users(id);
comment on column public.compliance_vio_cases.unit_ok_why is
  'Why a person accepted the case''s unit as it is when it was flagged; null when never accepted, or since changed.';

commit;

-- Leasing: an agent can be taken off the team (owner, Dec 7 2026: "I need the option to remove or to
-- inactivate an agent"). One with no leads and no showings is deleted; one with history is kept for it,
-- marked removed: off Leasing setup, the calendar and every agent list, and not read or re-added by
-- the calendar import. "Not taking leads" (active = false) stays the way to pause one.
alter table public.leasing_agents add column if not exists removed_at timestamptz;

-- Leasing: texting a lead from the portal, and properties left out of showings (owner, Dec 8 2026:
-- "Text them button ... should text the lead through Telebroad"; "Give me the option to remove certain
-- properties from the available showings list, we don't show all properties").
--
--   leasing_settings.text_line            the Telebroad line a text to a lead goes from when they never
--                                         texted on one (ten digits); set on Leasing setup.
--   leasing_settings.hidden_property_ids  properties never offered for a showing (the office, a property
--                                         not rented through leasing); set on Leasing setup. Each a
--                                         property in `properties`; a removed property simply stops matching.
--
-- No new table, policy or grant: leasing_settings' select and update grants are table-wide.

alter table public.leasing_settings
  add column if not exists text_line text,
  add column if not exists hidden_property_ids uuid[] not null default '{}';

comment on column public.leasing_settings.text_line is
  'The Telebroad line (ten digits) a text to a lead goes from when they never texted on one.';
comment on column public.leasing_settings.hidden_property_ids is
  'Properties never offered for a showing on the lead page, the calendar or free times.';

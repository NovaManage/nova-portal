/*
 * Compliance › Make-ready board: each card's portal property, for the board's portfolio, property and
 * group filters (owner, Nov 30 2026).
 *
 * A card names AppWork's property (aw_property_id). Which portal property that is lives on
 * Administration › Properties (property_links, confirmed), which only people who manage permissions
 * may read, so the board's read (run by the server) copies it onto the card, as it does the unit in
 * Rent Manager. The page then reads the property's portfolio and groups (property_groups, kind
 * portfolio or another kind) from the portal's own lists, never a list of its own. The card's rows
 * stay limited by aw_property_id, as before.
 */
begin;

alter table public.compliance_mr_cards add column if not exists property_id uuid
  references public.properties (id) on delete set null;
create index if not exists compliance_mr_cards_property_id on public.compliance_mr_cards (property_id);

commit;

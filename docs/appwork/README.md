# AppWork API

`public_api.json` is AppWork's own API description (Swagger 2.0), saved on Nov 16, 2026 from
https://api.appworkco.com/docs/index.html. The portal's AppWork client is `lib/appwork.ts`; the
tokens live only in Vercel (`APPWORK_API_TOKEN`, `APPWORK_CLIENT_TOKEN`), never here.

What the portal relies on, as the docs give it:

- The make-ready board is used again (owner, Nov 18 2026; Nov 16 it was not). The public API reads it
  but can't add, schedule or complete an item, so `lib/appwork-board.ts` signs in to AppWork's admin
  site as the "Nova Portal" user and uses the board page's own calls (`/api/cards`, `/api/card_items`,
  `/api/make_ready_categories`), recorded from the board on Nov 18 2026. AppWork was asked the same day
  to add item calls to the public API; when they come, replace that file.
- AppWork's unit numbers are Rent Manager's unit names (45-3C in both); the make-ready board finds a unit's type in Rent
  Manager by name within the property. `external_id` on AppWork's units is empty for Nova's, so it isn't used. The board page can't be opened filtered: its search and filters stay on screen
  (`POST /api/admin_preferences` keeps only the properties picked), and `?search=` in the address does nothing.
- Work orders (`GET /orders`) are read for the Technicians page only.
- `GET /inspections` lists inspections by property, template, unit and date range.

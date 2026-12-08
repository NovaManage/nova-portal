# Test data seeds

The test project's **standard data** (owner, Nov 18 2026): every session sees real volume. Sessions do not change it; to start again, run each script (it removes its previous rows first). Invented data for the Supabase **test** project (Nova Portal Test, `xyuivzejlpybxxnwtxic`) at the volume and shape of the live portal, so page checks see real-volume screens. Each script refuses to run unless `NEXT_PUBLIC_SUPABASE_URL` is the test project, and uses `SUPABASE_SERVICE_ROLE_KEY`.

```bash
R="node --import ./scripts/alias.mjs --experimental-strip-types --no-warnings"
$R scripts/test-data/seed-insurance.mts     # first: adds the properties the others name
$R scripts/test-data/seed-collections.mts
$R scripts/test-data/seed-performance.mts   # after seed-insurance: a week of Collections › Performance figures
$R scripts/test-data/seed-compliance.mts    # about a minute (11,047 work orders)
$R scripts/test-data/seed-payroll.mts       # one pay period with ~100 time-card items, two standing reminders
$R scripts/test-data/seed-make-ready.mts    # after seed-compliance: the make-ready board
$R scripts/test-data/seed-paint.mts         # after seed-make-ready and seed-payroll: Payroll's unit paints
$R scripts/test-data/seed-leasing.mts       # after seed-insurance: a year of Leasing leads
$R scripts/test-data/seed-change-log.mts    # a year of change log history in every section (Administration › Change log)
$R scripts/test-data/seed-compliance.mts --remove   # takes away exactly what it added
```

Each run first removes what the previous run added, so running again gives the same data. `--remove` deletes children first and checks each delete took.

| Script | Seeds | Marker |
|---|---|---|
| `seed-insurance.mts` | 44 Rent Manager properties (location 900, `rm_properties` 101–144, plus 3 non-property/sold rows) tied in `properties`, 8 parts under them, 106 buildings, 26 entities, carriers, brokerages, contacts, finance companies; 83 policies (23 drafts; active, expired, cancelled, superseded, rewritten) with allocations, finance agreements, cash events and accruals from `lib/accrual.ts`, manifests, documents, links; 14 renewal cycles in every stage with quotes, tasks and events; claims in every status with communications; recommendations; notices of every kind | uuids `5eed00xx-5eed-…` (table code in the first group); `rm_properties` location 900, property_id ≥ 100; the change-log rows of those records |
| `seed-collections.mts` | 475 cases in every stage and closed outcome, ~3,500 events, reviews for Nov (regular and Section 8) and Oct, ~1,300 calls, 136 allocation groups in every status | uuids `5eed0028`–`5eed002c`; call ids `seed-…`; tenant ids 950001+ |
| `seed-performance.mts` | Collections › Performance: 7 daily runs (Nov 12–18, 2026) as the morning job stores them, over about 1,450 invented tenants at the seed's properties: 31 collections rows across SBM, Carriage-Regency (by manager) and Nova South's CT, AD, SD and NB; about 800 who still owe and 220 with open Section 8 of every age and agency on the last day; payments coming in day by day; a few items under To look into | run ids `5eed0d50-…`; tenant ids 950001+ inside the runs' data |
| `seed-payroll.mts` | One pay period (Sep 27 – Oct 10, 2026) and its open run: a Fingercheck pull of 53 people that the real rules turn into about 100 time-card items for 38 of them, in every review state with long notes; a send to the reviewer; sign-off answers; 40 units under the test properties; 5 departments; per-person settings | period, run, pull `5eed0000-0000-4000-8000-00000000000{1,2,3}`; units `note = 'seed:visual'`; employee ids 880101–880153 |
| `seed-compliance.mts` | 435 move-outs (Jan–Nov 2026), 887 move-out inspections, 660 technician inspections, 11,047 work orders, 8 runs (one failed) | move-outs at location 900 with lease_id 950001–959999; AppWork ids 95,000,001+ (orders), 96,000,001+ (inspections), properties 95,100+; runs `5eed0034…` |
| `seed-make-ready.mts` | The make-ready board at live shape (Nov 19, 2026): 1,062 AppWork cards (120 vacant, 33 on notice, 600 archived, 309 off), 3,158 items (about 60% done, 47 scheduled), 136 units being turned (117 from the operations lead's sheet, 19 from a completed move-out inspection; 107 with a card, 22 with items; 33 with a crew, 12 leased, 4 with a priority, every plan status), the board's read state; the test project's five crews as they are | cards 97,000,001+, items 97,500,001+, units by AppWork property 95,101–95,199; the read state carries `sheet_result.seed = 'make-ready'` and goes back to empty on `--remove` |
| `seed-paint.mts` | Payroll's unit paints: two invented painters on the board's assign list, chosen as the painters (with Fingercheck numbers), the paints counted from Nov 1 2026; 26 Paint tasks of theirs on the seed's cards, finished Nov 5–21 2026, with the Cost and the unit type typed in the description or a comment, in every case the page handles (clean one- and two-coat paints, a Cost that is no rate, a written type that is not Rent Manager's, none written, two written, no Cost, Spanish, two paints in one unit, one before the period); the cards' units matched to the payroll seed's units; 3 decided in the open November run | items 97,590,001+; AppWork unit matches of properties 95,100–95,199; painters 9,590–9,591 on the assign list; the painters and the start date go back to none and 2026-12-01 on `--remove` |
| `seed-leasing.mts` | Leasing: a year of leads up to the day it runs (about 3,500: nine Zillow inquiries a day, more in spring and summer, one in seven added by hand from a call, text, email, walk-in, referral or another site), every stage and lost reason, about 15,500 timeline entries, a few renters who wrote again and new leads waiting now; 66 Zillow listings at the seed's properties (one in eight not tied yet), 7 agents (one paused, one taken off the team) and what they cover, Telebroad AI summaries on most calls someone spoke on and one-sentence summaries on most emails, an invented inbox address, 14 inbox reads (one failed), 3 skipped emails (2 unreadable) | uuids `5eed0e10`–`5eed0e14`; skipped email ids `seed…`; the settings row goes back to empty on `--remove` |
| `seed-change-log.mts` | About 8,500 change log rows over 350 days before the seeds' day: about 25 edits a working day across Insurance, Payroll, Collections, Compliance and Administration (real tables and columns, so each section's hiding applies), sign-in times, records made and removed, a policy going live as one bulk entry; by the shared test logins and Automatic | `record_id` a seed uuid of table code `0c10` (`5eed0c10-5eed-…`) |

Notes:
- Every person, address and policy number here is invented, and stays so: the repository is public (CLAUDE.md, "No real people"). New tests and fixtures borrow these names or invent new ones; `npm run check:private` refuses anything else.
- Collections adds its November reviews to the test project's own November regular cycle (it has one); `--remove` takes only the seed's reviews away.
- Adding or removing buildings recounts every property's unit count; the insurance seed puts back the counts of the properties it did not add.
- Documents point at storage paths that hold no file, so opening one fails. AppWork property links (`property_links`) are not seeded: confirming one writes to the permissions audit, so a person limited to certain properties sees no Compliance work orders.

`shoot.mjs` takes full-page screenshots of signed-in pages at 1440, 1920 and 2560 (and `--phone`: 390 at 160% text) for the visual sweep (`docs/design-audit/VISUAL.md`).

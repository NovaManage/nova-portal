## What changes for people

<!-- One or two plain sentences: what someone using the portal will notice. -->

## Permissions checklist

- [ ] **Catalog:** every new page, route, table and server action is in `lib/permissions/pages.ts` with its parts, and checks a permission before it reads data; `npm run check:permissions` passes (the allowlist only shrinks)
- [ ] **Database:** every new table has row level security, rules on `private.can` with a catalog key, writes need Edit, and a `_scope` policy if it names a property; `check-security.sql` passes on the test project
- [ ] **Access:** `npm run access:snapshot` passes, or this description says why access changes on a line starting `Access change:`

## Design checklist

- [ ] **On the system:** only tokens, `n-` classes and `components/ui`; anything new was added to the system and `/design` first (DESIGN.md)
- [ ] **Page template:** every page touched is `<Page template="…">` (or `AuthLayout` / `Standalone`) and behaves as DESIGN.md says at every width
- [ ] **Screenshots** attached or linked at phone (390), desktop (1440) and wide (2560); `npm run check:layout` passes
- [ ] **States:** loading, empty, error, long names, zero values look right
- [ ] **Accessibility:** keyboard, visible focus, labels, contrast, heading order
- [ ] **Copy:** plain and specific; buttons name their action; money with cents, New York dates, 12-hour times, never N/A
- [ ] **No logic changed** (or, if this PR is about logic, the tests for it are updated): `git diff --stat main -- lib app/api middleware.ts scripts/sql`
- [ ] `npm run check:design`, `npx tsc --noEmit`, `npm run build` and the area's tests pass

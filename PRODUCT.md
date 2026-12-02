# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users
- **Primary:** The owner (admin) and four other active Nova Management office staff, today. The portal is early in its build; the plan is many more staff and many more modules.
- **Narrow roles:** property managers; the approver, who approves payroll figures from an emailed link; a time-card reviewer who sees no pay, rates or amounts (`reviewer` role).
- Roles are `admin`, `editor`, `viewer`, `reviewer`; each person is granted modules individually.
- Work happens at a desktop in the office: wide monitors, long sessions, dense tables. Phones are occasional (approval links, quick lookups).

## Product Purpose
Nova's internal operations portal for a property-management company. It computes money that is posted to the books and charged back to owners, and it tracks what needs doing. Modules over one shared shell:
- **Insurance:** policies, premium financing, accruals, renewals, claims, recommendations, worklist.
- **Payroll:** Fingercheck pulls, review, approval, back-billing, Rent Manager posting, commissions.
- **Collections:** collections dashboards and Rent Manager case writes.
- **Compliance:** every move-out gets an AppWork inspection, assigned and done within the set number of days (the process is watched, not the deposit date), plus technician rankings.

Success: figures are right to the penny, overdue or broken items surface first, and writes to Rent Manager are deliberate and traceable.

## Positioning
Built around Nova's own rules and its Rent Manager locations, not a generic insurance or payroll tool. Ledger math, approvals and posting follow Nova's accounting (see ARCHITECTURE.md §3) and are explainable line by line.

## Operating Context
- Data sources: Rent Manager (one database per location; nothing carries across locations), Fingercheck (read only), AppWork, Supabase.
- Recurring rhythms: monthly payroll and commissions, renewal and notice reminders, the morning collections job, weekly reports.
- Business dates are America/New_York; times show as 12-hour AM/PM.

## Capabilities and Constraints
- Next.js App Router on Vercel, Supabase with row level security as the access gate.
- Every ledger action writes a manifest and can be undone exactly.
- Rent Manager posting needs processed checks, passing tie-outs and the approver's approval (or a recorded admin override).
- Reports show the number, never N/A; caveats go in a footnote. Zero is a value, not an absence.
- New modules plug into the shared shell (`Rail`, `TopBar`, `Shell`, `ModuleSwitcher`, `app/globals.css`, `lib/modules.ts`) and must not fork it.

## Brand Commitments
- Name: Nova (Nova Management / Nova Realty portal).
- Logo assets: `public/nova-logo.png`, `nova-logo-hor.png`, `nova-logo-reversed.png`, `nova-mark.png`. The brand gold comes from the logo artwork.

## Evidence on Hand
Real operating data only. No testimonials, customer quotes or benchmarks exist, and none should be invented.

## Product Principles
1. **Every number ties out.** Money shown is exact, explainable and traceable to its source rows; never rounded away or hidden.
2. **What needs action comes first.** Late, failing or flagged items are visible before anything else on a screen.
3. **Writes are deliberate.** Anything that posts to Rent Manager or changes the ledger is reviewable before and undoable after.
4. **One shell, many modules.** New modules feel like the same tool and reuse the shared shell and patterns.
5. **Show each person only what their role allows**, without making the screen feel broken for them.

## Accessibility & Inclusion
No product-specific standard established yet; WCAG 2.2 AA is the working floor.

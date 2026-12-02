# Nova portal

The internal portal of Nova Management: one Next.js app with four modules.

- **Insurance**: policies, renewals, claims, the accruals and payments behind them.
- **Payroll**: the pay run from Fingercheck to the bills posted in Rent Manager.
- **Collections**: notices to quit, legal cases and the daily collections figures.
- **Compliance**: move-out inspections, the make-ready board and technicians' work.

It is built for Nova's own staff and runs only with Nova's accounts (Supabase, Rent Manager, Fingercheck, AppWork, Vercel), so it is not meant to be installed elsewhere. The code is public; no real person's data is in it. Names, emails and policy numbers in the code and tests are invented, and `npm run check:private` keeps it that way.

- How the app works: [ARCHITECTURE.md](ARCHITECTURE.md)
- How to work in it: [CLAUDE.md](CLAUDE.md)
- The design system: [DESIGN.md](DESIGN.md)

The history before Dec 2 2026 is in a private archive.

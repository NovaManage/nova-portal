# Permissions: pages, parts, roles as templates, and the time-card reviewer

**Status: approved by the owner on Nov 18, 2026, with the answers below. Being built on the test project; nothing has been applied to the live database.**

### The owner's answers (Nov 18, 2026)
These override anything below that says otherwise.

1. **Actions are off unless a role or person allows them.** The built-in roles allow what their people use today, so nobody loses an action they use.
2. **Editing a role changes everyone on it.** People keep their own differences. The screen lists the people affected before saving.
3. **Sofia:** role **No access** (a new built-in role with nothing in it), the **time-card reviewer switch ON**, and **Technicians View** as her own difference. No role is made from her.
4. **the approver keeps Pay and rates.** She approves payroll and needs the figures.
5. **Carrier portal logins:** the permission is retired and the stored data is kept. If a page is built for it later, it becomes a Lists part that is off unless turned on.
6. **The old columns are dropped in a separate last migration,** applied only after the new code has been live for a week with no problems.
7. **AI:** "AI settings & usage" is retired. The monthly budget stays the limit, and "Read with AI" is an action on each page that has it.
8. **Properties & entities** goes into *Lists › Properties and buildings*.
9. **The "Claude Portal Test" Administrator on live** is being switched off separately (not in this PR).
10. **Pay and rates covers payroll only.** Insurance premiums, claim amounts and collections balances are ordinary parts.
11. **Every move between pages in §3 is approved.**
12. **Tenant identity (SSN, date of birth)** is its own part on Cases, off unless turned on. It goes to the people who file today (Edit on Cases). The portal never stores the numbers, only whether Rent Manager has them on file. So this part covers the "SSN on file / date of birth on file" flags and the "missing an SSN or date of birth" items on the case, the Cases list, Collections today and Home.
13. **Every action that writes to Rent Manager or changes posted money needs Edit on its page**, not View:
    - Post to Rent Manager;
    - Change a bill's GL account;
    - Accept the reviewer's answers;
    - Start a test run;
    - and also, by the same rule, Fix in Rent Manager and every Collections Rent Manager write.

    None needs to stay at View. Today only Administrators hold the first four, and they have Edit. The actions that stay at View only read or send email: Send exceptions for review, Send a test reminder, Share outside Nova, the Refresh/Read-now actions and Test the Fingercheck connection.

Two more, answered on Nov 18, 2026 after the build:

14. **Carmen keeps "Start a test case".** It writes the test tenant's NTQ to Rent Manager, so by answer 13 it needs Edit, and Office editor had Collections setup at View. The owner: give Collections setup › Testing Edit, and nothing else changes for her. Built so:
    - **Office editor:** Collections setup Edit, with Timeline, People, Letters, Payments and Automation at View and Testing at Edit.
    - **Testing writes no setting.** The settings row's database writers are the five real sections only. The test tenant is saved by the server after it checks Testing. So Edit on Testing changes nothing else, in the app or straight through the database.
    - **The setup screen saves by section.** Fields in a section at View are read-only, and a save writes only the sections the person can edit.
    - The migration is `2026-11-25-permissions-office-editor-testing.sql`. It refuses to finish if anyone other than Office editors changes, or if anything changes beyond Collections setup View → Edit, Testing View → Edit and Start a test case → Allowed.
15. **Pages that can't show "just your properties" stay closed** to people limited to certain properties. This is the same as today.

What the owner asked for, in short:

1. Every page has a level (Edit / View / None) and is broken into 2–6 parts a manager would want to restrict, each also Edit / View / None, never above its page. A part follows its page unless lowered. Actions that write outside the portal are their own parts, Allow / Not allowed.
2. No page or part is ever restricted by another page's permission. Someone who can see a page sees all of it, apart from the parts set lower, including whatever it needs from elsewhere.
3. Only two limits cut across pages: the **property limit**, and **sensitive information** (all pay, rates and amounts, and typed payroll notes).
4. Roles become saved templates that can be created, renamed, edited and deleted. `profiles.role` no longer decides anything, and managing permissions becomes an explicit permission.
5. Time-card reviewer becomes a switch on the person, separate from their role and settings.

This document has these sections:

- §1 Today's access checks.
- §2 Every place a page depends on another page's permission.
- §3 **The proposed part breakdown**: the main thing to review.
- §4 The design.
- §5 The live people, before and after, with every change flagged.
- §6 The build and the migrations.
- §7 Questions for the owner.

---

## 1. Inventory: what decides access today

### In the database
| Mechanism | Where | What it does |
|---|---|---|
| `perm_catalog`, `perm_templates`, `perm_template_grants`, `perm_overrides` | `2026-11-15-permissions-foundation.sql`, `-seed.sql` | Holds the areas (32), fields (~600, one per visible column, 16 of them sensitive payroll figures), actions (44), and the 7 templates. Each person has `profiles.perm_template` plus their own overrides. |
| `private.perm_level_for` / `perm_levels_for` (now `*_raw` + capped) | foundation, `-field-cap.sql`, `2026-11-17-property-scope-whole-areas.sql` | Works out a level in this order: own setting, then an all-access template, then the template's grant; a field follows its area and is never above it. The property-limit cap (`limited_cap`: none / part / view) is then applied. |
| `private.can(key, need)`, `i_can`, `my_permissions`, `permissions_of`, `is_perm_admin` | foundation | What every policy and server check asks. `is_perm_admin` means Edit on `admin.permissions`. |
| Table policies | `2026-11-16-permissions-enforce.sql` (generated by `scripts/permissions-policies.mts`) | Each table belongs to **one** area: reading it needs View, writing needs Edit, and the high-stakes writes also need their action. |
| `private.sees_all_pay()` | `-pay-tables.sql`, `-typed-notes.sql`, `-setup-notes.sql`, `-text-tables.sql`, `-last-notes.sql`, `-tub-settings.sql`, `-payroll-period-dates.sql` | 27 payroll tables, plus the period notes, can be read with one's own session only by someone who holds all 16 pay fields. Everyone else reads through `tableReader`/`payReader` and gets the data stripped. |
| `private.sees_module(m, but_not)` | `2026-11-22-payroll-period-dates.sql`, `-23-compliance-run-times-any-area.sql` | "Any area in this module": used for the pay period dates and `compliance_run_times()`. |
| `private.works_in_a_module()` | enforce | Lets colleagues' names show on records. |
| Property scope: `scope_all[_for]`, `property_ok`, `rm_code_ok`, `<table>_scope` restrictive policies, `limited_cap` | `2026-11-17-property-scope*.sql`, `-19-…-their-part.sql`, `-18-rm-property-source.sql` | The property limit. **Stays as it is.** |
| Triggers | enforce, foundation, invite-access | `guard_run_close` (close/reopen needs the action), `guard_perm_template`, `check_perm_managers` (nobody can lock themselves out), `guard_invite_access`, and `profile_start_template` (applies an invitation's plan, else maps `role` → template). |
| **Legacy, still live** | live database, read today | `private.current_role_is(roles)` is still defined but used by no policy. `private.has_module(k)` is defined but unused. **`guard_self_profile_edit` uses `current_role_is('admin')`** (only an admin may change their own role, active or email). **`protect_last_admin` uses `profiles.role = 'admin'`.** **`handle_new_auth_user` writes `profiles.role` and `module_access`.** **`profile_start_template` maps `role` → template when there is no plan.** |

Checked on the live database today: no row level security policy mentions `role`, `reviewer`, `current_role_is`, `has_module` or `module_access`.

### In server code
- `refusal()` / `refusalAll()` / `holds()` in `lib/permissions/server.ts`: 112 files call them.
- `reviewAccess()` in `lib/access-server.ts`: the review pages. It requires `payroll.exceptions` View plus either `answer_exceptions`, or `accept_answers` / `view_as_reviewer`. A reviewer sees only runs sent to **her own email** (`payroll_exception_sends.to_email`).
- `requireModule()` (`lib/access-server.ts`) is in every module layout, and **falls back to `module_access`** when permissions can't be read.
- The readers (`payReader` / `tableReader` / `fieldReader` in `lib/permissions/pay-reader.ts`) and the stripping in `lib/permissions/redact.ts` (1,600 lines, keyed on field keys).
- `lib/api-guard.ts`: AI reads need Edit on the area, `insurance.read_documents_ai` **and `admin.ai` View**.
- `lib/collections-run.ts` `portalReaders` (≈508–537) decides which email recipients get portal links. It re-implements the resolver and **falls back to `module_access`**. Run with a person's own session it sees only their own overrides, so colleagues' overrides are silently ignored.
- `app/payroll/setup/employees/page.tsx:46` uses `profiles.role = 'admin'` to pick whose emails are shown in a notice warning.

### Layouts, middleware, rail, landing
- `middleware.ts` uses `pageOpen` / `landingFor` / `reviewerOnly` (`lib/access.ts`). **It falls back to `profiles.role === 'reviewer'`** when permissions are empty.
- `lib/access.ts` `PAGES` maps paths to areas and `MODULE_PAGES` sets the landing order. `reviewerOnly()` means "answers exceptions and sees no other area". `readsPayPeriods()` is also here.
- `app/layout.tsx` reads `profiles.role` and **`module_access`** (as a fallback for the modules shown), and passes `role` to `Session` and `Shell`.
- `components/Shell.tsx:35` falls back to `role === 'reviewer'`. `components/Rail.tsx:33` falls back to `!l.admin`. `TopBar.tsx` shows Administration with `admin.people`.
- `lib/module-status.ts` and `lib/home-queue.ts`: what each module's menu and Home show.

### The people and permissions screens
- **People** (`/users`, `UserTable.tsx`, `InviteAccess.tsx`, `ReviewerRole.tsx`) still shows **roles**: `ROLE_TO_TEMPLATE`, a role badge on invitations, and a role picker with module tick boxes when the inviter doesn't manage permissions.
- `inviteUser` writes `role` and `modules` (`roleFor()` in `draft-check.ts`). `emailInvite` words the email from `role === 'reviewer'`.
- **Permissions** (`/users/permissions`) has three tabs:
  - *By person*: a template picker, areas with None/View/Edit, and under each area its actions and fields. Changes are a draft applied by `apply_access_changes`.
  - *Who can see what*: read only.
  - *Jobs*: who does each step.

### Bugs and gaps found on the way (fixed in step 2, listed so nothing is lost)
- `createRun` doesn't check "Start a test run" on the server.
- `sendCaseEmail` sends the **attorney** email without checking "Send a case to the attorney".
- `emailPasswordReset` has no check (it is the public forgot-password path, rate limited). The catalog says "Invite people" covers it.
- The policy page's "Record a claim" button is shown for Policies Edit, but the save needs Claims Edit. "Start the renewal" is shown for Policies Edit, but the insert needs Renewals Edit (no `refusal`, so RLS silently refuses).
- Many Insurance writes are protected by RLS only (no `refusal()`), so a refused write fails silently.
- Collections performance shows the run's issues only to people who may share outside Nova.
- **Carrier portal logins** (`insurance.credentials`) are in the catalog, but no page shows or uses them.
- `compliance_tech_feed_v3` and `periodOrders` read `compliance_runs` with the person's own session. Without Compliance setup the "seen" filter is dropped, so open counts include orders AppWork has since closed.

---

## 2. Where a page depends on another page's permission (all go away)

Each item below becomes "the page reads what it needs" under the new model (§4.4).

**Collections**
- **Every page except Payments, Performance and Setup crashes** without Collections setup View. This covers Today, Cases, the case record, Court, Letters, Review and the preview: `loadSettings()` throws (`lib/collections-run.ts:38`).
- So do these actions: case actions, decisions, ledger, letters, tenant search, add a case, stipulations, the payment scan, refreshes, the review pull and preview, and the emails.
- Home silently drops every Collections item.
- Case record:
  - The PM's contact needs Setup.
  - **The "PM noted Do NOT issue NTQ" warning needs Monthly review.** Without it the warning silently disappears: a safety issue.
  - The attorney, marshal and PM emails take their addresses from Setup.
- Today: the monthly review group needs Monthly review.
- Review:
  - The calls need Cases.
  - Choosing NTQ needs Cases Edit.
  - The ledger needs Cases and Setup.
  - "Read calls now" needs Cases Edit.
- Payments: the ledger needs Cases and Setup.
- Setup:
  - The PM names need Cases and Review.
  - "Test Telebroad", the tenant search, the test case and the email preview need Cases Edit.

**Compliance**
- Today, Move-outs and Technicians **silently use the default settings** without Compliance setup. Technicians then ranks with the default `min_to_rank`, and **ignores the excluded-technician list**.
- The tech feed's open counts are inflated without Setup.
- Technicians' Refresh needs Move-outs.
- Setup's exclude list needs Technicians (it comes up empty).

**Payroll**
- Overview: the rate tiles and run-type labels need Setup.
- Runs list: the type labels need Setup.
- Run:
  - The review content needs Time-card exceptions; the tubs step needs Tubs.
  - The documents panel, the bills step, posting, the GL override and the the approver email need Setup (mappings, `payroll_settings`).
  - Gas, MyCTSavings and off-hours need Employees plus "Change payroll settings".
  - Confirming a mapping and the GL code need Setup plus actions.
  - Confirming a tub unit needs Setup Edit.
- Setup › Pay calendar needs Pay runs Edit; the period notes need Pay runs.
- Setup › Rent Manager's "read" needs Pay runs (it uses the last closed run).
- Employees: the work-state column needs Time-card exceptions, and the reviewer/the approver/notify emails need Setup.
- MyCTSavings: the code is in Setup.

**Insurance**
- Overview, Analytics and History are built entirely from Policies (plus Notices, Renewals and Recommendations). "Insurance reports" alone shows an empty page.
- Policies list and policy: the pickers and names need Lists and Properties. The tabs need Renewals, Claims, Recommendations and Notices. The journal's GL accounts need Lists.
- Renewals: "Coming up" needs Policies; Standards and Settings need Lists. A renewal record **crashes** without Policies.
- Claims: the policy picker and terms need Policies; names need Lists and Properties.
- Recommendations: letters' documents need Policies; pickers need Lists and Properties. "Raise a notice" needs Notices; recommendation settings need Lists.
- Lists: properties, buildings, entities and the chart of accounts need Properties & entities.
- Worklist opens with any Insurance area but shows nothing without Policies.
- Change log: everything except payroll rows needs Policies.
- AI reads need "AI settings & usage".
- Home: the Insurance block needs Policies.
- Header search: matching by carrier needs Lists, and by property needs Properties.

---

## 3. Proposed part breakdown (for the owner to approve)

How to read it:
- **Page** is what opens in the menu. Its level is Edit / View / None.
- **Parts** are Edit / View / None, follow the page unless lowered, and are never above it.
- **⚡ Action** parts are Allow / Not allowed. They write outside the portal, or are high-stakes steps that today are granted separately from Edit. Each action names the level its page must have (`needs View` / `needs Edit`).
- **🔒** marks a part that also needs **Pay and rates** (the sensitive permission, §4.3).
- "Covers" lists the data and buttons. A part at None hides the data in the database too, not only on screen. A part at View shows it but greys out its buttons.

The current 32 areas, ~600 fields and 44 actions become **25 pages with 120 parts: 81 parts plus 39 actions** (about 3 parts and 1–2 actions per page). One sensitive permission is added. The ~600 field switches disappear from the screen; the code keeps a column → part map to strip data (§4.5).

### Insurance

**1. Insurance overview**: `/insurance`, `/worklist`
| Part | One line | Covers |
|---|---|---|
| Work queue | What needs someone now. | Needs-action queue (notices, renewals, recommendations), drafts to finish (Worklist), refunds outstanding |
| Cost and cash | What insurance costs and when it is paid. | Key figures, 12-month expense, cash forecast, expected renewal cash |
| Coverage check | Where coverage falls short of our standards. | Coverage gaps, core coverage check |

**2. Policies**: `/policies`, `/policies/[id]`
| Part | One line | Covers |
|---|---|---|
| Policy details | What a policy is and what it covers. | Record tab, properties on the policy, links, carrier/broker/type, notes, new policy, renew, history and activity tabs |
| Money and accruals | Premium, financing, the payment schedule and the journal. | Premium and allocations by property, finance agreement, installments, Schedule and Journal tabs, endorsements and mid-term property changes |
| Documents | The policy's files. | Documents tab: upload, supersede, open |
| Claims on this policy | The claims made against this policy. | Claims tab (read through the policy, whatever the Claims page says), "Record a claim" from here |
| Carrier notices | Cancellation and non-renewal notices and their answer dates. | Notices tab and `/policies?tab=notices`: add, resolve, reinstate, extend (absorbs today's *Carrier notices* area) |
| ⚡ Post a schedule (go live) · needs Edit | Generates and posts the accruals and payments for a draft. | Go live, Rebuild |
| ⚡ Cancel, rewrite or undo · needs Edit | Writes off, refunds, rewrites or reverses posted changes. | Cancel, Rewrite, Refund, Undo, Reopen |
| ⚡ Delete · needs Edit | Removes a policy, a document or a notice for good. | Today's three delete actions together |
| ⚡ Read documents with AI · needs Edit | Fills in figures from documents, using the AI budget. | "Read with AI" (no longer also needs *AI settings*) |

**3. Renewals**: `/renewals`, `/renewals/[id]`
| Part | One line | Covers |
|---|---|---|
| Renewal work | Each renewal, step by step. | Cycles, steps, tasks, notes, start/close/reopen, Coming up / Expired / Finished (reads the policies it needs itself) |
| Quotes and premiums | What each broker quoted and how they compare. | Quotes, revisions, comparisons, side-by-side, choose and bind |
| Our standards | The coverage we require of every quote. | Standards, exclusions, sublimits tab |
| Reminder settings | Who is reminded about renewals and notices, and when. | Settings tab |
| ⚡ Email brokers · needs Edit | Sends quote requests and follow-ups. | Ask brokers, send broker email |
| ⚡ Send a test reminder · needs View | Sends a sample reminder email now. | Test reminder, previews |
| ⚡ Read quotes with AI · needs Edit | Reads and compares quotes, using the AI budget. | Quote read, compare |
| ⚡ Delete a renewal · needs Edit | Removes a renewal with its quotes. | Delete |

**4. Claims**: `/claims`, `/claims/[id]`
| Part | One line | Covers |
|---|---|---|
| Claim details and notes | What happened and what was said. | Claim record, status, cause, the log of calls and emails, the policy's terms |
| Amounts | Reserve, paid and deductible. | `reserve_amount`, `paid_amount`, `deductible` |
| Adjuster contact | The adjuster's email and phone. | Today's two sensitive claim fields |
| Documents | The claim's files. | Upload, open |
| ⚡ Delete · needs Edit | Removes a claim or a log entry. | |

**5. Recommendations**: `/recs`
| Part | One line | Covers |
|---|---|---|
| Recommendations | What the carrier asked us to fix, and by when. | Items, status, assign, resolve, chase |
| Letters and sign-off | The carrier's letters, what they threaten, and sign-off. | Letters, reinspections, signatures, renewal blocks |
| Notes and submissions | What we sent the carrier and what was said. | Events, submissions |
| Settings | The default assignee. | Recommendation settings |
| ⚡ Delete · needs Edit | Removes a recommendation, a note or a letter. | |

**6. Analytics and history**: `/analytics`, `/history`
| Part | One line | Covers |
|---|---|---|
| Premium history | What each year cost, in total and by building. | History: Totals and By building |
| Analytics | Funding, financing cost and renewal change. | Analytics page and its filters |

**7. Lists and settings**: `/manage`
| Part | One line | Covers |
|---|---|---|
| Properties and buildings | The property list every module uses. | Properties, buildings (absorbs *Properties & entities*) |
| Property groups | Portfolios and location groups. | Groups and members (note: groups also feed property limits) |
| Carriers and brokers | Who we buy from. | Carriers, brokerages, broker contacts, finance companies |
| Policy types and accounts | Policy types and the chart of accounts. | Policy types, chart of accounts, entities |

**8. Change log**: `/changelog`
| Part | One line | Covers |
|---|---|---|
| Insurance changes | Every change to Insurance records. | Non-payroll rows (claims redacted without *Adjuster contact*) |
| Payroll changes | Every change to Payroll records. 🔒 values need Pay and rates. | `payroll_*` rows |

### Payroll

**9. Payroll overview**: `/payroll`
| Part | One line | Covers |
|---|---|---|
| Open runs | Which runs are open, late or waiting, and on what. | Run cards, past the process date |
| Rates reference | The rates in force. 🔒 | Rate tiles |

**10. Pay runs**: `/payroll/runs`, a run and its sub-pages (`compare`, `packet`, `rent-manager`, `exceptions`, `position-audit`, `tubs`, `as-reviewer`)
| Part | One line | Covers |
|---|---|---|
| Hours and time cards | Time cards, hours and the time-card review. | Fingercheck pulls and input source, imported hours, the office's time-card exceptions page (mark, accept or deny the reviewer's answers), position audit, compare |
| Pay and rates | What each person is paid and at what rate. 🔒 | Gross/net, rates used, gas pay, taxes, contractor pay, commissions, deductions, the Preview register, MyCTSavings export, corrections to imported pay rows |
| Billing and back-charges | What owners are billed. | Bills, invoices, back-charges, run totals, tie-outs, the Rent Manager page's document list, export |
| Tubs | Tub jobs from AppWork and what is billed. | Tubs step and page, unit matches from there |
| Approvals, posting and close | Getting the run approved, posted, ledgered and closed. | Guide checklist, the approver's approval status, posting status, the general ledger check, mark processed, close-out |
| ⚡ Pull from Fingercheck · needs Edit | Reads time cards and payroll from Fingercheck now. | Pull, compare pull |
| ⚡ Send for approval · needs Edit | Emails the approver the approval link or the commission summary. | |
| ⚡ Post to Rent Manager · needs Edit | Posts the bills and invoices. | Start posting, continue, check again |
| ⚡ Change a bill's GL account · needs Edit | Posts one bill line to another account. | |
| ⚡ Mark a bill paid · needs Edit | | |
| ⚡ Send exceptions for review · needs View | Emails the time-card exceptions to the reviewer. | |
| ⚡ Accept the reviewer's answers · needs Edit | "Not an exception" answers need someone else to accept them. | Also "View as the reviewer" |
| ⚡ Skip a step · needs Edit | Passes a step without its check, with a reason. | |
| ⚡ Close, reopen or delete a run · needs Edit | | Today's close and delete together |
| ⚡ Start a test run · needs Edit | Runs an old period again, posting nothing. | (now checked on the server) |

**11. Payroll insights**: `/payroll/insights`
| Part | One line | Covers |
|---|---|---|
| Cost by property | What payroll costs each property against what is recovered. | |
| Cost by person | What each person costs. 🔒 | |

**12. Employees**: `/payroll/setup/employees`, `/payroll/setup/myctsavings`
| Part | One line | Covers |
|---|---|---|
| Employee list | Who is on payroll, their position and department. | Employees, positions, work state |
| Payroll settings | Tax type, gas, off-hours and how each person is billed. 🔒 for gas eligibility | Employee payroll settings (absorbs "Change payroll settings" for employees) |
| MyCTSavings | Who contributes, how much, and the matches. 🔒 for amounts | Roster and matches (absorbs "Confirm MyCTSavings matches") |

**13. Payroll setup**: `/payroll/setup`, `/payroll/setup/codes`, `/payroll/setup/rent-manager`, `/payroll/setup/diagnostics`. One part per settings section.
| Part | One line | Covers |
|---|---|---|
| Properties, units and managers | Which property and unit each code bills to, and who manages it. | Properties, Codes & units, Managers, Import listing tabs |
| Departments and locations | Departments, workers' comp class and payroll locations. | Maintenance & security, Locations tabs |
| Rates and rules | Pay rates and billing rules. 🔒 values | Rates & rules tab |
| Accounts and invoices | GL accounts, bill groups and invoice targets. | Accounts & invoices tab |
| Pay calendar | Run types and pay periods. | Pay calendar tab, period notes (🔒 typed) |
| Rent Manager mapping | Which Rent Manager accounts and properties each location uses. | Rent Manager page |
| Emails and notices | Who gets the reviewer, approval and notice emails. | `payroll_settings` keys shown on Employees and MyCTSavings today |
| ⚡ Read Rent Manager to map · needs Edit | Reads Rent Manager's accounts and properties. | (today "Map Rent Manager locations") |
| ⚡ Set the Fingercheck ledger code · needs Edit | | |
| ⚡ Test the Fingercheck connection · needs View | | Diagnostics page |

### Collections

**14. Collections today**: `/collections`
| Part | One line | Covers |
|---|---|---|
| Today's work | Overdue steps, missed stipulations, NTQs running out, this month's review. | The queue |
| Totals | How many cases and how much is owed. | Key figures |

**15. NTQ and legal cases**: `/collections/cases`, a case, `/collections/court`, `/collections/letters`
| Part | One line | Covers |
|---|---|---|
| Case details and history | Who, where, the case's journey and its activity. | Case record, timeline, activity, holds, served dates, the PM and the PM's do-not-NTQ note (read here whatever Monthly review says) |
| Balances and ledger | What the tenant owes, and their Rent Manager ledger. | Balance at NTQ, owed now, rent, "See the ledger", Dates & balance tab |
| Letters and filings | NTQ and reinstatement letters, court documents, stipulations, the attorney file. | Letters page, court docs, stipulations, docket, legal record dates |
| Tenant identity (SSN, date of birth) · off unless turned on | Whether Rent Manager has the tenant's SSN and date of birth, which the attorney needs to file. | The on-file flags and the "missing an SSN or date of birth" items (on the case, the Cases list, Today and Home). The portal never holds the numbers. |
| Notes and calls | Typed notes and phone calls with the tenant. | Notes, call log, transcripts and tenant phone numbers (today's three sensitive call fields) |
| ⚡ Write to Rent Manager · needs Edit | Issues NTQs, starts evictions, posts letters and charges, closes cases. | Every `CaseWriter` step |
| ⚡ Send to the attorney · needs Edit | Hands the case to the attorney and emails them. | Attorney go/sent/intake, **and the attorney email** |
| ⚡ Send emails · needs Edit | Marshal, PM, call-list and test emails. | |

**16. Monthly review**: `/collections/review`, preview
| Part | One line | Covers |
|---|---|---|
| The list and decisions | Who owes, what the portal suggests, and the decision on each. | List, wait/skip/undo, suggestions |
| Tenant details | Why they are listed: notes, files, ledger and calls. | Tenant drawer (reads the ledger and calls itself) |
| Sheet import | Rows from the old Google Sheet. | Import tab (today in Setup) |
| ⚡ Start NTQs and intakes in Rent Manager · needs Edit | Choosing NTQ or intake issues it in Rent Manager. | (no longer needs Cases Edit) |
| ⚡ Read Rent Manager now · needs Edit | Pulls the review list again, or previews it. | |
| ⚡ Import the sheet · needs Edit | | |

**17. Online payments**: `/collections/payments`
| Part | One line | Covers |
|---|---|---|
| Allocation checks | Online payments that landed on the wrong charge. | List, before and after, ledger drawer |
| ⚡ Fix in Rent Manager · needs Edit | Reallocates the payments in Rent Manager. | Fix, check again |

**18. Collections performance**: `/collections/performance`
| Part | One line | Covers |
|---|---|---|
| Collections figures | The daily collections figures. | Collections tab |
| Subsidy figures | Section 8 and subsidy figures. | Subsidy tab |
| Data problems | What the last read couldn't use. | The run's issues (no longer tied to sharing) |
| ⚡ Share outside Nova · needs View | Invites or removes outside viewers, by email. | |
| ⚡ Refresh now · needs View | Reads Rent Manager again now. | |

**19. Collections setup**: `/collections/setup`. One part per settings section.
| Part | One line | Covers |
|---|---|---|
| Timeline and what is reviewed | Review day, quit and validity days, minimum balance, excluded codes and properties. | Timeline, What is reviewed |
| People and property managers | Lead, supervisor, attorney and marshal emails; PM contacts. | People, Property managers |
| Letters | The marshal, the signer, templates, NTQ fee. | Letters |
| Payments, Rent Manager and calls | Online payment rules, the tenant link, call reading. | Online payments, Rent Manager, Phone calls |
| Automation | Whether the morning job writes to Rent Manager and uses AI. | Automation |
| Testing | The test tenant and test emails. | Testing and emails tab |
| ⚡ Start a test case in Rent Manager · needs Edit | | |
| ⚡ Send test emails · needs Edit | | Also Test Telebroad |

**20. Shared performance (`/shared/performance`)** stays outside permissions: the guest's emailed code is the permission.

### Compliance

**21. Compliance today**: `/compliance`
| Part | One line | Covers |
|---|---|---|
| Move-outs needing someone | Inspections due, late or unassigned. | Queue |
| Technicians summary | Who is ahead and who has work waiting. | Technicians card and figures |
| ⚡ Refresh now · needs View | Reads Rent Manager and AppWork again now. | |

**22. Move-out inspections**: `/compliance/move-outs`
| Part | One line | Covers |
|---|---|---|
| Inspections | Each move-out and its inspection. | Inspections tab, linking an inspection |
| Why they left | The reason each tenant left. | Why they left tab, setting the reason (absorbs "Mark a move-out") |
| ⚡ Refresh now · needs View | | |

**23. Technicians**: `/compliance/technicians`
| Part | One line | Covers |
|---|---|---|
| Ranking | How technicians rank (honouring the excluded list and minimums). | Ranking |
| Work orders and inspections | Each technician's jobs. | Drill-down |
| ⚡ Refresh now · needs View | | (no longer needs Move-outs) |

**24. Compliance setup**: `/compliance/setup`
| Part | One line | Covers |
|---|---|---|
| Move-out inspection settings | Which templates count, and how many days to inspect. | |
| Technician settings | Open-work limit, stale days, minimum to rank, who is left out. | |
| Data reads | Each daily read and what it found. | Run log |

### Administration

**25. People**: `/users`
| Part | One line | Covers |
|---|---|---|
| People | Who has an account and their details. | List, rename |
| Invitations | Who has been invited and what they will have. | Invitations list |
| ⚡ Invite people · needs View | Sends, resends and revokes invitations. | |
| ⚡ Switch people off · needs Edit | Turns a person's access off or back on. | |

**26. Permissions and roles**: `/users/permissions`, `/users/roles` (new), `/users/properties`. **Edit on this page is "manages permissions".**
| Part | One line | Covers |
|---|---|---|
| Each person's access | Pages, parts, Pay and rates, the reviewer switch and property limits. | By person, Who can see what |
| Roles | The saved roles people start from. | Roles page |
| Jobs | Who does each step and is named in emails. | Jobs tab |
| Property ties | Which Rent Manager property each portal property is, and the AppWork/Payroll name links. | Administration › Properties (changes who sees what, so it lives here) |

**Not pages:** Home (`/home`) shows each module's items from the pages the person can see. Account is open to everyone. AI settings and usage has no page today; the AI cap is read wherever AI is used, and the `admin.ai` permission is retired (see Q7).

---

## 4. Design

### 4.1 The catalog
`lib/permissions/catalog.ts` is rewritten around `PAGES`. Each page lists:
- its paths, which replace `lib/access.ts` `PAGES`;
- its module;
- its parts. Each part has `kind: 'part' | 'action'`, a one-line `what`, `needs` (actions), `sensitive` (🔒), the tables and columns it covers, and the tables it **reads** from elsewhere.

`perm_catalog` is regenerated from it by `scripts/permissions-seed.mts`, as today, with keys like `payroll.runs`, `payroll.runs.pay`, `payroll.runs.post_rm`. Adding a page or part later means one entry in the catalog and one dated migration. The tests require every page path to be covered and every table to have an owner.

### 4.2 Levels
Each level is worked out by one SQL function, mirrored in `lib/permissions/resolve.ts` and kept in step by `test:permissions`.
- **Page:** the person's setting, else their role's, else None.
- **Part:** `min(own or role setting, page)`. With no setting it **follows the page**. A part can't be saved above its page: the draft check and the database both refuse.
- **Action:** Allow only if set to Allow (own or role) **and** the page is at least what the action needs. See Q1 for why actions do not follow the page.
- **Page None** hides every part.
- **Property limit:** applied after, unchanged (`limited_cap` moves from areas to pages).

### 4.3 Sensitive information: one permission
**Pay and rates** (`sensitive.pay`, Allow / Not allowed) replaces the 16 sensitive payroll fields and `sees_all_pay()`. It covers:
- every pay figure, rate and amount (gross/net, rates, gas pay and eligibility, taxes, contractor pay, commissions, deductions, MyCTSavings %, workers' comp rates, SUI codes, cost by person);
- **every typed payroll note**, hidden whole.

`private.sees_all_pay()` becomes `private.can('sensitive.pay','allow')`, so all 27 gated tables keep their rules unchanged. The 🔒 parts show only to someone with View on the part **and** Pay and rates. The reviewer pages ignore it and always show `reviewerView()` only.

Live data: everyone today holds either all 16 pay fields or none, so nobody's pay visibility changes.

### 4.4 "No page restricted by another page"
**Rule 2 is enforced in the database.** A table's read policy becomes "any page or part that shows this data". The list is generated from each part's `reads` and comes in two forms:

- **Shared reference data** is readable by anyone who can see any page that needs it: `collections_settings`, `compliance_settings`, `payroll_settings` (by key), `payroll_run_types`, rate kinds, `payroll_rm_mappings`, carriers, policy types, properties, profiles' names, last-read times.
- **Records shown inside another page** are readable through that page's part. Examples:
  - a policy's claims through *Policies › Claims on this policy*;
  - `collections_reviews.do_not_ntq` through *Cases › Case details*;
  - calls through *Review › Tenant details*.

Writes always need Edit on the part that **owns** the data, so a settings page is still the only place settings change. "Settings" therefore governs only the settings page.

Concretely:
- `loadSettings` / `loadSettingsFor` stop failing or defaulting.
- `compliance_tech_feed_v3` sees the last read.
- Technicians honours the exclude list without Compliance setup access.

### 4.5 Data hiding for a part at None
- **A part that owns whole tables:** RLS checks the part.
- **A part that is some columns of a shared table** (claim amounts, adjuster contact, call transcripts, run pay figures): the existing server stripping (`redact.ts`, `tableReader`) stays, now keyed on parts. Each catalog part lists its columns; a stripped value shows as Hidden, never 0.
- The ~600 field keys are kept only as an internal map from column to part. They are no longer stored per person or shown.

### 4.6 Roles as saved templates
- `perm_templates` becomes **roles**. New columns: `created_by`, `updated_at`; `is_system` becomes "built-in". Its `perm_template_grants` hold page, part, action and `sensitive.pay` settings.
- A person = their role + their own differences (`perm_overrides`, as today). The screen badges every difference and offers "Back to the role".
- Actions on roles:
  - **Save as role:** turns a person's current settings into a new role, and moves them onto it with no differences.
  - **Rename / edit:** shows "this changes access for N people: …" before saving (see Q2).
  - **Delete:** only when nobody is on it; otherwise pick a role to move them to.
  - Built-in roles can be edited and renamed, not deleted. They are: Administrator, Office editor, Read-only, **No access** (replaces Time-card reviewer), Insurance data entry, Back-charges, Collections staff.
- **Administrator** keeps "everything, including pages added later" (`all_access`), so a new page never locks the owner out. Any other role gets a new page only by the migration that adds it.
- **Manages permissions** = Edit on *Permissions and roles*: explicit, can be shown on any role, guarded as today (`check_perm_managers`; never limited to properties). Lock-out protection moves off `profiles.role`: `protect_last_admin` and `guard_self_profile_edit` are rewritten to use it.

**`profiles.role` and `module_access` stop deciding anything.** Each of these changes:
- **Middleware:** the reviewer fallback is replaced by the reviewer switch.
- **Layout, Shell and `requireModule`:** no `module_access` fallback; an unreadable permission set **fails closed** to `/account`.
- **`portalReaders`:** asks the database who can see a Collections page, as the service role.
- **Employees' admin-email warning:** asks who manages permissions.
- **Invite:** `roleFor` / `role` / `modules` are no longer written.
- **The sign-up trigger:** the first user gets *Administrator* directly.
- **`Session.role`:** removed.
- **People:** role badges and `ReviewerRole` are replaced by role names and the reviewer switch.
- **The columns:** `profiles.role`, `signup_invites.role/modules`, `module_access`, `modules`, `current_role_is` and `has_module` are dropped in a **last, separate migration**, after the code is live (Q6).

### 4.7 The time-card reviewer switch
- **Storage:** `profiles.time_card_reviewer boolean not null default false`. Only someone who manages permissions can change it, enforced by a guard trigger and recorded in `perm_audit` as `what='reviewer'`.
- **Turning it on gives exactly today's reviewer access:**
  - `/review` and `/review/[id]` for runs sent to her own email;
  - marking exceptions and answering the sign-off rows;
  - the reviewer emails and links.
  
  `reviewAccess()` checks the switch, or for the office *Pay runs › Hours and time cards* plus *Accept the reviewer's answers*. It never checks anything about pay.
- **It grants nothing on any table.** Her pages already read with the service client and pass on only `reviewerView()`. Her writes (`markExceptions`, `answerReviewRows`) are done by the server with the service client after `reviewAccess()`, as the view-as path already does. **check-security rule 7 stays and is widened:** no policy on a payroll table may mention `reviewer` **or `time_card_reviewer`**.
- **Middleware:**
  - With the switch on and no page: held to `/review` and `/account`, as today.
  - With the switch on and other pages: Time-card review appears in the Payroll menu (or on its own when they have no Payroll page), and everything else opens from their settings.
- **The reviewer pages always use `reviewerView()`,** even for someone with Pay and rates (tested). Their other Payroll pages follow their own settings.
- **The "Exception reviewer" job** (who the morning email goes to): the Jobs tab warns when the person in that job doesn't have the switch on.

### 4.8 Invitations
`signup_invites` already has `perm_template`, `perm_changes` and `perm_scope`. New column: `time_card_reviewer`.
- The invite drawer has a **Role** picker, pages with parts (as on Permissions), Pay and rates, a property limit and the **Time-card reviewer** switch.
- Someone who invites but doesn't manage permissions picks only a role. Their plan can't add Pay and rates or manage permissions.
- `profile_start_template` applies the plan, including the switch, through `apply_access_changes` as the planner. It fails closed as today.
- An invitation without a plan gets **no access** until someone sets it (no `role` fallback). The 0 open invitations on live are unaffected.

### 4.9 The screens (DESIGN.md)
- **Permissions › By person** (template `beside`: people on the left, the person on the right):
  - **Head:**
    - the role picker;
    - a separate **Time-card reviewer** switch with one line ("Answers time-card exceptions from the emailed link. Never sees pay.");
    - **Pay and rates** (Allow / Not allowed);
    - **Manages permissions** (shown from the Permissions page's level);
    - the property limit.
  - **Body:** one `SettingRow` per page with `Levels` (None / View / Edit), grouped by module in `Tabs`. Expanding a page shows its parts, each with its one line, and its ⚡ actions (None / Allowed). A level above the page can't be picked (`blocked`, with the reason).
  - **Differences:** each one is badged "Differs from *Office editor*: role gives View", and "Only what differs from the role" filters to them. A diff bar shows every difference with "Back to the role".
  - **Saving:** a draft and Apply, as today. "Save as a new role…" is in the head's menu.
- **Roles** (`/users/roles`, template `beside`): the role list on the left with counts of people. On the right the same page/part editor, with rename and delete, and "N people on this role" listed before any save.
- **Who can see what** and **Jobs** tabs stay, re-keyed to pages and parts.
- **People › Invite** drawer, as §4.8.
- New system parts are added to `components/ui` and `/design` first: a page row with nested parts (`PageLevels`) and a "differs from role" badge, if `SettingRow` + `Levels` + `Badge` don't already cover them.

---

### 4.10 How the old keys keep working while code moves over
The new catalog (pages, parts, actions, Pay and rates) is the only thing that is stored, granted or shown. The ~650 old keys (areas, fields, actions) stay in `perm_catalog` as **derived** rows (`kind = 'legacy'`). Their level is worked out from the new settings and can never be granted on its own (`apply_access_changes` refuses them):

- **An old area or field** takes the level of the page or part it became (`perm_legacy.source`).
- **An old sensitive payroll field** is also None without Pay and rates.
- **An old action** is either the new action it became, or "Allow when the part it became is at Edit".
- **The retired keys** (carrier logins, AI settings) are None.

So every existing row level security policy, `refusal()` call and stored-copy audience keeps meaning the same thing. Code still running from `main` against the test project keeps working. The migration that moves people can **prove**, for every active person and every old key, that nothing changed except the expected changes listed in §5.

Code is moved to the new keys page by page as it is touched. `test:permissions` fails if a new page or check uses an old key.

## 5. Live people: before and after (revised with the owner's answers)

This is a read-only query of the live project on Nov 18, 2026:
- 8 active people, 1 switched off, 0 open invitations, 7 built-in templates, 0 property limits.
- **No live person has any field-level setting.**
- Everyone who holds any pay field holds all 16.

The migration that moves people over (§6, step 3) recomputes every old permission key for every active person from the new settings, and **refuses to finish** if anything differs from this table's expected changes.

**Key:** E = Edit, V = View, — = None, ⚡ = actions allowed.
- ⚠ = a change for that person.
- ⓘ = how it is stored changes, but nothing they can open or do changes.
- No flag = unchanged.

**Which before-areas become which after-pages:**
| Before area(s) | After page(s) |
|---|---|
| reports | Insurance overview, Analytics and history |
| policies + notices | Policies |
| lists + properties | Lists and settings |
| runs + exceptions + tubs | Pay runs |
| people | Employees |
| setup | Payroll setup |
| insights | Payroll insights |
| cases | NTQ and legal cases |
| review | Monthly review |
| payments | Online payments |
| performance | Collections performance |
| settings | Collections setup / Compliance setup |
| move_outs | Compliance today and Move-out inspections |
| technicians | Technicians |
| people / permissions | People / Permissions and roles |

### 5.1 Avery Ostrom: Administrator · job: Overseer
| | Before | After |
|---|---|---|
| Every page and part | E | E (Administrator: everything, including pages added later) |
| Actions | all | all ⚡ |
| Pay and rates | 16/16 fields | ✔ |
| Tenant identity | sees the on-file flags | E (he files) |
| Manages permissions | ✔ | ✔ |
| Reviewer switch | — | off |

**No change.**

### 5.2 Bella: Administrator, with Collections and Compliance set to None · job: Run preparer
| | Before | After |
|---|---|---|
| Insurance pages (overview, policies, renewals, claims, recommendations, analytics and history, lists, change log) | E, all actions | E, all ⚡ |
| Payroll pages (overview, pay runs, insights, employees, setup) | E, all actions | E, all ⚡ |
| Pay and rates | 16/16 | ✔ |
| Collections and Compliance pages | — | — (her own differences, as today) |
| People, Permissions and roles | E (manages) | E (manages) |
| Reviewer switch | — | off |

**No change.**

### 5.3 Carmen Holt: Office editor, Collections only
| | Before | After |
|---|---|---|
| Collections today, NTQ and legal cases, Monthly review, Online payments, Collections performance | E | E |
| Collections setup | V | E on the page and Testing; Timeline, People, Letters, Payments and Automation V. ⓘ Answer 14: only so she keeps ⚡ Start a test case; she can change no setting. |
| Actions | write to RM, send to attorney, send emails, fix payments, refresh, start a test case | the same ⚡ (Start a test case kept by answer 14), plus *Monthly review › Start NTQs and intakes in Rent Manager* and *Read Rent Manager now*. These are the same steps she can take today; they were reached through Cases. |
| Sheet import | V, import not allowed | Monthly review › Sheet import V; ⚡ import not allowed |
| Share outside Nova | not allowed | not allowed |
| Tenant identity | sees the on-file flags | E (she files) |
| Pay and rates | 0/16 (no Payroll) | not allowed. ⓘ Office editor gives it, but she has no Payroll page, so nothing shows. |
| Properties & entities | E, but no page opens for her | ⓘ folds into Lists, which she doesn't have. She loses nothing she can see. |
| AI settings | V (no page) | ⓘ retired |
| Everything else | — | — |

### 5.4 Instinct: Office editor, Insurance only
| | Before | After |
|---|---|---|
| Pay and rates | — (no Payroll) | not allowed. ⓘ Office editor gives it, but only to people who saw pay before; he has no Payroll page. |
| Insurance overview, Policies (with notices), Renewals, Claims, Recommendations, Analytics and history | E | E |
| Lists and settings | E (lists and properties) | E |
| Change log | Insurance rows V (through Policies) | Change log › Insurance changes (the page) |
| Actions | go live, cancel/rewrite, undo, read documents with AI, email brokers, send test reminder | the same ⚡; Read quotes with AI on Renewals |
| Not allowed | deletes, renewal reminder settings | ⚡ Delete not allowed. Renewals › Reminder settings V: he can see them, not change them, as today. |
| Carrier logins | — | ⓘ retired |
| Reviewer switch | — | off |

**No change.**

### 5.5 Ivan Varga: Read-only, Compliance only
| | Before | After |
|---|---|---|
| Compliance today, Move-out inspections, Technicians | V; refresh allowed | V; ⚡ Refresh now on Today, Move-outs and Technicians |
| Compliance setup | — (set to None on live on Nov 18, 2026, after this table was first written) | — |
| Pay and rates | — (no Payroll) | not allowed |
| Why they left | V (marking not allowed) | V |
| Properties & entities, AI | V (no page) | ⓘ retired. The property names on his pages still show. |
| Reviewer switch | — | off |

**No change** in what he sees or does.

### 5.6 Sofia Penhale: Time-card reviewer, plus Technicians View · job: Exception reviewer
| | Before | After |
|---|---|---|
| Role | Time-card reviewer | ⚠ **No access** |
| Time-card review (`/review`) | ✔, through the template (exceptions E + answer) | ⚠ **Reviewer switch ON**: the same pages, the same runs (those sent to her email), the same answers and emails |
| Payroll pages | — | — |
| Pay and rates | none | not allowed. Her reviewer pages never show pay either way. |
| Technicians | V. Without Compliance setup it ranked with the default minimum, **included the excluded technicians**, and inflated the open counts. | V, as her own difference. ⚠ **It now honours the excluded list, the minimum and the last read** (rule 2). |
| Everything else | — | — |

### 5.7 Dana Marsh: Read-only, plus Compliance Edit · job: Approver
| | Before | After |
|---|---|---|
| Insurance pages | V | V; Change log › Insurance changes V |
| Payroll overview, Pay runs, Insights, Employees, Payroll setup | V, sees all pay (16/16) | V; **Pay and rates ✔** (owner's answer 4) |
| Office time-card exceptions pages | V | Pay runs › Hours and time cards V |
| Change log › Payroll changes | V (through Pay runs) | V |
| Collections pages | V (setup V) | V |
| Tenant identity | sees "SSN on file / date of birth on file" on cases | ⚠ **—**: she doesn't file (Cases View), so by answer 12 she no longer sees the on-file flags or the "missing SSN or date of birth" items |
| Compliance pages | E; mark move-out, refresh | E (Why they left E); ⚡ Refresh now on Today, Move-outs and Technicians |
| Reviewer switch | — | off |

### 5.8 Claude Portal Test: Administrator on the live project
Being switched off separately (answer 9). This migration moves it like any other Administrator.

### 5.9 Nova Realty Management: switched off
No access before or after.

Pay and rates goes only to people who saw every pay figure before (Administrators, and the approver on Read-only). Nobody without a Payroll page gets it: Carmen, Instinct, Ivan and the switched-off Nova Realty Management stay without it (live dry run, Nov 19, 2026).

### What changes for a live person
1. **Sofia:** moves from the Time-card reviewer role to **No access + the reviewer switch + Technicians View**. Her review pages, runs, answers and emails are unchanged.
2. **Sofia:** her Technicians page now honours the excluded-technician list, the ranking minimum and the last read.
3. **the approver:** no longer sees whether a tenant's SSN and date of birth are on file (Tenant identity goes only to people with Edit on Cases).
4. **Carmen:** her Permissions screen shows Collections setup at Edit, with Testing at Edit and the other sections at View (answer 14). What she can do is unchanged: she keeps Start a test case and can change no setting.

Nothing else changes for anyone. Office editors' Properties & entities, the AI grant and Carrier portal logins have no page of their own, so retiring them removes nothing anyone can see.

### What changes in the built-in roles (nobody live is on the last three)
- **Time-card reviewer** is replaced by **No access** (a role with nothing in it). Time-card review is the switch.
- **Office editor** gives the same as today:
  - Renewals › Reminder settings V;
  - Employees › MyCTSavings V (confirming matches was admin-only);
  - Employees › Payroll settings E (it held "Change payroll settings");
  - Pay runs › Hours and time cards E, without ⚡ Accept the reviewer's answers;
  - Tenant identity E;
  - Pay and rates ✔ (it never hid pay);
  - Collections setup E with Testing E and its other sections V, so ⚡ Start a test case keeps working (answer 14). It changes no setting.
- **Read-only:** every page V, ⚡ Refresh now on the Compliance pages, Pay and rates ✔ (as today). Tenant identity —.
- **Insurance data entry:** as today. Lists, reports and reminder settings V, standards V, recommendation settings V.
- **Back-charges:** as today. Pay runs E with Pay and rates not allowed, Tubs V (it could never decide tubs), Employees and Setup V, ⚡ Pull from Fingercheck.
- **Collections staff:** as today. Cases E (Tenant identity E), Review E (no Rent Manager writes, so no ⚡ Start NTQs), Payments, Performance and Setup V; ⚡ Send to the attorney, Refresh now.

## 6. Step 2: build, on the test project only

### Migrations, in the order they are applied (all applied on the test project; none on live)
Each one refuses to run before the one it follows, and records itself in `private.perm_migrations` once it has (security review M3).

0. **First, on its own:** `2026-11-18-security-people-invitations.sql` (pull request #91, from `main`). It goes live before any of this, after #91's code is deployed.
1. `2026-11-25-permissions-pages.sql`: the catalog, the derived older keys, the resolver, the reviewer switch, the role functions, and moving everyone over, in one transaction. It refuses to finish unless all three of these hold:
   - every person's levels on every older key are unchanged, except as §5 says;
   - every person holds, on every new page, part, action and Pay and rates, exactly what §5 says (`scripts/fixtures/live-people-nov25.mts`, worked out by the app's own resolver), and nobody on the database is missing from §5;
   - nobody has settings on single fields, or some pay figures without the rest (there are none on live).

   Switched-off people are moved and proven like everyone, then switched off again, so they keep their settings.
2. `2026-11-25-permissions-one-key.sql`: the same rules one key at a time (fast, for every database rule). It proves it agrees with step 1 for every person and key.
3. `2026-11-25-permissions-shared-reads.sql`: row level security on pages and parts (rule 2). Before and after the rewrite it counts, as each person, the rows of every table they can read, and refuses if anyone can read more than rule 2 explains (security review M1). It gives up rather than wait more than 5 seconds for a lock; apply it again a moment later if so.
4. `2026-11-25-permissions-no-roles.sql`: sign-up and the profile guards stop reading `profiles.role`, and an invitation without a plan gives no access.
5. `2026-11-25-permissions-reviewer-key.sql`: `my_permissions()` reports the reviewer switch.
6. `2026-11-25-permissions-portal-readers.sql`: Collections' email links ask the database who can open Collections.
7. `2026-11-25-permissions-manager-emails.sql`: Payroll's "no admin gets these notices" warning asks who manages permissions.
8. `2026-11-25-permissions-pay-calendar.sql`: the pay calendar may write pay periods.
9. `2026-11-25-permissions-limited-key.sql`: `my_permissions()` also says whether the person is limited to certain properties.
10. `2026-11-25-permissions-office-editor-testing.sql`: Office editor gets Collections setup Edit, with Testing Edit and the other sections View, and Testing stops writing the settings row (answer 14). Its proof allows only that change, only for Office editors.
11. `2026-11-25-permissions-owner-writes.sql` (generated): every write needs Edit on the part that owns the table, never View (security review C1). AI usage is logged by the server only.
12. `2026-11-25-permissions-review-fixes.sql`: the security review's database fixes:
    - C2: a plan applies only from the invitation being accepted;
    - H1, R1: Permissions saves, also for switched-off people;
    - R2, R3, L3: role saving and deleting;
    - L1: `portal_readers` for the server only;
    - H6: review rows written only by the monthly pull, apart from the decision;
    - H7: marked test tenants;
    - M2: settings sections enforced in the database.
13. `2026-11-25-permissions-column-parts.sql`: Money and accruals, claim amounts and adjuster, case balances and Tenant identity can't be read without their part, anywhere (security review H2).
14. `2026-11-25-permissions-make-ready.sql`: the make-ready board (its own permission since #96) gets its one part, The board, which owns its tables; their rules check the part. Step 1 already moves everyone's level on the board and its action, Change tasks in AppWork, from their own settings.
15. **Later:** `2026-12-xx-drop-old-roles.sql` drops `profiles.role`, `signup_invites.role`, `module_access`, `current_role_is` and `has_module`. Apply it only after a week live with no problems, and date it that day. It refuses to run before step 14.

### Going live: the exact order (security review M4)
The new code needs the new database, and the old code can't use all of it, so there is a short window between them. Nothing opens in that window: three things refuse until the new code is live.
- **The old Permissions screen can't save.** It writes the older keys, which are refused.
- **Sofia's review link refuses.** The old code asks for the reviewer's older keys, which are None now.
- **An invitation made in the window gives no access.**

To keep the window to a minute or two:
1. Before the day: #91 is merged, deployed and its migration applied. #84's preview deployment is built and checked against the test project.
2. Pick a quiet time. Tell Sofia the review link may refuse for a few minutes, and don't change anyone's access or send invitations during it.
3. Apply steps 1–14 in order, in one sitting. Each refuses if the one before it hasn't run, and step 1 refuses if anything differs from §5. If one refuses, stop: nothing after it runs, and the old code keeps working on what is there.
4. Straight after step 14, merge #84 to `main` (or promote its checked preview deployment), so the new code is live within a minute or two.
5. Run `scripts/sql/check-security.sql` (all eleven checks pass), then sign in and open Permissions, a review link and People.

### Code
- Catalog, resolver, `refusal()` on page/part/action keys, `reviewAccess()`, middleware/access/landing, the rail, Home and module status.
- Every `refusal` site (112 files) re-keyed to pages and parts.
- `redact.ts` / readers re-keyed to parts plus Pay and rates.
- The cross-page reads in §2 fixed.
- The bugs in §1 fixed.
- Permissions screen, Roles page, invite drawer.
- ARCHITECTURE.md §2 rewritten.

### Tests
All of these are added and must pass, alongside every existing suite:
- `test:permissions`, `test:access`, `scripts/sql/test-permissions-access.sql`, extended;
- `check-security.sql`: rule 7 widened to `time_card_reviewer`; a new rule 10 that every page's `reads` has a read policy, and that no table's read policy names only a settings page when a non-settings page reads it.

The list the owner gave:
- a part at None is hidden on screen and in the data;
- a part can't exceed its page;
- a page works fully without its settings page;
- posting, NTQ and email are blocked when their action is Not allowed;
- the property limit;
- pay is hidden without Pay and rates;
- every page works for someone with only that page;
- reviewer only;
- reviewer + Payroll View without pay;
- reviewer + full Payroll with pay (none on the reviewer pages);
- turning the reviewer off leaves the rest unchanged.

### Browser checks
- Sign in as the four shared test logins (never changed).
- Create test users on the test project for: page only, part limited, reviewer only, reviewer + Payroll without pay, reviewer + Payroll with pay. Then open every page as each, remove them, and list what was added and removed in the PR.

---

## 7. Questions for the owner

All answered on Nov 18, 2026: see "The owner's answers" at the top. The original questions are kept below for the record.


1. **Actions don't follow the page; they are off unless allowed.** For example, Office editor doesn't get "Delete a policy" today. If actions followed the page, every editor would get every delete and every Rent Manager post, and a new action added later would switch on by itself. So actions are Not allowed unless the role or person allows them. **OK?**
2. **Editing a role changes everyone on it** (people keep their own differences). The screen lists the people first. The alternative is that a role only fills in settings once and later edits touch nobody. **Which?**
3. **Sofia's role.** Make a role "Time-card reviewer only" (no pages) and give her the reviewer switch plus her Technicians View as a difference? Or save her current settings as a role?
4. **the approver sees all pay today** (the Read-only template doesn't hide pay). Keep Pay and rates ✔ for her?
5. **Carrier portal logins:** the catalog has the area, but no page shows it. Retire it, or keep it as a part of Lists (and if kept, should it be off unless turned on)?
6. **Dropping the old columns** (`profiles.role`, `module_access`…) as a separate last migration once the code is live. **OK?**
7. **AI:** retire "AI settings & usage" (no page), and keep the AI budget as the limit, with "Read with AI" an action on each page that has it. **OK?**
8. **Properties & entities:** it moves into *Lists and settings › Properties and buildings*. Pages that show property names read them whatever this says (rule 2). **OK?**
9. **The "Claude Portal Test" Administrator on the live project:** switch it off?
10. **"Amounts" in Pay and rates:** I read "all pay, rates and amounts" as payroll only. Insurance premiums, claim amounts and collections balances stay as parts (*Money and accruals*, *Amounts*, *Balances and ledger*). **Right?**
11. **Moved between pages:**
    - carrier notices become a part of Policies;
    - the sheet import moves from Collections setup to Monthly review;
    - property ties and AppWork/Payroll name links move under Permissions and roles;
    - the office's time-card exceptions pages go under *Pay runs › Hours and time cards*.
    
    **OK?**
12. **Tenant SSN and date of birth** sits in *Cases › Letters and filings* (it is needed for filings). Do you want it as its own part instead?

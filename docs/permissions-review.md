# Independent security review: PR #84 (pages, parts, roles and the time-card reviewer switch)

## Re-test, Nov 19, 2026, against #84 head `b9f034b`

**New verdict: SAFE TO GO LIVE**, in the plan's go-live order (§6 of `docs/permissions-plan.md`), with one small fix recommended before go-live (N1) and one rehearsal (N2).

Every Critical and High finding below was attacked again on the test project the same way as the first time: one transaction per test, ended by an error so it rolled back.
- The test project already holds all 14 steps (`private.perm_migrations`).
- Afterwards: 0 `zz-…@review.invalid` invitations or users and 0 `zz review` groups were left behind; `payroll_settings.review_email` is unchanged; the `role` column and `module_access` are still there.
- No test login was changed, and the live project was not touched.

| # | Then | Now | Evidence (test project unless noted) |
|---|---|---|---|
| C1 | Payroll viewer wrote `payroll_settings` | **Fixed** | A Payroll overview viewer: update and delete affect 0 rows; the upsert is refused by row level security. The write rules now check `payroll.setup.emails` Edit. Check-security rule 11 finds 0 write rules a read permission meets and 0 with no permission check. |
| C2 | Inviter re-pointed a planned invitation | **Fixed** | An inviter who doesn't manage permissions changes email, expiry, token, `created_at` and `revoked_at` on an open or withdrawn planned invitation: 0 rows each. With a newer withdrawn Administrator plan and an older open plain invitation for one address, the person joins with `no_access` (the trigger and the sign-up now pick the same, accepted invitation). |
| C3 | Join tokens sent to People viewers | **Fixed** | `authenticated` can't SELECT `signup_invites.token` ("permission denied"). The People page reads `INVITE_COLUMNS` with no token. The link comes from `inviteLink()` → `inviteToHandOut()` (`lib/actions.ts:2161-2193`), which gives a planned invitation's link only to managers or to whoever planned it. |
| H1 | Permissions couldn't be saved | **Fixed** | As the admin@ test login, `apply_access_changes` succeeds, including on a switched-off person (R1). |
| H2 | Column parts showed elsewhere and in the database | **Fixed** | Directly: `policies.total_premium`, `policy_allocations.premium`, `claims.reserve_amount`, `collections_cases.owed_now` are "permission denied" for everyone signed in. Through the `*_seen` views and `v_policy_list`/`v_claims`, a person with those parts at None gets 0 non-null values; a person with them gets them all (91/91, 152, 6/6, 481/481). `v_refund_check` gives 0 amounts. `v_change_log` returns null old and new values on money and claims rows, and `change_log`'s value columns are closed. `npm run test:column-parts` (a case for every leak in §1 H2) passes. |
| H3 | People Edit switched people off and changed emails | **Fixed** | A People editor without "Switch people off": reactivating, switching off (including a manager) and changing an email are all refused by `guard` triggers. |
| H4 | Lists edits widened property limits | **Fixed** | Adding a property to a group in someone's limit, and moving a property under another, are refused for a non-manager. The limited person still sees 1 property. |
| H5 | Saves blanked hidden amounts | **Fixed** | `keepWritableColumns` (`lib/permissions/column-writes.ts`) drops the columns in `savePolicy`, `saveAllocations`, `createPolicy` and `saveClaim` (`lib/actions.ts:90,104,1146,3643`). In the database, `guard_hidden_columns` refuses premium and reserve writes without the part ("You may not change total premium here…"), and a details edit still works. |
| H6 | Review rows could aim a NTQ anywhere or delete a case | **Fixed** | `authenticated` may update only `decision, decision_note, wait_until, decided_by, decided_at, case_id` on `collections_reviews`. `tenant_id`/`owed` are "permission denied", and pointing `case_id` at another case is refused by `guard_review_row`. Undo deletes only `.eq('review_id', r.id)` (`lib/collections-actions.ts:154`). |
| H7 | Testing could NTQ a real tenant | **Fixed** | `setTestTenant` takes only a tenant in `collections_test_tenants` unless the caller manages permissions, and refuses limited people. `startTestCase` needs ⚡ Write to Rent Manager too. The settings row's `test_tenant` can't be changed in the database, and a non-manager can't mark a test tenant. |
| M2 | Settings sections only checked in the app | **Fixed** | Someone with Letters Edit can save Letters but is refused "You may not change the Automation settings." |
| M5 | Bills export ignored Billing | **Fixed** (code) | `export/route.ts:53` checks `payroll.runs.billing`. |
| L1, L2 | `portal_readers` oracle; `ai_usage` inserts | **Fixed** | Both are now "permission denied" for signed-in people. |

**Migration points**
- **Order.** Every step refuses to run before the one it follows, and records itself in `private.perm_migrations`. I checked the guard in each of the 15 files: step n checks for step n−1. The drop checks for step 14, and step 1 checks that #91's `2026-11-18-security-people-invitations.sql` came first.
- **The main move proves more now.**
  - Every new page, part, action and Pay and rates for every person is checked against the §5 matrix, by name.
  - Anyone on the database who isn't in §5 stops it.
  - Field-level or partial-pay settings stop it instead of being exempted.
  - No exemption works in both directions any more.
  - Switched-off people are switched on inside the transaction, moved and proven, then switched off again, so they keep their own settings.
  - Step 3 counts, as each person, the rows they can read before and after, and refuses any increase rule 2 doesn't explain. It uses `lock_timeout = '5s'`.
- **The old code running for a few minutes.** Unchanged from before: nothing opens, and three things refuse until the new code is out. The plan's go-live order covers it.
- **The drop-columns migration, a week later.** Dry-run again (rolled back): it applies cleanly; no function names the role; a plain invitation joins with `no_access`, and a planned one (Read-only plus the reviewer switch) joins with exactly that; `v_users` reads.
- **Checks.** `check-security.sql` rules 1–8, 10 and 11 pass on the test project. Rule 9 doesn't touch anything this PR changed.

**Tests run on #84's head** (in a clean checkout, `npm ci`): `test:permissions`, `test:access`, `test:column-parts`, `test:redact`, `test:collections`, `test:search`, `test:accrual`, `test:exceptions`. All pass. #84's CI (`design`: design and layout checks, type check, build) is green on `b9f034b`.

**Still to do**
- **N1 · Medium · Withdrawing a planned invitation says it worked when it didn't.** `revokeInvite` (`lib/actions.ts:2142-2151`) updates with the person's own session and doesn't check the row changed. For someone who doesn't manage permissions, the database now (correctly) changes 0 rows on a planned invitation, I confirmed, yet the page says "Invitation revoked — that link no longer works." The link stays live with its planned access, e.g. Administrator, when the reason to withdraw may be that it went to the wrong person. Fix: add `.select('id')`, and if nothing changed say "Only someone who manages permissions can withdraw this invitation", or withdraw it with the service client after `inviteToHandOut`'s check. `inviteUser`'s "replace any earlier open invitation" has the same silent miss. It is harmless for access, since the newest invitation wins.
- **N2 · Rehearse step 1 on a copy of live.** The test project's steps 1–10 were recorded after the fact, so only a copy of live can show that the §5 matrix still matches live today. The proof refuses (in one transaction) if it doesn't, so applying straight to live fails safe. But a refusal on the day stops the go-live. Anything changed on live since Nov 18 would refuse it, for example the "Claude Portal Test" account being switched off (answer 9) or the make-ready board's levels (#96).
- **Open owner question, unchanged:** Home's premium follows Overview › Cost and cash, not Policies › Money (§1 H2, last paragraph).

The first review follows, as it was.

---

Reviewed on Nov 18, 2026, against PR head `7111110` (merge base `e12f297`). Read-only: nothing was pushed to #84 and nothing was posted on it. I formed this view before reading #84's description or the plan's own test results (`docs/permissions-plan.md` from "### Code" onward).

Every database check ran on the **test project** (`xyuivzejlpybxxnwtxic`) only. Each one ran inside a single transaction that ended by raising an error, so it rolled back. Afterwards I confirmed that no `zz-…@review.invalid` invitation, user or property group was left behind, and that the `role` column and `module_access` were still there. The shared test logins were read as they are and never changed. The live project was not touched.

## Verdict: NOT SAFE TO GO LIVE (yet). It becomes **GO LIVE AFTER THESE FIXES** once C1–C3 and H1–H7 are fixed and retested (order in §5).

The design is sound, and much of it holds:
- the resolver and its one-key twin agree;
- the reviewer switch is guarded and no policy names it;
- property-limit restrictive policies are untouched;
- every table has RLS and every view is `security_invoker`;
- the final drop-columns migration dry-runs cleanly.

But three things, each confirmed on the test project, let someone who does **not** manage permissions take access or move money approval:

| # | Severity | One line |
|---|---|---|
| C1 | Critical | Anyone who can view any Payroll page can rewrite or delete `payroll_settings` (the approver's approval email, the reviewer email, the Fingercheck GL code, the MyCTSavings code). |
| C2 | Critical | Anyone with People › Invitations View plus "Invite people" can re-point an invitation an administrator planned (even a withdrawn one) to their own address, and sign up with the planned access, e.g. Administrator. |
| C3 | Critical | Anyone with People View receives every pending invitation's join token in the page, and the token alone sets the password, so they can claim any planned invitation. |
| H1 | High (blocker) | Saving on Permissions is broken for every signed-in manager: `apply_access_changes` fails with "permission denied for function perm_levels_new". |
| H2 | High | Part = None is not "hidden in the data" for column parts: Money and accruals, claim Amounts and Adjuster, case Balances. Confirmed leaks on 15+ pages, actions, props and AI calls (§3). |
| H3 | High | People Edit without "Switch people off" can switch anyone off or back on and change their email, straight through the database. |
| H4 | High | Lists › Property groups Edit (or Properties Edit) widens other people's property limits. |
| H5 | High | Saving a policy or claim without the money part's Edit blanks or overwrites premium, taxes, reserve, paid and deductible. |
| H6 | High | Monthly review Edit plus "Start NTQs" can rewrite a review row's tenant, balance and case, then delete any unissued case or issue a NTQ on any tenant through the service client. |
| H7 | High | Collections setup › Testing Edit can make any real tenant "the test tenant" and issue them a real NTQ. |

How exposed live is on day one:
- **Open on day one.** C1 is open to the approver, the only non-admin with a Payroll page. H6 matches Carmen's settings (Office editor: Monthly review Edit plus ⚡ Start NTQs).
- **Latent.** C2, C3, H3 and H4 need People or Lists settings that only the two Administrators hold on live, so they open as soon as someone else is given them. Giving People, Invite people and Lists to non-managers is exactly what the new screens offer.

All of them are cheap to fix.

---

## 1. Findings

### C1 · Critical · Any Payroll viewer can write `payroll_settings`
**Evidence.** `2026-11-25-permissions-shared-reads.sql`, in the rewrite loop:
```sql
if r.tbl in ('payroll_settings', 'payroll_options') then
  qual := replace(qual, '( SELECT private.can(''payroll.manage_settings''::text, ''allow''::text) AS can)', 'true');
```
The write policies were "Payroll setup View **and** Change payroll settings". The first half became the table's *read* expression (`… OR private.sees_module('payroll')`), and the second half became `true`. The test project now has:
```
payroll_settings_update: (( SELECT (private.can_any(ARRAY['payroll.runs.hours', …, 'payroll.setup.emails'], 'view') OR private.sees_module('payroll')) AS can) AND true)
```
(The same holds for `_insert` and `_delete`.) I tested it with a person on No access plus only **Payroll overview › View** (`payroll.setup.emails = none`, `payroll.setup = none`):
`update review_email rows=1; upsert approver_email rows=1; delete rows=1`.

**Impact.** The keys include `tovi_email` (where "Send for approval" sends the public `/approve/[token]` link), `review_email`, `notify_email`, `fc_gl_code` and `ctsavings_code`. A viewer, for example a future Back-charges or Read-only person, can point the approval link at themselves, approve a run, and so meet the gate on posting to Rent Manager. Or they can silently stop the reviewer and notices emails.

**Fix.** In the shared-reads generator, write policies must use the table's **edit** expression, never the view expression. For `payroll_settings`/`payroll_options`, replace the `manage_settings` check with `private.can('payroll.setup.emails','edit')`, not `true`. Add check-security **rule 11**: no permissive INSERT/UPDATE/DELETE policy may be satisfiable by View alone. Concretely, flag write policies whose expression contains `'view'` or `sees_module`/`works_in_a_module` and no `'edit'` or `'allow'` term. Today's `check-security.sql` passes all ten rules on the test project with this hole open.

Related, and lower risk because each still needs an action that itself needs page Edit: about 60 other write policies were rewritten to "View on *any reading part* AND the old action" (e.g. `payroll_rm_jobs_insert`, `claims_delete`, `payroll_review_rows_*`). So the owning part's level no longer matters for those writes. Example: Pay runs at Edit with Approvals lowered to View can still post. Generate these as "Edit on the owning part AND the action" to match ARCHITECTURE §2 ("Writes always need Edit on the owning part").

### C2 · Critical · An invitation's planned access can be hijacked without managing permissions
**Evidence.**
- `signup_invites_update` is `can_any(['admin.people.invitations'],'view') AND can('admin.invite','allow')`.
- `authenticated` holds UPDATE on every column, including `email`, `token`, `revoked_at`, `claimed_at`, `expires_at` and `created_at`.
- `private.guard_invite_access` (`2026-11-25-permissions-pages.sql`) only refuses changes to `perm_template, perm_changes, perm_scope, time_card_reviewer`, and it keeps `access_set_by` from the old row.
- `profile_start_template` (`-no-roles.sql`) then applies the plan *as `access_set_by`*.

**Test** (rolled back). The attacker was on No access plus People View plus Invite people (`manages_permissions = false`). The admin@ test login created an Administrator-planned invitation and withdrew it. The attacker then ran `update signup_invites set email = <theirs>, revoked_at = null, expires_at = now()+1 day, token = 'known'`, which returned **rows=1**. Signing up as that address gave **`role=administrator manages perms=true`**.

**Fix.**
1. In `guard_invite_access`, once a row carries a plan (`access_set_by is not null`), refuse any change by a non-manager to `email`, `token`, `revoked_at`→null, `claimed_at`, `expires_at`, `created_at` and `access_set_by`. Simpler: revoke UPDATE on those columns from `authenticated` and do re-sends and withdrawals in server actions.
2. In `profile_start_template`, read only the invitation that `handle_new_auth_user` just claimed (`claimed_at` set in this transaction, not revoked), not "the newest row for that email whatever its state".
3. Optionally, refuse to apply a plan that is above the planner's current reach.

### C3 · Critical · People View exposes join tokens, and a token alone claims the invitation
**Evidence.**
- `app/users/page.tsx:26` runs `signup_invites.select('*')` with the viewer's session (readable with People › Invitations View) and passes every row into `UserTable` props, so the tokens reach the browser.
- `UserTable.tsx:175` shows "Copy link" to anyone who can see the list.
- `/join/[token]` → `createInvitedUser` (`lib/actions.ts:2257`) looks the invitation up by token with the service client and creates the auth user with a password the visitor chooses.
- The plan is then applied (above).

So anyone with People View can become whatever an administrator planned for a pending invitation.

**Fix.**
- Never send `token` to the client. Show "Copy link" only to the person who planned it, or to managers when the invitation carries a plan.
- Revoke SELECT on `signup_invites.token` from `authenticated`, and fetch the link through a server action that checks.
- Better still: store a hash of the token.

### H1 · High (go-live blocker, fails closed) · Permissions can't be saved
**Evidence.**
- `public.apply_permission_changes` is `security invoker` and calls `private.perm_levels_new(p_profile,false)` (pages.sql, "A part can't be more than its page").
- The same file revokes execute on `perm_levels_new` from `authenticated`.
- `save_role_from_person` calls it too.

**Test.** Signed in as the admin@ test login, every `apply_access_changes` call (a role change, a part change, a property limit) failed with `permission denied for function perm_levels_new`.

`profile_start_template` still works, because it runs as the definer. So after go-live nobody could change anyone's access except by deleting and re-inviting them.

**Fix.** Do the part-above-page check through a `security definer` helper that checks `is_perm_admin()`, or read `private.perm_level_raw` per key. Add an `apply_access_changes` call as a manager to `test-permissions-access.sql`.

### H2 · High · Column parts at None are hidden on their page only
The plan (§4.5) keeps column parts as server stripping, but RLS can't hide a column.

**Directly through the database.** Anyone who can read the table reads the column from PostgREST with their own session: `policies.total_premium`, `taxes_and_fees`, the refund columns, `policy_allocations.premium`, `claims.reserve_amount/paid_amount/deductible/adjuster_*`, `collections_cases.balance_at_ntq/owed_now/rent`. Whole money tables (`cash_events`, `accrual_entries`, `policy_finance_terms`) are also readable through Insurance overview › Cost and cash and through Analytics, whatever Policies › Money says.

**In the app.** These are confirmed leaks, each traced from where the data is read to where the user sees it.

| Part at None | Still shown on | Evidence |
|---|---|---|
| Money and accruals | /policies list (Premium column and sum) | `app/policies/page.tsx:34` (`v_policy_list *`), `:57-58` (allocation premium), `PolicyTable.tsx:160` |
| Money and accruals | Side list on a policy record | `app/policies/[id]/page.tsx:277,293` (`seesMoney` computed at `:38`, not used here) |
| Money and accruals | Insurance overview: "Active premium" KPI, renewal calendar, refunds, "short of the premium" queue line, expense and cash charts | `app/insurance/page.tsx:56,63,66,81,226,249`; `OverviewTables.tsx:43,55-56` |
| Money and accruals | /worklist (Premium column) | `app/worklist/page.tsx:13`, `WorklistView.tsx:75` |
| Money and accruals | Renewals list and a renewal (premium today, difference per quote) | `app/renewals/page.tsx:21,30`, `RenewalsView.tsx:125`; `app/renewals/[id]/page.tsx:26`, `RenewalFlow.tsx:104,207,780-784` |
| Money and accruals | Every page for a property-limited person (their part) | `lib/insurance-part.ts:64-66` → `PolicyParts.tsx:66,81,102,121,181-185`, `home-queue.ts:256` |
| Money and accruals | Policy History tab: amounts in `summary`; `prior` JSON in props | `app/policies/[id]/page.tsx:200,354`; `lib/actions.ts:863,1566,1680,3217`; `PolicyRecord.tsx:562,573` |
| Money and accruals | Change log (before and after values of premium, refunds, allocations, cash and accrual rows) | `app/changelog/page.tsx:42` |
| Money and accruals | AI quote and renewal comparisons (premium sent to the model, the answer shown and stored) | `app/api/quote-compare/route.ts:117-147,179`, `app/api/renewal-compare/route.ts:168`, `lib/brief-run.ts:157` |
| Claims › Amounts, Adjuster | Claims tab on a policy (`seenThrough` raises every claims field to "Claims on this policy") | `lib/permissions/redact.ts:1425-1433`; `app/policies/[id]/page.tsx:226,356`; `PolicyRecord.tsx:541-542` |
| Claims › Amounts | Change log claims rows (only the adjuster is hidden; nothing at all when `claimReader.full`) | `app/changelog/page.tsx:47-53`, `redact.ts:1536` |
| Cases › Balances (and Tenant identity) | Letters page (whole case rows in client props) | `app/collections/letters/page.tsx:16,24` |
| Cases › Balances, Tenant identity | Court sheet (`owed_now`, `auto` with SSN and DOB flags; "No SSN/DOB" badges) | `app/collections/court/page.tsx:18`, `CourtSheet.tsx:69` |
| Cases › Balances | Case activity text ("NTQ approved at $X owed", stipulation amounts) | `lib/collections-actions.ts:122`, `collections-stip.ts:60,64`, `collections-parts.ts:47` |
| Cases › Balances | Tenant search (live Rent Manager balance) | `lib/collections-actions.ts:1099`, `AddTenant.tsx:68,73,94` |
| Cases › Balances | Attorney email preview ("Owes $X") | `lib/collections-actions.ts:1441`, `collections-emails.ts:141` |
| Tenant identity | Collections menu count (counts tenants missing an SSN or DOB) | `lib/module-status.ts:80,96` → `lib/collections.ts:1028-1031` |

**Suspected, not fully traced:**
- `renewal_cycles.incumbent_premium` (a copy of the premium) on the policy record and in `RenewalFlow`;
- Analytics › History vs Analytics › Analytics: neither part is checked anywhere, and both read the same tables;
- `/api/doc-read` returns the AI reading of a finance agreement with only `read_documents_ai` checked;
- Collections performance's `cut()` keeps `counts.owed` with "Collections figures" at None, and `PerformancePart` applies no part cuts for limited people;
- `app/payroll/runs/[id]/export/route.ts:80-82` returns check labels and amounts unredacted.

Header search (`lib/search-actions.ts`) returns no money or identity fields.

**Fix.**
1. Strip column parts in one place: every reader of `policies`, `policy_allocations`, `v_policy_list`, `v_import_completeness`, `v_refund_check`, `v_renewal_calendar`, `claims`, `v_claims` and `collections_cases` goes through `stripColumns(rows, table, perms)` keyed on `COLUMN_PART`, with the person's own perms. Never use `seenThrough` for column-part fields.
2. Add the same masking to the change log for every table with column parts.
3. Mask amounts in event and summary text.
4. Gate the AI routes on the money part.
5. To make it true *in the data*, move these columns behind views or column grants: revoke SELECT on the columns from `authenticated`, and expose them through a `security_invoker` view whose CASE returns null without the part. Otherwise ARCHITECTURE §2's "A part at None hides its tables in the database too" should say plainly that it is false for column parts.

Owner question (not a defect): Home's premium figure follows *Overview › Cost and cash*, not *Policies › Money* (`home-queue.ts:97`). Rule 2 says a page shows what it needs. Confirm the owner means Overview › Cost to show premiums to someone with Money at None.

### H3 · High · People Edit changes others' access through `profiles` directly
**Evidence.** `profiles_update` is `id = auth.uid() OR can('admin.people.people','edit')`, and `active` and `email` are granted. `guard_self_profile_edit` only covers your own row; `guard_perm_template` and `guard_reviewer_switch` hold.

**Test.** A person with Office editor + People Edit, **without** "Switch people off" (`admin.deactivate = none`): switching another person off returned rows=1, and changing another person's email returned rows=1. The reviewer switch and role changes were refused, as they should be.

**Impact.**
- Reactivating a switched-off account restores all of its access without anyone who manages permissions.
- Changing a reviewer's email changes which runs `reviewAccess` shows them, because it matches `payroll_exception_sends.to_email` against `profiles.email`.

**Fix.** In a guard trigger on `profiles`: a change to `active` needs `can('admin.deactivate','allow')`; a change to `email` needs `is_perm_admin()`; and nobody may change `active` or `email` on someone who manages permissions unless they manage permissions too.

### H4 · High · Lists edits widen someone else's property limit
**Evidence.** `property_group_members_insert` needs only `insurance.lists.groups` Edit. A property limit can name a group (`perm_scope.kind = 'group'`). Picking a property also gives the parts under it, and `properties.parent_property_id` is writable with `insurance.lists.properties` Edit.

**Test.** Someone with Lists Edit (not a manager) added a property to a group in a limited person's limit. The limited person then saw `properties` before=1, after=2.

**Fix.** Either resolve a group into its members when the limit is saved (a frozen limit), or require `is_perm_admin()` to change membership of a group that any `perm_scope` row names, and to change `parent_property_id`. The plan already notes "groups also feed property limits"; Permissions › Property ties is the natural owner.

### H5 · High · Writes without the money parts overwrite the hidden values
`savePolicy` (`lib/actions.ts:82-83`) writes `total_premium` and `taxes_and_fees`, and `saveAllocations` (`:96-110`) writes shares, with no check of `insurance.policies.money` Edit. With Money at None the form shows the premium empty (`PolicyRecord.tsx:1137-1140`), so a save blanks taxes and replaces the premium with whatever was typed.

`saveClaim` (`lib/actions.ts:3561-3563`) is the same for reserve, paid and deductible: the fields are empty in `ClaimForm.tsx:116-133` and are written through the service client.

**Fix.** Drop these keys from the patch unless the person has Edit on the column's part, and refuse them if they are sent anyway. This matches how the adjuster fields are already handled.

### H6 · High · Monthly review Edit can delete any unissued case, and aim a NTQ at any tenant, through the service client
**Evidence.**
- `decide()` and `acceptSuggestions()` (`lib/collections-actions.ts:134-208, 227-240`) check only `REVIEW_RM` (Review Edit plus "Start NTQs and intakes", `:64-66`).
- They then trust the `collections_reviews` row and write `collections_cases` with `reviewWriter = supabaseAdmin()`.
- On the test project, `authenticated` holds UPDATE on `collections_reviews.case_id, location_id, tenant_id, owed, rent, s8_tenant, do_not_ntq, in_case, left_on`, and the table has **no trigger**. The row is writable with Review › The list and decisions Edit.

**Exploit.**
- **(a) Delete any case.** PATCH your own review row with `case_id = <any case>`, then call `decide(id,'undo')`. This deletes that case with the service client (`:146-152`) if it isn't issued yet. That covers hand-added cases and attorney intakes not yet started. Before the PR, undo used the person's own session with Cases Edit.
- **(b) NTQ any tenant.** Set `tenant_id`/`location_id` to another tenant, set `owed` to any figure, and clear `s8_tenant` and `do_not_ntq`. Then `decide(id,'ntq')` opens a case with `balance_at_ntq = owed` and `issueCase` writes the NTQ to Rent Manager. This gets past the Section 8 rule, the PM's "Do NOT issue NTQ" note and the existing-case check, with a forged balance on a legal notice.
- Carmen holds exactly these settings today (Office editor, Review Edit plus ⚡ Start NTQs).

I confirmed this from the code and the grants; I didn't run it end to end, because it would write to Rent Manager.

**Fix.**
- Revoke UPDATE on those columns from `authenticated`. Only the monthly pull (service role) sets them; people set `decision`, `wait_until` and `decision_note`.
- On undo, delete only `collections_cases where id = r.case_id and review_id = r.id`, the case this review opened.
- In `decide('ntq')`, re-read the tenant's facts from the pull, not from the row.

### H7 · High · Collections setup › Testing Edit can issue a real NTQ on any real tenant
**Evidence.**
- `setTestTenant` (`lib/collections-actions.ts:1399-1415`) checks only `collections.settings.testing` Edit. It then writes any `{location_id, tenant_id}` as the test tenant with the service client, with no check that it is a test tenant and no `myScope()` check.
- `startTestCase` (`:1300-1340`) needs Testing Edit plus ⚡ Start a test case. It pulls that tenant from Rent Manager and calls `issueCase`, which writes the NTQ, fee and notes to Rent Manager.
- Before the PR, `startTestCase` needed Cases Edit plus ⚡ Write to Rent Manager. The Office editor role now gets Testing Edit plus Start a test case (`-office-editor-testing.sql`), so a future Office editor without Write to Rent Manager can NTQ a real tenant, and `finishTest` can't remove Rent Manager notes.

**Fix.**
- Keep an allowed list of test tenants that only managers can change, or a `is_test` mark read from Rent Manager, and refuse anything else.
- Also require ⚡ Write to Rent Manager in `startTestCase`.
- Apply `myScope()`.

### M5 · Medium · The bills export ignores Pay runs › Billing
**Evidence.**
- `app/payroll/runs/[id]/export/route.ts:49` gates on `payReader(sb)`, which checks only the Pay runs page. For anyone without Pay and rates it reads with the service client (`pay-reader.ts:51`), and returns per-property bills and invoice CSVs (`:97-120`).
- The run page hides these without `payroll.runs.billing`. Someone with Pay runs › Hours only can still download owner charge-backs and payroll cost per property.
- Also `:80-82` returns check labels and amounts unredacted.

**Fix.** `refusal(sb,'payroll.runs.billing','view')` before reading, apply the limited-property cut, and sweep `/packet` and `/gl` the same way.

### M1 · Medium · The main migration's proof misses whole classes of change
`2026-11-25-permissions-pages.sql` really does refuse when any *older key* changes for an active person beyond its exemptions. But:
1. **It compares older keys only.** About 60 new keys have no older key derived from them (for example `collections.review_rm`, `collections.review_read`, `compliance.today_refresh`, `insurance.renewals_ai`, `insurance.policies.claims`, `admin.permissions.*`, `collections.today.*`). A wrong grant on one of them passes.
2. **It proves keys, not data.** The shared-reads migration then widens what each part can read (rule 2), which no proof covers. For example, Office editors with Collections › Cases now read `collections_settings`.
3. **Some exemptions go both ways.** `admin.ai%` and `admin.properties%` are waved through in either direction. "Anyone with any field-level override" exempts every field change for that person, up as well as down. The plan says live has none, but the migration doesn't check that. It should **raise** if any active person on live has a field-level override, instead of exempting them.
4. **Switched-off people lose their own settings.** All older-key overrides are deleted, but only active people's are rebuilt (inactive people resolve to None, so `now_.level <> w.level` is never true). Someone switched off with restrictive own settings, such as an Administrator with Collections at None, comes back with the full role when reactivated. Combined with H3, a People editor can do that. Fix: rebuild overrides from `perm_levels_new` computed as if active, or carry inactive people's settings across 1:1.
5. **The derived key re-applies the old cap.** So the proof can't see a cap that changed on the new key. On test this is `payroll.exceptions` (cap `none`) → `payroll.runs.hours` (cap `part`). A limited person with Pay runs now holds Hours and time cards at View; old checks said None. The exception tables still returned 0 of 30, 0 of 52 and 0 of 3 rows for such a person, because the restrictive `_scope` policies hold. So this is a gap in the proof, not a leak today.

**Fix.** Add a second proof in the same transaction:
- for every active person and every *new* key, the level equals an expected table built from §5;
- a data-level before/after: as each person, `count(*)` per table before and after the shared-reads rewrite, refusing any increase not on an approved list.

Apply shared-reads in the same transaction as that check, or give it its own proof.

### M2 · Medium · Section-level Edit on settings is enforced only in the app
`collections_settings` is written by `can_any(5 sections, 'edit')`, and `compliance_settings` by either section. Someone with Edit on Letters can change Automation, which decides whether the morning job writes to Rent Manager, straight through PostgREST. The office-editor migration correctly took Testing out. Nobody live is affected (Office editor has every section at View).

**Fix.** A BEFORE UPDATE trigger that compares old and new per section column group against the person's section level.

### M3 · Medium · Migration order is enforced by convention only
- File headers are stale: pages.sql says "Step 1 of 4" and points at a `2026-11-25-permissions-move-people.sql` that doesn't exist.
- `reviewer-key` and `limited-key` both replace `my_permissions()`. Run in the wrong order, `property_limited` disappears, and limited people get pages that must stay closed.
- If `office-editor-testing` runs before `shared-reads`, its replace is a no-op, its check passes, and shared-reads then puts Testing back as a settings writer.

**Fix.** Each file asserts its predecessor at the top (e.g. `if to_regprocedure('private.perm_level_one(uuid,text,boolean)') is null then raise …`). Number the steps 1–10 in the headers.

### M4 · Medium · While the old code is still deployed (the switch-over window)
I checked by reading both versions, since the test project already holds the new schema. Nothing **opens** during the window. Things that **break** until the new code is out:
- the old Permissions screen: older keys are refused by `setting_problem`;
- Sofia's `/review`: the old `reviewAccess` needs `payroll.exceptions` + `answer_exceptions`, both None for No access;
- old-style invitations: no plan, so No access.

`shared-reads` alters about 150 policies in one transaction, taking ACCESS EXCLUSIVE locks while live traffic runs.

**Fix.**
- Apply in a quiet window with `set lock_timeout = '5s'`, and retry.
- Deploy the code right after migration 10.
- Tell Sofia the review link may refuse for a few minutes.

### L1 · Low · `portal_readers` is a membership oracle
Anyone with a Collections page can call `portal_readers(array['x@y'], 'collections')` and learn whether an address is an active person with Collections access. Limit it to the service role, or to `is_perm_admin()`.

### L2 · Low · `ai_usage_insert` is `works_in_a_module()` with no `user_id = auth.uid()` or cost ≥ 0 check
Anyone signed in can log usage as someone else, or use up or raise the monthly budget by inserting rows. Mostly as before (`admin.ai` View). Add `with check (user_id = auth.uid() and cost_cents >= 0)` (column names to be confirmed), or log only from `ask()` with the service role.

### L4 · Low · The reviewer's email match is `ilike`
`lib/payroll-review-actions.ts:72`, `app/review/[id]/page.tsx:44` and `app/review/page.tsx:32` match `to_email` with `ilike`, so `_` and `%` are wildcards. Combined with H3, a People editor could set a reviewer's email to `%`, and that reviewer would see every run's review (reviewerView only). Fix: compare lower-cased values with `eq`.

### L3 · Low · `save_role_from_person` can overwrite an existing role
It upserts on `p_key`, so "Save as role" with an existing key replaces that role's grants for everyone on it, without the "N people affected" list. Refuse when the key exists.

---

## 2. The eight questions, answered

**1. RLS read and write per table vs the plan.** Reads match `pages.ts` `tables`/`reads` for all 159 tables. I compared the generated `perm_rls` rows with the catalog for the Insurance, Payroll, Collections, Compliance and Admin tables listed in §3 of the plan. Writes do **not** always need Edit on the owning part:
- C1 (`payroll_settings`: View);
- the pattern in C1's last paragraph ("View on any reader AND an action");
- M2 (settings sections);
- `notice_reminders_sent`, which needs Renewals › Reminder settings Edit although Policies › Carrier notices owns it.

**2. Sensitive data.**
- *Pay and rates:* `sees_all_pay()` = `can('sensitive.pay','allow')`. The 27 gated tables keep their rules. The sensitive payroll parts I checked go through `payReader`/`tableReader`. One gap is suspected: `runs/[id]/export/route.ts:80-82`.
- *Tenant identity:* `defaultOff` resolves correctly in SQL and TS, but the flags leak on Court, Letters and the Collections menu count (H2).
- *Part at None hidden in the data:* true for table parts, false for column parts (H2).
- *Views:* all `security_invoker`.
- *Security definer functions callable by `authenticated`:* `my_permissions`, `permissions_of` (gated on `is_perm_admin`), `i_can`, `can_manage_permissions`, `permission_managers_count`, `my_property_scope`, `compliance_run_times`, `portal_readers` (L1), `permission_manager_emails` (gated on Payroll setup › Emails View).
- *Signed out:* only `claim_reset_link`, `invite_for_token` and `syd_key_ok` are callable.
- *Change log:* see H2.
- *Search:* clean.
- *Emails:* configured recipients get the premium or the amount owed by design.

**3. Reviewer switch.**
- It grants nothing on any table: no policy names `reviewer` or `time_card_reviewer` (rule 7 passes; checked with `pg_policies`).
- Only managers can turn it on: `guard_reviewer_switch` refused a People editor; `guard_invite_access` covers the invitation's switch. But C2 lets a non-manager re-point an invitation that carries the switch.
- `reviewAccess()` (`lib/access-server.ts:31-42`) decides on the switch or office access, never on pay, and reads email and active state with the service client.
- The `/review` pages read with the service client and pass on only `reviewerView()`, whatever the person's Pay and rates (§4). The email match has a wildcard flaw (L4).

**4. Escalation without "manages permissions".** **Yes**, through C2, C3, H3 and H4, and indirectly C1 (who approves). The role functions (`save_role`, `delete_role`, `save_role_from_person`), `apply_*_changes`, `replace_scope`, the `perm_*` tables and `job_assignments` all require `is_perm_admin()` or Permissions › part Edit, which implies it. `check_perm_managers` still prevents lock-out.

**5. Outside writes.** Rent Manager, posting and the GL override need their action, and the action needs page Edit (`perm_levels_new` refuses an action when the page is below `needs`), off unless allowed. Two exceptions, both written with the service client after a weaker check: Monthly review (H6) and the test tenant (H7). AI routes need the AI action, which needs page Edit. Emails need their action.

**6. Property limits.**
- All 110 restrictive policies remain; the rewrite touches only permissive ones.
- Every table has RLS; check-security rule 8 passes.
- Caps changed on three older areas: `payroll.exceptions` (M1.5), `admin.ai` and `insurance.notices` (none → open, as before).
- H4 widens limits through Lists, and H2-A shows premiums in a limited person's part.

**7. Live migrations.**
- *Order:* as listed in the plan's §6 it works, but nothing enforces it (M3).
- *Does the main one refuse?* Yes, for older keys, with the gaps in M1.
- *Old code for a few minutes:* nothing opens; three things break until the code ships (M4).
- *Drop-columns a week later:* **safe**. Dry-run on test, rolled back:
  - it applied cleanly;
  - no function still names `role` or `module_access`;
  - a fresh sign-up afterwards gets `no_access`;
  - `v_users` still reads 8 rows;
  - `drop type user_role` succeeds, since only `current_role_is` used it.

  Afterwards the test project still had the `role` column and `module_access`.
- *The main migration couldn't be re-run on test:* it is already applied there. A real dry run needs a copy of live's schema and rows, e.g. a Supabase branch restored from a live backup, with every proof active. Do that before applying to live.

**8. code-review and securitymaxxing.** See §4.

## 3. What I ran on the test project (all rolled back)
1. An invite-only person re-points a withdrawn Administrator invitation → C2 confirmed.
2. A People editor switches someone off or on, changes their email, the reviewer switch, the role → H3 confirmed; the switch and role were refused.
3. A Lists editor adds a property to a limited person's group → H4 confirmed.
4. A Payroll overview viewer updates, upserts and deletes `payroll_settings` → C1 confirmed.
5. A manager calls `apply_access_changes` → H1 confirmed.
6. A limited person with Pay runs reads the exception tables → 0 rows (M1.5 is a proof gap only).
7. A dry run of `2026-12-xx-drop-old-roles.sql` → safe.
8. `check-security.sql` → all ten pass (while C1 is open, hence rule 11).
9. Catalog and policy queries: caps, unproven new keys, write policies satisfiable by View, security definer grants.

Clean-up check afterwards: 0 leftover `zz-%@review.invalid` invitations and auth users, 0 `zz review` groups, and the `role` column and `module_access` still present.

## 4. code-review and securitymaxxing on the full diff
Both ran on `git diff e12f297..7111110` (`code-review` at high effort; `securitymaxxing:diff`, `:authz`, `:audit`), read-only, without #84's description. I re-traced their High findings against the code before including them. Findings already listed above (H6, H7, M2, M5, L1, L4, and parts of H2) came from or were confirmed by these runs. The rest:

| # | Severity | Finding | Evidence | Fix |
|---|---|---|---|---|
| R1 | Medium | A switched-off person's settings can't be edited, and "Save as role" on them saves an **empty** role, then deletes their own settings. Every level of an inactive person resolves to None, even uncapped. | `perm_levels_new` `capped` CTE (`when not active then 'none'`), used by `apply_permission_changes` and `save_role_from_person` | Add an `ignore_active` flag for editing and saving roles. |
| R2 | Medium | The TS and SQL resolvers differ for an "everything" role that also has stored grants. TS goes own → role grant → everything; SQL goes own → everything → role grant. The Administrator has 0 grants today, but `save_role` can add some, and then the screens and `draftProblem` show a level the database doesn't use. | `lib/permissions/resolve.ts:38-56` vs `pages.sql` `pay`/`pg`/`raw` | Refuse grants on `all_access` roles in `save_role`, or match the order. |
| R3 | Medium | Deleting an unused role sets any open invitation that plans it to `perm_template = null` when `p_move_to` is null. The person joins with No access and nobody is warned. | `delete_role`, `update signup_invites set perm_template = p_move_to` | Require a valid `p_move_to` whenever open invitations plan the role. |
| R4 | Medium | Collections performance: `cut()` keeps `data.collections` with Collections figures at None (and the view falls back to that tab when both figure parts are None). The limited-person path applies no part cuts. | `app/collections/performance/page.tsx:34,53` | Null each figures block by its part on both paths. |
| R5 | Low | Limited people are now redirected away from `/renewals/[id]`, `/worklist`, `/changelog` and some run sub-pages that used to show the "whole only" notice. This fails closed. | `lib/access.ts:30` `PART_PATHS` | Add them, or let those pages render the notice. |
| R6 | Low | `roleKeyOf` can make a key starting with a digit, or a one-letter key, which `save_role` refuses with "That role key isn't valid." | `lib/permission-actions.ts:172` | Prefix and pad. |
| R7 | Low | `2026-12-xx-drop-old-roles.sql` is committed undated and is meant to be renamed. CLAUDE.md still tells new policies to use `current_role_is` / `has_module`, which it drops. | file name; CLAUDE.md "Rules that are easy to break" | Keep it out of #84 or date it when applied; update CLAUDE.md in #84. |

**Checked and clean by these runs:**
- the role and access server actions (all go through `is_perm_admin()` RPCs, and the triggers block direct `perm_template` and switch updates);
- `/users/roles`;
- middleware: empty permissions fail closed on GET, and `refusal()` refuses server actions;
- `reviewAccess`/`reviewRefusal`: the switch or the office only, with the email check (L4 aside), and reviewer pages pass only `reviewerView()`;
- AI routes: the action needs its page at Edit;
- review links built from `portalUrl()`;
- limited people refused the compliance refresh;
- `/api/reports/send`.

## 5. Fix order before go-live
1. C1, C2, C3, H1, H3, H6: SQL and grant changes plus small server-action changes. Retest with the §3 transactions; each should now be refused. Add them to `test-permissions-access.sql`.
2. H2, H5, M5, R4: one column-part stripping helper used by every reader and writer, plus change-log masking. Add a test that walks every page with each column part at None.
3. H4, H7, M2: guards on property groups and properties, the test tenant, and settings sections.
4. Add check-security rule 11 (no write policy satisfiable by View alone) and M1's second proof. Dry-run the full migration set on a copy of live (§2.7) before applying.
5. M3, M4, then the Lows.

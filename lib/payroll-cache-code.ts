/**
 * The code version a stored run state carries in its stamp (lib/payroll-cache). Pure, so the
 * tests can check it without a database.
 */

/**
 * Raise this whenever a change here alters what working a run out produces. Nothing in the
 * payroll tables moves on a deploy, so without it a release that fixes what a page says would
 * leave every stored copy standing and the fix unseen.
 */
// 33: free text is masked by default for anyone without every pay figure (second leak review).
// 34: typed notes and reasons masked, GL deposits and account figures hidden, the review left out
//     for anyone without it (third leak review).
// 35: typed notes hidden whole ("Note hidden") for anyone without every pay figure, the commission
//     review's notes and the off-hours reasons included (fourth leak review).
// 36: the setup tables and periods read through the server, a run's and its period's notes, the
//     reference's setup notes, tub flags against his note and the Rent Manager charge words, and a
//     flag's to-do held to its fields (fifth and sixth leak reviews).
// 37: the MyCTSavings cross-check's work-state reasons said plainly without the SUI code (seventh
//     leak review).
// 38: the MyCTSavings rate rules tagged with the contribution % and said plainly, the working's
//     formulas masked, workers' comp notes hidden (eighth leak review).
// 39: the head maintenance rate in the departments check, and a location named by its note,
//     said without them (ninth leak review).
// 40: tub flags carry the Rent Manager comment beside them (taken out whole), history entries
//     name what was typed into them, and the reference drops the head maintenance rate (tenth
//     leak review).
// 41: history entries holding typed words said whole in fixed words, stored copies stripped of
//     what never leaves the server, AppWork's unit text hidden (eleventh leak review).
// 42: the run's steps are named for the job, not the person (Decide the tub jobs, Get the payroll
//     approved).
// 43: commission lines carry what Rent Manager said about them and the reason a flag was
//     overridden (typed, hidden whole); a row left out records the row it was left out against.
// 44: a punch edited on the time card leaves the phone's original out of the missing-punch check.
// 45: a pay period is dates only and readable by every Payroll viewer; its note is read apart
//     (payroll_period_notes), so a stored copy made before this could still hold a period's note.
// 46: a run's steps are cut down by their part of Pay runs (owner, Nov 2026: pages and parts), and
//     a claim's columns follow the parts of Claims.
// 47: Claims on this policy never raises a claim's Amounts or Adjuster columns, and the change log's
//     claim rows hide amounts without Claims › Amounts (security review H2, Nov 2026).
// 48: Step 2 carries its exception counts whole (lib/payroll-review-counts) instead of one `open`
//     number that meant something different from the review page's (main's 46, merged here).
// 49: the wire to Fingercheck is Step 12, before closing (thirteen steps), standing reminders on Payroll Entry and the
//     wire, "Last run" read from the previous regular run's own checks, and the sign-off on defaults.
// 50: the wire is the last step before closing (Step 12), and reminders open from every step.
// 51: a reminder can be on any step of the run.
// 52: earlier punches paid with this payroll are part of a run, contractor on-call in Nova's
//     department is a check, and the sign-off rows carry the fields asked for and the office's
//     "done" (its note hidden whole like the reviewer's) with the gas and bill-as settings (owner,
//     Nov 23 2026).
// 53: the register step shows each contractor's working and asks for a new register after a sign-off
//     change; a setting changed from the sign-off marks its row done (owner, Nov 23 2026).
// 54: a contractor's register gap links from every step to their working, and hours at time and a half on a
//     1099 are said as on-call (owner, Nov 23 2026).
// 55: a contractor's register gap can be marked as on-call requests, which stops it holding the
//     register step and is held to the on-call on the processed checks (owner, Nov 23 2026).
// 56: Rowan's tubs read every AppWork order and pick his finished ones (the "completed" filter
//     missed whole properties), a work order can be declined, and two orders in one unit are
//     flagged — the tubs step's counts change with them (owner, Nov 24 2026).
// 57: the register carries each person's line items from the Payroll Preview Register PDF (hidden as
//     gross pay), a contractor gap that is the register's own on-call no longer holds the run and any
//     other gap is named by pay type, a gap can be accepted as it is with a reason (hidden as typed text),
//     the approver's approval confirms Step 6, and the approver's step has no Weekly Time Card or own-email option
//     (owner, Nov 24 2026).
// 58: an on-call mark is held to the on-call on the checks within five cents (a mark is the whole gap, rounding
//     included), and on-call is found by "On Call" as well as "OC" (owner, Nov 24 2026).
// 59: Step 8 shows the final figures by portfolio against what the approver approved and the contribution file; the
//     wire step can be off; the close step says when a run closed by itself (owner, Nov 24 2026).
// 60: Step 8 lays the final figures out as the approver's approval email (lines, not portfolios); the wire step leaves the
//     list when it is off (owner, Nov 24 2026).
// 61: an answer the office reopened stays as 'reopened', with the office's note to the reviewer, and the
//     time-card review shows it (owner, Dec 1 2026).
// 62: the run history's approval entries are hidden by the role or any first name, so entries saved
//     before the code stopped naming people stay hidden (Dec 2 2026).
// 63: the painters' pay hidden with contractor pay (#25 changed redaction without raising this), and Step 9
//     says what stops posting and greys its button out while it posts (Dec 8 2026).
// 64: (on a test deployment only) jobs marked paid outside the portal settled the pay check.
// 65: a person paid by the job ties to the penny, whatever was marked paid outside the portal; the
//     painters' check is their pay like the tub man's; Step 9 lists each failing check (Dec 8 2026).
//     Raised past 64 so no copy a test deployment stored under 64 is ever taken as current.
// 66: every step says what holds it as problems with their fix (lib/payroll-issues), hidden like its to-dos;
//     the run says what the portal could not do on its own; a stalled post is no longer "posting" (Dec 8 2026).
// 67: what stops a step says less and plainer: the failing checks in one line on Steps 7 to 9, the rows that
//     need a decision in one line, the review by who has its items, Close in one line, a locked step only its
//     wait, and Step 8 says the register differences beside a failing check (Dec 8 2026).
// 68: contractor hours at Nova's own office wait for a decision of who pays, and its note is hidden
//     like any typed note (owner, Dec 22 2026).
// 69: tub and unit paint bills are counted as back-charged on Step 6, the packet and the final figures;
//     they sat in Nova's remainder (owner, Dec 22 2026).
// 70: each painter has their own line at Payroll Entry and their last run's pay is no longer listed to enter again;
//     their pay on the register holds Step 5; Step 3 names the unit paints it waits for; the setup checklist names a
//     tub or paint account missing from a location's mapping (owner, Dec 22 2026).
// 71: the commission agent paid by check: what they are paid, and the reasons typed on their list, are hidden (Dec 29 2026).
export const CODE = 71;
/**
 * The sha256 of lib/permissions/redact.ts this CODE was set for. scripts/test-redact.mts fails when
 * the file's hash differs: a change to what is hidden has to raise CODE (and record the new hash
 * here), or every stored copy made before it would keep saying what the change hides.
 */
export const REDACT_HASH = '38611e618cdcf248e0ba769763995b8d8a19d1237eed4ddd74a54d28512ca75e';

/** Was a stored copy made by this release? One made by an older one may say what this one hides. */
export const madeByThisCode = (stamp: unknown) => typeof stamp === 'string' && stamp.startsWith(`c${CODE}|`);

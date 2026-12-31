/**
 * What a person can be given in the portal (owner, Nov 2026; docs/permissions-plan.md).
 *
 *  - PAGE: what opens in the menu. Edit / View / None.
 *  - PART: a piece of a page a manager would want to restrict on its own ("Pay and rates" on a
 *    pay run). Edit / View / None, follows its page unless lowered, never above it. A part marked
 *    `defaultOff` does not follow the page: it is None until turned on (Tenant identity).
 *  - ACTION: a step that writes outside the portal, or a high-stakes one. Allow / Not allowed,
 *    never inherited from the page: off unless a role or person allows it. Each names the level
 *    its page must have (`needs`); writing to Rent Manager or changing posted money needs Edit.
 *  - SENSITIVE: Pay and rates (payroll only): every pay figure, rate and amount, and every typed
 *    payroll note. A part marked `sensitive` shows only to someone who also has it.
 *
 * Only two limits cut across pages: the property limit, and Pay and rates. No page or part is
 * ever restricted by another page's permission: the data a page needs from elsewhere is read by
 * its own parts (`reads`), so the database lets anyone who can see the part read it.
 *
 * The database catalog (perm_catalog) and its row level security are generated from this file
 * (scripts/permissions-pages.mts), so the two can't drift. The older keys (areas, fields, actions
 * in lib/permissions/catalog.ts) are worked out from these (LEGACY below) and can't be granted.
 */
import type { ModuleKey } from '@/lib/permissions/catalog';

export type PageLevel = 'none' | 'view' | 'edit';

export type Part = {
  key: string;
  label: string;
  /** One plain line: what it covers, shown on Permissions. */
  what: string;
  kind: 'part' | 'action';
  /** Actions: the level the page must have. */
  needs?: 'view' | 'edit';
  /** Needs Pay and rates too. */
  sensitive?: boolean;
  /** None until turned on; does not follow the page. */
  defaultOff?: boolean;
  /** At least View for anyone who can see any page of its module, whatever its own setting and its page:
      Money and accruals and a claim's Amounts, since insurance access means money access (owner, Dec 10 2026). Edit still follows the
      usual rules (its page, the role, the person's own setting). Mirrored by perm_catalog.with_module. */
  withModule?: boolean;
  /** Tables this part owns: read with View, written with Edit. */
  tables?: string[];
  /** Tables it reads that another part owns (rule 2: it needs them to work). */
  reads?: string[];
  /** Another part's tables this part may also write (the pay calendar writes the periods). */
  alsoWrites?: string[];
  /** Columns of another part's table that only this part may see (stripped on the server). */
  columns?: string[];
  /** Property-limit cap when different from its page's; 'open' means no cap (a record of one property). */
  limitedCap?: 'none' | 'view' | 'part' | 'open';
  /** Actions: the module switch on Permissions that sets it with the others like it (SWITCHES below). */
  group?: 'rm' | 'email';
};

export type Page = {
  key: string;
  module: ModuleKey;
  label: string;
  what: string;
  /** Path prefixes; `$` ends a rule that is for that page alone. */
  paths: string[];
  /** API and file routes that serve this page alone (not menu pages; the middleware doesn't gate them,
      each checks the caller itself). npm run check:permissions maps every route to a page by these. */
  routes?: string[];
  limitedCap?: 'none' | 'view' | 'part';
  parts: Part[];
};

const part = (key: string, label: string, what: string, x: Partial<Part> = {}): Part => ({ key, label, what, kind: 'part', ...x });
const act = (key: string, label: string, what: string, needs: 'view' | 'edit', x: Partial<Part> = {}): Part =>
  ({ key, label, what, kind: 'action', needs, ...x });

/** Pay and rates: the one sensitive permission. */
export const PAY = 'sensitive.pay';
export const PAY_LABEL = 'Pay and rates';
export const PAY_WHAT = 'Every pay figure, rate and amount in Payroll, and every note typed in Payroll.';

export const PAGES: Page[] = [
  /* ------------------------------------------------------------- Insurance */
  { key: 'insurance.overview', module: 'insurance', label: 'Today', limitedCap: 'part',
    what: 'What needs someone now, the drafts and gaps to finish, what insurance costs, and where coverage falls short.',
    paths: ['/', '/insurance', '/worklist'],
    parts: [
      part('insurance.overview.queue', 'Work queue', 'Notices, renewals and recommendations needing someone; drafts to finish.',
        { reads: ['policies', 'policy_allocations', 'policy_notices', 'notice_conditions', 'renewal_cycles', 'renewal_quotes', 'recommendations', 'rec_letters', 'cash_events', 'policy_types'] }),
      part('insurance.overview.cost', 'Cost and cash', 'Key figures, the 12-month expense, cash forecast and refunds outstanding.',
        { reads: ['policies', 'policy_allocations', 'accrual_entries', 'cash_events', 'policy_finance_terms', 'finance_agreement_policies', 'renewal_cycles', 'renewal_quotes'] }),
      part('insurance.overview.coverage', 'Coverage check', 'Where coverage falls short of our standards.',
        { reads: ['policies', 'policy_allocations', 'policy_types', 'coverage_standards'] }),
    ] },
  { key: 'insurance.policies', module: 'insurance', label: 'Policies', limitedCap: 'part',
    what: 'Each policy, its money, documents, claims and carrier notices.',
    paths: ['/policies'], routes: ['/api/doc-read'],
    parts: [
      part('insurance.policies.details', 'Policy details', 'What a policy is and what it covers: record, properties, links, history and activity.',
        { tables: ['policies', 'policy_allocations', 'policy_links', 'policy_actions', 'policy_coverage_terms'],
          reads: ['renewal_cycles', 'renewal_quotes', 'renewal_events', 'recommendations', 'rec_letters'] }),
      part('insurance.policies.money', 'Money and accruals', 'Premium, financing, the payment schedule and the journal.',
        { withModule: true, tables: ['policy_finance_terms', 'finance_agreement_policies', 'cash_events', 'accrual_entries'],
          reads: ['policies', 'policy_allocations'],
          columns: ['policies.total_premium', 'policies.taxes_and_fees', 'policies.expected_refund', 'policies.actual_refund_amount',
            'policy_allocations.premium'] }),
      part('insurance.policies.documents', 'Documents', 'The policy’s files.', { tables: ['policy_documents', 'document_readings'], reads: ['policies'] }),
      part('insurance.policies.claims', 'Claims on this policy', 'The claims made against this policy.',
        { reads: ['claims', 'claim_communications', 'claim_documents', 'policies'] }),
      part('insurance.policies.notices', 'Carrier notices', 'Cancellation and non-renewal notices and their answer dates.',
        { limitedCap: 'open', tables: ['policy_notices', 'notice_conditions', 'notice_reminders_sent'], reads: ['policies', 'policy_allocations'] }),
      act('insurance.go_live', 'Post a schedule (go live)', 'Generates and posts the accruals and payments for a draft.', 'edit'),
      act('insurance.end_policy', 'Cancel, rewrite or undo', 'Writes off, refunds, rewrites or reverses posted changes, or reopens a policy.', 'edit'),
      act('insurance.delete_policy', 'Delete', 'Removes a policy, a document or a notice for good.', 'edit'),
      act('insurance.read_documents_ai', 'Read documents with AI', 'Fills in figures from documents, using the AI budget.', 'edit'),
    ] },
  { key: 'insurance.renewals', module: 'insurance', label: 'Renewals', limitedCap: 'part',
    what: 'Each renewal step by step, quotes, our standards and reminders.',
    paths: ['/renewals'], routes: ['/api/quote-read', '/api/quote-compare', '/api/renewal-compare'],
    parts: [
      part('insurance.renewals.work', 'Renewal work', 'Each renewal, step by step: tasks, notes, start, close and reopen.',
        { tables: ['renewal_cycles', 'renewal_events', 'renewal_tasks', 'renewal_briefs', 'renewal_runs', 'broker_emails'],
          reads: ['policies', 'policy_allocations', 'policy_documents', 'policy_links', 'recommendations', 'rec_letters', 'policy_coverage_terms'] }),
      part('insurance.renewals.quotes', 'Quotes and premiums', 'What each broker quoted and how they compare.',
        { tables: ['renewal_quotes', 'quote_revisions', 'quote_standards', 'quote_sublimits', 'quote_exclusions', 'quote_documents',
          'quote_comparisons', 'renewal_comparisons', 'renewal_side_by_side', 'quote_review_answers'],
          reads: ['renewal_cycles', 'policies', 'policy_coverage_terms'] }),
      part('insurance.renewals.standards', 'Our standards', 'The coverage we require of every quote.',
        // What our renewals show (renewal_learnings) is drawn from the quotes, so making it also needs View on Quotes.
        { limitedCap: 'view', tables: ['coverage_standards', 'exclusions', 'sublimits', 'renewal_learnings'] }),
      part('insurance.renewals.reminders', 'Reminder settings', 'Who is reminded about renewals and notices, and when; the monthly AI budget.',
        { limitedCap: 'view', tables: ['renewal_settings', 'renewal_reminders_sent', 'ai_settings'] }),
      act('insurance.email_brokers', 'Email brokers', 'Sends quote requests and follow-ups.', 'edit', { group: 'email' }),
      act('insurance.send_test_reminder', 'Send a test reminder', 'Sends a sample reminder email now.', 'view', { group: 'email' }),
      act('insurance.renewals_ai', 'Read quotes with AI', 'Reads and compares quotes, using the AI budget.', 'edit'),
      act('insurance.delete_renewal', 'Delete a renewal', 'Removes a renewal with its quotes.', 'edit'),
    ] },
  { key: 'insurance.claims', module: 'insurance', label: 'Claims',
    what: 'Losses against policies, what was said, and the documents.',
    paths: ['/claims'],
    parts: [
      part('insurance.claims.details', 'Claim details and notes', 'What happened and what was said, and the policy’s terms.',
        { tables: ['claims', 'claim_communications'], reads: ['policies', 'policy_allocations'] }),
      part('insurance.claims.amounts', 'Amounts', 'Reserve, paid and deductible.',
        { withModule: true, columns: ['claims.reserve_amount', 'claims.paid_amount', 'claims.deductible'] }),
      part('insurance.claims.adjuster', 'Adjuster contact', 'The adjuster’s email and phone.',
        { columns: ['claims.adjuster_email', 'claims.adjuster_phone'] }),
      part('insurance.claims.documents', 'Documents', 'The claim’s files.', { tables: ['claim_documents'] }),
      act('insurance.delete_claim', 'Delete', 'Removes a claim or a log entry.', 'edit'),
    ] },
  { key: 'insurance.recommendations', module: 'insurance', label: 'Recommendations',
    what: 'Carrier inspection recommendations, letters and submissions.',
    paths: ['/recs'],
    parts: [
      part('insurance.recommendations.items', 'Recommendations', 'What the carrier asked us to fix, and by when.',
        { tables: ['recommendations', 'recommendation_documents'], reads: ['policies', 'policy_allocations'] }),
      part('insurance.recommendations.letters', 'Letters and sign-off', 'The carrier’s letters, what they threaten, and sign-off.',
        { tables: ['rec_letters'], reads: ['policy_documents', 'policies'] }),
      part('insurance.recommendations.notes', 'Notes and submissions', 'What we sent the carrier and what was said.',
        { tables: ['rec_events', 'rec_submissions', 'rec_submission_items'] }),
      part('insurance.recommendations.settings', 'Settings', 'The default assignee.', { limitedCap: 'view', tables: ['rec_settings'] }),
      act('insurance.delete_recommendation', 'Delete', 'Removes a recommendation, a note or a letter.', 'edit'),
    ] },
  { key: 'insurance.analytics', module: 'insurance', label: 'Reports', limitedCap: 'part',
    what: 'What insurance cost over the years, and why.',
    paths: ['/analytics', '/history'],
    parts: [
      part('insurance.analytics.history', 'Premium history', 'What each year cost, in total and by building.',
        { reads: ['policies', 'policy_allocations', 'accrual_entries', 'cash_events', 'policy_types'] }),
      part('insurance.analytics.analytics', 'Analytics', 'Funding, financing cost and renewal change.',
        { reads: ['policies', 'policy_allocations', 'accrual_entries', 'cash_events', 'policy_finance_terms', 'finance_agreement_policies',
          'renewal_cycles', 'renewal_quotes', 'policy_types'] }),
    ] },
  { key: 'insurance.lists', module: 'insurance', label: 'Setup', limitedCap: 'view',
    what: 'Properties and what Rent Manager says of them, groups, carriers, brokers, policy types and accounts.',
    paths: ['/manage'],
    parts: [
      // module_exclusions: a property or unit one module leaves out (2027-01-27-shared-module-exclusions.sql). The
      // property list owns it; each module's own setup part writes its own rows (the migration's rules).
      part('insurance.lists.properties', 'Properties and buildings', 'The property list every module uses.',
        { tables: ['properties', 'buildings', 'rm_properties', 'module_exclusions', 'property_streets'] }),
      part('insurance.lists.groups', 'Property groups', 'Portfolios and location groups.', { tables: ['property_groups', 'property_group_members'] }),
      part('insurance.lists.carriers', 'Carriers and brokers', 'Who we buy from: carriers, brokerages, contacts, finance companies.',
        { tables: ['carriers', 'brokerages', 'broker_contacts', 'finance_companies'] }),
      part('insurance.lists.types', 'Policy types and accounts', 'Policy types, the chart of accounts and entities.',
        { tables: ['policy_types', 'gl_accounts', 'entities'] }),
    ] },

  /* --------------------------------------------------------------- Payroll */
  { key: 'payroll.overview', module: 'payroll', label: 'Payroll overview', limitedCap: 'part',
    what: 'Which runs are open, late or waiting, and the rates in force.',
    paths: ['/payroll$'],
    parts: [
      part('payroll.overview.runs', 'Open runs', 'Which runs are open, late or waiting, and on what.',
        { reads: ['payroll_runs', 'payroll_periods', 'payroll_run_types', 'payroll_run_guide'] }),
      part('payroll.overview.rates', 'Rates reference', 'The rates in force.', { sensitive: true, reads: ['payroll_rates', 'payroll_rate_kinds'] }),
    ] },
  { key: 'payroll.runs', module: 'payroll', label: 'Pay runs', limitedCap: 'part',
    what: 'Each run: time cards, pay, owner bills, tubs, approval and posting.',
    paths: ['/payroll/runs'], routes: ['/api/appwork/photo/*/*', '/api/appwork/mr-photo/*/*'],
    parts: [
      part('payroll.runs.hours', 'Hours and time cards', 'Time cards, hours, Fingercheck pulls and the office’s time-card review.',
        { tables: ['payroll_fc_snapshots', 'payroll_fc_pull_log', 'payroll_exception_reviews', 'payroll_exception_sends', 'payroll_review_rows',
            'payroll_review_confirmations', 'payroll_employee_work_state', 'payroll_data_stamp', 'payroll_punch_edits'],
          reads: ['payroll_runs', 'payroll_periods', 'payroll_employees', 'payroll_employee_settings', 'payroll_settings'] }),
      part('payroll.runs.pay', 'Pay and rates', 'What each person is paid and at what rate; the Preview register and the MyCTSavings export.',
        { sensitive: true, tables: ['payroll_run_inputs', 'payroll_run_adjustments', 'payroll_ctsavings_uploads'],
          reads: ['payroll_rates', 'payroll_employees'] }),
      part('payroll.runs.billing', 'Billing and back-charges', 'What owners are billed: bills, invoices, back-charges, totals and tie-outs.',
        { tables: ['payroll_rm_postings'],
          reads: ['payroll_rm_mappings', 'payroll_bill_groups', 'payroll_invoice_targets', 'payroll_gl_accounts', 'payroll_properties', 'payroll_units',
            'payroll_locations', 'payroll_departments', 'payroll_rm_location_checks', 'payroll_rm_discovery', 'payroll_listing_locations', 'appwork_rm_units'] }),
      part('payroll.runs.tubs', 'Tubs and unit paints', 'Tub jobs and unit paints from AppWork and what is billed for them.',
        { limitedCap: 'none', tables: ['appwork_tub_jobs', 'appwork_tub_orders', 'appwork_translations', 'appwork_paint_jobs'], reads: ['appwork_rm_units', 'payroll_settings'] }),
      part('payroll.runs.approvals', 'Approvals, posting and close', 'Getting the run approved, posted, ledgered and closed.',
        { tables: ['payroll_runs', 'payroll_periods', 'payroll_period_notes', 'payroll_run_events', 'payroll_run_guide', 'payroll_run_cache',
          'payroll_run_demos', 'payroll_gl', 'payroll_approvals', 'payroll_rm_jobs', 'payroll_rm_gl_overrides', 'payroll_notifications_sent'],
          reads: ['payroll_settings', 'payroll_run_types', 'payroll_gl_accounts', 'payroll_rm_mappings', 'payroll_reminders', 'profiles'] }),
      act('payroll.pull_fingercheck', 'Pull from Fingercheck', 'Reads time cards and payroll from Fingercheck now.', 'edit'),
      act('payroll.send_for_approval', 'Send for approval', 'Emails the approver the approval link or the commission summary.', 'edit', { group: 'email' }),
      act('payroll.post_rm', 'Post to Rent Manager', 'Posts the bills and invoices.', 'edit', { group: 'rm' }),
      act('payroll.override_rm_gl', 'Change a bill’s GL account', 'Posts one bill line to another account.', 'edit', { group: 'rm' }),
      act('payroll.mark_bill_paid', 'Mark a bill paid', 'Records that an owner bill was paid.', 'edit'),
      act('payroll.send_for_review', 'Send exceptions for review', 'Emails the time-card exceptions to the reviewer.', 'view', { group: 'email' }),
      act('payroll.accept_answers', 'Accept the reviewer’s answers', '“Not an exception” answers need someone else to accept them. Also opens the review as the reviewer sees it.', 'edit'),
      act('payroll.skip_step', 'Skip a step', 'Passes a step without its check, with a reason.', 'edit'),
      act('payroll.close_run', 'Close, reopen or delete a run', 'Closes the run so its figures stop changing, reopens it, or removes it.', 'edit'),
      act('payroll.test_runs', 'Start a test run', 'Runs an old period again to compare, posting nothing.', 'edit'),
      /* The one write to Fingercheck (owner, Nov 23 2026): the time card in the portal adds, changes and deletes
         punches, logged in payroll_punch_edits. Off unless allowed; the time-card reviewer may do it on a run
         sent to them without it (lib/payroll-punch-actions). */
      act('payroll.edit_punches', 'Change punches in Fingercheck', 'Adds, changes and deletes punches on a time card, in Fingercheck.', 'edit'),
    ] },
  { key: 'payroll.insights', module: 'payroll', label: 'Payroll insights', limitedCap: 'none',
    what: 'What payroll costs against what is recovered, across runs.',
    paths: ['/payroll/insights'],
    parts: [
      part('payroll.insights.property', 'Cost by property', 'What payroll costs each property against what is recovered.',
        { reads: ['payroll_runs', 'payroll_periods', 'payroll_properties'] }),
      part('payroll.insights.person', 'Cost by person', 'What each person costs.', { sensitive: true }),
    ] },
  { key: 'payroll.people', module: 'payroll', label: 'Employees', limitedCap: 'none',
    what: 'Who is on payroll, their payroll settings and MyCTSavings.',
    paths: ['/payroll/setup/employees', '/payroll/setup/myctsavings'],
    parts: [
      part('payroll.people.list', 'Employee list', 'Who is on payroll, their position and department.',
        { tables: ['payroll_employees'], reads: ['payroll_employee_work_state', 'payroll_settings', 'payroll_departments'] }),
      part('payroll.people.settings', 'Payroll settings', 'Tax type, gas, off-hours and how each person is billed.',
        { tables: ['payroll_employee_settings'] }),
      part('payroll.people.ctsavings', 'MyCTSavings', 'Who contributes, how much, and the matches.',
        { tables: ['payroll_ctsavings_roster', 'payroll_ctsavings_matches'], reads: ['payroll_settings'] }),
    ] },
  { key: 'payroll.setup', module: 'payroll', label: 'Payroll setup', limitedCap: 'none',
    what: 'Every Payroll setting, one section at a time.',
    paths: ['/payroll/setup', '/payroll/setup/codes', '/payroll/setup/rent-manager', '/payroll/setup/diagnostics'],
    parts: [
      part('payroll.setup.properties', 'Properties, units and managers', 'Which property and unit each code bills to, and who manages it.',
        { tables: ['payroll_properties', 'payroll_units', 'payroll_manager_assignments', 'payroll_listing_locations', 'appwork_rm_units'] }),
      part('payroll.setup.departments', 'Departments and locations', 'Departments, workers’ comp class and payroll locations.',
        { tables: ['payroll_departments', 'payroll_locations', 'payroll_wc_types'] }),
      part('payroll.setup.rates', 'Rates and rules', 'Pay rates and billing rules.',
        { tables: ['payroll_rates', 'payroll_rate_kinds', 'payroll_commission_types'] }),
      part('payroll.setup.accounts', 'Accounts and invoices', 'GL accounts, bill groups and invoice targets.',
        { tables: ['payroll_gl_accounts', 'payroll_bill_groups', 'payroll_invoice_targets'] }),
      part('payroll.setup.calendar', 'Pay calendar', 'Run types and pay periods.', { tables: ['payroll_run_types'],
        reads: ['payroll_periods', 'payroll_period_notes'], alsoWrites: ['payroll_periods', 'payroll_period_notes'] }),
      part('payroll.setup.rm', 'Rent Manager mapping', 'Which Rent Manager accounts and properties each location uses.',
        { tables: ['payroll_rm_mappings', 'payroll_rm_location_checks', 'payroll_rm_discovery'] }),
      part('payroll.setup.emails', 'Emails and notices', 'Who gets the reviewer, approval and notice emails.', { tables: ['payroll_settings', 'payroll_options', 'payroll_reminders'] }),
      act('payroll.map_rm', 'Read Rent Manager to map', 'Reads Rent Manager’s accounts and properties.', 'edit'),
      act('payroll.set_gl_code', 'Set the Fingercheck ledger code', 'Changes the ledger code Fingercheck uses.', 'edit'),
      act('payroll.fingercheck_diagnostics', 'Test the Fingercheck connection', 'Runs the connection check and shows what Fingercheck returned.', 'view'),
    ] },

  /* ----------------------------------------------------------- Collections */
  { key: 'collections.today', module: 'collections', label: 'Collections today',
    what: 'Overdue steps, missed stipulations, NTQs running out and this month’s review.',
    paths: ['/collections$'],
    parts: [
      part('collections.today.work', 'Today’s work', 'What needs someone today.',
        { reads: ['collections_cases', 'collections_events', 'collections_cycles', 'collections_reviews', 'collections_settings'] }),
      part('collections.today.totals', 'Totals', 'How many cases and how much is owed.', { reads: ['collections_cases', 'collections_settings'] }),
    ] },
  { key: 'collections.cases', module: 'collections', label: 'NTQ and legal cases',
    what: 'Each case: its history, balance, letters and filings, notes and calls.',
    paths: ['/collections/cases', '/collections/court', '/collections/letters'], routes: ['/api/collections/letters', '/api/collections/files', '/api/collections/cases/*/read', '/api/collections/cases/*/mail'],
    parts: [
      part('collections.cases.details', 'Case details and history', 'Who, where, the case’s journey and its activity.',
        { tables: ['collections_cases', 'collections_events', 'collections_rm_writes'],
          // The register's portfolio, group and property filters (owner, Nov 30 2026): the portal's own property list and groups.
          reads: ['collections_settings', 'collections_pm_contacts', 'collections_reviews', 'properties', 'property_groups', 'property_group_members'] }),
      part('collections.cases.balances', 'Balances and ledger', 'What the tenant owes, and their Rent Manager ledger.',
        { columns: ['collections_cases.balance_at_ntq', 'collections_cases.owed_now', 'collections_cases.rent'] }),
      part('collections.cases.filings', 'Letters and filings', 'NTQ and reinstatement letters, court documents, stipulations, the attorney file.',
        { tables: ['collections_court_docs'] }),
      part('collections.cases.identity', 'Tenant identity (SSN, date of birth)', 'Whether Rent Manager has the tenant’s SSN and date of birth, which the attorney needs to file.',
        { defaultOff: true }),
      part('collections.cases.calls', 'Notes and calls', 'Typed notes and phone calls with the tenant.', { tables: ['collections_calls'] }),
      act('collections.write_rm', 'Write to Rent Manager', 'Issues NTQs, starts evictions, posts letters and charges, closes cases.', 'edit', { group: 'rm' }),
      // Not under "Can send emails": handing a case to the attorney is a step of its own (owner, Nov 19 2026).
      act('collections.send_attorney', 'Send to the attorney', 'Hands the case to the attorney and emails them.', 'edit'),
      act('collections.send_email', 'Send emails', 'Marshal, PM, call-list and test emails.', 'edit', { group: 'email' }),
    ] },
  { key: 'collections.review', module: 'collections', label: 'Monthly review',
    what: 'The monthly list of tenants who owe, and the decision on each.',
    paths: ['/collections/review'],
    parts: [
      part('collections.review.list', 'The list and decisions', 'Who owes, what the portal suggests, and the decision on each.',
        { tables: ['collections_cycles', 'collections_reviews', 'collections_previews'], reads: ['collections_settings', 'collections_cases'] }),
      part('collections.review.tenant', 'Tenant details', 'Why they are listed: notes, files, ledger and calls.', { reads: ['collections_calls'] }),
      part('collections.review.sheet', 'Sheet import', 'Rows from the old Google Sheet.', { tables: ['collections_sheet_import'] }),
      act('collections.review_rm', 'Start NTQs and intakes in Rent Manager', 'Choosing NTQ or intake issues it in Rent Manager.', 'edit', { group: 'rm' }),
      act('collections.review_read', 'Read Rent Manager now', 'Pulls the review list again, or previews it.', 'edit'),
      act('collections.import_sheet', 'Import the sheet', 'Brings in rows from the old Google Sheet.', 'edit'),
    ] },
  { key: 'collections.payments', module: 'collections', label: 'Online payments',
    what: 'Online payments that landed on the wrong charge.',
    paths: ['/collections/payments'],
    parts: [
      part('collections.payments.checks', 'Allocation checks', 'Online payments that landed on the wrong charge, before and after.',
        { tables: ['collections_alloc_groups'], reads: ['collections_settings'] }),
      act('collections.fix_payments', 'Fix in Rent Manager', 'Reallocates the payments in Rent Manager.', 'edit', { group: 'rm' }),
    ] },
  { key: 'collections.performance', module: 'collections', label: 'Collections performance', limitedCap: 'part',
    what: 'The daily collections figures.',
    paths: ['/collections/performance'],
    parts: [
      part('collections.performance.figures', 'Collections figures', 'The daily collections figures.', { tables: ['collections_dashboard_runs'] }),
      part('collections.performance.subsidy', 'Subsidy figures', 'Section 8 and subsidy figures.', { reads: ['collections_dashboard_runs'] }),
      part('collections.performance.issues', 'Data problems', 'What the last read couldn’t use.', { reads: ['collections_dashboard_runs'] }),
      act('collections.refresh', 'Refresh now', 'Reads Rent Manager again now.', 'view'),
    ] },
  { key: 'collections.settings', module: 'collections', label: 'Collections setup', limitedCap: 'view',
    what: 'Every Collections setting, one section at a time.',
    paths: ['/collections/setup'],
    parts: [
      part('collections.settings.timeline', 'Timeline and what is reviewed', 'Review day, quit and validity days, minimum balance, excluded codes and properties.',
        { tables: ['collections_settings'] }),
      part('collections.settings.people', 'People and property managers', 'Lead, supervisor, attorney and marshal emails; PM contacts.',
        { tables: ['collections_pm_contacts'], reads: ['collections_cases', 'collections_reviews'] }),
      part('collections.settings.letters', 'Letters', 'The marshal, the signer, templates and the NTQ fee.'),
      part('collections.settings.payments', 'Payments, Rent Manager and calls', 'Online payment rules, the tenant link, call reading.'),
      part('collections.settings.automation', 'Automation', 'Whether the morning job writes to Rent Manager and uses AI.', { tables: ['collections_mail_log'] }),
      // Writes nothing of the settings row itself: the server saves its test tenant (setTestTenant).
      part('collections.settings.testing', 'Testing', 'The test tenant and test emails.'),
      act('collections.setup_test_case', 'Start a test case in Rent Manager', 'Issues a test NTQ for the test tenant in Rent Manager.', 'edit', { group: 'rm' }),
      act('collections.setup_test_email', 'Send test emails', 'Sends sample emails, and tests the phone system.', 'view', { group: 'email' }),
    ] },

  /* ------------------------------------------------------------ Compliance */
  { key: 'compliance.today', module: 'compliance', label: 'Compliance today',
    what: 'Move-outs that need someone, and how the technicians are doing.',
    paths: ['/compliance$'],
    parts: [
      part('compliance.today.move_outs', 'Move-outs needing someone', 'Inspections due, late or unassigned.',
        { reads: ['compliance_move_outs', 'compliance_inspections', 'compliance_settings', 'compliance_runs'] }),
      part('compliance.today.technicians', 'Technicians summary', 'Who is ahead and who has work waiting.',
        { limitedCap: 'none', reads: ['compliance_work_orders', 'compliance_tech_inspections', 'compliance_settings', 'compliance_runs'] }),
      part('compliance.today.violations', 'Violations and Section 8', 'Cases late or due soon, and units whose payment is abated.',
        { reads: ['compliance_vio_cases', 'compliance_vio_items', 'compliance_vio_orders', 'compliance_vio_events', 'compliance_vio_issuers', 'compliance_vio_settings', 'properties'] }),
      act('compliance.today_refresh', 'Refresh now', 'Reads Rent Manager and AppWork again now.', 'view'),
    ] },
  { key: 'compliance.move_outs', module: 'compliance', label: 'Move-out inspections',
    what: 'Each move-out, its inspection, and why the tenant left.',
    paths: ['/compliance/move-outs'],
    parts: [
      part('compliance.move_outs.inspections', 'Inspections', 'Each move-out and its inspection.',
        { tables: ['compliance_move_outs', 'compliance_inspections'],
          reads: ['compliance_settings', 'compliance_runs', 'leasing_units', 'leasing_unit_facts', 'leasing_unit_brokers', 'leasing_unit_broker_specials', 'leasing_brokers'] }),
      part('compliance.move_outs.reasons', 'Why they left', 'The reason each tenant left.', { reads: ['compliance_move_outs'] }),
      act('compliance.refresh', 'Refresh now', 'Reads Rent Manager and AppWork again now.', 'view'),
      act('compliance.list_units_mo', 'List units for leasing', 'Offers a vacated unit to renters, or holds it back, and chooses which outside brokers see it (owner, Dec 29 2026).', 'view'),
    ] },
  /* The make-ready board got its own permission on live (Nov 2026, scripts/sql/2026-11-30-compliance-make-ready-permission.sql):
     carried here so moving to pages and parts keeps everyone's level on it. Its tables are limited per row by
     aw_property_id, so it has no property cap of its own. */
  { key: 'compliance.make_ready', module: 'compliance', label: 'Make-ready board',
    what: 'Units being turned after their move-out inspection: their tasks in AppWork, crews, the week plan and units set aside.',
    paths: ['/compliance/make-ready'],
    parts: [
      part('compliance.make_ready.board', 'The board', 'The week plan, crews and units set aside.',
        { tables: ['compliance_make_readies', 'compliance_mr_cards', 'compliance_mr_items', 'compliance_mr_crews', 'compliance_mr_week_units', 'compliance_mr_writes', 'compliance_mr_state'],
          // The portfolio, property and group filters (owner, Nov 30 2026): the portal's own list and groups.
          // Whether each unit is offered to renters and outside brokers, its move-in from Leasing (owner, Dec 29 2026).
          reads: ['properties', 'property_groups', 'property_group_members', 'leasing_units', 'leasing_unit_facts', 'leasing_unit_brokers', 'leasing_unit_broker_specials', 'leasing_brokers'] }),
      act('compliance.list_units_mr', 'List units for leasing', 'Offers a unit on the board to renters, or holds it back, and chooses which outside brokers see it (owner, Dec 29 2026).', 'view'),
      act('compliance.change_tasks', 'Change tasks in AppWork', 'Adds a task in AppWork, and changes its day, who has it, done or N/A, and its comments.', 'edit'),
    ] },
  /* City violations and Section 8 failed inspections (owner, Dec 9 2026; docs/violations-plan.md,
     scripts/sql/2027-01-10-compliance-violations.sql): each case, its items, its AppWork work orders and its
     letters, read by AI and checked by a person. A case names a property, so it follows the property limit. */
  { key: 'compliance.violations', module: 'compliance', label: 'Violations and Section 8',
    what: 'City violations and Section 8 failed inspections: each case, its items, its work orders and its letters.',
    paths: ['/compliance/violations'],
    parts: [
      part('compliance.violations.cases', 'Cases', 'Each case, its items and dates, its work orders, its letters and timeline; who sends the letters.',
        { tables: ['compliance_vio_cases', 'compliance_vio_items', 'compliance_vio_docs', 'compliance_vio_orders', 'compliance_vio_events', 'compliance_vio_issuers', 'compliance_vio_writes'],
          // Rent Manager's units with their street addresses: how a letter's address finds its unit.
          reads: ['compliance_vio_settings', 'properties', 'buildings', 'leasing_units', 'property_groups', 'property_group_members', 'profiles'] }),
      act('compliance.create_orders', 'Create work orders in AppWork', 'Makes a case’s work order in AppWork, with the letter attached.', 'edit'),
      act('compliance.read_letters', 'Read letters with AI', 'Reads an uploaded letter with AI to fill in a case (it spends the month’s AI budget).', 'edit'),
    ] },
  { key: 'compliance.technicians', module: 'compliance', label: 'Technicians', limitedCap: 'none',
    what: 'How technicians rank, and each one’s jobs.',
    paths: ['/compliance/technicians'],
    parts: [
      part('compliance.technicians.ranking', 'Ranking', 'How technicians rank, honouring the excluded list and the minimums.',
        { tables: ['compliance_work_orders', 'compliance_tech_inspections', 'compliance_accepted_time', 'compliance_order_assignments', 'compliance_tech_activity'], reads: ['compliance_settings', 'compliance_runs'] }),
      part('compliance.technicians.jobs', 'Work orders and inspections', 'Each technician’s jobs.',
        { reads: ['compliance_work_orders', 'compliance_tech_inspections', 'compliance_runs', 'compliance_accepted_time', 'compliance_order_assignments', 'compliance_tech_activity'] }),
      act('compliance.tech_refresh', 'Refresh now', 'Reads Rent Manager and AppWork again now.', 'view'),
    ] },
  { key: 'compliance.settings', module: 'compliance', label: 'Compliance setup', limitedCap: 'view',
    what: 'Templates, limits and the daily reads.',
    paths: ['/compliance/setup'],
    parts: [
      part('compliance.settings.move_outs', 'Move-out inspection settings', 'Which templates count, and how many days to inspect.', { tables: ['compliance_settings'] }),
      part('compliance.settings.technicians', 'Technician settings', 'Open-work limit, stale days, minimum to rank, who is left out.',
        { reads: ['compliance_settings', 'compliance_work_orders', 'compliance_tech_inspections'] }),
      part('compliance.settings.reads', 'Data reads', 'Each daily read and what it found.', { tables: ['compliance_runs'] }),
      part('compliance.settings.violations', 'Violations and Section 8', 'The morning email of late and due cases, and the default times to comply.',
        { tables: ['compliance_vio_settings'], reads: ['compliance_vio_issuers'] }),
    ] },

  /* --------------------------------------------------------------- Leasing */
  /* Leasing (owner, Dec 4 2026): Zillow's emails read into leads, and leads added by hand (a call, a
     text, a walk-in), worked from New to Moved in or Lost. The tables are made in
     scripts/sql/2026-12-25-leasing.sql; units in 2026-12-26-leasing-units.sql. */
  { key: 'leasing.today', module: 'leasing', label: 'Leasing today',
    what: 'New leads waiting for a first answer, renters who wrote again, and leads to follow up.',
    paths: ['/leasing$'],
    parts: [
      part('leasing.today.queue', 'Leads needing someone', 'New, waiting and follow-up leads, and how fast they were answered.',
        { reads: ['leasing_leads', 'leasing_settings', 'leasing_listings', 'leasing_agents', 'leasing_inbox_runs', 'leasing_inbox_skipped', 'leasing_autoreplies'] }),
    ] },
  { key: 'leasing.leads', module: 'leasing', label: 'Leads',
    what: 'Every lead, its details and timeline, and adding a lead by hand.',
    paths: ['/leasing/leads'],
    routes: ['/api/cron/leasing-sync'],
    parts: [
      part('leasing.leads.leads', 'Leads', 'Each lead, its stage, agent and timeline.',
        { tables: ['leasing_leads', 'leasing_events', 'leasing_lead_rm', 'leasing_calls', 'leasing_showings', 'leasing_autoreplies'],
          reads: ['leasing_settings', 'leasing_listings', 'leasing_agents', 'leasing_agent_properties', 'leasing_inbox_skipped', 'leasing_units', 'properties', 'leasing_offers', 'leasing_places',
            'leasing_knowledge', 'profiles', 'leasing_unit_facts', 'leasing_rm_writes'],
          alsoWrites: ['leasing_inbox_skipped'] }),
      act('leasing.reserve_unit', 'Reserve units in Rent Manager', 'Reserves a unit for a lead on the lead’s Rent Manager prospect, making the prospect first when there is none (owner, Dec 29 2026).', 'edit', { group: 'rm' }),
    ] },
  /* Units (owner, Dec 7 2026): every property's units read from Rent Manager (GET only), each placed in its
     part by address, with the facts the team keeps that Rent Manager doesn't hold. */
  { key: 'leasing.units', module: 'leasing', label: 'Units',
    what: 'Every unit from Rent Manager: what is vacant or on notice, its type, size and asking rent, and what the team knows about it.',
    paths: ['/leasing/units'],
    routes: ['/api/cron/leasing-units', '/api/cron/leasing-reservations'],
    parts: [
      part('leasing.units.units', 'Units', 'Each unit’s status, type and rent, its access and whether to offer it, and what renters are told about each building.',
        { tables: ['leasing_units', 'leasing_unit_facts', 'leasing_unit_reads', 'leasing_unit_types', 'leasing_offers', 'leasing_places', 'leasing_knowledge', 'leasing_unit_brokers', 'leasing_unit_broker_specials', 'leasing_rm_writes'],
          // The brokers a unit can be shared with; each reserved unit's turn on the make-ready board (owner, Dec 29 2026).
          reads: ['properties', 'buildings', 'property_groups', 'property_group_members', 'leasing_settings', 'leasing_brokers', 'compliance_make_readies', 'compliance_mr_cards'] }),
      act('leasing.move_in_rm', 'Change move-in dates in Rent Manager', 'Sets a reserved unit’s move-in date on its Rent Manager prospect (owner, Dec 29 2026).', 'edit', { group: 'rm' }),
      act('leasing.read_units', 'Read units now', 'Reads every property’s units from Rent Manager now (it never writes there).', 'edit'),
    ] },
  /* Calendar (owner, Dec 7 2026: "I don't see the Calendar page"): the week's showings by agent and day,
     read from what the lead pages book; booking and moving a showing stay on the lead. */
  { key: 'leasing.calendar', module: 'leasing', label: 'Showings calendar',
    what: 'The week’s showings by agent and day, or the month for every agent or one, their free times, what came of each, and the ones still waiting for their result.',
    paths: ['/leasing/calendar'],
    parts: [
      part('leasing.calendar.showings', 'Showings', 'Each showing: when, with whom, which unit, and whether they came.',
        { reads: ['leasing_showings', 'leasing_leads', 'leasing_agents', 'leasing_units', 'properties', 'leasing_settings', 'leasing_places'] }),
    ] },
  /* Units for outside brokers (owner, Dec 29 2026): brokers outside Nova sign in to see the units Nova shares with
     them, only while a unit is vacant, offered and not reserved, with Nova's specials only where Nova allows it. Its
     part owns and reads no table: the page reads with the service client after its own check
     (lib/leasing-brokers.ts), so a broker can never read the units table itself. */
  { key: 'leasing.brokers', module: 'leasing', label: 'Units for brokers',
    what: 'The units Nova shares with outside brokers: what each is, its rent and where it is, while it is free to lease.',
    paths: ['/leasing/brokers'],
    // The street-map tiles of the page's map, fetched through the portal (Units' own people may see them too).
    routes: ['/api/map-tile/*/*/*'],
    parts: [
      part('leasing.brokers.units', 'Shared units', 'Each unit shared with the broker signed in (Nova’s own people see every shared unit).'),
    ] },
  /* Reports (owner, Dec 7 2026): the funnel, answer times, lost reasons, calls and showings, read from
     what the other Leasing pages read, with the insights drawn from them. */
  { key: 'leasing.reports', module: 'leasing', label: 'Leasing reports',
    what: 'How leads turn into move-ins, by property, source, agent and month, how fast they are answered, why they are lost, and what stands out.',
    paths: ['/leasing/reports'],
    parts: [
      part('leasing.reports.reports', 'Reports', 'The funnel, answer times, lost reasons, calls and showings, and the insights drawn from them.',
        { reads: ['leasing_leads', 'leasing_events', 'leasing_lead_rm', 'leasing_calls', 'leasing_showings', 'leasing_units', 'leasing_unit_facts',
          'leasing_settings', 'leasing_agents', 'properties', 'leasing_offers', 'leasing_places'] }),
    ] },
  { key: 'leasing.settings', module: 'leasing', label: 'Leasing setup', limitedCap: 'view',
    what: 'The leasing inbox, Zillow listings and their properties, agents, targets and lost reasons.',
    paths: ['/leasing/setup'],
    routes: ['/api/cron/leasing-inbox'],
    parts: [
      part('leasing.settings.general', 'Inbox and targets', 'The inbox read, its label, the answer target and the lost reasons.',
        { tables: ['leasing_settings'] }),
      part('leasing.settings.listings', 'Listings', 'Each Zillow listing and the property it is for.', { tables: ['leasing_listings'] }),
      part('leasing.settings.agents', 'Agents', 'Leasing agents and the properties each covers.', { tables: ['leasing_agents', 'leasing_agent_properties'] }),
      part('leasing.settings.brokers', 'Outside brokers', 'The outside brokers who may see the units shared with them, each tied to their sign-in.',
        { tables: ['leasing_brokers'], reads: ['profiles'] }),
      part('leasing.settings.inbox', 'Inbox reads', 'Each read of the inbox and the emails it couldn’t read, and of Telebroad’s calls and Rent Manager’s prospects.',
        { tables: ['leasing_inbox_runs', 'leasing_inbox_skipped', 'leasing_job_runs', 'leasing_research_runs', 'leasing_research_threads'] }),
      act('leasing.read_inbox', 'Read everything now', 'Reads Zillow’s emails, the leasing calendar, calls, emails, texts and Rent Manager’s outcomes now, not at the next scheduled read.', 'edit'),
    ] },

  /* --------------------------------------------------------- Inventory (owner, Dec 9 2026; docs/inventory-plan.md,
     scripts/sql/2027-01-10-inventory.sql). Field staff see no money: costs are only in tables the field part
     can't read. */
  { key: 'inventory.today', module: 'inventory', label: 'Inventory today',
    what: 'What needs someone: uploads to review, appliances waiting, low stock, posts that stopped, the week’s run.',
    paths: ['/inventory$'],
    routes: ['/api/cron/inventory-watch'],
    parts: [
      part('inventory.today.queue', 'What needs someone', 'Each item waiting, with the one thing that fixes it.',
        { reads: ['inventory_documents', 'inventory_purchases', 'inventory_lots', 'inventory_pieces', 'inventory_moves', 'inventory_counts',
          'inventory_runs', 'inventory_rm_postings', 'inventory_on_hand', 'inventory_flags'] }),
    ] },
  { key: 'inventory.purchases', module: 'inventory', label: 'Purchases',
    what: 'Vendors’ documents uploaded and read, what each piece cost, and their Rent Manager purchase orders and bills.',
    paths: ['/inventory/purchases'],
    routes: ['/api/inventory/read'],
    parts: [
      part('inventory.purchases.purchases', 'Purchases', 'Each document, its lines, the extras spread over them, and the stock it added.',
        { tables: ['inventory_documents', 'inventory_purchases', 'inventory_purchase_lines', 'inventory_vendor_lines', 'inventory_lots'],
          reads: ['inventory_rm_map', 'inventory_rm_postings', 'inventory_on_hand'] }),
    ] },
  { key: 'inventory.stock', module: 'inventory', label: 'Stock',
    what: 'On hand and its value for each item, reorder points and the monthly counts.',
    paths: ['/inventory/stock'],
    parts: [
      part('inventory.stock.stock', 'Stock and counts', 'On hand, value, and opening and closing each month’s count.',
        { tables: ['inventory_counts'], alsoWrites: ['inventory_count_lines'], reads: ['inventory_lots', 'inventory_on_hand', 'inventory_purchase_lines', 'inventory_pieces',
          'inventory_piece_costs', 'inventory_moves', 'inventory_move_costs', 'inventory_count_lines'] }),
    ] },
  { key: 'inventory.appliances', module: 'inventory', label: 'Appliances',
    what: 'Every appliance by its serial number: where it is, its history, what it cost and was billed.',
    paths: ['/inventory/appliances'],
    parts: [
      part('inventory.appliances.appliances', 'Appliances', 'Each appliance, its unit, status and cost.',
        { tables: ['inventory_pieces', 'inventory_piece_costs'], reads: ['inventory_purchases', 'inventory_purchase_lines', 'inventory_moves',
          'inventory_run_bills', 'inventory_run_lines', 'inventory_flags'],
          alsoWrites: ['inventory_flags'] }),
      // Given by name, like posting (owner, Dec 23 2026): the Inventory lead back-bills a planned unit's owner
      // before the appliance is installed or its serial is in. Everyone else enters the serial number first.
      act('inventory.bill_planned', 'Bill an appliance to its planned unit',
        'Bills an appliance to its planned unit before it is installed or its serial number is in.', 'edit'),
    ] },
  { key: 'inventory.activity', module: 'inventory', label: 'Activity',
    what: 'Every take, bring-back, install and move, by unit, property, person and week.',
    paths: ['/inventory/activity'],
    parts: [
      part('inventory.activity.moves', 'Activity', 'Each movement, who made it and its photo; voiding one before it is billed.',
        { reads: ['inventory_moves', 'inventory_pieces', 'inventory_move_costs'] }),
    ] },
  { key: 'inventory.billing', module: 'inventory', label: 'Billing',
    what: 'The weekly runs: what each portfolio is billed, the Rent Manager invoices and bills, and whether they are paid.',
    paths: ['/inventory/billing'],
    routes: ['/api/cron/inventory-weekly'],
    parts: [
      part('inventory.billing.runs', 'Weekly runs', 'Each run’s bills and lines, credits and refunds, and the Rent Manager postings.',
        { tables: ['inventory_runs', 'inventory_run_bills', 'inventory_run_lines', 'inventory_rm_postings', 'inventory_move_costs'],
          reads: ['inventory_moves', 'inventory_pieces', 'inventory_piece_costs', 'inventory_lots', 'inventory_purchases', 'inventory_rm_map',
            'inventory_rm_customers', 'inventory_rm_plan'] }),
      act('inventory.post_rm', 'Post to Rent Manager', 'Posts purchases and weekly runs to Rent Manager: purchase orders, bills and invoices.', 'edit', { group: 'rm' }),
    ] },
  { key: 'inventory.setup', module: 'inventory', label: 'Inventory setup', limitedCap: 'view',
    what: 'The catalog and its prices, the Rent Manager accounts for each location, the cap per check and the switches.',
    paths: ['/inventory/setup'],
    parts: [
      part('inventory.setup.catalog', 'Catalog and prices', 'Each item, its Spanish name, its Rent Manager item, price rule, photo rule and reorder point.',
        { tables: ['inventory_items'] }),
      part('inventory.setup.rm', 'Rent Manager accounts', 'Each location’s customer, vendor, bank and expense accounts; the units list; and the places left out of Inventory.',
        { tables: ['inventory_rm_map', 'inventory_rm_plan', 'inventory_rm_customers', 'inventory_units', 'inventory_excluded'], reads: ['properties', 'rm_properties'] }),
      part('inventory.setup.general', 'Billing switches', 'The cap per check, posting by itself, and when an appliance waits too long.',
        { tables: ['inventory_settings'] }),
      act('inventory.read_now', 'Read Rent Manager now', 'Reads the units, vendors and accounts from Rent Manager now (it never writes there).', 'edit'),
    ] },
  { key: 'inventory.field', module: 'inventory', label: 'Field (phone)',
    what: 'The technicians’ phone pages in English or Spanish: take and bring back stock, appliances by their sticker, the count.',
    paths: ['/inventory/field'],
    routes: ['/api/inventory/sticker', '/api/inventory/upload-ticket'],
    parts: [
      part('inventory.field.entries', 'Field entries', 'Takes, bring-backs, receiving and installing appliances, and counting. No costs.',
        { tables: ['inventory_moves', 'inventory_count_lines', 'inventory_flags'], reads: ['inventory_pieces', 'inventory_counts'],
          alsoWrites: ['inventory_pieces'] }),
    ] },

  /* --------------------------------------------------------- Administration */
  { key: 'admin.people', module: 'admin', label: 'People',
    what: 'Who has an account, their details and invitations.',
    paths: ['/users$', '/payroll/people'],
    parts: [
      part('admin.people.people', 'People', 'Who has an account and their details.', { tables: ['profiles', 'module_access'] }),
      part('admin.people.invitations', 'Invitations', 'Who has been invited and what they will have.', { tables: ['signup_invites'] }),
      act('admin.invite', 'Invite people', 'Sends, resends and revokes invitations, and sends password resets.', 'view'),
      act('admin.deactivate', 'Switch people off', 'Turns a person’s access to the portal off or back on.', 'edit'),
    ] },
  { key: 'admin.permissions', module: 'admin', label: 'Permissions and roles',
    what: 'Edit here means managing everyone’s access: pages, parts, Pay and rates, roles and property limits.',
    paths: ['/users/permissions', '/users/roles', '/users/properties'],
    parts: [
      part('admin.permissions.people', 'Each person’s access', 'Pages, parts, Pay and rates, the reviewer switch and property limits.',
        { tables: ['perm_overrides', 'perm_audit', 'perm_scope', 'modules'] }),
      part('admin.permissions.roles', 'Roles', 'The saved roles people start from.', { tables: ['perm_templates', 'perm_template_grants'] }),
      part('admin.permissions.jobs', 'Jobs', 'Who does each step and is named in emails.', { tables: ['job_assignments'] }),
      part('admin.permissions.ties', 'Property ties', 'Which Rent Manager property each portal property is, and the AppWork and Payroll name links.',
        { tables: ['property_links'] }),
    ] },
  /* The change log moved from Insurance to Administration (owner, Nov 26 2026): it covers every section.
     Each section's changes are a part, and the database shows a section's rows only to someone who also
     has a page in that section (scripts/sql/2026-11-26-change-log-sections.sql). The older keys
     (insurance.changelog…) are derived from these (lib/permissions/legacy.ts). */
  { key: 'admin.changelog', module: 'admin', label: 'Change log', limitedCap: 'part',
    what: 'Every change in every section, who made it and when.',
    paths: ['/changelog'],
    parts: [
      part('admin.changelog.insurance', 'Insurance changes', 'Every change to Insurance records.', { reads: ['change_log'] }),
      part('admin.changelog.payroll', 'Payroll changes', 'Every change to Payroll records. Values need Pay and rates.', { reads: ['change_log'] }),
      part('admin.changelog.collections', 'Collections changes', 'Changes to cases, review decisions and Collections setup. Balances and tenant identity need their own parts.', { reads: ['change_log'] }),
      part('admin.changelog.compliance', 'Compliance changes', 'Changes to make-ready plans, crews, move-out reasons and Compliance setup.', { reads: ['change_log'] }),
      part('admin.changelog.leasing', 'Leasing changes', 'Changes to leads and Leasing setup.', { reads: ['change_log'] }),
      part('admin.changelog.inventory', 'Inventory changes', 'Changes to Inventory’s catalog, purchases, appliances, entries and runs. Costs need Billing.', { reads: ['change_log'] }),
      part('admin.changelog.admin', 'Administration changes', 'Changes to people, invitations and sign-in times.', { reads: ['change_log'] }),
    ] },
];

/* --------------------------------------------------------------- helpers */

/**
 * The switches on Permissions, the invite drawer and Roles (owner, Nov 2026): one per module for
 * "Can write to Rent Manager" and "Can send emails", each setting that module's actions marked with
 * its `group` together. A switch only fills in the actions; each stays a setting of its own, shown
 * under its page's Fine-tune. Adding an action with a `group` puts it under its switch.
 */
export type SwitchGroup = { key: string; module: ModuleKey; group: 'rm' | 'email'; label: string; what: string; actions: string[] };
export const SWITCHES: SwitchGroup[] = (['insurance', 'payroll', 'collections', 'compliance', 'leasing', 'inventory', 'admin'] as ModuleKey[]).flatMap((m) =>
  ([['rm', 'Can write to Rent Manager', 'Posts, issues and changes records in Rent Manager from'],
    ['email', 'Can send emails', 'Sends emails from'],
  ] as const).map(([g, label, what]) => ({
    key: `${m}.${g}`, module: m, group: g, label, what,
    actions: PAGES.filter((p) => p.module === m).flatMap((p) => p.parts.filter((x) => x.group === g).map((x) => x.key)),
  })).filter((x) => x.actions.length > 0));

/** Tenant identity (SSN, date of birth): a part shown as a switch, off unless turned on. */
export const IDENTITY = 'collections.cases.identity';

export const PAGE_BY_KEY = new Map(PAGES.map((p) => [p.key, p]));
export const PARTS = PAGES.flatMap((p) => p.parts.map((x) => ({ ...x, page: p.key, module: p.module })));
export const PART_BY_KEY = new Map(PARTS.map((x) => [x.key, x]));
export const pageOf = (key: string) => PAGE_BY_KEY.get(key) ?? (PART_BY_KEY.has(key) ? PAGE_BY_KEY.get(PART_BY_KEY.get(key)!.page) : undefined);
export const isNewKey = (key: string) => key === PAY || PAGE_BY_KEY.has(key) || PART_BY_KEY.has(key);

/**
 * Who owns, writes and reads each table, worked out from a list of pages. The catalog's own are below;
 * the generators of the applied Nov 25 migrations work them out from the pages as they were that day
 * (scripts/permissions-made-later.mts), so those files are reproduced word for word.
 */
export function tableRules(pages: readonly Page[]) {
  const parts = pages.flatMap((p) => p.parts.map((x) => ({ ...x, page: p.key, module: p.module })));
  /** The part that owns each table (each table has exactly one owner; test:permissions keeps it so). */
  const owner: ReadonlyMap<string, string> = new Map(
    parts.flatMap((x) => (x.tables ?? []).map((t) => [t, x.key] as [string, string])));
  /*
   * The parts whose Edit lets someone write a table, when it is more than its owner: a settings row
   * split into sections (any section; each section's columns are checked by the database too), and a
   * part that also writes another part's table (the pay calendar's periods). Testing writes no setting:
   * it saves its test tenant through the server (lib/collections-settings-sections).
   */
  const writers: Record<string, string[]> = {
    collections_settings: parts.filter((x) => x.page === 'collections.settings' && x.kind === 'part'
      && x.key !== 'collections.settings.testing').map((x) => x.key),
    compliance_settings: ['compliance.settings.move_outs', 'compliance.settings.technicians'],
  };
  for (const x of parts) for (const t of x.alsoWrites ?? []) writers[t] = [...new Set([...(writers[t] ?? [owner.get(t)!]), x.key])];
  /** Edit on whatever writes a table, as a database rule (the owning part, or any of its writers). */
  const writeRule = (table: string) => {
    const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
    const w = writers[table];
    return w ? `private.can_any(array[${w.map(q).join(', ')}], 'edit')` : `private.can(${q(owner.get(table)!)}, 'edit')`;
  };
  /** Every part that may read a table: its owner and those that list it in `reads`. */
  const readersOf = (table: string): string[] =>
    parts.filter((x) => x.tables?.includes(table) || x.reads?.includes(table)).map((x) => x.key);
  return { owner, writers: writers as Readonly<Record<string, string[]>>, writeRule, readersOf };
}
const RULES = tableRules(PAGES);
export const TABLE_OWNER = RULES.owner;
export const TABLE_WRITERS = RULES.writers;
export const writeRule = RULES.writeRule;
export const readersOf = RULES.readersOf;

/** The part a column belongs to when it is not its table's owner's (stripped on the server). */
export const COLUMN_PART: ReadonlyMap<string, string> = new Map(
  PARTS.flatMap((x) => (x.columns ?? []).map((c) => [c, x.key] as [string, string])));

/**
 * Reference lists every page of a module reads (names, pickers, the property list): readable by
 * anyone with any page in the module, or ('any') any page at all. Not sensitive, and needed
 * everywhere (owner's rule 2). Writing still needs Edit on the owning part.
 */
export const REFERENCE: Record<string, 'any' | ModuleKey> = {
  properties: 'any', property_streets: 'any', buildings: 'any', entities: 'any', rm_properties: 'any', gl_accounts: 'any',
  property_groups: 'any', property_group_members: 'any',
  carriers: 'insurance', brokerages: 'insurance', broker_contacts: 'insurance', finance_companies: 'insurance',
  policy_types: 'insurance', coverage_standards: 'insurance', exclusions: 'insurance', sublimits: 'insurance',
  renewal_settings: 'insurance', rec_settings: 'insurance',
  payroll_run_types: 'payroll', payroll_rate_kinds: 'payroll', payroll_settings: 'payroll', payroll_options: 'payroll',
  payroll_rm_mappings: 'payroll', payroll_departments: 'payroll', payroll_locations: 'payroll',
  // A pay period is dates only; every Payroll page shows them (owner, Nov 2026). Its typed note is not here.
  payroll_periods: 'payroll',
  // When payroll data last changed: every Payroll page's stored copy is checked against it.
  payroll_data_stamp: 'payroll',
  collections_settings: 'collections', collections_pm_contacts: 'collections',
  compliance_settings: 'compliance',
  leasing_settings: 'leasing', leasing_listings: 'leasing', leasing_agents: 'leasing', leasing_agent_properties: 'leasing',
  // Inventory's catalog, settings, Rent Manager's units and the places left out: every Inventory page, the phone pages included.
  inventory_settings: 'inventory', inventory_items: 'inventory', inventory_units: 'inventory', inventory_excluded: 'inventory',
};

-- CI's setup rows: the test project's, taken read only by scripts/ci-db/snapshot.mjs. Do not edit by hand.
-- Loaded as the superuser with triggers and foreign keys off (rows arrive in any order), before the seed.
SET session_replication_role = replica;

COPY private.change_log_exempt (tbl, kind, why) FROM stdin;
appwork_rm_units	copy	AppWork's and Rent Manager's units.
appwork_translations	copy	Translations of AppWork text.
appwork_tub_orders	copy	AppWork's tub orders.
broker_emails	to_review	Insurance: emails to brokers.
change_log	own_record	The change log itself.
claim_documents	to_review	Insurance: a claim's files.
collections_calls	own_record	Calls read from the phone system.
collections_cycles	to_review	Collections: the monthly cycles.
collections_dashboard_runs	progress	The dashboard's morning run.
collections_events	own_record	A case's history.
collections_mail_log	own_record	Every Collections email sent.
collections_previews	copy	A morning run's preview.
collections_rm_writes	own_record	Every Collections write to Rent Manager.
collections_sheet_import	copy	The old Collections sheet, as imported.
compliance_inspections	copy	AppWork's inspections.
compliance_mr_cards	copy	AppWork's make-ready cards.
compliance_mr_items	copy	AppWork's make-ready items.
compliance_mr_state	progress	Where each make-ready card was last read.
compliance_mr_writes	own_record	Every make-ready write to AppWork.
compliance_runs	progress	Compliance's runs.
compliance_tech_inspections	copy	AppWork's technician inspections.
compliance_vio_events	own_record	A violation's history.
compliance_vio_writes	own_record	Every violation write to another system.
compliance_work_orders	copy	AppWork's work orders.
cron_calls	own_record	Every scheduled job's call.
document_readings	copy	What the reader found in a document.
inventory_lots	copy	Inventory's cost lots, worked out from purchases.
inventory_move_costs	copy	Costs worked out for each move.
inventory_piece_costs	copy	Costs worked out for each appliance.
inventory_run_lines	copy	A weekly run's lines, worked out.
inventory_units	copy	Rent Manager's units, as read.
inventory_vendor_lines	copy	A vendor statement's lines, as read.
leasing_calls	own_record	Calls read from the phone system.
leasing_events	own_record	A lead's history.
leasing_inbox_runs	progress	The inbox reader's runs.
leasing_inbox_skipped	progress	Emails the inbox reader left alone.
leasing_job_runs	progress	Leasing's scheduled runs.
leasing_research_runs	progress	The research reader's runs.
leasing_research_threads	to_review	Leasing: research threads.
leasing_unit_reads	copy	What the reader found in a unit's files.
leasing_units	copy	Rent Manager's units, as read.
notice_reminders_sent	progress	A reminder sent once.
password_reset_links	secret	Single-use reset links.
payroll_approvals	to_review	Payroll: the approver's answers (also in the run's history).
payroll_ctsavings_matches	to_review	Payroll: MyCTSavings matches.
payroll_ctsavings_roster	to_review	Payroll: the MyCTSavings roster.
payroll_ctsavings_uploads	to_review	Payroll: MyCTSavings uploads.
payroll_data_stamp	progress	When Payroll's data last changed.
payroll_employee_work_state	progress	Where each employee's time card stands.
payroll_exception_reviews	to_review	Payroll: the reviewer's answers to exceptions.
payroll_exception_sends	progress	An exceptions email sent.
payroll_fc_pull_log	own_record	Every Fingercheck pull.
payroll_fc_snapshots	copy	Fingercheck's time cards as pulled.
payroll_gl	copy	The GL lines worked out for a run.
payroll_notifications_sent	progress	A notice sent once.
payroll_punch_edits	own_record	Every punch changed in Fingercheck, with who and why.
payroll_review_confirmations	to_review	Payroll: the reviewer's confirmations.
payroll_review_rows	to_review	Payroll: the reviewer's rows.
payroll_rm_discovery	copy	What Rent Manager has, as read.
payroll_rm_jobs	own_record	Every Payroll posting job.
payroll_rm_location_checks	copy	Rent Manager location checks.
payroll_rm_postings	own_record	Every Payroll posting to Rent Manager.
payroll_run_cache	copy	A pay run worked out and kept.
payroll_run_demos	copy	Practice runs.
payroll_run_events	own_record	A pay run's history.
payroll_run_guide	progress	The guided steps of a run (its history is payroll_run_events).
payroll_run_inputs	to_review	Payroll: what was typed into a run.
perm_audit	own_record	The permission history.
perm_catalog	permissions	Generated from lib/permissions/pages.ts by migrations; nobody edits it.
perm_overrides	permissions	Recorded in perm_audit.
perm_scope	permissions	Recorded in perm_audit.
perm_template_grants	permissions	Recorded in perm_audit.
perm_templates	permissions	Recorded in perm_audit.
quote_comparisons	copy	A comparison worked out by the reader.
quote_documents	to_review	Insurance: a quote's files.
quote_exclusions	to_review	Insurance: a quote's exclusions.
quote_review_answers	to_review	Insurance: answers to a quote's review.
quote_revisions	to_review	Insurance: a quote's revisions.
quote_standards	to_review	Insurance: a quote against the standards.
quote_sublimits	to_review	Insurance: a quote's sublimits.
rec_events	own_record	A recommendation's history.
rec_submission_items	to_review	Insurance: a recommendation submission's items.
rec_submissions	to_review	Insurance: recommendation submissions.
recommendation_documents	to_review	Insurance: a recommendation's files.
renewal_briefs	copy	A brief written by the reader.
renewal_comparisons	copy	A comparison worked out by the reader.
renewal_events	own_record	A renewal's history.
renewal_learnings	to_review	Insurance: what renewals taught.
renewal_reminders_sent	progress	A reminder sent once.
renewal_runs	progress	The renewal reader's runs.
renewal_side_by_side	copy	A side-by-side worked out by the reader.
renewal_tasks	to_review	Insurance: a renewal's tasks.
\.

COPY private.hidden_columns (tbl, col, part) FROM stdin;
claims	adjuster_email	insurance.claims.adjuster
claims	adjuster_phone	insurance.claims.adjuster
claims	deductible	insurance.claims.amounts
claims	paid_amount	insurance.claims.amounts
claims	reserve_amount	insurance.claims.amounts
collections_cases	auto	collections.cases.balances
collections_cases	balance_at_ntq	collections.cases.balances
collections_cases	owed_now	collections.cases.balances
collections_cases	rent	collections.cases.balances
policies	actual_refund_amount	insurance.policies.money
policies	expected_refund	insurance.policies.money
policies	taxes_and_fees	insurance.policies.money
policies	total_premium	insurance.policies.money
policy_allocations	premium	insurance.policies.money
renewal_cycles	incumbent_premium	insurance.policies.money
\.

COPY private.perm_migrations (step, name, applied_at) FROM stdin;
1	2026-11-25-permissions-pages.sql	2026-11-18 20:47:18.481324+00
10	2026-11-25-permissions-office-editor-testing.sql	2026-11-18 20:47:18.481324+00
11	2026-11-25-permissions-owner-writes.sql	2026-11-18 20:49:06.312014+00
12	2026-11-25-permissions-review-fixes.sql	2026-11-18 20:58:45.12916+00
13	2026-11-25-permissions-column-parts.sql	2026-11-18 21:21:23.033329+00
14	2026-11-25-permissions-make-ready.sql	2026-11-18 23:11:40.517362+00
2	2026-11-25-permissions-one-key.sql	2026-11-18 20:47:18.481324+00
3	2026-11-25-permissions-shared-reads.sql	2026-11-18 20:47:18.481324+00
4	2026-11-25-permissions-no-roles.sql	2026-11-18 20:47:18.481324+00
5	2026-11-25-permissions-reviewer-key.sql	2026-11-18 20:47:18.481324+00
6	2026-11-25-permissions-portal-readers.sql	2026-11-18 20:47:18.481324+00
7	2026-11-25-permissions-manager-emails.sql	2026-11-18 20:47:18.481324+00
8	2026-11-25-permissions-pay-calendar.sql	2026-11-18 20:47:18.481324+00
9	2026-11-25-permissions-limited-key.sql	2026-11-18 20:47:18.481324+00
\.

COPY public.ai_settings (id, reading_active, monthly_cap_usd, model_read, model_light, updated_at) FROM stdin;
t	f	5.00	claude-sonnet-5-5	claude-haiku-5-5	2026-11-15 16:20:57.723065+00
\.

COPY public.buildings (id, property_id, name, city, unit_count, note, active, created_at, part_of_id) FROM stdin;
5eed0004-5eed-4000-8000-000000000001	5eed0002-5eed-4000-8000-000000000001	42 Elm Street	Hartford	6	Boiler replaced 2024; flat roof due for replacement in the next two years per the last inspection.	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000002	5eed0002-5eed-4000-8000-000000000002	Building A	New Britain	16	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000003	5eed0002-5eed-4000-8000-000000000002	Building B	New Britain	16	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000004	5eed0002-5eed-4000-8000-000000000002	112 Park Avenue	New Britain	16	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000005	5eed0002-5eed-4000-8000-000000000002	Building D	New Britain	16	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000006	5eed0002-5eed-4000-8000-000000000002	124 Park Avenue	New Britain	16	Boiler replaced 2024; flat roof due for replacement in the next two years per the last inspection.	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000007	5eed0002-5eed-4000-8000-000000000002	Building F	New Britain	16	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000008	5eed0002-5eed-4000-8000-000000000003	Building A	West Hartford	8	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000009	5eed0002-5eed-4000-8000-000000000003	Building B	West Hartford	8	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000010	5eed0002-5eed-4000-8000-000000000003	112 Chestnut Street	West Hartford	8	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000011	5eed0002-5eed-4000-8000-000000000004	Building A	Wethersfield	12	Boiler replaced 2024; flat roof due for replacement in the next two years per the last inspection.	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000012	5eed0002-5eed-4000-8000-000000000004	106 Washington Boulevard	Wethersfield	12	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000013	5eed0002-5eed-4000-8000-000000000004	112 Washington Boulevard	Wethersfield	12	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000014	5eed0002-5eed-4000-8000-000000000004	Building D	Wethersfield	12	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000015	5eed0002-5eed-4000-8000-000000000005	Building A	East Hartford	16	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000016	5eed0002-5eed-4000-8000-000000000005	106 Farmington Street	East Hartford	16	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000017	5eed0002-5eed-4000-8000-000000000006	100 Albany Avenue	Bristol	20	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000018	5eed0002-5eed-4000-8000-000000000006	Building B	Bristol	20	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000019	5eed0002-5eed-4000-8000-000000000006	112 Albany Avenue	Bristol	20	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000020	5eed0002-5eed-4000-8000-000000000007	15 Acton Place	Meriden	12	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000021	5eed0002-5eed-4000-8000-000000000008	359 Franklin Boulevard	Middletown	18	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000022	5eed0002-5eed-4000-8000-000000000009	Building A	Manchester	8	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000023	5eed0002-5eed-4000-8000-000000000009	106 Main Street	Manchester	8	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000024	5eed0002-5eed-4000-8000-000000000009	Building C	Manchester	8	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000025	5eed0002-5eed-4000-8000-000000000009	118 Main Street	Manchester	8	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000026	5eed0002-5eed-4000-8000-000000000009	Building E	Manchester	8	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000027	5eed0002-5eed-4000-8000-000000000009	Building F	Manchester	8	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000028	5eed0002-5eed-4000-8000-000000000009	Building G	Manchester	8	Boiler replaced 2024; flat roof due for replacement in the next two years per the last inspection.	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000029	5eed0002-5eed-4000-8000-000000000009	Building H	Manchester	8	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000030	5eed0002-5eed-4000-8000-000000000009	148 Main Street	Manchester	8	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000031	5eed0002-5eed-4000-8000-000000000010	100 Park Avenue	Bloomfield	10	Boiler replaced 2024; flat roof due for replacement in the next two years per the last inspection.	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000032	5eed0002-5eed-4000-8000-000000000010	106 Park Avenue	Bloomfield	10	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000033	5eed0002-5eed-4000-8000-000000000010	112 Park Avenue	Bloomfield	10	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000034	5eed0002-5eed-4000-8000-000000000010	Building D	Bloomfield	10	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000035	5eed0002-5eed-4000-8000-000000000011	7 Maple Avenue	Hartford	3	Boiler replaced 2024; flat roof due for replacement in the next two years per the last inspection.	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000036	5eed0002-5eed-4000-8000-000000000012	507 Washington Boulevard	New Britain	28	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000037	5eed0002-5eed-4000-8000-000000000013	Building A	West Hartford	12	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000038	5eed0002-5eed-4000-8000-000000000013	Building B	West Hartford	12	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000039	5eed0002-5eed-4000-8000-000000000013	Building C	West Hartford	12	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000040	5eed0002-5eed-4000-8000-000000000013	Building D	West Hartford	12	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000041	5eed0002-5eed-4000-8000-000000000013	124 Farmington Street	West Hartford	12	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000042	5eed0002-5eed-4000-8000-000000000013	Building F	West Hartford	12	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000043	5eed0002-5eed-4000-8000-000000000013	136 Farmington Street	West Hartford	12	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000044	5eed0002-5eed-4000-8000-000000000014	581 Albany Avenue	Wethersfield	20	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000045	5eed0002-5eed-4000-8000-000000000015	231 Zion Street	East Hartford	9	Boiler replaced 2024; flat roof due for replacement in the next two years per the last inspection.	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000046	5eed0002-5eed-4000-8000-000000000016	655 Franklin Boulevard	Bristol	16	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000047	5eed0002-5eed-4000-8000-000000000017	Building A	Meriden	18	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000048	5eed0002-5eed-4000-8000-000000000017	106 Main Street	Meriden	18	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000049	5eed0002-5eed-4000-8000-000000000018	100 Park Avenue	Middletown	7	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000050	5eed0002-5eed-4000-8000-000000000018	Building B	Middletown	7	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000051	5eed0002-5eed-4000-8000-000000000018	Building C	Middletown	8	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000052	5eed0002-5eed-4000-8000-000000000019	766 Broad Road	Manchester	30	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000053	5eed0002-5eed-4000-8000-000000000020	1450 Albany Avenue	Bloomfield	14	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000054	5eed0002-5eed-4000-8000-000000000021	100 Farmington Street	Hartford	11	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000055	5eed0002-5eed-4000-8000-000000000021	106 Farmington Street	Hartford	11	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000056	5eed0002-5eed-4000-8000-000000000021	Building C	Hartford	11	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000057	5eed0002-5eed-4000-8000-000000000021	118 Farmington Street	Hartford	11	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000058	5eed0002-5eed-4000-8000-000000000022	877 Albany Avenue	New Britain	52	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000059	5eed0002-5eed-4000-8000-000000000023	Building A	West Hartford	11	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000060	5eed0002-5eed-4000-8000-000000000023	106 Wethersfield Road	West Hartford	11	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000061	5eed0002-5eed-4000-8000-000000000023	112 Wethersfield Road	West Hartford	11	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000062	5eed0002-5eed-4000-8000-000000000023	Building D	West Hartford	11	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000063	5eed0002-5eed-4000-8000-000000000023	124 Wethersfield Road	West Hartford	11	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000064	5eed0002-5eed-4000-8000-000000000023	Building F	West Hartford	11	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000065	5eed0002-5eed-4000-8000-000000000024	Building A	Wethersfield	19	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000066	5eed0002-5eed-4000-8000-000000000024	Building B	Wethersfield	19	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000067	5eed0002-5eed-4000-8000-000000000025	100 Main Street	East Hartford	13	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000068	5eed0002-5eed-4000-8000-000000000025	106 Main Street	East Hartford	13	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000069	5eed0002-5eed-4000-8000-000000000026	88 Arch Street	Bristol	8	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000070	5eed0002-5eed-4000-8000-000000000027	100 Broad Road	Meriden	15	Boiler replaced 2024; flat roof due for replacement in the next two years per the last inspection.	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000071	5eed0002-5eed-4000-8000-000000000027	Building B	Meriden	15	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000072	5eed0002-5eed-4000-8000-000000000027	112 Broad Road	Meriden	16	Boiler replaced 2024; flat roof due for replacement in the next two years per the last inspection.	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000073	5eed0002-5eed-4000-8000-000000000028	100 Washington Boulevard	Middletown	18	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000074	5eed0002-5eed-4000-8000-000000000028	106 Washington Boulevard	Middletown	18	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000075	5eed0002-5eed-4000-8000-000000000028	112 Washington Boulevard	Middletown	18	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000076	5eed0002-5eed-4000-8000-000000000029	1136 Farmington Street	Manchester	18	Boiler replaced 2024; flat roof due for replacement in the next two years per the last inspection.	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000077	5eed0002-5eed-4000-8000-000000000030	501-509 Prospect Avenue	Bloomfield	15	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000078	5eed0002-5eed-4000-8000-000000000031	1210 Wethersfield Road	Hartford	12	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000079	5eed0002-5eed-4000-8000-000000000032	100 Franklin Boulevard	New Britain	30	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000080	5eed0002-5eed-4000-8000-000000000032	106 Franklin Boulevard	New Britain	30	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000081	5eed0002-5eed-4000-8000-000000000032	112 Franklin Boulevard	New Britain	30	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000082	5eed0002-5eed-4000-8000-000000000032	Building D	New Britain	30	Boiler replaced 2024; flat roof due for replacement in the next two years per the last inspection.	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000083	5eed0002-5eed-4000-8000-000000000033	100 Main Street	West Hartford	32	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000084	5eed0002-5eed-4000-8000-000000000033	Building B	West Hartford	32	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000085	5eed0002-5eed-4000-8000-000000000034	1321 Park Avenue	Wethersfield	4	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000086	5eed0002-5eed-4000-8000-000000000035	1358 Broad Road	East Hartford	10	Boiler replaced 2024; flat roof due for replacement in the next two years per the last inspection.	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000087	5eed0002-5eed-4000-8000-000000000036	1395 Washington Boulevard	Bristol	21	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000088	5eed0002-5eed-4000-8000-000000000037	1432 Farmington Street	Meriden	33	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000089	5eed0002-5eed-4000-8000-000000000038	1469 Albany Avenue	Middletown	11	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000090	5eed0002-5eed-4000-8000-000000000039	Building A	Manchester	2	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000091	5eed0002-5eed-4000-8000-000000000039	106 Wethersfield Road	Manchester	2	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000092	5eed0002-5eed-4000-8000-000000000039	112 Wethersfield Road	Manchester	2	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000093	5eed0002-5eed-4000-8000-000000000039	118 Wethersfield Road	Manchester	2	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000094	5eed0002-5eed-4000-8000-000000000040	17 Pine Street	Bloomfield	3	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000095	5eed0002-5eed-4000-8000-000000000041	1580 Main Street	Hartford	27	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000096	5eed0002-5eed-4000-8000-000000000042	100 Park Avenue	New Britain	2	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000097	5eed0002-5eed-4000-8000-000000000042	Building B	New Britain	2	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000098	5eed0002-5eed-4000-8000-000000000042	112 Park Avenue	New Britain	2	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000099	5eed0002-5eed-4000-8000-000000000042	118 Park Avenue	New Britain	2	Boiler replaced 2024; flat roof due for replacement in the next two years per the last inspection.	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000100	5eed0002-5eed-4000-8000-000000000042	124 Park Avenue	New Britain	2	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000101	5eed0002-5eed-4000-8000-000000000042	130 Park Avenue	New Britain	2	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000102	5eed0002-5eed-4000-8000-000000000042	136 Park Avenue	New Britain	2	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000103	5eed0003-5eed-4000-8000-000000000001	Building C (senior wing)	New Britain	6	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000104	5eed0003-5eed-4000-8000-000000000003	Phase II	West Hartford	8	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000105	5eed0003-5eed-4000-8000-000000000005	Building D	New Britain	10	\N	t	2026-11-18 16:37:54.381253+00	\N
5eed0004-5eed-4000-8000-000000000106	5eed0003-5eed-4000-8000-000000000007	211 Homestead	New Britain	12	\N	t	2026-11-18 16:37:54.381253+00	\N
\.

COPY public.carriers (id, name, active, aliases) FROM stdin;
33333333-0000-4000-8000-000000000001	Test Mutual Insurance Co	t	{}
33333333-0000-4000-8000-000000000002	Sample Specialty Insurance Co	t	{}
33333333-0000-4000-8000-000000000003	Placeholder Casualty Co	t	{}
5eed0005-5eed-4000-8000-000000000001	Hartford Steam Boiler Inspection & Insurance Co	t	{"Hartford Steam Boiler Inspection &",HARTFORD}
5eed0005-5eed-4000-8000-000000000002	Travelers Property Casualty Co of America	t	{}
5eed0005-5eed-4000-8000-000000000003	Invented person 10 Insurance Co	t	{}
5eed0005-5eed-4000-8000-000000000004	Nutmeg State Casualty	t	{}
5eed0005-5eed-4000-8000-000000000005	Invented person 11 Insurance Co	t	{}
5eed0005-5eed-4000-8000-000000000006	Charter Oak Fire Insurance Co	t	{"Charter Oak Fire",CHARTER}
5eed0005-5eed-4000-8000-000000000007	Liberty Harbor Insurance Co	t	{}
5eed0005-5eed-4000-8000-000000000008	Invented person 12	t	{}
5eed0005-5eed-4000-8000-000000000009	Scottsdale Excess & Surplus Lines Insurance Company	t	{}
5eed0005-5eed-4000-8000-000000000010	Invented person 13 Mutual	t	{}
5eed0005-5eed-4000-8000-000000000011	Penn-America Insurance Co	t	{Penn-America,PENN-AMERICA}
5eed0005-5eed-4000-8000-000000000012	Invented person 15	t	{}
5eed0005-5eed-4000-8000-000000000013	Lexington Insurance Co	t	{}
5eed0005-5eed-4000-8000-000000000014	Crum & Invented person 16 Insurance Co	t	{}
5eed0005-5eed-4000-8000-000000000015	National Flood Insurance Program (FEMA)	t	{}
5eed0005-5eed-4000-8000-000000000016	Wright National Flood Insurance Co	t	{"Wright National Flood",WRIGHT}
5eed0005-5eed-4000-8000-000000000017	Invented person 17 Insurance Co	t	{}
5eed0005-5eed-4000-8000-000000000018	Mt. Hawley Insurance Co	t	{}
5eed0005-5eed-4000-8000-000000000019	Colony Insurance Co	t	{}
5eed0005-5eed-4000-8000-000000000020	Evanston Insurance Co	t	{}
5eed0005-5eed-4000-8000-000000000021	AmTrust North America	t	{"AmTrust North America",AMTRUST}
5eed0005-5eed-4000-8000-000000000022	Guard Insurance Group	t	{}
5eed0005-5eed-4000-8000-000000000023	Invented person 18 Co	t	{}
5eed0005-5eed-4000-8000-000000000024	CNA Surety	t	{}
5eed0005-5eed-4000-8000-000000000025	Invented person 19 Insurance Co	t	{}
5eed0005-5eed-4000-8000-000000000026	Markel American Insurance Co	t	{"Markel American",MARKEL}
5eed0005-5eed-4000-8000-000000000027	Great American E&S	t	{}
5eed0005-5eed-4000-8000-000000000028	Invented person 20	t	{}
5eed0005-5eed-4000-8000-000000000029	Invented person 21 Homestate	t	{}
5eed0005-5eed-4000-8000-000000000030	Selective Way Insurance Co	t	{}
5eed0005-5eed-4000-8000-000000000031	Utica National Insurance Group	t	{"Utica National Insurance Group",UTICA}
5eed0005-5eed-4000-8000-000000000032	Main Street America	t	{}
5eed0005-5eed-4000-8000-000000000033	Andover Companies	t	{}
5eed0005-5eed-4000-8000-000000000034	Invented person 23 Assurance	f	{}
5eed0005-5eed-4000-8000-000000000035	QBE Specialty	f	{}
5eed0005-5eed-4000-8000-000000000036	Hanover Insurance Co	f	{Hanover,HANOVER}
\.

COPY public.collections_cycles (id, month, pulled_at, pulled_by, tenant_count, note, kind) FROM stdin;
5eed002b-5eed-4000-8000-000000000001	2026-11-01	2026-11-17 12:05:00+00	\N	38	Section 8 tenants: each goes to the attorney as an intake.	section8
5eed002b-5eed-4000-8000-000000000002	2026-10-01	2026-10-15 11:05:00+00	\N	92	\N	regular
5eed002b-5eed-4000-8000-000000000003	2026-10-01	2026-10-16 11:05:00+00	\N	31	Section 8 tenants: each goes to the attorney as an intake.	section8
88888888-0000-4000-8000-000000000001	2026-11-01	\N	\N	6	Test cycle.	regular
\.

COPY public.collections_settings (id, review_day, min_balance, excluded_codes, location_ids, quit_days, quit_from, validity_days, reinstatement_wait_days, prequit_days, lead_email, supervisor_email, attorney_email, marshal_email, automation_on, ai_on, updated_at, ntq_template_name, reinstatement_template_name, ntq_fee, letter_merge_path, online_refs, alloc_lookback_days, calls_per_run, alloc_auto_fix, letter_profiles, right_to_counsel_path, excluded_properties, paid_threshold, rm_tenant_url, test_tenant, review_friday_to_monday, email_cc, performance_excluded_properties) FROM stdin;
t	15	100	{SEC8,S8ABT}	{1}	32	issued	75	14	3	collections-lead@test.novaportal.invalid	collections-supervisor@test.novaportal.invalid	attorney@test.novaportal.invalid	marshal@test.novaportal.invalid	f	f	2026-12-15 17:31:38.631+00	NTQ Letter (Nonpayment of Rent)	Recission Notice	100	\N	{ePay,"Web Pay","Auto Pay",CashPay,FLEX}	7	60	f	{"default": {"signer": "Test Signer | Compliance Coordinator", "by_city": {}, "marshal": "Test Marshal, State Marshal", "dated_at": "Hartford", "marshal_emails": {}}}	\N	{}	1000	\N	\N	t	{}	{}
\.

COPY public.compliance_mr_crews (id, name, active, sort) FROM stdin;
9119ff21-9102-44a3-bf38-c246935bdae1	Someone6	t	3
9a1e7269-e29a-4057-9989-60858921e60f	Luis	t	2
bc17102e-96af-48fc-8b93-72766b8859bb	Someone7	t	1
cb3b912d-1f9e-4245-b409-e60e03f0465b	Someone8/JP	t	4
ec4dc0fd-f74a-4844-a4b1-14ece666f1b3	Jon	t	5
\.

COPY public.compliance_mr_state (id, read_at, read_ok, error, cards, items, categories, started_on, sheet_imported_at, sheet_result, people, checked_at, item_shape, rm_read_at, rm_error) FROM stdin;
t	2026-11-30 18:46:51.013+00	t	\N	1062	3158	[{"id": 9701, "name": "Paint"}, {"id": 9702, "name": "Cleaning"}, {"id": 9703, "name": "Flooring"}, {"id": 9704, "name": "Appliances"}, {"id": 9705, "name": "Plumbing"}, {"id": 9706, "name": "Electrical"}, {"id": 9707, "name": "Carpentry"}, {"id": 9708, "name": "Locks and keys"}, {"id": 9709, "name": "Pest control"}, {"id": 9710, "name": "Final walk"}]	2026-09-19	2026-10-29 19:00:00+00	{"seed": "make-ready", "imported": 117}	[{"id": 9500, "kind": "tech", "name": "Ramon Someone9", "role": "Technician"}, {"id": 9501, "kind": "tech", "name": "Invented person 26 Quinones", "role": "Technician"}, {"id": 9502, "kind": "tech", "name": "Invented person 28", "role": "Technician"}, {"id": 9503, "kind": "tech", "name": "Invented person 29", "role": "Technician"}, {"id": 9504, "kind": "tech", "name": "Invented person 30", "role": "Technician"}, {"id": 9505, "kind": "tech", "name": "Invented person 31", "role": "Technician"}, {"id": 9506, "kind": "tech", "name": "Invented person 32", "role": "Technician"}, {"id": 9507, "kind": "tech", "name": "Anthony DiMaggio", "role": "Technician"}, {"id": 9508, "kind": "tech", "name": "Invented person 33", "role": "Technician"}, {"id": 9509, "kind": "tech", "name": "Invented person 34", "role": "Technician"}, {"id": 9510, "kind": "tech", "name": "Invented person 35", "role": "Technician"}, {"id": 9511, "kind": "tech", "name": "Invented person 36", "role": "Technician"}, {"id": 9512, "kind": "tech", "name": "Invented person 37", "role": "Technician"}, {"id": 9513, "kind": "tech", "name": "Mohammed Al-Rashid", "role": "Technician"}, {"id": 9514, "kind": "tech", "name": "Invented person 38", "role": "Technician"}, {"id": 9515, "kind": "tech", "name": "Invented person 39", "role": "Technician"}, {"id": 9516, "kind": "tech", "name": "Invented person 40 Montenegro", "role": "Technician"}, {"id": 9517, "kind": "tech", "name": "Invented person 42", "role": "Technician"}, {"id": 9518, "kind": "tech", "name": "Invented person 43", "role": "Technician"}, {"id": 9519, "kind": "tech", "name": "Invented person 44", "role": "Technician"}, {"id": 9520, "kind": "tech", "name": "Invented person 45", "role": "Technician"}, {"id": 9521, "kind": "tech", "name": "Invented person 46", "role": "Technician"}, {"id": 9522, "kind": "tech", "name": "Invented person 47", "role": "Technician"}, {"id": 9590, "kind": "vendor", "name": "Invented person 48", "role": "Painting contractor"}, {"id": 9591, "kind": "vendor", "name": "Invented person 49", "role": "Painting contractor"}]	\N	\N	\N	\N
\.

COPY public.compliance_settings (id, open_limit, stale_days, min_to_rank, exclude_techs, since, updated_by, updated_at, inspect_days, move_out_templates, aw_templates, excluded_properties) FROM stdin;
t	10	7	3	{}	2026-01-01	06b66987-a0f0-4531-ae8b-5c8d7658ff67	2026-12-15 21:15:02.72+00	3	{}	[]	{}
\.

COPY public.compliance_vio_settings (id, email_on, email_to, email_cc, email_last_on, due_soon_days, city_default_days, s8_default_days, order_priority_id, updated_at, updated_by, appeal_days, call_again_days, telebroad_call_link, telebroad_number_link) FROM stdin;
1	f	{}	{}	\N	7	21	30	\N	2026-12-09 21:21:52.055751+00	\N	10	7	\N	\N
\.

COPY public.entities (id, name, active, created_at) FROM stdin;
11111111-0000-4000-8000-000000000001	Maple Test Holdings LLC	t	2026-11-15 16:20:57.723065+00
11111111-0000-4000-8000-000000000002	Birch Test Realty LLC	t	2026-11-15 16:20:57.723065+00
11111111-0000-4000-8000-000000000003	Cedar Test Partners LLC	t	2026-11-15 16:20:57.723065+00
5eed0001-5eed-4000-8000-000000000001	Oak Invented person 50 LLC	t	2026-11-18 16:37:50.861479+00
5eed0001-5eed-4000-8000-000000000002	Chestnut Street Partners LLC	t	2026-11-18 16:37:50.861479+00
5eed0001-5eed-4000-8000-000000000003	West Main Realty Associates LLC	t	2026-11-18 16:37:50.861479+00
5eed0001-5eed-4000-8000-000000000004	Alden Court Properties LLC	t	2026-11-18 16:37:50.861479+00
5eed0001-5eed-4000-8000-000000000005	Silas Invented person 51 Limited Partnership	t	2026-11-18 16:37:50.861479+00
5eed0001-5eed-4000-8000-000000000006	Acton Place LLC	t	2026-11-18 16:37:50.861479+00
5eed0001-5eed-4000-8000-000000000007	Lisbon Terrace Associates	t	2026-11-18 16:37:50.861479+00
5eed0001-5eed-4000-8000-000000000008	Invented person 52 Owner LLC	t	2026-11-18 16:37:50.861479+00
5eed0001-5eed-4000-8000-000000000009	Invented person 53 LLC	t	2026-11-18 16:37:50.861479+00
5eed0001-5eed-4000-8000-000000000010	Maple Seven LLC	f	2026-11-18 16:37:50.861479+00
5eed0001-5eed-4000-8000-000000000011	Invented person 54 Owner LLC	t	2026-11-18 16:37:50.861479+00
5eed0001-5eed-4000-8000-000000000012	Colt Park Village Housing Limited Partnership II	t	2026-11-18 16:37:50.861479+00
5eed0001-5eed-4000-8000-000000000013	Broad Street Apartments LLC	t	2026-11-18 16:37:50.861479+00
5eed0001-5eed-4000-8000-000000000014	Zion Street Holdings LLC	t	2026-11-18 16:37:50.861479+00
5eed0001-5eed-4000-8000-000000000015	Capitol Flats LLC	t	2026-11-18 16:37:50.861479+00
5eed0001-5eed-4000-8000-000000000016	Invented person 55 Residential Partners LLC	t	2026-11-18 16:37:50.861479+00
5eed0001-5eed-4000-8000-000000000017	Woodland Townhomes LLC	t	2026-11-18 16:37:50.861479+00
5eed0001-5eed-4000-8000-000000000018	Sigourney Square LLC	t	2026-11-18 16:37:50.861479+00
5eed0001-5eed-4000-8000-000000000019	Albany Avenue 1450 LLC	t	2026-11-18 16:37:50.861479+00
5eed0001-5eed-4000-8000-000000000020	Invented person 56 Associates LLC	t	2026-11-18 16:37:50.861479+00
5eed0001-5eed-4000-8000-000000000021	Invented person 58 Lofts Owner LLC	t	2026-11-18 16:37:50.861479+00
5eed0001-5eed-4000-8000-000000000022	Meriden Heights Preservation LLC	t	2026-11-18 16:37:50.861479+00
5eed0001-5eed-4000-8000-000000000023	Invented person 60 LLC	t	2026-11-18 16:37:50.861479+00
5eed0001-5eed-4000-8000-000000000024	Manchester Green Owner LLC	t	2026-11-18 16:37:50.861479+00
5eed0001-5eed-4000-8000-000000000025	Nova Realty Management LLC	t	2026-11-18 16:37:50.861479+00
5eed0001-5eed-4000-8000-000000000026	Long View Invented person 61 Owner LLC	t	2026-11-18 16:37:50.861479+00
\.

COPY public.finance_companies (id, name, active) FROM stdin;
3fa3b80f-dcb5-46a0-8bdb-bf163901c006	Test Premium Finance Co	t
5eed0008-5eed-4000-8000-000000000001	Imperial Premium Finance	t
5eed0008-5eed-4000-8000-000000000002	First Insurance Funding Corp of Connecticut and New England	t
\.

COPY public.gl_accounts (id, number, name, postable, parent, active, created_at) FROM stdin;
066006df-1f09-4f79-9f6f-71b541a4aca0	5350	Insurance Expense (non-Posting)	f	\N	t	2026-11-15 16:20:57.723065+00
117be9b3-c518-48a9-a944-89e708f208bd	5356	Errors & Omissions Insurance	t	5350	t	2026-11-15 16:20:57.723065+00
13f174d2-6faf-40c9-919f-ed4c0bd30710	5360	Car Insurance	t	5350	t	2026-11-15 16:20:57.723065+00
21f3c177-2625-499c-b6aa-38cfd1ebef19	5361	Equipment Breakdown Insurance	t	5350	t	2026-11-15 16:20:57.723065+00
2c033c4a-0fe6-4dc8-af76-218aeb7b7069	5354	Umbrella Insurance	t	5350	t	2026-11-15 16:20:57.723065+00
40045f23-b1c4-4481-93aa-bb80f5282525	6003	Loan Interest Expense	t	6000	t	2026-11-15 16:20:57.723065+00
5ab4b017-9713-4e9b-94a8-61e58bc2bc37	5358	EPLI Insurance	t	5350	t	2026-11-15 16:20:57.723065+00
5bfa356f-6040-4a1a-8205-e58939870e63	5352	Property Insurance	t	5350	t	2026-11-15 16:20:57.723065+00
9212fd0b-7c17-46ef-9ac5-007bebf33812	5353	Liability Insurance	t	5350	t	2026-11-15 16:20:57.723065+00
a87b2160-9566-4f7f-9736-a6f690755fa7	5359	Renters Insurance Expense	t	5350	t	2026-11-15 16:20:57.723065+00
b938569b-7548-4156-b050-dd400d921d62	6000	Non Operating Property Expenses	f	\N	t	2026-11-15 16:20:57.723065+00
bc5fbac2-684f-46c3-88a7-159d6fe2c53b	5362	DBL & PFL Insurance	t	5350	t	2026-11-15 16:20:57.723065+00
bfb655f7-c63f-48dd-bbfc-2170d419f8fa	5351	Business Owner's Insurance	t	5350	t	2026-11-15 16:20:57.723065+00
c0e5b1f9-19d2-4cf0-be37-c0868a5d8780	5355	Workers Comp Insurance	t	5350	t	2026-11-15 16:20:57.723065+00
d4b2694e-1c42-4eba-8c51-0a3eb1b73d03	5357	Fire Insurance	t	5350	t	2026-11-15 16:20:57.723065+00
f57a2466-1290-466f-87ef-b1da3f5e7fc7	5010	Bank Charges	t	\N	t	2026-11-15 16:20:57.723065+00
\.

COPY public.inventory_items (id, category, tracked, name, name_es, unit_word, appliance_kind, size, rm_item_id, price_rule, price_bp, price_cents, photo_required, reorder_point, active, sort, created_at, rm_item_name) FROM stdin;
02ac3910-b67e-44ec-8231-4d0308fc00a0	appliances	t	Range 20" electric	Estufa eléctrica 20"	piece	range_electric	20	\N	add	\N	2500	t	\N	t	40	2026-12-09 20:58:59.376822+00	\N
10981502-c754-4816-8c72-96aa49f36213	appliances	t	Range 20" gas	Estufa de gas 20"	piece	range_gas	20	\N	add	\N	2500	t	\N	t	43	2026-12-09 20:58:59.376822+00	\N
1215ff71-23b9-474d-82a6-34502c4c0d20	appliances	t	Fridge 18 CF	Refrigerador 18 pies	piece	fridge	18	\N	add	\N	2500	t	\N	t	53	2026-12-09 20:58:59.376822+00	\N
14d9911d-d1f4-4199-8897-0844c952e423	flooring	f	Flooring	Piso	case	\N	\N	\N	percent	1000	\N	t	\N	t	10	2026-12-09 20:58:59.376822+00	\N
190bb16f-09c9-41da-9067-667900db986e	smoke_detectors	f	Smoke detector	Detector de humo	piece	\N	\N	\N	none	\N	\N	t	\N	t	30	2026-12-09 20:58:59.376822+00	\N
29e2f69e-d718-43d8-81ed-10f72aaece18	door_locks	f	Door lock	Cerradura	piece	\N	\N	\N	flat	\N	4500	t	\N	t	20	2026-12-09 20:58:59.376822+00	\N
5a2f3d22-2dfb-4639-98fc-92ba90e678bb	appliances	t	Range 30" gas	Estufa de gas 30"	piece	range_gas	30	\N	add	\N	2500	t	\N	t	45	2026-12-09 20:58:59.376822+00	\N
731a71c5-7eb2-49f6-bd19-c9083bc27097	appliances	t	Fridge 9.8 CF	Refrigerador 9.8 pies	piece	fridge	9.8	\N	add	\N	2500	t	\N	t	50	2026-12-09 20:58:59.376822+00	\N
745d3f9d-32fa-4f5e-88e0-401f2ecf405a	appliances	t	Range 30" electric	Estufa eléctrica 30"	piece	range_electric	30	\N	add	\N	2500	t	\N	t	42	2026-12-09 20:58:59.376822+00	\N
bc302d88-0b63-4ecb-83d5-a24f1a09b3de	appliances	t	Range 24" electric	Estufa eléctrica 24"	piece	range_electric	24	\N	add	\N	2500	t	\N	t	41	2026-12-09 20:58:59.376822+00	\N
e3c22f5c-843a-41ee-9613-825cfe786e1b	appliances	t	Fridge 14 CF	Refrigerador 14 pies	piece	fridge	14	\N	add	\N	2500	t	\N	t	51	2026-12-09 20:58:59.376822+00	\N
e6901bbb-143d-45d5-b3db-13d8b0be7279	appliances	t	Range 24" gas	Estufa de gas 24"	piece	range_gas	24	\N	add	\N	2500	t	\N	t	44	2026-12-09 20:58:59.376822+00	\N
ea2874d3-032c-4bbc-844d-8fe74875f0a5	appliances	t	Fridge 16.6 CF	Refrigerador 16.6 pies	piece	fridge	16.6	\N	add	\N	2500	t	\N	t	52	2026-12-09 20:58:59.376822+00	\N
\.

COPY public.inventory_settings (id, cap_cents, auto_post, stale_days, billing_location, updated_at, updated_by) FROM stdin;
1	500000	f	14	900	2026-12-09 20:56:46.157798+00	\N
\.

COPY public.leasing_settings (id, mailbox, import_label, first_contact_minutes, follow_up_days, lost_reasons, updated_at, updated_by, parking_types, calendar, showing_minutes, phone_read_until, telebroad_link, voicemail_mailbox, email_read_until, telebroad_text_link, text_line, hidden_property_ids, not_renter_senders, autoreply_draft, autoreply_send, autoreply_since, autoreply_sources, signature_closing, signature_company, signature_phone, signature_website, signature_email, signature_address, signature_fax, inbox_alert_day, rm_prospect_url) FROM stdin;
1	leasing@example.com	Portal/Imported	60	2	{"No answer after several tries","Rented elsewhere","Price too high","Unit not suitable","Not interested any more","Doesn’t qualify",Duplicate}	2026-12-15 17:22:56.906+00	06b66987-a0f0-4531-ae8b-5c8d7658ff67	{"Off-street lot",Driveway,Garage,Carport,"Street parking only"}	\N	30	\N	\N	\N	\N	\N	\N	{}	{agents.example.net}	t	f	2026-12-26 21:58:23.897+00	{zillow,website,email}	Best regards,	Nova Realty Management LLC	(860) 555-0142	novarealty.example.com	\N	100 Example Street Hartford CT 06100	(860) 555-0143	\N	\N
\.

COPY public.leasing_unit_types (id, rm_location_id, rm_unit_type_id, name, comment, rm_bedrooms, rm_bathrooms, read_kind, read_bedrooms, read_bathrooms, read_den, team_kind, team_bedrooms, team_bathrooms, team_den, team_units_own, set_by, set_at, seen_at) FROM stdin;
5eed0e1b-5eed-4000-8000-000000000001	900	900	1/1	1 Bedroom 1 Bath	1	1	residential	1	1	f	\N	\N	\N	\N	f	\N	\N	2026-12-29 21:58:33.251+00
5eed0e1b-5eed-4000-8000-000000000002	900	901	1Bed/ 1 bath	\N	0	0	residential	1	1	f	\N	\N	\N	\N	f	\N	\N	2026-12-29 21:58:33.251+00
5eed0e1b-5eed-4000-8000-000000000003	900	902	2/1	2 Bedrooms 1 Bathroom Heat and hot water included	2	1	residential	2	1	f	\N	\N	\N	\N	f	\N	\N	2026-12-29 21:58:33.251+00
5eed0e1b-5eed-4000-8000-000000000004	900	903	2Bd/1BR	\N	0	0	residential	2	1	f	\N	\N	\N	\N	f	\N	\N	2026-12-29 21:58:33.251+00
5eed0e1b-5eed-4000-8000-000000000005	900	904	2/1.5	\N	2	1.5	residential	2	1.5	f	\N	\N	\N	\N	f	\N	\N	2026-12-29 21:58:33.251+00
5eed0e1b-5eed-4000-8000-000000000006	900	905	3/1.5	3 Bedrooms 1 and a half Bath	3	0	residential	3	1.5	f	\N	\N	\N	\N	f	\N	\N	2026-12-29 21:58:33.251+00
5eed0e1b-5eed-4000-8000-000000000007	900	906	1br w den	1 bedroom 1 bathroom with den	0	0	residential	1	1	t	\N	\N	\N	\N	f	\N	\N	2026-12-29 21:58:33.251+00
5eed0e1b-5eed-4000-8000-000000000008	900	907	Studio	Studio	0	0	residential	0	1	f	residential	0	1	f	f	\N	2026-12-23 21:58:33.251+00	2026-12-29 21:58:33.251+00
5eed0e1b-5eed-4000-8000-000000000009	900	908	1/1 CF	1 Bedroom 1 Bathroom Cold Flat	1	1	residential	1	1	f	\N	\N	\N	\N	f	\N	\N	2026-12-29 21:58:33.251+00
5eed0e1b-5eed-4000-8000-000000000010	900	909	Store	Store	0	0	commercial	\N	\N	f	\N	\N	\N	\N	f	\N	\N	2026-12-29 21:58:33.251+00
5eed0e1b-5eed-4000-8000-000000000011	900	910	Garage	\N	0	0	parking	\N	\N	f	\N	\N	\N	\N	f	\N	\N	2026-12-29 21:58:33.251+00
\.

COPY public.modules (key, label, blurb, icon, home_path, sort_order, default_grant, active, created_at) FROM stdin;
collections	Collections	The 15th review, Notices to Quit, and cases with the attorney.	⚖	/collections	30	f	t	2026-11-15 16:20:57.723065+00
compliance	Compliance	Move-out inspections and deposit deadlines, and technician work orders.	✓	/compliance	40	f	t	2026-11-15 16:20:57.723065+00
insurance	Insurance	Policies, renewals, accruals and the cash forecast.	▣	/	10	t	t	2026-11-15 16:20:57.723065+00
inventory	Inventory	Flooring, appliances, smoke detectors and door locks, from the vendor’s bill to the owner’s.	▤	/inventory	60	f	t	2026-12-09 20:56:46.157798+00
leasing	Leasing	Zillow inquiries and walk-ins as leads, worked from the first answer to the move-in.	⌂	/leasing	50	f	t	2026-12-04 16:33:58.880305+00
payroll	Payroll	Contractor and payroll runs, the time-card review, commission, and posting to Rent Manager.	▦	/payroll	20	f	t	2026-11-15 16:20:57.723065+00
\.

COPY public.payroll_bill_groups (key, run_type, label, location_key, account_name, has_unit, kind, sort_order, active) FROM stdin;
commission_nova	commission	Commission — Nova	Nova	Nova Realty Management	t	commission	40	t
contractor_nova	regular	Contractors — Nova	Nova	Nova Realty Management	t	contractor	10	t
paint_nova	regular	Nova South Paint Bill	Nova	Nova Realty Management	t	paint	85	t
payroll_ns	regular	Payroll — Nova South	Nova	Nova Realty Management	f	payroll	20	t
tubs_nova	regular	Tubs — Nova	Nova	Nova Realty Management	t	tubs	30	t
\.

COPY public.payroll_commission_types (code, label, charge_mode, fixed_amount, percent_of_rent, percent_floor, needs_rent, verify_paid_over, bills, sort_order) FROM stdin;
INS	Inspection	none	\N	\N	\N	f	25.00	f	40
MI	Move In	percent	\N	0.4500	\N	t	125.00	t	20
R	Renewal	fixed	50.00	\N	\N	f	40.00	t	10
T	Transfer	percent_above	\N	0.4500	50.00	t	50.00	t	30
\.

COPY public.payroll_data_stamp (id, n, at, n_ex) FROM stdin;
1	1244	2026-12-22 20:08:47.126492+00	830
\.

COPY public.payroll_departments (code, description, wc_type, bill_group, is_sbm_trade, active, sort_order) FROM stdin;
NE	NOVA EAST HARTFORD & WETHERSFIELD	Maintenance or other	\N	f	t	104
NM	NOVA MGMT	Maintenance or other	\N	f	t	30
NS	NOVA SOUTH	Maintenance or other	payroll_ns	f	t	40
NW	NOVA WEST	Maintenance or other	\N	f	t	103
SPJ2	Vasquez-Delacroix M	Maintenance or other	\N	t	t	101
SPM1	Okonkwo-Fairweather T	Maintenance or other	\N	t	t	100
SPS1	Harrington B	Maintenance or other	\N	t	t	102
TT1	Test Trade One	Maintenance or other	payroll_ns	t	t	60
\.

COPY public.payroll_gl_accounts (code, label, used_for, sort_order, role, active, id) FROM stdin;
5003	Commission	Every commission bill line	10	commission	t	79c5b688-84fb-40b6-98eb-769f62dacd39
5051	Payroll wages	Department gross, property manager wage, head maintenance	20	payroll_wages	t	13ecbea8-d0bc-4be4-8517-d5be9ecf7023
5052	Payroll taxes	Employer taxes	30	payroll_taxes	t	b41bd585-b1cf-4a33-a44f-85ecd0ab7097
5151	Contractor labour, no unit	Contractor bill line with no unit	40	contractor_no_unit	t	e82b330e-21fe-4a47-b00e-a891fd90436c
5203	Paint (make ready)	Unit paint bill lines	81	paint	t	79976ac3-7632-43fa-a0ff-f36575dbf1f7
5355	Workers compensation	Payroll and security workers comp	50	workers_comp	t	ea71fe38-8e13-453c-bcbe-cf20f2c0734e
6006	Security wages	SBM security block	60	security_wages	t	24d7b7e7-c74d-4dca-be82-32dc3ecdf25c
6052	Bathroom expenses (unit turn)	Tub bill lines	80	tubs	t	01c60147-390f-4e0f-b35d-c17ea23ed738
6057	Contractor labour, unit	Contractor bill line against a unit	70	contractor_unit	t	d0eaf1f1-7621-4b8f-9938-4b119ac80878
\.

COPY public.payroll_listing_locations (listing_label, payroll_location, commission_location, sort_order, active) FROM stdin;
Nova	Nova	Nova	10	t
\.

COPY public.payroll_locations (key, label, rm_account, note, sort_order, active, created_at) FROM stdin;
Nova	Nova	\N	Test location.	10	t	2026-11-15 16:20:57.723065+00
\.

COPY public.payroll_options (key, value, label, blurb) FROM stdin;
unit_count_exclude	^SP\\d+$	Codes that are not units	Codes matching this are on the listing but are not rentable units, so they are left out of the unit count a payroll bill allocates on — the superintendent apartments SP1 to SP31.
\.

COPY public.payroll_properties (short_name, units, maintenance_dept, janitor_dept, security_dept, add_maintenance_dept, property_id, note, active, sort_order, listing_location, portfolio, rm_property) FROM stdin;
ACTON	12	SPM1	\N	SPS1	\N	5eed0002-5eed-4000-8000-000000000007	seed:visual	t	206	Nova	Test Portfolio	ACTON
ALBNY	14	\N	\N	\N	\N	5eed0002-5eed-4000-8000-000000000020	seed:visual	t	219	Nova	Test Portfolio	ALBNY
ALDEN	32	\N	\N	\N	\N	5eed0002-5eed-4000-8000-000000000005	seed:visual	t	204	Nova	Test Portfolio	ALDEN
ASYLM	36	\N	\N	\N	\N	5eed0002-5eed-4000-8000-000000000017	seed:visual	t	216	Nova	Test Portfolio	ASYLM
BLMFLD	44	\N	\N	\N	\N	5eed0002-5eed-4000-8000-000000000021	seed:visual	t	220	Nova	Test Portfolio	BLMFLD
BLUHLS	33	SPM1	\N	SPS1	\N	5eed0002-5eed-4000-8000-000000000037	seed:visual	t	236	Nova	Test Portfolio	BLUHLS
BRDST	20	\N	\N	\N	\N	5eed0002-5eed-4000-8000-000000000014	seed:visual	t	213	Nova	Test Portfolio	BRDST
BRSTL	52	SPM1	SPJ2	SPS1	\N	5eed0002-5eed-4000-8000-000000000022	seed:visual	t	221	Nova	Test Portfolio	BRSTL
BURNSD	18	\N	\N	\N	\N	5eed0002-5eed-4000-8000-000000000029	seed:visual	t	228	Nova	Test Portfolio	BURNSD
CDRHL	27	\N	\N	\N	\N	5eed0002-5eed-4000-8000-000000000041	seed:visual	t	240	Nova	Test Portfolio	CDRHL
CHSTNT	24	\N	\N	\N	\N	5eed0002-5eed-4000-8000-000000000003	seed:visual	t	202	Nova	Test Portfolio	CHSTNT
CMMRCL	64	\N	\N	\N	\N	5eed0002-5eed-4000-8000-000000000033	seed:visual	t	232	Nova	Test Portfolio	CMMRCL
CPTL	16	SPM1	SPJ2	SPS1	\N	5eed0002-5eed-4000-8000-000000000016	seed:visual	t	215	Nova	Test Portfolio	CPTL
EHART	54	SPM1	SPJ2	SPS1	\N	5eed0002-5eed-4000-8000-000000000028	seed:visual	t	227	Nova	Test Portfolio	EHART
ELM42	6	SPM1	\N	SPS1	\N	5eed0002-5eed-4000-8000-000000000001	seed:visual	t	200	Nova	Test Portfolio	ELM42
FAIRVW	12	SPM1	\N	SPS1	\N	5eed0002-5eed-4000-8000-000000000031	seed:visual	t	230	Nova	Test Portfolio	FAIRVW
FRMGTN	28	\N	\N	\N	\N	5eed0002-5eed-4000-8000-000000000012	seed:visual	t	211	Nova	Test Portfolio	FRMGTN
GRNWD	10	\N	\N	\N	\N	5eed0002-5eed-4000-8000-000000000035	seed:visual	t	234	Nova	Test Portfolio	GRNWD
HLLSD	21	\N	\N	\N	\N	5eed0002-5eed-4000-8000-000000000036	seed:visual	t	235	Nova	Test Portfolio	HLLSD
HMSTD	14	\N	\N	\N	\N	5eed0002-5eed-4000-8000-000000000042	seed:visual	t	241	Nova	Test Portfolio	HMSTD
LISBON	18	\N	\N	\N	\N	5eed0002-5eed-4000-8000-000000000008	seed:visual	t	207	Nova	Test Portfolio	LISBON
LONGV	120	\N	\N	\N	\N	\N	seed:visual	t	231	Nova	Test Portfolio	LONGV
MAPLE7	3	\N	\N	\N	\N	\N	seed:visual	t	210	Nova	Test Portfolio	MAPLE7
MDLTN	38	\N	\N	\N	\N	5eed0002-5eed-4000-8000-000000000024	seed:visual	t	223	Nova	Test Portfolio	MDLTN
MNCHR	26	SPM1	\N	SPS1	\N	\N	seed:visual	t	224	Nova	Test Portfolio	MNCHR
MNTGM	11	\N	\N	\N	\N	5eed0002-5eed-4000-8000-000000000038	seed:visual	t	237	Nova	Test Portfolio	MNTGM
MRDN	66	\N	\N	\N	\N	5eed0002-5eed-4000-8000-000000000023	seed:visual	t	222	Nova	Test Portfolio	MRDN
NBRIT	8	\N	\N	\N	\N	5eed0002-5eed-4000-8000-000000000026	seed:visual	t	225	Nova	Test Portfolio	NBRIT
OAKRDG	96	\N	\N	\N	\N	5eed0002-5eed-4000-8000-000000000002	seed:visual	t	201	Nova	Test Portfolio	OAKRDG
PARKSD	84	SPM1	\N	SPS1	\N	5eed0002-5eed-4000-8000-000000000013	seed:visual	t	212	Nova	Test Portfolio	PARKSD
PINE	3	SPM1	SPJ2	SPS1	\N	5eed0002-5eed-4000-8000-000000000040	seed:visual	t	239	Nova	Test Portfolio	PINE
PROSPT	15	\N	\N	\N	\N	5eed0002-5eed-4000-8000-000000000030	seed:visual	t	229	Nova	Test Portfolio	PROSPT
RVRSD	8	\N	\N	\N	\N	\N	seed:visual	t	238	Nova	Test Portfolio	RVRSD
SDEANE	60	\N	\N	\N	\N	5eed0002-5eed-4000-8000-000000000006	seed:visual	t	205	Nova	Test Portfolio	SDEANE
SIGRNY	30	SPM1	\N	SPS1	\N	5eed0002-5eed-4000-8000-000000000019	seed:visual	t	218	Nova	Test Portfolio	SIGRNY
STANLY	46	\N	\N	\N	\N	5eed0002-5eed-4000-8000-000000000027	seed:visual	t	226	Nova	Test Portfolio	STANLY
TestProp10	12	NS	\N	\N	\N	\N	\N	t	10	Nova	Test Portfolio	TESTP10
TestProp22	24	NS	\N	\N	\N	\N	\N	t	20	Nova	Test Portfolio	TESTP22
WHTMR	40	SPM1	SPJ2	SPS1	\N	5eed0002-5eed-4000-8000-000000000010	seed:visual	t	209	Nova	Test Portfolio	WHTMR
WMAIN	48	SPM1	SPJ2	SPS1	\N	\N	seed:visual	t	203	Nova	Test Portfolio	WMAIN
WOODLD	22	\N	\N	\N	\N	\N	seed:visual	t	217	Nova	Test Portfolio	WOODLD
WSHTN	4	SPM1	SPJ2	SPS1	\N	5eed0002-5eed-4000-8000-000000000034	seed:visual	t	233	Nova	Test Portfolio	WSHTN
WTHRS	72	\N	\N	\N	\N	5eed0002-5eed-4000-8000-000000000009	seed:visual	t	208	Nova	Test Portfolio	WTHRS
ZION	9	\N	\N	\N	\N	5eed0002-5eed-4000-8000-000000000015	seed:visual	t	214	Nova	Test Portfolio	ZION
\.

COPY public.payroll_rate_kinds (key, label, blurb, unit, sort_order, active, created_at) FROM stdin;
employer_tax_pct	Employer tax	Payroll taxes Nova pays on top of the wage. Loaded onto every hour billed to an owner.	percent	10	t	2026-11-15 16:20:57.723065+00
head_maintenance_per_unit	Head maintenance	Charged on the payroll bill as a flat amount for every unit at a property. It is not in any Fingercheck export — it is added here.	money_per_unit	35	t	2026-11-15 16:20:57.723065+00
management_fee_pct	Our fee	Nova's margin on labour billed to an owner. Charged on the same base as employer tax.	percent	20	t	2026-11-15 16:20:57.723065+00
ot_multiplier	Overtime multiplier	What an overtime hour costs relative to a straight-time hour.	multiplier	40	t	2026-11-15 16:20:57.723065+00
ot_threshold_hours	Overtime threshold	Hours in a week past which the multiplier applies. Federal and Connecticut law is 40.	hours	50	t	2026-11-15 16:20:57.723065+00
paint_bill_upcharge	Unit paint — up-charge billed	Added to the painter's pay for what the owner is billed, per unit.	money_per_unit	230	t	2026-12-08 17:25:58.091251+00
paint_pay_1br	Unit paint, 1 bedroom — paid	Paid to paint a 1 bedroom, one coat.	money_per_unit	221	t	2026-12-08 17:25:58.091251+00
paint_pay_2br	Unit paint, 2 bedroom — paid	Paid to paint a 2 bedroom, one coat.	money_per_unit	222	t	2026-12-08 17:25:58.091251+00
paint_pay_3br	Unit paint, 3 bedroom — paid	Paid to paint a 3 bedroom, one coat.	money_per_unit	223	t	2026-12-08 17:25:58.091251+00
paint_pay_second_coat	Unit paint, second coat — paid	Added to the pay when the unit has two coats.	money_per_unit	224	t	2026-12-08 17:25:58.091251+00
paint_pay_studio	Unit paint, studio — paid	What the painter is paid to paint a studio, one coat.	money_per_unit	220	t	2026-12-08 17:25:58.091251+00
punch_day_end	Working day ends	An out-punch later than this, plus the grace, is flagged.	clock	91	t	2026-11-15 16:20:57.723065+00
punch_day_start	Working day starts	Time cards are checked against this. An in-punch earlier than this, less the grace, is flagged.	clock	90	t	2026-11-15 16:20:57.723065+00
punch_grace_minutes	Early/late grace	Punches within this many minutes of the working day are not flagged at all.	minutes	92	t	2026-11-15 16:20:57.723065+00
tub_bill_full	Full bathroom — billed	Billed for a full bathroom.	money_per_unit	212	t	2026-11-15 16:20:57.723065+00
tub_bill_surround	Tub and surround — billed	Billed for a tub plus its surround.	money_per_unit	211	t	2026-11-15 16:20:57.723065+00
tub_bill_tile	Tile repair — billed	Billed on top when tiles are repaired too.	money_per_unit	213	t	2026-11-15 16:20:57.723065+00
tub_bill_tub	Tub — billed	What the owner is billed for a tub only.	money_per_unit	210	t	2026-11-15 16:20:57.723065+00
tub_pay_full	Full bathroom — paid	Paid for a full bathroom.	money_per_unit	202	t	2026-11-15 16:20:57.723065+00
tub_pay_surround	Tub and surround — paid	Paid for a tub plus its surround.	money_per_unit	201	t	2026-11-15 16:20:57.723065+00
tub_pay_tile	Tile repair — paid	Paid on top of the tub, bathroom or surround when tiles are repaired too.	money_per_unit	203	t	2026-11-15 16:20:57.723065+00
tub_pay_tub	Tub — paid	What the tub man is paid for a tub only.	money_per_unit	200	t	2026-11-15 16:20:57.723065+00
wc_departments	Workers comp — departments	Quoted per $100 of gross pay. Applies to every department except the property managers.	percent	70	t	2026-11-15 16:20:57.723065+00
wc_managers	Workers comp — property managers	Quoted per $100 of gross pay. The property managers are a clerical class and carry a much lower rate than the trades.	percent	80	t	2026-11-15 16:20:57.723065+00
week_starts_on	Week starts on	Which day begins the overtime week. Overtime is a weekly total, so this decides which days pool together.	weekday	60	t	2026-11-15 16:20:57.723065+00
workers_comp_hourly	Contractor workers comp	Charged on contractors' hours: a flat amount per hour worked, not a percentage of pay.	money_per_hour	30	t	2026-11-15 16:20:57.723065+00
\.

COPY public.payroll_rates (id, kind_key, value, effective_from, note, created_at) FROM stdin;
067b82ab-1175-4c7b-9153-d695e5d6856e	tub_pay_tub	200.000000	2026-01-01	Copied from live config.	2026-11-15 16:20:57.723065+00
073b95d9-88d4-4a2d-bcbf-4b5a121d3f73	week_starts_on	0.000000	2020-01-01	Sunday.	2026-11-15 16:20:57.723065+00
09d31898-f84e-4b2c-a7c3-43fbaee79994	paint_bill_upcharge	150.000000	2026-11-01	Owner, 8 December 2026: owners are billed the painter's pay plus $150 per unit.	2026-12-08 17:25:58.091251+00
18179779-cb22-41f5-8cd8-882814e81f10	punch_day_end	1020.000000	2020-01-01	\N	2026-11-15 16:20:57.723065+00
1a1c991f-c1d6-4068-b3a0-047256e2db5c	management_fee_pct	0.150000	2020-01-01	Copied from live config.	2026-11-15 16:20:57.723065+00
362ca7d7-324b-4a90-9d4b-26f18a079af8	punch_grace_minutes	20.000000	2020-01-01	\N	2026-11-15 16:20:57.723065+00
3678049d-0cd9-4235-9ff6-b16d5f8d46c6	workers_comp_hourly	1.000000	2020-01-01	Copied from live config.	2026-11-15 16:20:57.723065+00
3dc22d08-e678-48d5-a3f5-c0ea19ac5864	tub_pay_tile	100.000000	2026-01-01	Copied from live config.	2026-11-15 16:20:57.723065+00
41fe43f6-9c78-4e5c-90c5-e023c609eb89	head_maintenance_per_unit	1.500000	2026-11-09	Copied from live config.	2026-11-15 16:20:57.723065+00
4a245314-2b11-40de-8751-5356078e32a5	tub_bill_surround	550.000000	2026-10-07	Copied from live config.	2026-11-15 16:20:57.723065+00
62fff873-8a3c-418d-b0f7-5d2f7f2d099c	punch_day_start	480.000000	2020-01-01	\N	2026-11-15 16:20:57.723065+00
694654d0-881c-4ed1-b4e4-8b1b584aef80	employer_tax_pct	0.090000	2020-01-01	Copied from live config.	2026-11-15 16:20:57.723065+00
6bc0ee1c-0742-4d86-a5c8-f7459890e871	paint_pay_3br	1100.000000	2026-11-01	Owner, 8 December 2026: one coat.	2026-12-08 17:25:58.091251+00
7faf4e88-ba0e-4acf-9410-24f7415e6973	paint_pay_second_coat	100.000000	2026-11-01	Owner, 8 December 2026: two coats are $100 more than one, for every unit type.	2026-12-08 17:25:58.091251+00
805a233d-b5ad-48cc-9a2e-babd162b2a31	paint_pay_studio	600.000000	2026-11-01	Owner, 8 December 2026: one coat.	2026-12-08 17:25:58.091251+00
9967a694-e068-458b-b095-163cc588e4a4	ot_multiplier	1.500000	2020-01-01	Copied from live config.	2026-11-15 16:20:57.723065+00
9a8cfd2b-5f9f-43a6-8222-f0c296b80670	wc_departments	0.014710	2020-01-01	1.471 per $100.	2026-11-15 16:20:57.723065+00
a0b53838-5cfc-446a-b923-6f47a81ea0fc	wc_managers	0.000530	2020-01-01	0.053 per $100.	2026-11-15 16:20:57.723065+00
a46a62b1-51c7-4453-8eb4-da0c19854ed8	tub_bill_tile	150.000000	2026-10-07	Copied from live config.	2026-11-15 16:20:57.723065+00
a581f473-333c-4a17-a550-eacc7a7809e1	tub_pay_full	400.000000	2026-01-01	Copied from live config.	2026-11-15 16:20:57.723065+00
af33e201-937c-4b4d-95a2-c70e29e1ac14	tub_bill_tub	550.000000	2026-10-07	Copied from live config.	2026-11-15 16:20:57.723065+00
b87d2ac7-b2d5-4e06-bf21-742a68af3075	ot_threshold_hours	40.000000	2020-01-01	Copied from live config.	2026-11-15 16:20:57.723065+00
bcc34009-ddcf-4f06-afdb-ab8e32f195ef	paint_pay_1br	700.000000	2026-11-01	Owner, 8 December 2026: one coat.	2026-12-08 17:25:58.091251+00
c58347bb-d5b2-45df-a0bf-a2a1f1a22b10	tub_bill_full	800.000000	2026-10-07	Copied from live config.	2026-11-15 16:20:57.723065+00
c6ab9da1-ae1c-4e6b-a294-7215e8a443dd	tub_pay_surround	300.000000	2026-01-01	Copied from live config.	2026-11-15 16:20:57.723065+00
d960e093-c383-4f66-a0f7-97af0aca0a05	head_maintenance_per_unit	1.000000	2020-01-01	Copied from live config.	2026-11-15 16:20:57.723065+00
fb0ba0ac-dfa8-4cd7-b46a-e31a308afec3	paint_pay_2br	900.000000	2026-11-01	Owner, 8 December 2026: one coat.	2026-12-08 17:25:58.091251+00
\.

COPY public.payroll_reminders (id, text, step_key, run_type, active, sort_order, created_at, created_by, updated_at, updated_by, period_ids) FROM stdin;
5eed0000-0000-4000-8000-0000000000a1	Email Fingercheck the wire confirmation with the payroll run number.	wire	regular	t	50	2026-12-16 22:32:00.958447+00	\N	\N	\N	\N
5eed0000-0000-4000-8000-0000000000a2	Pay the uniform service invoice for the maintenance crews.	entry	regular	f	51	2026-12-16 22:32:00.958447+00	\N	\N	\N	\N
5eed0000-0000-4000-8000-0000000000a3	Email the back-charge summary to the property managers.	figures	regular	t	52	2026-12-16 22:32:00.958447+00	\N	\N	\N	\N
6f0c9e9c-e5e9-4475-9604-68314827b6ef	Pay Arrive Taxi.	entry	regular	t	1	2026-11-23 16:10:57.630323+00	\N	\N	\N	\N
\.

COPY public.payroll_run_guide (run_id, state, updated_at, rev) FROM stdin;
77777777-0000-4000-8000-000000000001	{"figures": {"bills": {}, "hours": {}}}	2026-11-17 15:29:56.967+00	1
\.

COPY public.payroll_run_types (key, label, blurb, cadence, period_anchor_end, month_start_day, process_lag_days, sort_order, active, created_at) FROM stdin;
commission	Commission	On the 15th of each month, for the 15th of the month before to the 14th of this one.	monthly	\N	15	1	20	t	2026-11-15 16:20:57.723065+00
regular	Contractors & payroll	Every other Monday, for the two weeks ending the Saturday before.	biweekly	2026-09-12	\N	2	10	t	2026-11-15 16:20:57.723065+00
\.

COPY public.payroll_settings (key, value, updated_by, updated_at) FROM stdin;
appwork_paint_painters	[{"kind":"vendor","id":9590,"name":"Invented person 48","fcNumber":"0471"},{"kind":"vendor","id":9591,"name":"Invented person 49","fcNumber":"0472"}]	\N	2026-12-08 17:38:58.69+00
appwork_paint_since	2026-11-01	\N	2026-12-08 17:38:58.786+00
notify_email	payroll-notify@test.novaportal.invalid	\N	2026-11-15 16:20:57.723065+00
review_email	reviewer@test.novaportal.invalid	\N	2026-11-15 16:20:57.723065+00
\.

COPY public.payroll_units (id, code, rm_unit, short_name, street, city, state, zip, listing_location, portfolio, building, rm_property, source_sheet, note, active, origin, is_property, is_office) FROM stdin;
00516313-00aa-42a3-a8bb-75003e87d0fc	NBRIT-2B	2B	NBRIT	88 Arch Street	Bristol	CT	06010	Nova	Test Portfolio	\N	NBRIT	\N	seed:visual	t	manual	f	f
01e09df2-5714-4168-9440-d9c620118398	WTHRS-2B	2B	WTHRS	396 Main Street	Manchester	CT	06040	Nova	Test Portfolio	\N	WTHRS	\N	seed:visual	t	manual	f	f
03d35d4a-f74a-4615-82b5-805549cf35cc	CHSTNT-4D	4D	CHSTNT	118-124 Chestnut Street	West Hartford	CT	06119	Nova	Test Portfolio	\N	CHSTNT	\N	seed:visual	t	manual	f	f
04c55951-8b9e-4dac-bf6b-72a8353c43eb	ALDEN-5A	5A	ALDEN	248 Farmington Street	East Hartford	CT	06108	Nova	Test Portfolio	\N	ALDEN	\N	seed:visual	t	manual	f	f
05881cfa-84b2-4e13-a324-97edb63aa214	PARKSD-5A	5A	PARKSD	544 Farmington Street	West Hartford	CT	06119	Nova	Test Portfolio	\N	PARKSD	\N	seed:visual	t	manual	f	f
08112b80-723e-4265-a470-94d76d75d84e	STANLY-4D	4D	STANLY	1062 Broad Road	Meriden	CT	06450	Nova	Test Portfolio	\N	STANLY	\N	seed:visual	t	manual	f	f
08195012-1202-4c8c-9036-4140729eb12d	RVRSD-4D	4D	RVRSD	1506 Wethersfield Road	Manchester	CT	06040	Nova	Test Portfolio	\N	RVRSD	\N	seed:visual	t	manual	f	f
083e4973-a41e-4163-a335-30787fefbb76	TP22-7A	7A	TestProp22	22 Sample Avenue	Hartford	CT	06100	Nova	Test Portfolio	\N	TESTP22	\N	seed:visual	t	manual	f	f
08c20ba6-23f1-48c5-aa27-85773c3d4462	ELM42-5A	5A	ELM42	42 Elm Street	Hartford	CT	06106	Nova	Test Portfolio	\N	ELM42	\N	seed:visual	t	manual	f	f
090671fa-3fd1-4c43-be7a-f93aecd3fa4b	CHSTNT-1A	1A	CHSTNT	118-124 Chestnut Street	West Hartford	CT	06119	Nova	Test Portfolio	\N	CHSTNT	\N	seed:visual	t	manual	f	f
10b92b6b-3e40-455f-a961-c26ac15f0163	TP22-6B	6B	TestProp22	22 Sample Avenue	Hartford	CT	06100	Nova	Test Portfolio	\N	TESTP22	\N	seed:visual	t	manual	f	f
11178cae-01be-4287-9b7e-9365a946db88	ELM42-4D	4D	ELM42	42 Elm Street	Hartford	CT	06106	Nova	Test Portfolio	\N	ELM42	\N	seed:visual	t	manual	f	f
118aff23-de04-49d7-9c77-4d709c877467	TP10-3A	3A	TestProp10	10 Example Street	Hartford	CT	06100	Nova	Test Portfolio	\N	TESTP10	\N	seed:visual	t	manual	f	f
11de6904-71c3-48b6-8d37-18c94422c547	WTHRS-4D	4D	WTHRS	396 Main Street	Manchester	CT	06040	Nova	Test Portfolio	\N	WTHRS	\N	seed:visual	t	manual	f	f
1234c725-3cc2-4ed2-b787-fca903821b31	HLLSD-2B	2B	HLLSD	1395 Washington Boulevard	Bristol	CT	06010	Nova	Test Portfolio	\N	HLLSD	\N	seed:visual	t	manual	f	f
13aaee4f-58c5-40e4-b9d3-3e4f33fa0198	LISBON-1A	1A	LISBON	359 Franklin Boulevard	Middletown	CT	06457	Nova	Test Portfolio	\N	LISBON	\N	seed:visual	t	manual	f	f
1436fef2-1d0d-4693-8958-e4fc6c1b9dcc	NBRIT-3C	3C	NBRIT	88 Arch Street	Bristol	CT	06010	Nova	Test Portfolio	\N	NBRIT	\N	seed:visual	t	manual	f	f
153f2d2b-3f71-4daa-a332-6df5e4382781	WMAIN-4D	4D	WMAIN	211 Washington Boulevard	Wethersfield	CT	06109	Nova	Test Portfolio	\N	WMAIN	\N	seed:visual	t	manual	f	f
168620b4-bc90-4b90-9cd2-70e6dbacd234	MDLTN-6B	6B	MDLTN	951 Franklin Boulevard	Wethersfield	CT	06109	Nova	Test Portfolio	\N	MDLTN	\N	seed:visual	t	manual	f	f
16db0eaf-9ca1-4b53-a3fd-ad75a2286b12	WOODLD-1A	1A	WOODLD	729 Park Avenue	Middletown	CT	06457	Nova	Test Portfolio	\N	WOODLD	\N	seed:visual	t	manual	f	f
17493944-39cd-4ea7-bbce-73965af5a9d3	SIGRNY-6B	6B	SIGRNY	766 Broad Road	Manchester	CT	06040	Nova	Test Portfolio	\N	SIGRNY	\N	seed:visual	t	manual	f	f
18934297-0b68-4e3b-a28d-9a68773cbc24	CMMRCL-2B	2B	CMMRCL	1284 Main Street	West Hartford	CT	06119	Nova	Test Portfolio	\N	CMMRCL	\N	seed:visual	t	manual	f	f
1dab6fe1-6411-4e32-819c-3beecc21f380	PARKSD-2B	2B	PARKSD	544 Farmington Street	West Hartford	CT	06119	Nova	Test Portfolio	\N	PARKSD	\N	seed:visual	t	manual	f	f
1e533f4f-9278-4522-a469-65978cdd0a43	WOODLD-3C	3C	WOODLD	729 Park Avenue	Middletown	CT	06457	Nova	Test Portfolio	\N	WOODLD	\N	seed:visual	t	manual	f	f
1e6d98f9-364d-4a11-9680-347fae2e902a	RVRSD-3C	3C	RVRSD	1506 Wethersfield Road	Manchester	CT	06040	Nova	Test Portfolio	\N	RVRSD	\N	seed:visual	t	manual	f	f
203e3d34-5f45-48ab-9418-042a5959258e	CMMRCL-5A	5A	CMMRCL	1284 Main Street	West Hartford	CT	06119	Nova	Test Portfolio	\N	CMMRCL	\N	seed:visual	t	manual	f	f
21c2ffa8-d003-43c3-9eaa-681e31940fd2	EHART-4D	4D	EHART	1099 Washington Boulevard	Middletown	CT	06457	Nova	Test Portfolio	\N	EHART	\N	seed:visual	t	manual	f	f
235e9ad3-a3bc-4bf2-8b74-ef87feace3d4	HLLSD-3C	3C	HLLSD	1395 Washington Boulevard	Bristol	CT	06010	Nova	Test Portfolio	\N	HLLSD	\N	seed:visual	t	manual	f	f
24bb5a17-38b2-4b72-bc5c-76019375bb8b	SDEANE-4D	4D	SDEANE	285 Albany Avenue	Bristol	CT	06010	Nova	Test Portfolio	\N	SDEANE	\N	seed:visual	t	manual	f	f
25c7892f-962f-49e9-8910-a7482b8b718b	ELM42-2B	2B	ELM42	42 Elm Street	Hartford	CT	06106	Nova	Test Portfolio	\N	ELM42	\N	seed:visual	t	manual	f	f
25d84433-d0fc-4832-9992-02bd11e49b47	FRMGTN-5A	5A	FRMGTN	507 Washington Boulevard	New Britain	CT	06051	Nova	Test Portfolio	\N	FRMGTN	\N	seed:visual	t	manual	f	f
26edc58a-0505-4561-97bf-08f44b2011b7	NBRIT-5A	5A	NBRIT	88 Arch Street	Bristol	CT	06010	Nova	Test Portfolio	\N	NBRIT	\N	seed:visual	t	manual	f	f
26f831c8-bf84-491f-b1fe-bba4ef667d14	MAPLE7-1A	1A	MAPLE7	7 Maple Avenue	Hartford	CT	06106	Nova	Test Portfolio	\N	MAPLE7	\N	seed:visual	t	manual	f	f
293de08a-6389-4dec-9a00-ea907b53328f	BLMFLD-2B	2B	BLMFLD	840 Farmington Street	Hartford	CT	06106	Nova	Test Portfolio	\N	BLMFLD	\N	seed:visual	t	manual	f	f
2b09d4db-5172-49f9-a3c5-59e657009a4a	STANLY-2B	2B	STANLY	1062 Broad Road	Meriden	CT	06450	Nova	Test Portfolio	\N	STANLY	\N	seed:visual	t	manual	f	f
2c258c06-53a1-4eee-8537-0a26a00d63cc	PINE-3C	3C	PINE	17 Pine Street	Bloomfield	CT	06002	Nova	Test Portfolio	\N	PINE	\N	seed:visual	t	manual	f	f
2c7030af-7aaa-4354-891a-d7596c74b444	ELM42-6B	6B	ELM42	42 Elm Street	Hartford	CT	06106	Nova	Test Portfolio	\N	ELM42	\N	seed:visual	t	manual	f	f
2ceecf1e-ad72-46af-b2a8-a70b7c36b83f	TP10-1D	1D	TestProp10	10 Example Street	Hartford	CT	06100	Nova	Test Portfolio	\N	TESTP10	\N	seed:visual	t	manual	f	f
2fa84baa-3579-4b21-8ac6-dcf1692c47fe	BURNSD-2B	2B	BURNSD	1136 Farmington Street	Manchester	CT	06040	Nova	Test Portfolio	\N	BURNSD	\N	seed:visual	t	manual	f	f
30e110f1-cc65-4082-a926-972666d2522e	WOODLD-5A	5A	WOODLD	729 Park Avenue	Middletown	CT	06457	Nova	Test Portfolio	\N	WOODLD	\N	seed:visual	t	manual	f	f
30e2747f-42da-4276-9459-49fdce72010a	LONGV-6B	6B	LONGV	1247 Franklin Boulevard	New Britain	CT	06051	Nova	Test Portfolio	\N	LONGV	\N	seed:visual	t	manual	f	f
32b75fe8-3547-4010-be6b-6555211917df	MRDN-6B	6B	MRDN	914 Wethersfield Road	West Hartford	CT	06119	Nova	Test Portfolio	\N	MRDN	\N	seed:visual	t	manual	f	f
356157b0-4757-497a-8c21-472ee3476c1f	BURNSD-3C	3C	BURNSD	1136 Farmington Street	Manchester	CT	06040	Nova	Test Portfolio	\N	BURNSD	\N	seed:visual	t	manual	f	f
35993cbf-2659-403a-b72c-b728f27b8930	MNTGM-4D	4D	MNTGM	1469 Albany Avenue	Middletown	CT	06457	Nova	Test Portfolio	\N	MNTGM	\N	seed:visual	t	manual	f	f
35e1b25a-bb2c-4b9f-a7af-4e055c78432b	TP22-9A	9A	TestProp22	22 Sample Avenue	Hartford	CT	06100	Nova	Test Portfolio	\N	TESTP22	\N	seed:visual	t	manual	f	f
363fae0c-9e31-425a-b957-763a0fb32cb6	TP22-5D	5D	TestProp22	22 Sample Avenue	Hartford	CT	06100	Nova	Test Portfolio	\N	TESTP22	\N	seed:visual	t	manual	f	f
36a19344-5072-47d6-b1f8-9c8e5ad160e0	FRMGTN-1A	1A	FRMGTN	507 Washington Boulevard	New Britain	CT	06051	Nova	Test Portfolio	\N	FRMGTN	\N	seed:visual	t	manual	f	f
37151c83-be85-480e-9c67-25dfc67230f7	TP10-4A	4A	TestProp10	10 Example Street	Hartford	CT	06100	Nova	Test Portfolio	\N	TESTP10	\N	seed:visual	t	manual	f	f
371fc476-431a-4610-ac12-8eaeff4d1328	LONGV-1A	1A	LONGV	1247 Franklin Boulevard	New Britain	CT	06051	Nova	Test Portfolio	\N	LONGV	\N	seed:visual	t	manual	f	f
378d394f-db84-4bb3-a558-9aac916feabc	BRDST-1A	1A	BRDST	581 Albany Avenue	Wethersfield	CT	06109	Nova	Test Portfolio	\N	BRDST	\N	seed:visual	t	manual	f	f
37f71eaf-e4bb-4da2-b59b-e9503a6a004d	PINE-2B	2B	PINE	17 Pine Street	Bloomfield	CT	06002	Nova	Test Portfolio	\N	PINE	\N	seed:visual	t	manual	f	f
38fe57ee-6488-41ba-b610-236b84767e61	CPTL-3C	3C	CPTL	655 Franklin Boulevard	Bristol	CT	06010	Nova	Test Portfolio	\N	CPTL	\N	seed:visual	t	manual	f	f
390604e5-94f7-4495-ae6f-c13585dcb38d	BRSTL-4D	4D	BRSTL	877 Albany Avenue	New Britain	CT	06051	Nova	Test Portfolio	\N	BRSTL	\N	seed:visual	t	manual	f	f
392b539d-34a5-47cf-894f-4b91495db3e7	MAPLE7-2B	2B	MAPLE7	7 Maple Avenue	Hartford	CT	06106	Nova	Test Portfolio	\N	MAPLE7	\N	seed:visual	t	manual	f	f
392c8dec-8ebb-4528-a166-888c26010788	BLUHLS-4D	4D	BLUHLS	1432 Farmington Street	Meriden	CT	06450	Nova	Test Portfolio	\N	BLUHLS	\N	seed:visual	t	manual	f	f
39af9bc1-0e6d-407b-b468-7ea9b802bf1e	WOODLD-2B	2B	WOODLD	729 Park Avenue	Middletown	CT	06457	Nova	Test Portfolio	\N	WOODLD	\N	seed:visual	t	manual	f	f
3afa5a92-bd42-468d-af46-ebe2a2fe6ca6	TP10-1B	1B	TestProp10	10 Example Street	Hartford	CT	06100	Nova	Test Portfolio	\N	TESTP10	\N	seed:visual	t	manual	f	f
3b3466d6-826e-484d-81f1-c01dd12e8750	STANLY-5A	5A	STANLY	1062 Broad Road	Meriden	CT	06450	Nova	Test Portfolio	\N	STANLY	\N	seed:visual	t	manual	f	f
3b760119-cadd-4c2b-9b19-303e04c26463	LONGV-5A	5A	LONGV	1247 Franklin Boulevard	New Britain	CT	06051	Nova	Test Portfolio	\N	LONGV	\N	seed:visual	t	manual	f	f
3da79cc2-3cd0-4cdd-8570-338b4efdda38	FAIRVW-3C	3C	FAIRVW	1210 Wethersfield Road	Hartford	CT	06106	Nova	Test Portfolio	\N	FAIRVW	\N	seed:visual	t	manual	f	f
3e4989e6-24dd-43dc-98f0-dac048c6bb27	TP22-5C	5C	TestProp22	22 Sample Avenue	Hartford	CT	06100	Nova	Test Portfolio	\N	TESTP22	\N	seed:visual	t	manual	f	f
3e5475ff-6531-4f5f-8576-282a3b77ea7d	PROSPT-5A	5A	PROSPT	501-509 Prospect Avenue	Bloomfield	CT	06002	Nova	Test Portfolio	\N	PROSPT	\N	seed:visual	t	manual	f	f
3eed528a-284e-4959-a843-ad82fbebf84d	BRSTL-3C	3C	BRSTL	877 Albany Avenue	New Britain	CT	06051	Nova	Test Portfolio	\N	BRSTL	\N	seed:visual	t	manual	f	f
3f135ae3-0206-4a97-81a1-3732cb0a9376	MNTGM-6B	6B	MNTGM	1469 Albany Avenue	Middletown	CT	06457	Nova	Test Portfolio	\N	MNTGM	\N	seed:visual	t	manual	f	f
3f27933c-fdd6-4e5e-a795-248c3fcd8221	TP22-6A	6A	TestProp22	22 Sample Avenue	Hartford	CT	06100	Nova	Test Portfolio	\N	TESTP22	\N	seed:visual	t	manual	f	f
3f79b9b3-96b1-4fba-a523-864c6d939d92	MRDN-5A	5A	MRDN	914 Wethersfield Road	West Hartford	CT	06119	Nova	Test Portfolio	\N	MRDN	\N	seed:visual	t	manual	f	f
40093bd5-9185-4f99-af8b-fe1e108b4c23	TP22-4A	4A	TestProp22	22 Sample Avenue	Hartford	CT	06100	Nova	Test Portfolio	\N	TESTP22	\N	seed:visual	t	manual	f	f
40296fc0-1025-493a-bc4a-92d005410c3a	FRMGTN-2B	2B	FRMGTN	507 Washington Boulevard	New Britain	CT	06051	Nova	Test Portfolio	\N	FRMGTN	\N	seed:visual	t	manual	f	f
40dc7115-44de-4887-b65a-d8de11feb024	TP10-1A	1A	TestProp10	10 Example Street	Hartford	CT	06100	Nova	Test Portfolio	\N	TESTP10	\N	\N	t	manual	f	f
40dcd470-ed52-4e79-8f7c-66e97e0d565f	WMAIN-1A	1A	WMAIN	211 Washington Boulevard	Wethersfield	CT	06109	Nova	Test Portfolio	\N	WMAIN	\N	seed:visual	t	manual	f	f
41c19417-b874-42fc-ab16-d4ba75e84ecb	GRNWD-2B	2B	GRNWD	1358 Broad Road	East Hartford	CT	06108	Nova	Test Portfolio	\N	GRNWD	\N	seed:visual	t	manual	f	f
4286a1c6-f453-471c-8ad2-af0c43a93e5d	BLUHLS-2B	2B	BLUHLS	1432 Farmington Street	Meriden	CT	06450	Nova	Test Portfolio	\N	BLUHLS	\N	seed:visual	t	manual	f	f
44ffe2f4-038b-4e65-b9c6-cd717a5bfba0	PARKSD-1A	1A	PARKSD	544 Farmington Street	West Hartford	CT	06119	Nova	Test Portfolio	\N	PARKSD	\N	seed:visual	t	manual	f	f
47988fce-a470-4e76-b4f7-f6c77e983bed	PROSPT-3C	3C	PROSPT	501-509 Prospect Avenue	Bloomfield	CT	06002	Nova	Test Portfolio	\N	PROSPT	\N	seed:visual	t	manual	f	f
48e7aa84-b478-47b1-b571-a299dcf931b8	WTHRS-6B	6B	WTHRS	396 Main Street	Manchester	CT	06040	Nova	Test Portfolio	\N	WTHRS	\N	seed:visual	t	manual	f	f
4994f96f-a230-4eb7-8cc1-8bc5bc178db5	OAKRDG-6B	6B	OAKRDG	137 Park Avenue	New Britain	CT	06051	Nova	Test Portfolio	\N	OAKRDG	\N	seed:visual	t	manual	f	f
4a2ceb0b-50a6-41e4-b14f-f7919a5bb2e3	TP10-5B	5B	TestProp10	10 Example Street	Hartford	CT	06100	Nova	Test Portfolio	\N	TESTP10	\N	seed:visual	t	manual	f	f
4a38ed1e-8c56-4b69-9e01-65e79b71de0d	FRMGTN-3C	3C	FRMGTN	507 Washington Boulevard	New Britain	CT	06051	Nova	Test Portfolio	\N	FRMGTN	\N	seed:visual	t	manual	f	f
4c1f479a-c24c-4e6d-870d-cb7665f1872e	EHART-5A	5A	EHART	1099 Washington Boulevard	Middletown	CT	06457	Nova	Test Portfolio	\N	EHART	\N	seed:visual	t	manual	f	f
4daf3eac-c4b3-4635-b340-b3f1c02efc48	TP22-9B	9B	TestProp22	22 Sample Avenue	Hartford	CT	06100	Nova	Test Portfolio	\N	TESTP22	\N	seed:visual	t	manual	f	f
4f93e057-bc29-4696-ab18-f4d12e9dd748	STANLY-6B	6B	STANLY	1062 Broad Road	Meriden	CT	06450	Nova	Test Portfolio	\N	STANLY	\N	seed:visual	t	manual	f	f
518e2d90-aa91-4712-8734-ad729e8b2b82	RVRSD-5A	5A	RVRSD	1506 Wethersfield Road	Manchester	CT	06040	Nova	Test Portfolio	\N	RVRSD	\N	seed:visual	t	manual	f	f
52b62b63-aac8-4e82-890b-718f904cdc1c	CDRHL-6B	6B	CDRHL	1580 Main Street	Hartford	CT	06106	Nova	Test Portfolio	\N	CDRHL	\N	seed:visual	t	manual	f	f
54a2d859-dffd-43b7-a20f-88d31b7576ef	OAKRDG-2B	2B	OAKRDG	137 Park Avenue	New Britain	CT	06051	Nova	Test Portfolio	\N	OAKRDG	\N	seed:visual	t	manual	f	f
579f5061-fc95-450a-bb44-a772e6922b22	WOODLD-4D	4D	WOODLD	729 Park Avenue	Middletown	CT	06457	Nova	Test Portfolio	\N	WOODLD	\N	seed:visual	t	manual	f	f
57b94d8d-160b-4bb1-bb82-7ec80fd8c900	LONGV-2B	2B	LONGV	1247 Franklin Boulevard	New Britain	CT	06051	Nova	Test Portfolio	\N	LONGV	\N	seed:visual	t	manual	f	f
580ab8e2-9ce6-4d64-976e-9bb84338b4f6	WHTMR-4D	4D	WHTMR	433 Park Avenue	Bloomfield	CT	06002	Nova	Test Portfolio	\N	WHTMR	\N	seed:visual	t	manual	f	f
58e7faae-12a8-4b44-9a14-2b7c6cff28de	HMSTD-2B	2B	HMSTD	1617 Park Avenue	New Britain	CT	06051	Nova	Test Portfolio	\N	HMSTD	\N	seed:visual	t	manual	f	f
5ab3e258-af7f-4f62-9114-371d2e390a0e	TP22-8D	8D	TestProp22	22 Sample Avenue	Hartford	CT	06100	Nova	Test Portfolio	\N	TESTP22	\N	seed:visual	t	manual	f	f
5ab9cdc5-575f-480c-892b-a77c8b4c20d6	TP22-3C	3C	TestProp22	22 Sample Avenue	Hartford	CT	06100	Nova	Test Portfolio	\N	TESTP22	\N	\N	t	manual	f	f
5afefcf4-deda-41e1-8be1-6073090a745d	MRDN-4D	4D	MRDN	914 Wethersfield Road	West Hartford	CT	06119	Nova	Test Portfolio	\N	MRDN	\N	seed:visual	t	manual	f	f
5b013347-74e7-45ee-bc41-201d053d7587	TP22-4D	4D	TestProp22	22 Sample Avenue	Hartford	CT	06100	Nova	Test Portfolio	\N	TESTP22	\N	seed:visual	t	manual	f	f
5b903489-9b17-47fc-9af1-f37015fa584e	MNCHR-6B	6B	MNCHR	988 Main Street	East Hartford	CT	06108	Nova	Test Portfolio	\N	MNCHR	\N	seed:visual	t	manual	f	f
5bd805ba-82bb-49db-8705-a93d0329f2c4	HLLSD-5A	5A	HLLSD	1395 Washington Boulevard	Bristol	CT	06010	Nova	Test Portfolio	\N	HLLSD	\N	seed:visual	t	manual	f	f
5c197e8b-1c7d-4635-98a9-23fd909c9cd9	BLUHLS-5A	5A	BLUHLS	1432 Farmington Street	Meriden	CT	06450	Nova	Test Portfolio	\N	BLUHLS	\N	seed:visual	t	manual	f	f
5c5b7155-c1d4-44a1-b9f3-c6962408bc7d	TP22-4B	4B	TestProp22	22 Sample Avenue	Hartford	CT	06100	Nova	Test Portfolio	\N	TESTP22	\N	seed:visual	t	manual	f	f
5d040e20-2a7a-4dd3-bb65-4d51816a4414	CMMRCL-3C	3C	CMMRCL	1284 Main Street	West Hartford	CT	06119	Nova	Test Portfolio	\N	CMMRCL	\N	seed:visual	t	manual	f	f
5e367f6b-cb0b-4faa-88a5-3fabc92b1244	MRDN-3C	3C	MRDN	914 Wethersfield Road	West Hartford	CT	06119	Nova	Test Portfolio	\N	MRDN	\N	seed:visual	t	manual	f	f
5e5159ab-b706-4567-b3f1-58ee3c9cf228	CDRHL-5A	5A	CDRHL	1580 Main Street	Hartford	CT	06106	Nova	Test Portfolio	\N	CDRHL	\N	seed:visual	t	manual	f	f
5f5a3d05-57f4-48a2-9e26-6ce13d394242	WSHTN-3C	3C	WSHTN	1321 Park Avenue	Wethersfield	CT	06109	Nova	Test Portfolio	\N	WSHTN	\N	seed:visual	t	manual	f	f
605a0890-0b38-499b-a2df-f83e1d7dc425	ASYLM-4D	4D	ASYLM	692 Main Street	Meriden	CT	06450	Nova	Test Portfolio	\N	ASYLM	\N	seed:visual	t	manual	f	f
607b1d5e-b3b7-414a-a2ac-7ba02163d09d	CMMRCL-6B	6B	CMMRCL	1284 Main Street	West Hartford	CT	06119	Nova	Test Portfolio	\N	CMMRCL	\N	seed:visual	t	manual	f	f
60e5075e-0691-4d5a-92d1-cddc4ad0b46e	TP10-4B	4B	TestProp10	10 Example Street	Hartford	CT	06100	Nova	Test Portfolio	\N	TESTP10	\N	seed:visual	t	manual	f	f
615b121d-96bc-4c0a-8ce9-4b3a6fe2492a	ZION-5A	5A	ZION	231 Zion Street	East Hartford	CT	06108	Nova	Test Portfolio	\N	ZION	\N	seed:visual	t	manual	f	f
61b91463-281e-4f51-98f5-a73eeb584d7c	ZION-6B	6B	ZION	231 Zion Street	East Hartford	CT	06108	Nova	Test Portfolio	\N	ZION	\N	seed:visual	t	manual	f	f
61c1bb33-c3c6-448a-b9c2-8fceea44efc7	WTHRS-3C	3C	WTHRS	396 Main Street	Manchester	CT	06040	Nova	Test Portfolio	\N	WTHRS	\N	seed:visual	t	manual	f	f
6292d1d1-9692-4fcf-9134-56900da64b79	ZION-4D	4D	ZION	231 Zion Street	East Hartford	CT	06108	Nova	Test Portfolio	\N	ZION	\N	seed:visual	t	manual	f	f
630875ce-0890-4969-bd37-14cc1c2c5503	TP22-5B	5B	TestProp22	22 Sample Avenue	Hartford	CT	06100	Nova	Test Portfolio	\N	TESTP22	\N	seed:visual	t	manual	f	f
6399ca23-7b01-4bb8-8199-6ff6a9a53451	BLMFLD-4D	4D	BLMFLD	840 Farmington Street	Hartford	CT	06106	Nova	Test Portfolio	\N	BLMFLD	\N	seed:visual	t	manual	f	f
67a605b7-07a7-4eec-9997-89e5d89f9985	ASYLM-6B	6B	ASYLM	692 Main Street	Meriden	CT	06450	Nova	Test Portfolio	\N	ASYLM	\N	seed:visual	t	manual	f	f
67ca6aa0-e997-4a65-b2ca-937f088742e1	BURNSD-4D	4D	BURNSD	1136 Farmington Street	Manchester	CT	06040	Nova	Test Portfolio	\N	BURNSD	\N	seed:visual	t	manual	f	f
67ec7df0-9764-4c4e-a02a-494ffdd9d593	PROSPT-4D	4D	PROSPT	501-509 Prospect Avenue	Bloomfield	CT	06002	Nova	Test Portfolio	\N	PROSPT	\N	seed:visual	t	manual	f	f
686516c5-9d8e-47ea-a038-56ab308c92ac	CHSTNT-5A	5A	CHSTNT	118-124 Chestnut Street	West Hartford	CT	06119	Nova	Test Portfolio	\N	CHSTNT	\N	seed:visual	t	manual	f	f
68b9c52e-1ac5-4564-b802-041333679b48	SDEANE-2B	2B	SDEANE	285 Albany Avenue	Bristol	CT	06010	Nova	Test Portfolio	\N	SDEANE	\N	seed:visual	t	manual	f	f
68c524cd-6dba-4807-a5c2-3859f0f80fe2	ZION-3C	3C	ZION	231 Zion Street	East Hartford	CT	06108	Nova	Test Portfolio	\N	ZION	\N	seed:visual	t	manual	f	f
6a13a30f-d8b3-4da1-98b6-fdaa80a6b78d	WTHRS-1A	1A	WTHRS	396 Main Street	Manchester	CT	06040	Nova	Test Portfolio	\N	WTHRS	\N	seed:visual	t	manual	f	f
6b79beb5-51ec-4e99-a1bd-0c0b5b3e0872	STANLY-1A	1A	STANLY	1062 Broad Road	Meriden	CT	06450	Nova	Test Portfolio	\N	STANLY	\N	seed:visual	t	manual	f	f
6da58d21-818f-47a4-be8c-8a717a913a74	WHTMR-3C	3C	WHTMR	433 Park Avenue	Bloomfield	CT	06002	Nova	Test Portfolio	\N	WHTMR	\N	seed:visual	t	manual	f	f
6e112dc6-081a-44cd-b824-6102c9f1257d	RVRSD-1A	1A	RVRSD	1506 Wethersfield Road	Manchester	CT	06040	Nova	Test Portfolio	\N	RVRSD	\N	seed:visual	t	manual	f	f
6ee98ab4-a432-498d-b2a9-f235da01a928	OAKRDG-1A	1A	OAKRDG	137 Park Avenue	New Britain	CT	06051	Nova	Test Portfolio	\N	OAKRDG	\N	seed:visual	t	manual	f	f
6f41ddd8-451d-471a-9eaf-95b8af7d1b3a	RVRSD-2B	2B	RVRSD	1506 Wethersfield Road	Manchester	CT	06040	Nova	Test Portfolio	\N	RVRSD	\N	seed:visual	t	manual	f	f
70537daa-0340-45fa-b714-0fb2e16da3e0	BURNSD-5A	5A	BURNSD	1136 Farmington Street	Manchester	CT	06040	Nova	Test Portfolio	\N	BURNSD	\N	seed:visual	t	manual	f	f
70ca35fa-7b92-4570-bafb-02315d13bc07	BURNSD-6B	6B	BURNSD	1136 Farmington Street	Manchester	CT	06040	Nova	Test Portfolio	\N	BURNSD	\N	seed:visual	t	manual	f	f
70febc59-11dd-4e18-a6f1-31ee8ec0ea9b	EHART-3C	3C	EHART	1099 Washington Boulevard	Middletown	CT	06457	Nova	Test Portfolio	\N	EHART	\N	seed:visual	t	manual	f	f
71592488-b887-465a-9fca-afee033ee7bf	TP22-6C	6C	TestProp22	22 Sample Avenue	Hartford	CT	06100	Nova	Test Portfolio	\N	TESTP22	\N	seed:visual	t	manual	f	f
71bafc31-9790-4b60-bad3-0ddbeb1ddc82	PARKSD-4D	4D	PARKSD	544 Farmington Street	West Hartford	CT	06119	Nova	Test Portfolio	\N	PARKSD	\N	seed:visual	t	manual	f	f
730e5269-986f-4b04-9050-d43507e05ec5	TP10-2D	2D	TestProp10	10 Example Street	Hartford	CT	06100	Nova	Test Portfolio	\N	TESTP10	\N	seed:visual	t	manual	f	f
73a610a1-d328-491a-8ec6-ded722a991c6	MNCHR-3C	3C	MNCHR	988 Main Street	East Hartford	CT	06108	Nova	Test Portfolio	\N	MNCHR	\N	seed:visual	t	manual	f	f
73d8bb63-9621-4c39-8381-bf22c31bc4b2	BRSTL-5A	5A	BRSTL	877 Albany Avenue	New Britain	CT	06051	Nova	Test Portfolio	\N	BRSTL	\N	seed:visual	t	manual	f	f
77559562-1c53-41d6-9e9b-b57cefc96d2a	WMAIN-6B	6B	WMAIN	211 Washington Boulevard	Wethersfield	CT	06109	Nova	Test Portfolio	\N	WMAIN	\N	seed:visual	t	manual	f	f
779dd530-8dfd-40b6-9861-31dd0249a928	HMSTD-6B	6B	HMSTD	1617 Park Avenue	New Britain	CT	06051	Nova	Test Portfolio	\N	HMSTD	\N	seed:visual	t	manual	f	f
7851bea9-3519-4f73-ad79-bbf2bf84a70b	EHART-2B	2B	EHART	1099 Washington Boulevard	Middletown	CT	06457	Nova	Test Portfolio	\N	EHART	\N	seed:visual	t	manual	f	f
7a39e35d-2201-4d23-9457-fd6ec0bbe5e9	WMAIN-3C	3C	WMAIN	211 Washington Boulevard	Wethersfield	CT	06109	Nova	Test Portfolio	\N	WMAIN	\N	seed:visual	t	manual	f	f
7afb0779-451d-4100-8b39-2d1fb6cf7d93	TP10-2B	2B	TestProp10	10 Example Street	Hartford	CT	06100	Nova	Test Portfolio	\N	TESTP10	\N	\N	t	manual	f	f
7b9ba4b8-0dad-4e22-833e-432bb33483cb	GRNWD-3C	3C	GRNWD	1358 Broad Road	East Hartford	CT	06108	Nova	Test Portfolio	\N	GRNWD	\N	seed:visual	t	manual	f	f
7fc38bf1-4ade-46ec-bcec-7334bb055cf8	MNTGM-3C	3C	MNTGM	1469 Albany Avenue	Middletown	CT	06457	Nova	Test Portfolio	\N	MNTGM	\N	seed:visual	t	manual	f	f
7ff7c1b8-81bf-408b-8881-57840ae94d1e	MNCHR-4D	4D	MNCHR	988 Main Street	East Hartford	CT	06108	Nova	Test Portfolio	\N	MNCHR	\N	seed:visual	t	manual	f	f
8075dbfb-c501-4ce6-8d1f-06ef195b7049	ASYLM-1A	1A	ASYLM	692 Main Street	Meriden	CT	06450	Nova	Test Portfolio	\N	ASYLM	\N	seed:visual	t	manual	f	f
81515e50-0bbf-43f6-aa4f-5f7724773d76	CHSTNT-3C	3C	CHSTNT	118-124 Chestnut Street	West Hartford	CT	06119	Nova	Test Portfolio	\N	CHSTNT	\N	seed:visual	t	manual	f	f
81522a52-0aff-4aa8-8642-9bef4a6791a6	LISBON-3C	3C	LISBON	359 Franklin Boulevard	Middletown	CT	06457	Nova	Test Portfolio	\N	LISBON	\N	seed:visual	t	manual	f	f
824877f9-ce0f-4887-b9ff-abd74db78b10	TP10-5A	5A	TestProp10	10 Example Street	Hartford	CT	06100	Nova	Test Portfolio	\N	TESTP10	\N	seed:visual	t	manual	f	f
831dc68b-d334-40bd-97b6-5adb2c199f0c	ACTON-2B	2B	ACTON	15 Acton Place	Meriden	CT	06450	Nova	Test Portfolio	\N	ACTON	\N	seed:visual	t	manual	f	f
838ef171-1fcb-4109-85f6-29e183a09e67	MNTGM-5A	5A	MNTGM	1469 Albany Avenue	Middletown	CT	06457	Nova	Test Portfolio	\N	MNTGM	\N	seed:visual	t	manual	f	f
83ef86e5-43a0-435e-8774-d9576b558a94	LISBON-4D	4D	LISBON	359 Franklin Boulevard	Middletown	CT	06457	Nova	Test Portfolio	\N	LISBON	\N	seed:visual	t	manual	f	f
8540a903-0f93-485b-aca1-954fd5f83d7a	FRMGTN-6B	6B	FRMGTN	507 Washington Boulevard	New Britain	CT	06051	Nova	Test Portfolio	\N	FRMGTN	\N	seed:visual	t	manual	f	f
8792384e-1166-4855-8a6b-d2410043a723	HMSTD-4D	4D	HMSTD	1617 Park Avenue	New Britain	CT	06051	Nova	Test Portfolio	\N	HMSTD	\N	seed:visual	t	manual	f	f
898c2c99-c049-4be0-8bd9-2e04982eebbc	TP22-6D	6D	TestProp22	22 Sample Avenue	Hartford	CT	06100	Nova	Test Portfolio	\N	TESTP22	\N	seed:visual	t	manual	f	f
89a3c1cf-38ec-4775-86b2-b2e6f04e005c	CDRHL-3C	3C	CDRHL	1580 Main Street	Hartford	CT	06106	Nova	Test Portfolio	\N	CDRHL	\N	seed:visual	t	manual	f	f
8a2a3f04-6e00-4c0a-8f44-90ef83b752e0	TP22-8C	8C	TestProp22	22 Sample Avenue	Hartford	CT	06100	Nova	Test Portfolio	\N	TESTP22	\N	seed:visual	t	manual	f	f
8a3d1866-6844-43e0-b346-da4b68946e35	BLMFLD-1A	1A	BLMFLD	840 Farmington Street	Hartford	CT	06106	Nova	Test Portfolio	\N	BLMFLD	\N	seed:visual	t	manual	f	f
8b5a0be6-6c76-4716-826d-0e9bf48721a5	BLUHLS-3C	3C	BLUHLS	1432 Farmington Street	Meriden	CT	06450	Nova	Test Portfolio	\N	BLUHLS	\N	seed:visual	t	manual	f	f
8bbe942f-356a-41f6-93e2-945bb6b360df	SDEANE-5A	5A	SDEANE	285 Albany Avenue	Bristol	CT	06010	Nova	Test Portfolio	\N	SDEANE	\N	seed:visual	t	manual	f	f
8bfa6c03-72c7-4765-bd96-17bf570357dc	ALDEN-1A	1A	ALDEN	248 Farmington Street	East Hartford	CT	06108	Nova	Test Portfolio	\N	ALDEN	\N	seed:visual	t	manual	f	f
8d4b973a-fc29-489c-be44-c86e1d9c14bc	FAIRVW-5A	5A	FAIRVW	1210 Wethersfield Road	Hartford	CT	06106	Nova	Test Portfolio	\N	FAIRVW	\N	seed:visual	t	manual	f	f
8d8bb197-6434-43c0-b92f-70af1e799189	ALBNY-3C	3C	ALBNY	1450 Albany Avenue	Bloomfield	CT	06002	Nova	Test Portfolio	\N	ALBNY	\N	seed:visual	t	manual	f	f
8e7713d3-c574-45a4-918f-5214330e41e0	CHSTNT-2B	2B	CHSTNT	118-124 Chestnut Street	West Hartford	CT	06119	Nova	Test Portfolio	\N	CHSTNT	\N	seed:visual	t	manual	f	f
8ec7c186-0cb2-4cc8-870c-f3f0af0f183a	PROSPT-2B	2B	PROSPT	501-509 Prospect Avenue	Bloomfield	CT	06002	Nova	Test Portfolio	\N	PROSPT	\N	seed:visual	t	manual	f	f
8f322b99-8f54-4244-a944-565326637e35	MRDN-1A	1A	MRDN	914 Wethersfield Road	West Hartford	CT	06119	Nova	Test Portfolio	\N	MRDN	\N	seed:visual	t	manual	f	f
90002cc9-c281-4fe5-a1ac-4fe5252f01b6	LISBON-5A	5A	LISBON	359 Franklin Boulevard	Middletown	CT	06457	Nova	Test Portfolio	\N	LISBON	\N	seed:visual	t	manual	f	f
9024a87a-7d63-4df6-b2a1-2e0f244315e3	BRSTL-6B	6B	BRSTL	877 Albany Avenue	New Britain	CT	06051	Nova	Test Portfolio	\N	BRSTL	\N	seed:visual	t	manual	f	f
90424b03-dd44-4a40-a102-361a050eb738	SDEANE-6B	6B	SDEANE	285 Albany Avenue	Bristol	CT	06010	Nova	Test Portfolio	\N	SDEANE	\N	seed:visual	t	manual	f	f
90e00cac-a6bf-44a1-8299-d1962bf75d01	BLMFLD-3C	3C	BLMFLD	840 Farmington Street	Hartford	CT	06106	Nova	Test Portfolio	\N	BLMFLD	\N	seed:visual	t	manual	f	f
918260ca-0d32-47f2-8e4e-38aba7e530ec	TP22-8B	8B	TestProp22	22 Sample Avenue	Hartford	CT	06100	Nova	Test Portfolio	\N	TESTP22	\N	seed:visual	t	manual	f	f
937503e0-910a-4135-ad42-534e7247e992	LISBON-2B	2B	LISBON	359 Franklin Boulevard	Middletown	CT	06457	Nova	Test Portfolio	\N	LISBON	\N	seed:visual	t	manual	f	f
93903580-1df3-4a51-a4d5-5ee5a9bc8e34	MNTGM-2B	2B	MNTGM	1469 Albany Avenue	Middletown	CT	06457	Nova	Test Portfolio	\N	MNTGM	\N	seed:visual	t	manual	f	f
94c38dc4-5f9f-4f68-9557-39cbe113913c	LONGV-3C	3C	LONGV	1247 Franklin Boulevard	New Britain	CT	06051	Nova	Test Portfolio	\N	LONGV	\N	seed:visual	t	manual	f	f
950ee8c0-9d63-4b71-80e0-f13abfa9bfe6	SDEANE-1A	1A	SDEANE	285 Albany Avenue	Bristol	CT	06010	Nova	Test Portfolio	\N	SDEANE	\N	seed:visual	t	manual	f	f
961649a6-4770-44a9-aae7-cc360973117a	CHSTNT-6B	6B	CHSTNT	118-124 Chestnut Street	West Hartford	CT	06119	Nova	Test Portfolio	\N	CHSTNT	\N	seed:visual	t	manual	f	f
97368379-4c6b-4116-bf9b-1266b80561b4	CMMRCL-4D	4D	CMMRCL	1284 Main Street	West Hartford	CT	06119	Nova	Test Portfolio	\N	CMMRCL	\N	seed:visual	t	manual	f	f
97c15542-5440-4ce7-98e3-75c948a29293	OAKRDG-3C	3C	OAKRDG	137 Park Avenue	New Britain	CT	06051	Nova	Test Portfolio	\N	OAKRDG	\N	seed:visual	t	manual	f	f
9812ecf1-3aff-4216-b12a-a528fac0f089	ALBNY-5A	5A	ALBNY	1450 Albany Avenue	Bloomfield	CT	06002	Nova	Test Portfolio	\N	ALBNY	\N	seed:visual	t	manual	f	f
98a54485-eec7-4f9f-90c9-006203ec899a	BLUHLS-1A	1A	BLUHLS	1432 Farmington Street	Meriden	CT	06450	Nova	Test Portfolio	\N	BLUHLS	\N	seed:visual	t	manual	f	f
98f1b5a5-9b3a-46e5-8dd6-3292de789090	TP10-2C	2C	TestProp10	10 Example Street	Hartford	CT	06100	Nova	Test Portfolio	\N	TESTP10	\N	seed:visual	t	manual	f	f
9a8e8a6b-51c5-4455-8ad4-4436842ed016	WMAIN-2B	2B	WMAIN	211 Washington Boulevard	Wethersfield	CT	06109	Nova	Test Portfolio	\N	WMAIN	\N	seed:visual	t	manual	f	f
9afb3fdd-380a-44a5-b30d-a138f4708886	GRNWD-6B	6B	GRNWD	1358 Broad Road	East Hartford	CT	06108	Nova	Test Portfolio	\N	GRNWD	\N	seed:visual	t	manual	f	f
9bec2bef-9028-49e4-a500-759d54af97d6	MNCHR-1A	1A	MNCHR	988 Main Street	East Hartford	CT	06108	Nova	Test Portfolio	\N	MNCHR	\N	seed:visual	t	manual	f	f
9c36cf21-9aef-4760-992a-b9d6bec2d02a	WOODLD-6B	6B	WOODLD	729 Park Avenue	Middletown	CT	06457	Nova	Test Portfolio	\N	WOODLD	\N	seed:visual	t	manual	f	f
9c7814c3-8bdc-4de7-bac4-9b2a2000c145	ALBNY-1A	1A	ALBNY	1450 Albany Avenue	Bloomfield	CT	06002	Nova	Test Portfolio	\N	ALBNY	\N	seed:visual	t	manual	f	f
9cd319b1-b1ac-43fb-a332-4354d61ecedd	LISBON-6B	6B	LISBON	359 Franklin Boulevard	Middletown	CT	06457	Nova	Test Portfolio	\N	LISBON	\N	seed:visual	t	manual	f	f
9d9b44b6-99d9-45d8-b384-84d98b43bf25	ALBNY-2B	2B	ALBNY	1450 Albany Avenue	Bloomfield	CT	06002	Nova	Test Portfolio	\N	ALBNY	\N	seed:visual	t	manual	f	f
9db46ad1-395b-42fd-bf0f-c0433dd30b84	CPTL-4D	4D	CPTL	655 Franklin Boulevard	Bristol	CT	06010	Nova	Test Portfolio	\N	CPTL	\N	seed:visual	t	manual	f	f
9e0d239f-2ff4-49e7-947c-538d3083fbe3	EHART-6B	6B	EHART	1099 Washington Boulevard	Middletown	CT	06457	Nova	Test Portfolio	\N	EHART	\N	seed:visual	t	manual	f	f
9ffc87e8-0ce5-4684-a95b-3ef3dacd5a72	ALDEN-2B	2B	ALDEN	248 Farmington Street	East Hartford	CT	06108	Nova	Test Portfolio	\N	ALDEN	\N	seed:visual	t	manual	f	f
a06f6511-cecf-4036-b18f-e5548eaa5506	RVRSD-6B	6B	RVRSD	1506 Wethersfield Road	Manchester	CT	06040	Nova	Test Portfolio	\N	RVRSD	\N	seed:visual	t	manual	f	f
a0d3568d-2d06-4604-8802-64d9e4c1f360	TP10-4D	4D	TestProp10	10 Example Street	Hartford	CT	06100	Nova	Test Portfolio	\N	TESTP10	\N	seed:visual	t	manual	f	f
a1c867c5-993c-4e85-8f50-0bd96200d892	PROSPT-1A	1A	PROSPT	501-509 Prospect Avenue	Bloomfield	CT	06002	Nova	Test Portfolio	\N	PROSPT	\N	seed:visual	t	manual	f	f
a2191bc6-3cfd-4cc4-a87d-dbfd83dd372f	HMSTD-3C	3C	HMSTD	1617 Park Avenue	New Britain	CT	06051	Nova	Test Portfolio	\N	HMSTD	\N	seed:visual	t	manual	f	f
a29b5214-e9cf-45d1-9199-4a26a5eed99f	LONGV-4D	4D	LONGV	1247 Franklin Boulevard	New Britain	CT	06051	Nova	Test Portfolio	\N	LONGV	\N	seed:visual	t	manual	f	f
a3a8c60e-f702-40ea-83dc-e63e07a76a64	ASYLM-2B	2B	ASYLM	692 Main Street	Meriden	CT	06450	Nova	Test Portfolio	\N	ASYLM	\N	seed:visual	t	manual	f	f
a4669d69-de3d-44e7-b53f-1cb820bce8c3	CPTL-6B	6B	CPTL	655 Franklin Boulevard	Bristol	CT	06010	Nova	Test Portfolio	\N	CPTL	\N	seed:visual	t	manual	f	f
a57551aa-abe6-4f63-8c13-8e2337a7bdb5	WHTMR-6B	6B	WHTMR	433 Park Avenue	Bloomfield	CT	06002	Nova	Test Portfolio	\N	WHTMR	\N	seed:visual	t	manual	f	f
a57962b4-14c9-4e9b-b50d-9661bd1d7c2a	TP10-1C	1C	TestProp10	10 Example Street	Hartford	CT	06100	Nova	Test Portfolio	\N	TESTP10	\N	seed:visual	t	manual	f	f
a583bb71-3d86-4d25-a35a-90d99ac12c36	PARKSD-3C	3C	PARKSD	544 Farmington Street	West Hartford	CT	06119	Nova	Test Portfolio	\N	PARKSD	\N	seed:visual	t	manual	f	f
a6a2ac14-2d0d-4a8b-8f40-44ee45b27619	HLLSD-1A	1A	HLLSD	1395 Washington Boulevard	Bristol	CT	06010	Nova	Test Portfolio	\N	HLLSD	\N	seed:visual	t	manual	f	f
a6d8d7ef-89f3-4d7d-9a0e-a3a5f37215c7	BLUHLS-6B	6B	BLUHLS	1432 Farmington Street	Meriden	CT	06450	Nova	Test Portfolio	\N	BLUHLS	\N	seed:visual	t	manual	f	f
a7e5954e-5c02-4770-b395-1550b4122ddf	FAIRVW-4D	4D	FAIRVW	1210 Wethersfield Road	Hartford	CT	06106	Nova	Test Portfolio	\N	FAIRVW	\N	seed:visual	t	manual	f	f
a7f32e87-e129-4f81-be31-9b8f57908aa9	BLMFLD-5A	5A	BLMFLD	840 Farmington Street	Hartford	CT	06106	Nova	Test Portfolio	\N	BLMFLD	\N	seed:visual	t	manual	f	f
a90cee58-f4a9-48bb-be94-e3710a4861b3	MNTGM-1A	1A	MNTGM	1469 Albany Avenue	Middletown	CT	06457	Nova	Test Portfolio	\N	MNTGM	\N	seed:visual	t	manual	f	f
a988dfb2-cd3c-4615-9103-dbe82477e218	SIGRNY-3C	3C	SIGRNY	766 Broad Road	Manchester	CT	06040	Nova	Test Portfolio	\N	SIGRNY	\N	seed:visual	t	manual	f	f
ab053f9e-e9a9-4252-814d-04db693f73c6	ALDEN-4D	4D	ALDEN	248 Farmington Street	East Hartford	CT	06108	Nova	Test Portfolio	\N	ALDEN	\N	seed:visual	t	manual	f	f
aba631fe-697d-41c6-907f-ba1c71b2261e	SDEANE-3C	3C	SDEANE	285 Albany Avenue	Bristol	CT	06010	Nova	Test Portfolio	\N	SDEANE	\N	seed:visual	t	manual	f	f
ad1eb9a4-2ca5-4fd1-98a0-3b9fe26bbf40	PROSPT-6B	6B	PROSPT	501-509 Prospect Avenue	Bloomfield	CT	06002	Nova	Test Portfolio	\N	PROSPT	\N	seed:visual	t	manual	f	f
ad4dbc8f-3c42-46d2-af43-32c25bf2125d	MDLTN-3C	3C	MDLTN	951 Franklin Boulevard	Wethersfield	CT	06109	Nova	Test Portfolio	\N	MDLTN	\N	seed:visual	t	manual	f	f
ae4f6081-e47b-4ffd-9bde-ca253cae4edc	HMSTD-5A	5A	HMSTD	1617 Park Avenue	New Britain	CT	06051	Nova	Test Portfolio	\N	HMSTD	\N	seed:visual	t	manual	f	f
afb29bee-47b2-47cc-a420-c820061886e5	TP10-2A	2A	TestProp10	10 Example Street	Hartford	CT	06100	Nova	Test Portfolio	\N	TESTP10	\N	seed:visual	t	manual	f	f
b22c7370-a091-46b0-993a-997c80e9a954	BRDST-6B	6B	BRDST	581 Albany Avenue	Wethersfield	CT	06109	Nova	Test Portfolio	\N	BRDST	\N	seed:visual	t	manual	f	f
b3602677-78ed-4994-973a-3da4017b4b9f	BURNSD-1A	1A	BURNSD	1136 Farmington Street	Manchester	CT	06040	Nova	Test Portfolio	\N	BURNSD	\N	seed:visual	t	manual	f	f
b528efc8-57d3-492f-8cde-8d187f229408	TP22-8A	8A	TestProp22	22 Sample Avenue	Hartford	CT	06100	Nova	Test Portfolio	\N	TESTP22	\N	seed:visual	t	manual	f	f
b5fdff4d-aaa6-4f28-b408-2606b29498f7	BLMFLD-6B	6B	BLMFLD	840 Farmington Street	Hartford	CT	06106	Nova	Test Portfolio	\N	BLMFLD	\N	seed:visual	t	manual	f	f
b7f208f3-ebbd-48ca-845a-5e17445ab4d5	TP10-3D	3D	TestProp10	10 Example Street	Hartford	CT	06100	Nova	Test Portfolio	\N	TESTP10	\N	seed:visual	t	manual	f	f
b84c2840-5fe1-48cb-9d99-b3dde36d3ddc	NBRIT-4D	4D	NBRIT	88 Arch Street	Bristol	CT	06010	Nova	Test Portfolio	\N	NBRIT	\N	seed:visual	t	manual	f	f
bb852ce1-b176-4856-b3a5-68e34a5d0cc1	CPTL-1A	1A	CPTL	655 Franklin Boulevard	Bristol	CT	06010	Nova	Test Portfolio	\N	CPTL	\N	seed:visual	t	manual	f	f
bca3d7d3-d4e5-48fe-9261-51801c0450ee	WHTMR-2B	2B	WHTMR	433 Park Avenue	Bloomfield	CT	06002	Nova	Test Portfolio	\N	WHTMR	\N	seed:visual	t	manual	f	f
bd23524d-b34c-4b2f-9831-1fbe0eb65102	FAIRVW-1A	1A	FAIRVW	1210 Wethersfield Road	Hartford	CT	06106	Nova	Test Portfolio	\N	FAIRVW	\N	seed:visual	t	manual	f	f
bd3483f5-d81d-4e5f-a272-f66ec2bb0a66	MDLTN-5A	5A	MDLTN	951 Franklin Boulevard	Wethersfield	CT	06109	Nova	Test Portfolio	\N	MDLTN	\N	seed:visual	t	manual	f	f
bd6f9306-3600-4672-bd97-f7439b1e6a30	ACTON-1A	1A	ACTON	15 Acton Place	Meriden	CT	06450	Nova	Test Portfolio	\N	ACTON	\N	seed:visual	t	manual	f	f
bfbc611e-7516-4002-be5a-2f0b604c517d	MNCHR-5A	5A	MNCHR	988 Main Street	East Hartford	CT	06108	Nova	Test Portfolio	\N	MNCHR	\N	seed:visual	t	manual	f	f
c1460e64-94f5-451b-933c-d1cfc416dc9c	TP22-7B	7B	TestProp22	22 Sample Avenue	Hartford	CT	06100	Nova	Test Portfolio	\N	TESTP22	\N	seed:visual	t	manual	f	f
c14713e6-3075-4c7f-bf62-9876fa871763	TP10-3B	3B	TestProp10	10 Example Street	Hartford	CT	06100	Nova	Test Portfolio	\N	TESTP10	\N	seed:visual	t	manual	f	f
c1d733a2-679b-42f0-960b-c8b9e1732497	MDLTN-4D	4D	MDLTN	951 Franklin Boulevard	Wethersfield	CT	06109	Nova	Test Portfolio	\N	MDLTN	\N	seed:visual	t	manual	f	f
c1e33e73-2346-41af-b28b-93e8e3eba1a7	ACTON-4D	4D	ACTON	15 Acton Place	Meriden	CT	06450	Nova	Test Portfolio	\N	ACTON	\N	seed:visual	t	manual	f	f
c23c07a2-d0a1-4e4d-b891-1316867d2263	BRSTL-1A	1A	BRSTL	877 Albany Avenue	New Britain	CT	06051	Nova	Test Portfolio	\N	BRSTL	\N	seed:visual	t	manual	f	f
c289c76b-a4d6-4d5d-ad88-521681993d1e	PARKSD-6B	6B	PARKSD	544 Farmington Street	West Hartford	CT	06119	Nova	Test Portfolio	\N	PARKSD	\N	seed:visual	t	manual	f	f
c30a84dd-8eb2-4ee6-bc0a-38acaa962756	WTHRS-5A	5A	WTHRS	396 Main Street	Manchester	CT	06040	Nova	Test Portfolio	\N	WTHRS	\N	seed:visual	t	manual	f	f
c472b8ca-81ac-4aed-be4f-4fe632cdeab7	TP22-GEN	\N	TestProp22	22 Sample Avenue	Hartford	CT	06100	Nova	Test Portfolio	\N	TESTP22	\N	\N	t	manual	t	f
c54c80d5-abd6-477c-b85b-dac4848c5cf3	ZION-2B	2B	ZION	231 Zion Street	East Hartford	CT	06108	Nova	Test Portfolio	\N	ZION	\N	seed:visual	t	manual	f	f
c6b2f45b-6d5b-4b47-9ae2-1c4259ac58d3	ZION-1A	1A	ZION	231 Zion Street	East Hartford	CT	06108	Nova	Test Portfolio	\N	ZION	\N	seed:visual	t	manual	f	f
c731fade-5a85-4436-95db-2f76bc062f27	SIGRNY-5A	5A	SIGRNY	766 Broad Road	Manchester	CT	06040	Nova	Test Portfolio	\N	SIGRNY	\N	seed:visual	t	manual	f	f
c89a0735-890f-40f9-9251-f68619d4e4f5	GRNWD-5A	5A	GRNWD	1358 Broad Road	East Hartford	CT	06108	Nova	Test Portfolio	\N	GRNWD	\N	seed:visual	t	manual	f	f
c9bb1ee9-8cd1-46cc-b648-922b4f5e204f	EHART-1A	1A	EHART	1099 Washington Boulevard	Middletown	CT	06457	Nova	Test Portfolio	\N	EHART	\N	seed:visual	t	manual	f	f
ca176316-9a4b-42d6-b5fc-bc753b60ec27	ALBNY-4D	4D	ALBNY	1450 Albany Avenue	Bloomfield	CT	06002	Nova	Test Portfolio	\N	ALBNY	\N	seed:visual	t	manual	f	f
ca42d90d-9756-411e-ba7b-916e0e2a1992	FAIRVW-2B	2B	FAIRVW	1210 Wethersfield Road	Hartford	CT	06106	Nova	Test Portfolio	\N	FAIRVW	\N	seed:visual	t	manual	f	f
ca992c76-42a3-406c-b57b-7e4360046626	MNCHR-2B	2B	MNCHR	988 Main Street	East Hartford	CT	06108	Nova	Test Portfolio	\N	MNCHR	\N	seed:visual	t	manual	f	f
cb5dda09-2670-40de-9674-8c11030e7768	BRDST-4D	4D	BRDST	581 Albany Avenue	Wethersfield	CT	06109	Nova	Test Portfolio	\N	BRDST	\N	seed:visual	t	manual	f	f
cbfb4f71-e9c2-4f60-8f19-f9391adede47	PINE-1A	1A	PINE	17 Pine Street	Bloomfield	CT	06002	Nova	Test Portfolio	\N	PINE	\N	seed:visual	t	manual	f	f
cd001e32-88ee-49c8-9316-4263a06c936f	CDRHL-2B	2B	CDRHL	1580 Main Street	Hartford	CT	06106	Nova	Test Portfolio	\N	CDRHL	\N	seed:visual	t	manual	f	f
cd76e4c0-d083-48ba-8460-f285446888e1	FAIRVW-6B	6B	FAIRVW	1210 Wethersfield Road	Hartford	CT	06106	Nova	Test Portfolio	\N	FAIRVW	\N	seed:visual	t	manual	f	f
cf3d8c3d-f272-4433-8356-3500253eae9c	NBRIT-1A	1A	NBRIT	88 Arch Street	Bristol	CT	06010	Nova	Test Portfolio	\N	NBRIT	\N	seed:visual	t	manual	f	f
d00326c1-a9a6-416b-8128-4d1bd38353d7	ELM42-1A	1A	ELM42	42 Elm Street	Hartford	CT	06106	Nova	Test Portfolio	\N	ELM42	\N	seed:visual	t	manual	f	f
d043d1a2-e2f9-4305-aae9-f752569241b4	HLLSD-4D	4D	HLLSD	1395 Washington Boulevard	Bristol	CT	06010	Nova	Test Portfolio	\N	HLLSD	\N	seed:visual	t	manual	f	f
d0519464-39d9-4672-956c-314e2500067c	OAKRDG-4D	4D	OAKRDG	137 Park Avenue	New Britain	CT	06051	Nova	Test Portfolio	\N	OAKRDG	\N	seed:visual	t	manual	f	f
d4a9335d-af76-4c97-8887-2a1afd6a5fc1	NBRIT-6B	6B	NBRIT	88 Arch Street	Bristol	CT	06010	Nova	Test Portfolio	\N	NBRIT	\N	seed:visual	t	manual	f	f
d6219505-ce2f-49ac-a63f-d89419060dd5	WMAIN-5A	5A	WMAIN	211 Washington Boulevard	Wethersfield	CT	06109	Nova	Test Portfolio	\N	WMAIN	\N	seed:visual	t	manual	f	f
d717256e-a107-4afd-95c4-b56f127803eb	CPTL-5A	5A	CPTL	655 Franklin Boulevard	Bristol	CT	06010	Nova	Test Portfolio	\N	CPTL	\N	seed:visual	t	manual	f	f
d9a05bcf-3c0a-452e-87cb-debb7909b753	CPTL-2B	2B	CPTL	655 Franklin Boulevard	Bristol	CT	06010	Nova	Test Portfolio	\N	CPTL	\N	seed:visual	t	manual	f	f
dab66edc-76b7-438c-8dea-adcb690f658c	SIGRNY-2B	2B	SIGRNY	766 Broad Road	Manchester	CT	06040	Nova	Test Portfolio	\N	SIGRNY	\N	seed:visual	t	manual	f	f
daf8eda2-b9ef-48f2-852e-45ac41601840	ACTON-5A	5A	ACTON	15 Acton Place	Meriden	CT	06450	Nova	Test Portfolio	\N	ACTON	\N	seed:visual	t	manual	f	f
dbcbaf00-4af2-4e4c-8923-16c609381e84	TP22-5A	5A	TestProp22	22 Sample Avenue	Hartford	CT	06100	Nova	Test Portfolio	\N	TESTP22	\N	seed:visual	t	manual	f	f
deb6b733-c144-4294-988d-487dc010fd3f	BRSTL-2B	2B	BRSTL	877 Albany Avenue	New Britain	CT	06051	Nova	Test Portfolio	\N	BRSTL	\N	seed:visual	t	manual	f	f
df6325f9-98c0-4c19-9eb0-1708eb002a4a	SIGRNY-4D	4D	SIGRNY	766 Broad Road	Manchester	CT	06040	Nova	Test Portfolio	\N	SIGRNY	\N	seed:visual	t	manual	f	f
dff4f15a-b5dc-4d1d-8fcb-e3bb9df20bb9	CDRHL-4D	4D	CDRHL	1580 Main Street	Hartford	CT	06106	Nova	Test Portfolio	\N	CDRHL	\N	seed:visual	t	manual	f	f
e0bdcf04-1375-40d7-b2ec-24d6e3e224fd	MDLTN-1A	1A	MDLTN	951 Franklin Boulevard	Wethersfield	CT	06109	Nova	Test Portfolio	\N	MDLTN	\N	seed:visual	t	manual	f	f
e158ef6d-b6b7-4c10-a1ca-9f0d305387bb	TP10-3C	3C	TestProp10	10 Example Street	Hartford	CT	06100	Nova	Test Portfolio	\N	TESTP10	\N	seed:visual	t	manual	f	f
e2d26b76-f53d-4af2-84e6-437e32214d92	WHTMR-1A	1A	WHTMR	433 Park Avenue	Bloomfield	CT	06002	Nova	Test Portfolio	\N	WHTMR	\N	seed:visual	t	manual	f	f
e49fb7a3-d1c6-4597-bbc2-16d09414977c	WSHTN-1A	1A	WSHTN	1321 Park Avenue	Wethersfield	CT	06109	Nova	Test Portfolio	\N	WSHTN	\N	seed:visual	t	manual	f	f
e55d02d1-7848-4a1e-b7a8-009918225408	TP22-4C	4C	TestProp22	22 Sample Avenue	Hartford	CT	06100	Nova	Test Portfolio	\N	TESTP22	\N	seed:visual	t	manual	f	f
e849cb5e-79f8-44a6-883f-573b4c863cbf	MAPLE7-3C	3C	MAPLE7	7 Maple Avenue	Hartford	CT	06106	Nova	Test Portfolio	\N	MAPLE7	\N	seed:visual	t	manual	f	f
e8c4c583-87fe-4bb0-99bf-4c7ffa46660e	ACTON-3C	3C	ACTON	15 Acton Place	Meriden	CT	06450	Nova	Test Portfolio	\N	ACTON	\N	seed:visual	t	manual	f	f
e9d7ec43-1985-43a6-9abe-31804e9d8844	ELM42-3C	3C	ELM42	42 Elm Street	Hartford	CT	06106	Nova	Test Portfolio	\N	ELM42	\N	seed:visual	t	manual	f	f
ea275546-6b64-4b9a-ac35-532f4454dd58	GRNWD-4D	4D	GRNWD	1358 Broad Road	East Hartford	CT	06108	Nova	Test Portfolio	\N	GRNWD	\N	seed:visual	t	manual	f	f
eb144950-047a-4b73-842e-921c2d9d6c06	WSHTN-4D	4D	WSHTN	1321 Park Avenue	Wethersfield	CT	06109	Nova	Test Portfolio	\N	WSHTN	\N	seed:visual	t	manual	f	f
eb5e6067-948e-4d89-a6cc-768d4676a1b8	HLLSD-6B	6B	HLLSD	1395 Washington Boulevard	Bristol	CT	06010	Nova	Test Portfolio	\N	HLLSD	\N	seed:visual	t	manual	f	f
eb770e8e-8a59-44d5-85c7-be887f4055ee	BRDST-3C	3C	BRDST	581 Albany Avenue	Wethersfield	CT	06109	Nova	Test Portfolio	\N	BRDST	\N	seed:visual	t	manual	f	f
ebfb56d2-22fd-4a66-84a4-c181d0c17e3a	STANLY-3C	3C	STANLY	1062 Broad Road	Meriden	CT	06450	Nova	Test Portfolio	\N	STANLY	\N	seed:visual	t	manual	f	f
ed40bbdf-c1ba-4336-b9d0-9682d47fa717	WSHTN-2B	2B	WSHTN	1321 Park Avenue	Wethersfield	CT	06109	Nova	Test Portfolio	\N	WSHTN	\N	seed:visual	t	manual	f	f
ed842574-5c60-417e-a0db-3e7a6b375cc0	FRMGTN-4D	4D	FRMGTN	507 Washington Boulevard	New Britain	CT	06051	Nova	Test Portfolio	\N	FRMGTN	\N	seed:visual	t	manual	f	f
edfd51ff-8d0f-46b5-a089-f7fbac569092	ALDEN-6B	6B	ALDEN	248 Farmington Street	East Hartford	CT	06108	Nova	Test Portfolio	\N	ALDEN	\N	seed:visual	t	manual	f	f
ee8400aa-f825-49b3-bd7e-e2d523e26f19	MRDN-2B	2B	MRDN	914 Wethersfield Road	West Hartford	CT	06119	Nova	Test Portfolio	\N	MRDN	\N	seed:visual	t	manual	f	f
eea58bd6-ddbf-41c0-81df-e724e6e043ad	CMMRCL-1A	1A	CMMRCL	1284 Main Street	West Hartford	CT	06119	Nova	Test Portfolio	\N	CMMRCL	\N	seed:visual	t	manual	f	f
f012469c-ed6c-4e79-8439-cb9b3b12e660	BRDST-5A	5A	BRDST	581 Albany Avenue	Wethersfield	CT	06109	Nova	Test Portfolio	\N	BRDST	\N	seed:visual	t	manual	f	f
f0384ade-9542-4716-bdb8-9e9f1d2cbef5	SIGRNY-1A	1A	SIGRNY	766 Broad Road	Manchester	CT	06040	Nova	Test Portfolio	\N	SIGRNY	\N	seed:visual	t	manual	f	f
f0f1a898-58cb-4ac5-9460-3352db5de042	HMSTD-1A	1A	HMSTD	1617 Park Avenue	New Britain	CT	06051	Nova	Test Portfolio	\N	HMSTD	\N	seed:visual	t	manual	f	f
f12b8008-7343-4f85-9b00-e7193ae7f51b	TP22-7C	7C	TestProp22	22 Sample Avenue	Hartford	CT	06100	Nova	Test Portfolio	\N	TESTP22	\N	seed:visual	t	manual	f	f
f2059609-d146-43fd-a7fd-cea9bd4dace1	GRNWD-1A	1A	GRNWD	1358 Broad Road	East Hartford	CT	06108	Nova	Test Portfolio	\N	GRNWD	\N	seed:visual	t	manual	f	f
f29eb3cd-b707-456a-beb4-0a5f425c83da	ACTON-6B	6B	ACTON	15 Acton Place	Meriden	CT	06450	Nova	Test Portfolio	\N	ACTON	\N	seed:visual	t	manual	f	f
f33bfe73-fab9-4625-bcd4-2cbc8ad473d2	OAKRDG-5A	5A	OAKRDG	137 Park Avenue	New Britain	CT	06051	Nova	Test Portfolio	\N	OAKRDG	\N	seed:visual	t	manual	f	f
f4c3ca75-06cd-4c9d-bc44-ca88c53a1f4b	ALBNY-6B	6B	ALBNY	1450 Albany Avenue	Bloomfield	CT	06002	Nova	Test Portfolio	\N	ALBNY	\N	seed:visual	t	manual	f	f
f57ed93b-80a1-43d5-8bb0-0309e0aec0e4	MDLTN-2B	2B	MDLTN	951 Franklin Boulevard	Wethersfield	CT	06109	Nova	Test Portfolio	\N	MDLTN	\N	seed:visual	t	manual	f	f
f966f655-1b75-4f46-9214-5766e47b0e58	BRDST-2B	2B	BRDST	581 Albany Avenue	Wethersfield	CT	06109	Nova	Test Portfolio	\N	BRDST	\N	seed:visual	t	manual	f	f
fab3c27c-9315-49cb-902b-7d4766063330	CDRHL-1A	1A	CDRHL	1580 Main Street	Hartford	CT	06106	Nova	Test Portfolio	\N	CDRHL	\N	seed:visual	t	manual	f	f
facf7f57-13dd-4ffe-8bc7-5912a004a6ad	TP10-4C	4C	TestProp10	10 Example Street	Hartford	CT	06100	Nova	Test Portfolio	\N	TESTP10	\N	seed:visual	t	manual	f	f
fb12e8d4-7d0d-4a88-bc0a-145bf25a54f2	ALDEN-3C	3C	ALDEN	248 Farmington Street	East Hartford	CT	06108	Nova	Test Portfolio	\N	ALDEN	\N	seed:visual	t	manual	f	f
fcf87f0d-090d-4a65-b1a8-01b0388bb65b	ASYLM-3C	3C	ASYLM	692 Main Street	Meriden	CT	06450	Nova	Test Portfolio	\N	ASYLM	\N	seed:visual	t	manual	f	f
fe6849bf-1e3a-46f1-8264-84ba362dd028	TP22-7D	7D	TestProp22	22 Sample Avenue	Hartford	CT	06100	Nova	Test Portfolio	\N	TESTP22	\N	seed:visual	t	manual	f	f
ff274261-ba31-42c3-8a40-b6a9208ae4e9	ASYLM-5A	5A	ASYLM	692 Main Street	Meriden	CT	06450	Nova	Test Portfolio	\N	ASYLM	\N	seed:visual	t	manual	f	f
ff42c402-994e-407d-9b5a-f1a59a1bdb39	WHTMR-5A	5A	WHTMR	433 Park Avenue	Bloomfield	CT	06002	Nova	Test Portfolio	\N	WHTMR	\N	seed:visual	t	manual	f	f
\.

COPY public.payroll_wc_types (name, rate_per_100, note) FROM stdin;
Clerical Office	0.0530	Property managers
Maintenance or other	1.4710	Payroll departments
\.

COPY public.perm_catalog (key, kind, module, area_key, record, label, description, sensitive, sort, limited_cap, derived, source, need, needs, default_off, with_module) FROM stdin;
admin.ai	area	admin	\N	\N	AI settings & usage	The monthly AI cap, models and the usage log.	f	26	\N	t	insurance.renewals.reminders	\N	\N	f	f
admin.ai.ai_settings.model_light	field	admin	admin.ai	AI settings	Model light	\N	f	20411	\N	t	insurance.renewals.reminders	\N	\N	f	f
admin.ai.ai_settings.model_read	field	admin	admin.ai	AI settings	Model read	\N	f	20410	\N	t	insurance.renewals.reminders	\N	\N	f	f
admin.ai.ai_settings.monthly_cap_usd	field	admin	admin.ai	AI settings	Monthly cap usd	\N	f	20409	\N	t	insurance.renewals.reminders	\N	\N	f	f
admin.ai.ai_settings.reading_active	field	admin	admin.ai	AI settings	Reading active	\N	f	20408	\N	t	insurance.renewals.reminders	\N	\N	f	f
admin.ai.ai_usage.at	field	admin	admin.ai	AI call	At	\N	f	20508	\N	t	insurance.renewals.reminders	\N	\N	f	f
admin.ai.ai_usage.cost_usd	field	admin	admin.ai	AI call	Cost usd	\N	f	20511	\N	t	insurance.renewals.reminders	\N	\N	f	f
admin.ai.ai_usage.error	field	admin	admin.ai	AI call	Error	\N	f	20513	\N	t	insurance.renewals.reminders	\N	\N	f	f
admin.ai.ai_usage.model	field	admin	admin.ai	AI call	Model	\N	f	20510	\N	t	insurance.renewals.reminders	\N	\N	f	f
admin.ai.ai_usage.ok	field	admin	admin.ai	AI call	Ok	\N	f	20512	\N	t	insurance.renewals.reminders	\N	\N	f	f
admin.ai.ai_usage.purpose	field	admin	admin.ai	AI call	Purpose	\N	f	20509	\N	t	insurance.renewals.reminders	\N	\N	f	f
admin.changelog	page	admin	\N	\N	Change log	Every change in every section, who made it and when.	f	148	part	f	\N	\N	\N	f	f
admin.changelog.admin	part	admin	admin.changelog	\N	Administration changes	Changes to people, invitations and sign-in times.	f	153	\N	f	\N	\N	\N	f	f
admin.changelog.collections	part	admin	admin.changelog	\N	Collections changes	Changes to cases, review decisions and Collections setup. Balances and tenant identity need their own parts.	f	151	\N	f	\N	\N	\N	f	f
admin.changelog.compliance	part	admin	admin.changelog	\N	Compliance changes	Changes to make-ready plans, crews, move-out reasons and Compliance setup.	f	152	\N	f	\N	\N	\N	f	f
admin.changelog.insurance	part	admin	admin.changelog	\N	Insurance changes	Every change to Insurance records.	f	149	\N	f	\N	\N	\N	f	f
admin.changelog.inventory	part	admin	admin.changelog	\N	Inventory changes	Changes to Inventory’s catalog, purchases, appliances, entries and runs. Costs need Billing.	f	520	\N	f	\N	\N	\N	f	f
admin.changelog.leasing	part	admin	admin.changelog	\N	Leasing changes	Changes to leads and Leasing setup.	f	410	\N	f	\N	\N	\N	f	f
admin.changelog.payroll	part	admin	admin.changelog	\N	Payroll changes	Every change to Payroll records. Values need Pay and rates.	f	150	\N	f	\N	\N	\N	f	f
admin.deactivate	action	admin	admin.people	\N	Switch people off	Turns a person’s access to the portal off or back on.	f	143	\N	f	\N	\N	edit	f	f
admin.invite	action	admin	admin.people	\N	Invite people	Sends, resends and revokes invitations, and sends password resets.	f	142	\N	f	\N	\N	view	f	f
admin.people	page	admin	\N	\N	People	Who has an account, their details and invitations.	f	138	\N	f	\N	\N	\N	f	f
admin.people.invitations	part	admin	admin.people	\N	Invitations	Who has been invited and what they will have.	f	140	\N	f	\N	\N	\N	f	f
admin.people.people	part	admin	admin.people	\N	People	Who has an account and their details.	f	139	\N	f	\N	\N	\N	f	f
admin.people.profiles.active	field	admin	admin.people	Person	Active	\N	f	19810	\N	t	admin.people.people	\N	\N	f	f
admin.people.profiles.email	field	admin	admin.people	Person	Email	\N	f	19809	\N	t	admin.people.people	\N	\N	f	f
admin.people.profiles.full_name	field	admin	admin.people	Person	Full name	\N	f	19808	\N	t	admin.people.people	\N	\N	f	f
admin.people.profiles.last_sign_in_at	field	admin	admin.people	Person	Last sign in at	\N	f	19811	\N	t	admin.people.people	\N	\N	f	f
admin.people.signup_invites.claimed_at	field	admin	admin.people	Invitation	Claimed at	\N	f	19912	\N	t	admin.people.invitations	\N	\N	f	f
admin.people.signup_invites.email	field	admin	admin.people	Invitation	Email	\N	f	19908	\N	t	admin.people.invitations	\N	\N	f	f
admin.people.signup_invites.expires_at	field	admin	admin.people	Invitation	Expires at	\N	f	19911	\N	t	admin.people.invitations	\N	\N	f	f
admin.people.signup_invites.full_name	field	admin	admin.people	Invitation	Full name	\N	f	19909	\N	t	admin.people.invitations	\N	\N	f	f
admin.people.signup_invites.note	field	admin	admin.people	Invitation	Note	\N	f	19910	\N	t	admin.people.invitations	\N	\N	f	f
admin.people.signup_invites.revoked_at	field	admin	admin.people	Invitation	Revoked at	\N	f	19913	\N	t	admin.people.invitations	\N	\N	f	f
admin.permissions	page	admin	\N	\N	Permissions and roles	Edit here means managing everyone’s access: pages, parts, Pay and rates, roles and property limits.	f	143	\N	f	\N	\N	\N	f	f
admin.permissions.jobs	part	admin	admin.permissions	\N	Jobs	Who does each step and is named in emails.	f	146	\N	f	\N	\N	\N	f	f
admin.permissions.people	part	admin	admin.permissions	\N	Each person’s access	Pages, parts, Pay and rates, the reviewer switch and property limits.	f	144	\N	f	\N	\N	\N	f	f
admin.permissions.roles	part	admin	admin.permissions	\N	Roles	The saved roles people start from.	f	145	\N	f	\N	\N	\N	f	f
admin.permissions.ties	part	admin	admin.permissions	\N	Property ties	Which Rent Manager property each portal property is, and the AppWork and Payroll name links.	f	147	\N	f	\N	\N	\N	f	f
admin.properties	area	admin	\N	\N	Properties & entities	The shared list of properties, buildings, entities and GL accounts every module uses.	f	25	view	t	insurance.lists.properties	\N	\N	f	f
admin.properties.buildings.active	field	admin	admin.properties	Building	Active	\N	f	20112	view	t	insurance.lists.properties	\N	\N	f	f
admin.properties.buildings.city	field	admin	admin.properties	Building	City	\N	f	20109	view	t	insurance.lists.properties	\N	\N	f	f
admin.properties.buildings.name	field	admin	admin.properties	Building	Name	\N	f	20108	view	t	insurance.lists.properties	\N	\N	f	f
admin.properties.buildings.note	field	admin	admin.properties	Building	Note	\N	f	20111	view	t	insurance.lists.properties	\N	\N	f	f
admin.properties.buildings.unit_count	field	admin	admin.properties	Building	Unit count	\N	f	20110	view	t	insurance.lists.properties	\N	\N	f	f
admin.properties.entities.active	field	admin	admin.properties	Entity	Active	\N	f	20209	view	t	insurance.lists.types	\N	\N	f	f
admin.properties.entities.name	field	admin	admin.properties	Entity	Name	\N	f	20208	view	t	insurance.lists.types	\N	\N	f	f
admin.properties.gl_accounts.active	field	admin	admin.properties	GL account	Active	\N	f	20312	view	t	insurance.lists.types	\N	\N	f	f
admin.properties.gl_accounts.name	field	admin	admin.properties	GL account	Name	\N	f	20309	view	t	insurance.lists.types	\N	\N	f	f
admin.properties.gl_accounts.number	field	admin	admin.properties	GL account	Number	\N	f	20308	view	t	insurance.lists.types	\N	\N	f	f
admin.properties.gl_accounts.parent	field	admin	admin.properties	GL account	Parent	\N	f	20311	view	t	insurance.lists.types	\N	\N	f	f
admin.properties.gl_accounts.postable	field	admin	admin.properties	GL account	Postable	\N	f	20310	view	t	insurance.lists.types	\N	\N	f	f
admin.properties.properties.active	field	admin	admin.properties	Property	Active	\N	f	20013	view	t	insurance.lists.properties	\N	\N	f	f
admin.properties.properties.city	field	admin	admin.properties	Property	City	\N	f	20010	view	t	insurance.lists.properties	\N	\N	f	f
admin.properties.properties.in_rent_manager	field	admin	admin.properties	Property	In rent manager	\N	f	20015	view	t	insurance.lists.properties	\N	\N	f	f
admin.properties.properties.name	field	admin	admin.properties	Property	Name	\N	f	20008	view	t	insurance.lists.properties	\N	\N	f	f
admin.properties.properties.payroll_short_name	field	admin	admin.properties	Property	Payroll short name	\N	f	20016	view	t	insurance.lists.properties	\N	\N	f	f
admin.properties.properties.state	field	admin	admin.properties	Property	State	\N	f	20011	view	t	insurance.lists.properties	\N	\N	f	f
admin.properties.properties.street	field	admin	admin.properties	Property	Street	\N	f	20009	view	t	insurance.lists.properties	\N	\N	f	f
admin.properties.properties.unit_count	field	admin	admin.properties	Property	Unit count	\N	f	20014	view	t	insurance.lists.properties	\N	\N	f	f
admin.properties.properties.zip	field	admin	admin.properties	Property	Zip	\N	f	20012	view	t	insurance.lists.properties	\N	\N	f	f
collections.cases	page	collections	\N	\N	NTQ and legal cases	Each case: its history, balance, letters and filings, notes and calls.	f	88	\N	f	\N	\N	\N	f	f
collections.cases.balances	part	collections	collections.cases	\N	Balances and ledger	What the tenant owes, and their Rent Manager ledger.	f	90	\N	f	\N	\N	\N	f	f
collections.cases.calls	part	collections	collections.cases	\N	Notes and calls	Typed notes and phone calls with the tenant.	f	93	\N	f	\N	\N	\N	f	f
collections.cases.collections_calls.action_required	field	collections	collections.cases	Phone call	Action required	\N	f	18221	\N	t	collections.cases.calls	\N	\N	f	f
collections.cases.collections_calls.at	field	collections	collections.cases	Phone call	At	\N	f	18208	\N	t	collections.cases.calls	\N	\N	f	f
collections.cases.collections_calls.direction	field	collections	collections.cases	Phone call	Direction	\N	f	18209	\N	t	collections.cases.calls	\N	\N	f	f
collections.cases.collections_calls.purpose	field	collections	collections.cases	Phone call	Purpose	\N	f	18218	\N	t	collections.cases.calls	\N	\N	f	f
collections.cases.collections_calls.recorded	field	collections	collections.cases	Phone call	Recorded	\N	t	18215	\N	t	collections.cases.calls	\N	\N	f	f
collections.cases.collections_calls.scores	field	collections	collections.cases	Phone call	Scores	\N	f	18220	\N	t	collections.cases.calls	\N	\N	f	f
collections.cases.collections_calls.sentiment	field	collections	collections.cases	Phone call	Sentiment	\N	f	18219	\N	t	collections.cases.calls	\N	\N	f	f
collections.cases.collections_calls.staff_name	field	collections	collections.cases	Phone call	Staff name	\N	f	18211	\N	t	collections.cases.calls	\N	\N	f	f
collections.cases.collections_calls.staff_number	field	collections	collections.cases	Phone call	Staff number	\N	f	18212	\N	t	collections.cases.calls	\N	\N	f	f
collections.cases.collections_calls.status	field	collections	collections.cases	Phone call	Status	\N	f	18213	\N	t	collections.cases.calls	\N	\N	f	f
collections.cases.collections_calls.summary	field	collections	collections.cases	Phone call	Summary	\N	f	18217	\N	t	collections.cases.calls	\N	\N	f	f
collections.cases.collections_calls.talk_sec	field	collections	collections.cases	Phone call	Talk time	\N	f	18214	\N	t	collections.cases.calls	\N	\N	f	f
collections.cases.collections_calls.tenant_number	field	collections	collections.cases	Phone call	Tenant number	\N	t	18210	\N	t	collections.cases.calls	\N	\N	f	f
collections.cases.collections_calls.transcript	field	collections	collections.cases	Phone call	Transcript	\N	t	18216	\N	t	collections.cases.calls	\N	\N	f	f
collections.cases.collections_cases.approved_on	field	collections	collections.cases	Case	Approved on	\N	f	18019	\N	t	collections.cases.details	\N	\N	f	f
collections.cases.collections_cases.audit_ok	field	collections	collections.cases	Case	Audit ok	\N	f	18028	\N	t	collections.cases.details	\N	\N	f	f
collections.cases.collections_cases.balance_at_ntq	field	collections	collections.cases	Case	Balance at ntq	\N	f	18016	\N	t	collections.cases.balances	\N	\N	f	f
collections.cases.collections_cases.closed_on	field	collections	collections.cases	Case	Closed on	\N	f	18037	\N	t	collections.cases.details	\N	\N	f	f
collections.cases.collections_cases.court	field	collections	collections.cases	Case	Court	\N	f	18031	\N	t	collections.cases.details	\N	\N	f	f
collections.cases.collections_cases.dnq_override	field	collections	collections.cases	Case	Do-not-NTQ override	\N	f	18038	\N	t	collections.cases.details	\N	\N	f	f
collections.cases.collections_cases.docket_no	field	collections	collections.cases	Case	Docket no	\N	f	18030	\N	t	collections.cases.details	\N	\N	f	f
collections.cases.collections_cases.hold_until	field	collections	collections.cases	Case	Hold until	\N	f	18026	\N	t	collections.cases.details	\N	\N	f	f
collections.cases.collections_cases.invalid_on	field	collections	collections.cases	Case	Invalid on	\N	f	18033	\N	t	collections.cases.details	\N	\N	f	f
collections.cases.collections_cases.invalid_reason	field	collections	collections.cases	Case	Invalid reason	\N	f	18034	\N	t	collections.cases.details	\N	\N	f	f
collections.cases.collections_cases.issued_on	field	collections	collections.cases	Case	Issued on	\N	f	18020	\N	t	collections.cases.details	\N	\N	f	f
collections.cases.collections_cases.location_name	field	collections	collections.cases	Case	Location name	\N	f	18009	\N	t	collections.cases.details	\N	\N	f	f
collections.cases.collections_cases.manager_name	field	collections	collections.cases	Case	Manager name	\N	f	18015	\N	t	collections.cases.details	\N	\N	f	f
collections.cases.collections_cases.name	field	collections	collections.cases	Case	Name	\N	f	18011	\N	t	collections.cases.details	\N	\N	f	f
collections.cases.collections_cases.outcome	field	collections	collections.cases	Case	Outcome	\N	f	18036	\N	t	collections.cases.details	\N	\N	f	f
collections.cases.collections_cases.owed_now	field	collections	collections.cases	Case	Owed now	\N	f	18017	\N	t	collections.cases.balances	\N	\N	f	f
collections.cases.collections_cases.prequit_sent_on	field	collections	collections.cases	Case	Prequit sent on	\N	f	18027	\N	t	collections.cases.details	\N	\N	f	f
collections.cases.collections_cases.property_name	field	collections	collections.cases	Case	Property name	\N	f	18013	\N	t	collections.cases.details	\N	\N	f	f
collections.cases.collections_cases.property_short	field	collections	collections.cases	Case	Property short	\N	f	18012	\N	t	collections.cases.details	\N	\N	f	f
collections.cases.collections_cases.quit_on	field	collections	collections.cases	Case	Quit on	\N	f	18024	\N	t	collections.cases.details	\N	\N	f	f
collections.cases.collections_cases.quit_overridden	field	collections	collections.cases	Case	Quit overridden	\N	f	18025	\N	t	collections.cases.details	\N	\N	f	f
collections.cases.collections_cases.reinstatement_sent_on	field	collections	collections.cases	Case	Reinstatement sent on	\N	f	18035	\N	t	collections.cases.details	\N	\N	f	f
collections.cases.collections_cases.rent	field	collections	collections.cases	Case	Rent	\N	f	18018	\N	t	collections.cases.balances	\N	\N	f	f
collections.cases.collections_cases.sent_attorney_on	field	collections	collections.cases	Case	Sent attorney on	\N	f	18029	\N	t	collections.cases.details	\N	\N	f	f
collections.cases.collections_cases.sent_marshal_on	field	collections	collections.cases	Case	Sent marshal on	\N	f	18022	\N	t	collections.cases.details	\N	\N	f	f
collections.cases.collections_cases.served_on	field	collections	collections.cases	Case	Served on	\N	f	18023	\N	t	collections.cases.details	\N	\N	f	f
collections.cases.collections_cases.signed_on	field	collections	collections.cases	Case	Signed on	\N	f	18021	\N	t	collections.cases.details	\N	\N	f	f
collections.cases.collections_cases.status	field	collections	collections.cases	Case	Status	\N	f	18008	\N	t	collections.cases.details	\N	\N	f	f
collections.cases.collections_cases.stip	field	collections	collections.cases	Case	Stip	\N	f	18032	\N	t	collections.cases.details	\N	\N	f	f
collections.cases.collections_cases.tenant_display_id	field	collections	collections.cases	Case	Tenant ID	\N	f	18010	\N	t	collections.cases.details	\N	\N	f	f
collections.cases.collections_cases.unit	field	collections	collections.cases	Case	Unit	\N	f	18014	\N	t	collections.cases.details	\N	\N	f	f
collections.cases.collections_court_docs.added_at	field	collections	collections.cases	Court document	Added at	\N	f	18313	\N	t	collections.cases.filings	\N	\N	f	f
collections.cases.collections_court_docs.filed_on	field	collections	collections.cases	Court document	Filed on	\N	f	18309	\N	t	collections.cases.filings	\N	\N	f	f
collections.cases.collections_court_docs.link	field	collections	collections.cases	Court document	Link	\N	f	18311	\N	t	collections.cases.filings	\N	\N	f	f
collections.cases.collections_court_docs.source	field	collections	collections.cases	Court document	Source	\N	f	18310	\N	t	collections.cases.filings	\N	\N	f	f
collections.cases.collections_court_docs.summary	field	collections	collections.cases	Court document	Summary	\N	f	18312	\N	t	collections.cases.filings	\N	\N	f	f
collections.cases.collections_court_docs.title	field	collections	collections.cases	Court document	Title	\N	f	18308	\N	t	collections.cases.filings	\N	\N	f	f
collections.cases.collections_events.at	field	collections	collections.cases	Case activity	At	\N	f	18108	\N	t	collections.cases.details	\N	\N	f	f
collections.cases.collections_events.kind	field	collections	collections.cases	Case activity	Kind	\N	f	18109	\N	t	collections.cases.details	\N	\N	f	f
collections.cases.collections_events.text	field	collections	collections.cases	Case activity	Text	\N	f	18110	\N	t	collections.cases.details	\N	\N	f	f
collections.cases.collections_events.undone_at	field	collections	collections.cases	Case activity	Undone at	\N	f	18111	\N	t	collections.cases.details	\N	\N	f	f
collections.cases.collections_rm_writes.at	field	collections	collections.cases	Rent Manager write	At	\N	f	18408	\N	t	collections.cases.details	\N	\N	f	f
collections.cases.collections_rm_writes.error	field	collections	collections.cases	Rent Manager write	Error	\N	f	18412	\N	t	collections.cases.details	\N	\N	f	f
collections.cases.collections_rm_writes.method	field	collections	collections.cases	Rent Manager write	Method	\N	f	18410	\N	t	collections.cases.details	\N	\N	f	f
collections.cases.collections_rm_writes.note	field	collections	collections.cases	Rent Manager write	Note	\N	f	18413	\N	t	collections.cases.details	\N	\N	f	f
collections.cases.collections_rm_writes.ok	field	collections	collections.cases	Rent Manager write	Ok	\N	f	18411	\N	t	collections.cases.details	\N	\N	f	f
collections.cases.collections_rm_writes.step	field	collections	collections.cases	Rent Manager write	Step	\N	f	18409	\N	t	collections.cases.details	\N	\N	f	f
collections.cases.data.ledger	field	collections	collections.cases	Case	Tenant ledger from Rent Manager	\N	f	20809	\N	t	collections.cases.balances	\N	\N	f	f
collections.cases.data.tenant_ssn_dob	field	collections	collections.cases	Case	Tenant SSN and date of birth	\N	t	20808	\N	t	collections.cases.identity	\N	\N	f	f
collections.cases.details	part	collections	collections.cases	\N	Case details and history	Who, where, the case’s journey and its activity.	f	89	\N	f	\N	\N	\N	f	f
collections.cases.filings	part	collections	collections.cases	\N	Letters and filings	NTQ and reinstatement letters, court documents, stipulations, the attorney file.	f	91	\N	f	\N	\N	\N	f	f
collections.cases.identity	part	collections	collections.cases	\N	Tenant identity (SSN, date of birth)	Whether Rent Manager has the tenant’s SSN and date of birth, which the attorney needs to file.	f	92	\N	f	\N	\N	\N	t	f
collections.fix_payments	action	collections	collections.payments	\N	Fix in Rent Manager	Reallocates the payments in Rent Manager.	f	107	\N	f	\N	\N	edit	f	f
collections.import_sheet	action	collections	collections.review	\N	Import the sheet	Brings in rows from the old Google Sheet.	f	104	\N	f	\N	\N	edit	f	f
collections.payments	page	collections	\N	\N	Online payments	Online payments that landed on the wrong charge.	f	104	\N	f	\N	\N	\N	f	f
collections.payments.checks	part	collections	collections.payments	\N	Allocation checks	Online payments that landed on the wrong charge, before and after.	f	105	\N	f	\N	\N	\N	f	f
collections.payments.collections_alloc_groups.decided_at	field	collections	collections.payments	Online payment	Decided at	\N	f	18820	\N	t	collections.payments.checks	\N	\N	f	f
collections.payments.collections_alloc_groups.issues	field	collections	collections.payments	Online payment	Issues	\N	f	18817	\N	t	collections.payments.checks	\N	\N	f	f
collections.payments.collections_alloc_groups.location_name	field	collections	collections.payments	Online payment	Location name	\N	f	18809	\N	t	collections.payments.checks	\N	\N	f	f
collections.payments.collections_alloc_groups.manager_name	field	collections	collections.payments	Online payment	Manager name	\N	f	18814	\N	t	collections.payments.checks	\N	\N	f	f
collections.payments.collections_alloc_groups.month	field	collections	collections.payments	Online payment	Month	\N	f	18808	\N	t	collections.payments.checks	\N	\N	f	f
collections.payments.collections_alloc_groups.name	field	collections	collections.payments	Online payment	Name	\N	f	18810	\N	t	collections.payments.checks	\N	\N	f	f
collections.payments.collections_alloc_groups.note	field	collections	collections.payments	Online payment	Note	\N	f	18819	\N	t	collections.payments.checks	\N	\N	f	f
collections.payments.collections_alloc_groups.payments	field	collections	collections.payments	Online payment	Payments	\N	f	18815	\N	t	collections.payments.checks	\N	\N	f	f
collections.payments.collections_alloc_groups.property_name	field	collections	collections.payments	Online payment	Property name	\N	f	18812	\N	t	collections.payments.checks	\N	\N	f	f
collections.payments.collections_alloc_groups.property_short	field	collections	collections.payments	Online payment	Property short	\N	f	18811	\N	t	collections.payments.checks	\N	\N	f	f
collections.payments.collections_alloc_groups.status	field	collections	collections.payments	Online payment	Status	\N	f	18818	\N	t	collections.payments.checks	\N	\N	f	f
collections.payments.collections_alloc_groups.summary	field	collections	collections.payments	Online payment	Summary	\N	f	18816	\N	t	collections.payments.checks	\N	\N	f	f
collections.payments.collections_alloc_groups.unit	field	collections	collections.payments	Online payment	Unit	\N	f	18813	\N	t	collections.payments.checks	\N	\N	f	f
collections.performance	page	collections	\N	\N	Collections performance	The daily collections figures and who they are shared with.	f	107	part	f	\N	\N	\N	f	f
collections.performance.collections_dashboard_runs.as_of	field	collections	collections.performance	Performance read	As of	\N	f	18908	part	t	collections.performance.figures	\N	\N	f	f
collections.performance.collections_dashboard_runs.counts	field	collections	collections.performance	Performance read	Counts	\N	f	18913	part	t	collections.performance.figures	\N	\N	f	f
collections.performance.collections_dashboard_runs.error	field	collections	collections.performance	Performance read	Error	\N	f	18915	part	t	collections.performance.figures	\N	\N	f	f
collections.performance.collections_dashboard_runs.finished_at	field	collections	collections.performance	Performance read	Finished at	\N	f	18911	part	t	collections.performance.figures	\N	\N	f	f
collections.performance.collections_dashboard_runs.issues	field	collections	collections.performance	Performance read	Issues	\N	f	18914	part	t	collections.performance.figures	\N	\N	f	f
collections.performance.collections_dashboard_runs.started_at	field	collections	collections.performance	Performance read	Started at	\N	f	18910	part	t	collections.performance.figures	\N	\N	f	f
collections.performance.collections_dashboard_runs.status	field	collections	collections.performance	Performance read	Status	\N	f	18912	part	t	collections.performance.figures	\N	\N	f	f
collections.performance.collections_dashboard_runs.trigger	field	collections	collections.performance	Performance read	Trigger	\N	f	18909	part	t	collections.performance.figures	\N	\N	f	f
collections.performance.figures	part	collections	collections.performance	\N	Collections figures	The daily collections figures.	f	108	\N	f	\N	\N	\N	f	f
collections.performance.issues	part	collections	collections.performance	\N	Data problems	What the last read couldn’t use.	f	110	\N	f	\N	\N	\N	f	f
collections.performance.subsidy	part	collections	collections.performance	\N	Subsidy figures	Section 8 and subsidy figures.	f	109	\N	f	\N	\N	\N	f	f
collections.refresh	action	collections	collections.performance	\N	Refresh now	Reads Rent Manager again now.	f	113	\N	f	\N	\N	view	f	f
collections.review_read	action	collections	collections.review	\N	Read Rent Manager now	Pulls the review list again, or previews it.	f	103	\N	f	\N	\N	edit	f	f
collections.review_rm	action	collections	collections.review	\N	Start NTQs and intakes in Rent Manager	Choosing NTQ or intake issues it in Rent Manager.	f	102	\N	f	\N	\N	edit	f	f
collections.review	page	collections	\N	\N	Monthly review	The monthly list of tenants who owe, and the decision on each.	f	97	\N	f	\N	\N	\N	f	f
collections.review.collections_cycles.month	field	collections	collections.review	Monthly review	Month	\N	f	18508	\N	t	collections.review.list	\N	\N	f	f
collections.review.collections_cycles.note	field	collections	collections.review	Monthly review	Note	\N	f	18511	\N	t	collections.review.list	\N	\N	f	f
collections.review.collections_cycles.pulled_at	field	collections	collections.review	Monthly review	Pulled at	\N	f	18509	\N	t	collections.review.list	\N	\N	f	f
collections.review.collections_cycles.tenant_count	field	collections	collections.review	Monthly review	Tenant count	\N	f	18510	\N	t	collections.review.list	\N	\N	f	f
collections.review.collections_reviews.balance	field	collections	collections.review	Tenant in review	Balance	\N	f	18616	\N	t	collections.review.list	\N	\N	f	f
collections.review.collections_reviews.contacts_30	field	collections	collections.review	Tenant in review	Contacts, last 30 days	\N	f	18623	\N	t	collections.review.list	\N	\N	f	f
collections.review.collections_reviews.decided_at	field	collections	collections.review	Tenant in review	Decided at	\N	f	18634	\N	t	collections.review.list	\N	\N	f	f
collections.review.collections_reviews.decision_note	field	collections	collections.review	Tenant in review	Decision note	\N	f	18635	\N	t	collections.review.list	\N	\N	f	f
collections.review.collections_reviews.decision	field	collections	collections.review	Tenant in review	Decision	\N	f	18632	\N	t	collections.review.list	\N	\N	f	f
collections.review.collections_reviews.do_not_ntq	field	collections	collections.review	Tenant in review	Do not ntq	\N	f	18626	\N	t	collections.review.list	\N	\N	f	f
collections.review.collections_reviews.in_case	field	collections	collections.review	Tenant in review	In case	\N	f	18631	\N	t	collections.review.list	\N	\N	f	f
collections.review.collections_reviews.last_contact_on	field	collections	collections.review	Tenant in review	Last contact on	\N	f	18624	\N	t	collections.review.list	\N	\N	f	f
collections.review.collections_reviews.location_name	field	collections	collections.review	Tenant in review	Location name	\N	f	18608	\N	t	collections.review.list	\N	\N	f	f
collections.review.collections_reviews.manager_name	field	collections	collections.review	Tenant in review	Manager name	\N	f	18614	\N	t	collections.review.list	\N	\N	f	f
collections.review.collections_reviews.name	field	collections	collections.review	Tenant in review	Name	\N	f	18610	\N	t	collections.review.list	\N	\N	f	f
collections.review.collections_reviews.notes	field	collections	collections.review	Tenant in review	Notes	\N	f	18627	\N	t	collections.review.list	\N	\N	f	f
collections.review.collections_reviews.on_time_6	field	collections	collections.review	Tenant in review	On time, last 6 months	\N	f	18621	\N	t	collections.review.list	\N	\N	f	f
collections.review.collections_reviews.owed	field	collections	collections.review	Tenant in review	Owed	\N	f	18617	\N	t	collections.review.list	\N	\N	f	f
collections.review.collections_reviews.paid_months_6	field	collections	collections.review	Tenant in review	Months paid, last 6	\N	f	18622	\N	t	collections.review.list	\N	\N	f	f
collections.review.collections_reviews.paid_this_month	field	collections	collections.review	Tenant in review	Paid this month	\N	f	18619	\N	t	collections.review.list	\N	\N	f	f
collections.review.collections_reviews.payments_this_month	field	collections	collections.review	Tenant in review	Payments this month	\N	f	18620	\N	t	collections.review.list	\N	\N	f	f
collections.review.collections_reviews.promise	field	collections	collections.review	Tenant in review	Promise	\N	f	18625	\N	t	collections.review.list	\N	\N	f	f
collections.review.collections_reviews.property_name	field	collections	collections.review	Tenant in review	Property name	\N	f	18612	\N	t	collections.review.list	\N	\N	f	f
collections.review.collections_reviews.property_short	field	collections	collections.review	Tenant in review	Property short	\N	f	18611	\N	t	collections.review.list	\N	\N	f	f
collections.review.collections_reviews.rec_reason	field	collections	collections.review	Tenant in review	Rec reason	\N	f	18629	\N	t	collections.review.list	\N	\N	f	f
collections.review.collections_reviews.rec_wait_until	field	collections	collections.review	Tenant in review	Rec wait until	\N	f	18630	\N	t	collections.review.list	\N	\N	f	f
collections.review.collections_reviews.recommendation	field	collections	collections.review	Tenant in review	Recommendation	\N	f	18628	\N	t	collections.review.list	\N	\N	f	f
collections.review.collections_reviews.rent	field	collections	collections.review	Tenant in review	Rent	\N	f	18615	\N	t	collections.review.list	\N	\N	f	f
collections.review.collections_reviews.section8	field	collections	collections.review	Tenant in review	Section 8	\N	f	18618	\N	t	collections.review.list	\N	\N	f	f
collections.review.collections_reviews.tenant_display_id	field	collections	collections.review	Tenant in review	Tenant ID	\N	f	18609	\N	t	collections.review.list	\N	\N	f	f
collections.review.collections_reviews.unit	field	collections	collections.review	Tenant in review	Unit	\N	f	18613	\N	t	collections.review.list	\N	\N	f	f
collections.review.collections_reviews.wait_until	field	collections	collections.review	Tenant in review	Wait until	\N	f	18633	\N	t	collections.review.list	\N	\N	f	f
collections.review.collections_sheet_import.docket	field	collections	collections.review	Sheet import row	Docket	\N	f	18712	\N	t	collections.review.sheet	\N	\N	f	f
collections.review.collections_sheet_import.note	field	collections	collections.review	Sheet import row	Note	\N	f	18711	\N	t	collections.review.sheet	\N	\N	f	f
collections.review.collections_sheet_import.row_no	field	collections	collections.review	Sheet import row	Row no	\N	f	18709	\N	t	collections.review.sheet	\N	\N	f	f
collections.review.collections_sheet_import.status	field	collections	collections.review	Sheet import row	Status	\N	f	18710	\N	t	collections.review.sheet	\N	\N	f	f
collections.review.collections_sheet_import.tab	field	collections	collections.review	Sheet import row	Tab	\N	f	18708	\N	t	collections.review.sheet	\N	\N	f	f
collections.review.list	part	collections	collections.review	\N	The list and decisions	Who owes, what the portal suggests, and the decision on each.	f	98	\N	f	\N	\N	\N	f	f
collections.review.sheet	part	collections	collections.review	\N	Sheet import	Rows from the old Google Sheet.	f	100	\N	f	\N	\N	\N	f	f
collections.review.tenant	part	collections	collections.review	\N	Tenant details	Why they are listed: notes, files, ledger and calls.	f	99	\N	f	\N	\N	\N	f	f
collections.send_attorney	action	collections	collections.cases	\N	Send to the attorney	Hands the case to the attorney and emails them.	f	96	\N	f	\N	\N	edit	f	f
collections.send_email	action	collections	collections.cases	\N	Send emails	Marshal, PM, call-list and test emails.	f	97	\N	f	\N	\N	edit	f	f
collections.settings	page	collections	\N	\N	Collections setup	Every Collections setting, one section at a time.	f	113	view	f	\N	\N	\N	f	f
collections.settings.automation	part	collections	collections.settings	\N	Automation	Whether the morning job writes to Rent Manager and uses AI.	f	118	\N	f	\N	\N	\N	f	f
collections.settings.collections_pm_contacts.email	field	collections	collections.settings	Property manager contact	Email	\N	f	19209	view	t	collections.settings.people	\N	\N	f	f
collections.settings.collections_pm_contacts.manager_name	field	collections	collections.settings	Property manager contact	Manager name	\N	f	19208	view	t	collections.settings.people	\N	\N	f	f
collections.settings.collections_pm_contacts.phone	field	collections	collections.settings	Property manager contact	Phone	\N	f	19210	view	t	collections.settings.people	\N	\N	f	f
collections.settings.collections_settings.ai_on	field	collections	collections.settings	Collections settings	Ai on	\N	f	19121	view	t	collections.settings.timeline	\N	\N	f	f
collections.settings.collections_settings.alloc_auto_fix	field	collections	collections.settings	Collections settings	Alloc auto fix	\N	f	19127	view	t	collections.settings.timeline	\N	\N	f	f
collections.settings.collections_settings.alloc_lookback_days	field	collections	collections.settings	Collections settings	Alloc lookback days	\N	f	19125	view	t	collections.settings.timeline	\N	\N	f	f
collections.settings.collections_settings.attorney_email	field	collections	collections.settings	Collections settings	Attorney email	\N	f	19118	view	t	collections.settings.timeline	\N	\N	f	f
collections.settings.collections_settings.automation_on	field	collections	collections.settings	Collections settings	Automation on	\N	f	19120	view	t	collections.settings.timeline	\N	\N	f	f
collections.settings.collections_settings.calls_per_run	field	collections	collections.settings	Collections settings	Calls per run	\N	f	19126	view	t	collections.settings.timeline	\N	\N	f	f
collections.settings.collections_settings.excluded_codes	field	collections	collections.settings	Collections settings	Excluded codes	\N	f	19110	view	t	collections.settings.timeline	\N	\N	f	f
collections.settings.collections_settings.excluded_properties	field	collections	collections.settings	Collections settings	Excluded properties	\N	f	19128	view	t	collections.settings.timeline	\N	\N	f	f
collections.settings.collections_settings.lead_email	field	collections	collections.settings	Collections settings	Lead email	\N	f	19116	view	t	collections.settings.timeline	\N	\N	f	f
collections.settings.collections_settings.marshal_email	field	collections	collections.settings	Collections settings	Marshal email	\N	f	19119	view	t	collections.settings.timeline	\N	\N	f	f
collections.settings.collections_settings.min_balance	field	collections	collections.settings	Collections settings	Min balance	\N	f	19109	view	t	collections.settings.timeline	\N	\N	f	f
collections.settings.collections_settings.ntq_fee	field	collections	collections.settings	Collections settings	NTQ fee	\N	f	19124	view	t	collections.settings.timeline	\N	\N	f	f
collections.settings.collections_settings.ntq_template_name	field	collections	collections.settings	Collections settings	Ntq template name	\N	f	19122	view	t	collections.settings.timeline	\N	\N	f	f
collections.settings.collections_settings.paid_threshold	field	collections	collections.settings	Collections settings	Paid threshold	\N	f	19129	view	t	collections.settings.timeline	\N	\N	f	f
collections.settings.collections_settings.prequit_days	field	collections	collections.settings	Collections settings	Prequit days	\N	f	19115	view	t	collections.settings.timeline	\N	\N	f	f
collections.settings.collections_settings.quit_days	field	collections	collections.settings	Collections settings	Quit days	\N	f	19111	view	t	collections.settings.timeline	\N	\N	f	f
collections.settings.collections_settings.quit_from	field	collections	collections.settings	Collections settings	Quit from	\N	f	19112	view	t	collections.settings.timeline	\N	\N	f	f
collections.settings.collections_settings.reinstatement_template_name	field	collections	collections.settings	Collections settings	Reinstatement template name	\N	f	19123	view	t	collections.settings.timeline	\N	\N	f	f
collections.settings.collections_settings.reinstatement_wait_days	field	collections	collections.settings	Collections settings	Reinstatement wait days	\N	f	19114	view	t	collections.settings.timeline	\N	\N	f	f
collections.settings.collections_settings.review_day	field	collections	collections.settings	Collections settings	Review day	\N	f	19108	view	t	collections.settings.timeline	\N	\N	f	f
collections.settings.collections_settings.supervisor_email	field	collections	collections.settings	Collections settings	Supervisor email	\N	f	19117	view	t	collections.settings.timeline	\N	\N	f	f
collections.settings.collections_settings.test_tenant	field	collections	collections.settings	Collections settings	Test tenant	\N	f	19130	view	t	collections.settings.timeline	\N	\N	f	f
collections.settings.collections_settings.validity_days	field	collections	collections.settings	Collections settings	Validity days	\N	f	19113	view	t	collections.settings.timeline	\N	\N	f	f
collections.settings.letters	part	collections	collections.settings	\N	Letters	The marshal, the signer, templates and the NTQ fee.	f	116	\N	f	\N	\N	\N	f	f
collections.settings.payments	part	collections	collections.settings	\N	Payments, Rent Manager and calls	Online payment rules, the tenant link, call reading.	f	117	\N	f	\N	\N	\N	f	f
collections.settings.people	part	collections	collections.settings	\N	People and property managers	Lead, supervisor, attorney and marshal emails; PM contacts.	f	115	\N	f	\N	\N	\N	f	f
collections.settings.testing	part	collections	collections.settings	\N	Testing	The test tenant and test emails.	f	119	\N	f	\N	\N	\N	f	f
collections.settings.timeline	part	collections	collections.settings	\N	Timeline and what is reviewed	Review day, quit and validity days, minimum balance, excluded codes and properties.	f	114	\N	f	\N	\N	\N	f	f
collections.setup_test_case	action	collections	collections.settings	\N	Start a test case in Rent Manager	Issues a test NTQ for the test tenant in Rent Manager.	f	121	\N	f	\N	\N	edit	f	f
collections.setup_test_email	action	collections	collections.settings	\N	Send test emails	Sends sample emails, and tests the phone system.	f	122	\N	f	\N	\N	view	f	f
collections.today	page	collections	\N	\N	Collections today	Overdue steps, missed stipulations, NTQs running out and this month’s review.	f	85	\N	f	\N	\N	\N	f	f
collections.today.totals	part	collections	collections.today	\N	Totals	How many cases and how much is owed.	f	87	\N	f	\N	\N	\N	f	f
collections.today.work	part	collections	collections.today	\N	Today’s work	What needs someone today.	f	86	\N	f	\N	\N	\N	f	f
collections.write_rm	action	collections	collections.cases	\N	Write to Rent Manager	Issues NTQs, starts evictions, posts letters and charges, closes cases.	f	95	\N	f	\N	\N	edit	f	f
compliance.change_tasks	action	compliance	compliance.make_ready	\N	Change tasks in AppWork	Adds tasks to a unit's card in AppWork, and changes their day, who has them, done or N/A, and comments.	f	69	\N	f	\N	\N	edit	f	f
compliance.create_orders	action	compliance	compliance.violations	\N	Create work orders in AppWork	Makes a case’s work order in AppWork, with the letter attached.	f	142	\N	f	\N	\N	edit	f	f
compliance.list_units_mo	action	compliance	compliance.move_outs	\N	List units for leasing	Offers a vacated unit to renters, or holds it back, and chooses which outside brokers see it (owner, Dec 29 2026).	f	134	\N	f	\N	\N	view	f	f
compliance.list_units_mr	action	compliance	compliance.make_ready	\N	List units for leasing	Offers a unit on the board to renters, or holds it back, and chooses which outside brokers see it (owner, Dec 29 2026).	f	133	\N	f	\N	\N	view	f	f
compliance.make_ready	page	compliance	\N	\N	Make-ready board	Units being turned after their move-out inspection: their tasks in AppWork, crews, the week plan and units set aside.	f	20	\N	f	\N	\N	\N	f	f
compliance.make_ready.board	part	compliance	compliance.make_ready	\N	The board	The week plan, crews and units set aside.	f	131	\N	f	\N	\N	\N	f	f
compliance.mark_move_out	action	compliance	compliance.move_outs	\N	Mark a move-out	Sets why a tenant left and links the inspection.	f	67	\N	t	compliance.move_outs.reasons	edit	\N	f	f
compliance.move_outs	page	compliance	\N	\N	Move-out inspections	Each move-out, its inspection, and why the tenant left.	f	126	\N	f	\N	\N	\N	f	f
compliance.move_outs.compliance_inspections.assigned_to	field	compliance	compliance.move_outs	Inspection	Assigned to	\N	f	19414	\N	t	compliance.move_outs.inspections	\N	\N	f	f
compliance.move_outs.compliance_inspections.completed_at	field	compliance	compliance.move_outs	Inspection	Completed at	\N	f	19415	\N	t	compliance.move_outs.inspections	\N	\N	f	f
compliance.move_outs.compliance_inspections.completed_by	field	compliance	compliance.move_outs	Inspection	Completed by	\N	f	19423	\N	t	compliance.move_outs.inspections	\N	\N	f	f
compliance.move_outs.compliance_inspections.completed_items	field	compliance	compliance.move_outs	Inspection	Completed items	\N	f	19419	\N	t	compliance.move_outs.inspections	\N	\N	f	f
compliance.move_outs.compliance_inspections.due_date	field	compliance	compliance.move_outs	Inspection	Due date	\N	f	19416	\N	t	compliance.move_outs.inspections	\N	\N	f	f
compliance.move_outs.compliance_inspections.has_charges	field	compliance	compliance.move_outs	Inspection	Has charges	\N	f	19421	\N	t	compliance.move_outs.inspections	\N	\N	f	f
compliance.move_outs.compliance_inspections.is_approved	field	compliance	compliance.move_outs	Inspection	Is approved	\N	f	19422	\N	t	compliance.move_outs.inspections	\N	\N	f	f
compliance.move_outs.compliance_inspections.num_items	field	compliance	compliance.move_outs	Inspection	Num items	\N	f	19418	\N	t	compliance.move_outs.inspections	\N	\N	f	f
compliance.move_outs.compliance_inspections.property_name	field	compliance	compliance.move_outs	Inspection	Property name	\N	f	19409	\N	t	compliance.move_outs.inspections	\N	\N	f	f
compliance.move_outs.compliance_inspections.scheduled_for	field	compliance	compliance.move_outs	Inspection	Scheduled for	\N	f	19417	\N	t	compliance.move_outs.inspections	\N	\N	f	f
compliance.move_outs.compliance_inspections.state	field	compliance	compliance.move_outs	Inspection	State	\N	f	19413	\N	t	compliance.move_outs.inspections	\N	\N	f	f
compliance.move_outs.compliance_inspections.status	field	compliance	compliance.move_outs	Inspection	Status	\N	f	19412	\N	t	compliance.move_outs.inspections	\N	\N	f	f
compliance.move_outs.compliance_inspections.template	field	compliance	compliance.move_outs	Inspection	Template	\N	f	19408	\N	t	compliance.move_outs.inspections	\N	\N	f	f
compliance.move_outs.compliance_inspections.tenant	field	compliance	compliance.move_outs	Inspection	Tenant	\N	f	19411	\N	t	compliance.move_outs.inspections	\N	\N	f	f
compliance.move_outs.compliance_inspections.total_cost_cents	field	compliance	compliance.move_outs	Inspection	Total cost	\N	f	19420	\N	t	compliance.move_outs.inspections	\N	\N	f	f
compliance.move_outs.compliance_inspections.unit_number	field	compliance	compliance.move_outs	Inspection	Unit number	\N	f	19410	\N	t	compliance.move_outs.inspections	\N	\N	f	f
compliance.move_outs.compliance_move_outs.eviction_detail	field	compliance	compliance.move_outs	Move-out	Eviction detail	\N	f	19319	\N	t	compliance.move_outs.inspections	\N	\N	f	f
compliance.move_outs.compliance_move_outs.eviction	field	compliance	compliance.move_outs	Move-out	Eviction	\N	f	19318	\N	t	compliance.move_outs.inspections	\N	\N	f	f
compliance.move_outs.compliance_move_outs.inspection	field	compliance	compliance.move_outs	Move-out	Inspection	\N	f	19324	\N	t	compliance.move_outs.inspections	\N	\N	f	f
compliance.move_outs.compliance_move_outs.loc	field	compliance	compliance.move_outs	Move-out	Loc	\N	f	19308	\N	t	compliance.move_outs.inspections	\N	\N	f	f
compliance.move_outs.compliance_move_outs.manager	field	compliance	compliance.move_outs	Move-out	Manager	\N	f	19314	\N	t	compliance.move_outs.inspections	\N	\N	f	f
compliance.move_outs.compliance_move_outs.move_in	field	compliance	compliance.move_outs	Move-out	Move in	\N	f	19315	\N	t	compliance.move_outs.inspections	\N	\N	f	f
compliance.move_outs.compliance_move_outs.move_out	field	compliance	compliance.move_outs	Move-out	Move out	\N	f	19316	\N	t	compliance.move_outs.inspections	\N	\N	f	f
compliance.move_outs.compliance_move_outs.notes	field	compliance	compliance.move_outs	Move-out	Notes	\N	f	19323	\N	t	compliance.move_outs.inspections	\N	\N	f	f
compliance.move_outs.compliance_move_outs.notice_date	field	compliance	compliance.move_outs	Move-out	Notice date	\N	f	19317	\N	t	compliance.move_outs.inspections	\N	\N	f	f
compliance.move_outs.compliance_move_outs.portfolio	field	compliance	compliance.move_outs	Move-out	Portfolio	\N	f	19310	\N	t	compliance.move_outs.inspections	\N	\N	f	f
compliance.move_outs.compliance_move_outs.property	field	compliance	compliance.move_outs	Move-out	Property	\N	f	19311	\N	t	compliance.move_outs.inspections	\N	\N	f	f
compliance.move_outs.compliance_move_outs.reason_auto	field	compliance	compliance.move_outs	Move-out	Reason auto	\N	f	19321	\N	t	compliance.move_outs.inspections	\N	\N	f	f
compliance.move_outs.compliance_move_outs.reason_evidence	field	compliance	compliance.move_outs	Move-out	Reason evidence	\N	f	19322	\N	t	compliance.move_outs.inspections	\N	\N	f	f
compliance.move_outs.compliance_move_outs.reason_note	field	compliance	compliance.move_outs	Move-out	Reason note	\N	f	19326	\N	t	compliance.move_outs.inspections	\N	\N	f	f
compliance.move_outs.compliance_move_outs.reason_set	field	compliance	compliance.move_outs	Move-out	Reason set	\N	f	19325	\N	t	compliance.move_outs.inspections	\N	\N	f	f
compliance.move_outs.compliance_move_outs.reoccupied_on	field	compliance	compliance.move_outs	Move-out	Reoccupied on	\N	f	19328	\N	t	compliance.move_outs.inspections	\N	\N	f	f
compliance.move_outs.compliance_move_outs.tenant	field	compliance	compliance.move_outs	Move-out	Tenant	\N	f	19309	\N	t	compliance.move_outs.inspections	\N	\N	f	f
compliance.move_outs.compliance_move_outs.transfer	field	compliance	compliance.move_outs	Move-out	Transfer	\N	f	19320	\N	t	compliance.move_outs.inspections	\N	\N	f	f
compliance.move_outs.compliance_move_outs.unit_type	field	compliance	compliance.move_outs	Move-out	Unit type	\N	f	19313	\N	t	compliance.move_outs.inspections	\N	\N	f	f
compliance.move_outs.compliance_move_outs.unit	field	compliance	compliance.move_outs	Move-out	Unit	\N	f	19312	\N	t	compliance.move_outs.inspections	\N	\N	f	f
compliance.move_outs.inspections	part	compliance	compliance.move_outs	\N	Inspections	Each move-out and its inspection.	f	127	\N	f	\N	\N	\N	f	f
compliance.move_outs.reasons	part	compliance	compliance.move_outs	\N	Why they left	The reason each tenant left.	f	128	\N	f	\N	\N	\N	f	f
compliance.read_letters	action	compliance	compliance.violations	\N	Read letters with AI	Reads an uploaded letter with AI to fill in a case (it spends the month’s AI budget).	f	143	\N	f	\N	\N	edit	f	f
compliance.refresh	action	compliance	compliance.move_outs	\N	Refresh now	Reads Rent Manager and AppWork again now.	f	130	\N	f	\N	\N	view	f	f
compliance.settings	page	compliance	\N	\N	Compliance setup	Templates, limits and the daily reads.	f	134	view	f	\N	\N	\N	f	f
compliance.settings.compliance_runs.as_of	field	compliance	compliance.settings	Compliance read	As of	\N	f	19708	view	t	compliance.settings.reads	\N	\N	f	f
compliance.settings.compliance_runs.counts	field	compliance	compliance.settings	Compliance read	Counts	\N	f	19713	view	t	compliance.settings.reads	\N	\N	f	f
compliance.settings.compliance_runs.error	field	compliance	compliance.settings	Compliance read	Error	\N	f	19715	view	t	compliance.settings.reads	\N	\N	f	f
compliance.settings.compliance_runs.finished_at	field	compliance	compliance.settings	Compliance read	Finished at	\N	f	19711	view	t	compliance.settings.reads	\N	\N	f	f
compliance.settings.compliance_runs.issues	field	compliance	compliance.settings	Compliance read	Issues	\N	f	19714	view	t	compliance.settings.reads	\N	\N	f	f
compliance.settings.compliance_runs.started_at	field	compliance	compliance.settings	Compliance read	Started at	\N	f	19710	view	t	compliance.settings.reads	\N	\N	f	f
compliance.settings.compliance_runs.status	field	compliance	compliance.settings	Compliance read	Status	\N	f	19712	view	t	compliance.settings.reads	\N	\N	f	f
compliance.settings.compliance_runs.trigger	field	compliance	compliance.settings	Compliance read	Trigger	\N	f	19709	view	t	compliance.settings.reads	\N	\N	f	f
compliance.settings.compliance_settings.aw_templates	field	compliance	compliance.settings	Compliance settings	Aw templates	\N	f	19615	view	t	compliance.settings.move_outs	\N	\N	f	f
compliance.settings.compliance_settings.exclude_techs	field	compliance	compliance.settings	Compliance settings	Exclude techs	\N	f	19611	view	t	compliance.settings.move_outs	\N	\N	f	f
compliance.settings.compliance_settings.inspect_days	field	compliance	compliance.settings	Compliance settings	Inspect days	\N	f	19613	view	t	compliance.settings.move_outs	\N	\N	f	f
compliance.settings.compliance_settings.min_to_rank	field	compliance	compliance.settings	Compliance settings	Min to rank	\N	f	19610	view	t	compliance.settings.move_outs	\N	\N	f	f
compliance.settings.compliance_settings.move_out_templates	field	compliance	compliance.settings	Compliance settings	Move out templates	\N	f	19614	view	t	compliance.settings.move_outs	\N	\N	f	f
compliance.settings.compliance_settings.open_limit	field	compliance	compliance.settings	Compliance settings	Open limit	\N	f	19608	view	t	compliance.settings.move_outs	\N	\N	f	f
compliance.settings.compliance_settings.since	field	compliance	compliance.settings	Compliance settings	Since	\N	f	19612	view	t	compliance.settings.move_outs	\N	\N	f	f
compliance.settings.compliance_settings.stale_days	field	compliance	compliance.settings	Compliance settings	Stale days	\N	f	19609	view	t	compliance.settings.move_outs	\N	\N	f	f
compliance.settings.move_outs	part	compliance	compliance.settings	\N	Move-out inspection settings	Which templates count, and how many days to inspect.	f	135	\N	f	\N	\N	\N	f	f
compliance.settings.reads	part	compliance	compliance.settings	\N	Data reads	Each daily read and what it found.	f	137	\N	f	\N	\N	\N	f	f
compliance.settings.technicians	part	compliance	compliance.settings	\N	Technician settings	Open-work limit, stale days, minimum to rank, who is left out.	f	136	\N	f	\N	\N	\N	f	f
compliance.settings.violations	part	compliance	compliance.settings	\N	Violations and Section 8	The morning email of late and due cases, and the default times to comply.	f	145	\N	f	\N	\N	\N	f	f
compliance.tech_refresh	action	compliance	compliance.technicians	\N	Refresh now	Reads Rent Manager and AppWork again now.	f	134	\N	f	\N	\N	view	f	f
compliance.technicians	page	compliance	\N	\N	Technicians	How technicians rank, and each one’s jobs.	f	130	none	f	\N	\N	\N	f	f
compliance.technicians.compliance_work_orders.assigned_at	field	compliance	compliance.technicians	Work order	Assigned at	\N	f	19518	none	t	compliance.technicians.ranking	\N	\N	f	f
compliance.technicians.compliance_work_orders.assigned_to_type	field	compliance	compliance.technicians	Work order	Assigned to type	\N	f	19517	none	t	compliance.technicians.ranking	\N	\N	f	f
compliance.technicians.compliance_work_orders.assigned_to	field	compliance	compliance.technicians	Work order	Assigned to	\N	f	19516	none	t	compliance.technicians.ranking	\N	\N	f	f
compliance.technicians.compliance_work_orders.category	field	compliance	compliance.technicians	Work order	Category	\N	f	19510	none	t	compliance.technicians.ranking	\N	\N	f	f
compliance.technicians.compliance_work_orders.completed_at	field	compliance	compliance.technicians	Work order	Completed at	\N	f	19520	none	t	compliance.technicians.ranking	\N	\N	f	f
compliance.technicians.compliance_work_orders.description	field	compliance	compliance.technicians	Work order	Description	\N	f	19512	none	t	compliance.technicians.ranking	\N	\N	f	f
compliance.technicians.compliance_work_orders.priority	field	compliance	compliance.technicians	Work order	Priority	\N	f	19513	none	t	compliance.technicians.ranking	\N	\N	f	f
compliance.technicians.compliance_work_orders.property_name	field	compliance	compliance.technicians	Work order	Property name	\N	f	19508	none	t	compliance.technicians.ranking	\N	\N	f	f
compliance.technicians.compliance_work_orders.started_at	field	compliance	compliance.technicians	Work order	Started at	\N	f	19519	none	t	compliance.technicians.ranking	\N	\N	f	f
compliance.technicians.compliance_work_orders.state	field	compliance	compliance.technicians	Work order	State	\N	f	19515	none	t	compliance.technicians.ranking	\N	\N	f	f
compliance.technicians.compliance_work_orders.status	field	compliance	compliance.technicians	Work order	Status	\N	f	19514	none	t	compliance.technicians.ranking	\N	\N	f	f
compliance.technicians.compliance_work_orders.subcategory	field	compliance	compliance.technicians	Work order	Subcategory	\N	f	19511	none	t	compliance.technicians.ranking	\N	\N	f	f
compliance.technicians.compliance_work_orders.unit_number	field	compliance	compliance.technicians	Work order	Unit number	\N	f	19509	none	t	compliance.technicians.ranking	\N	\N	f	f
compliance.technicians.compliance_work_orders.work_minutes	field	compliance	compliance.technicians	Work order	Work minutes	\N	f	19521	none	t	compliance.technicians.ranking	\N	\N	f	f
compliance.technicians.jobs	part	compliance	compliance.technicians	\N	Work orders and inspections	Each technician’s jobs.	f	132	\N	f	\N	\N	\N	f	f
compliance.technicians.ranking	part	compliance	compliance.technicians	\N	Ranking	How technicians rank, honouring the excluded list and the minimums.	f	131	\N	f	\N	\N	\N	f	f
compliance.today_refresh	action	compliance	compliance.today	\N	Refresh now	Reads Rent Manager and AppWork again now.	f	126	\N	f	\N	\N	view	f	f
compliance.today	page	compliance	\N	\N	Compliance today	Move-outs that need someone, and how the technicians are doing.	f	122	\N	f	\N	\N	\N	f	f
compliance.today.move_outs	part	compliance	compliance.today	\N	Move-outs needing someone	Inspections due, late or unassigned.	f	123	\N	f	\N	\N	\N	f	f
compliance.today.technicians	part	compliance	compliance.today	\N	Technicians summary	Who is ahead and who has work waiting.	f	124	none	f	\N	\N	\N	f	f
compliance.today.violations	part	compliance	compliance.today	\N	Violations and Section 8	Cases late or due soon, and units whose payment is abated.	f	144	\N	f	\N	\N	\N	f	f
compliance.violations	page	compliance	\N	\N	Violations and Section 8	City violations and Section 8 failed inspections: each case, its items, its work orders and its letters.	f	140	\N	f	\N	\N	\N	f	f
compliance.violations.cases	part	compliance	compliance.violations	\N	Cases	Each case, its items and dates, its work orders, its letters and timeline; who sends the letters.	f	141	\N	f	\N	\N	\N	f	f
insurance.analytics	page	insurance	\N	\N	Reports	What insurance cost over the years, and why.	f	36	part	f	\N	\N	\N	f	f
insurance.analytics.analytics	part	insurance	insurance.analytics	\N	Analytics	Funding, financing cost and renewal change.	f	38	\N	f	\N	\N	\N	f	f
insurance.analytics.history	part	insurance	insurance.analytics	\N	Premium history	What each year cost, in total and by building.	f	37	\N	f	\N	\N	\N	f	f
insurance.changelog	area	insurance	\N	\N	Change log	Every change, who made it and when.	f	44	\N	t	admin.changelog	\N	\N	f	f
insurance.changelog.insurance	area	insurance	\N	\N	Insurance changes	Every change to Insurance records.	f	45	\N	t	admin.changelog.insurance	\N	\N	f	f
insurance.changelog.payroll	area	insurance	\N	\N	Payroll changes	Every change to Payroll records. Values need Pay and rates.	f	46	\N	t	admin.changelog.payroll	\N	\N	f	f
insurance.claims	page	insurance	\N	\N	Claims	Losses against policies, what was said, and the documents.	f	24	\N	f	\N	\N	\N	f	f
insurance.claims.adjuster	part	insurance	insurance.claims	\N	Adjuster contact	The adjuster’s email and phone.	f	27	\N	f	\N	\N	\N	f	f
insurance.claims.amounts	part	insurance	insurance.claims	\N	Amounts	Reserve, paid and deductible.	f	26	\N	f	\N	\N	\N	f	t
insurance.claims.claim_communications.channel	field	insurance	insurance.claims	Claim note	Channel	\N	f	12011	\N	t	insurance.claims.details	\N	\N	f	f
insurance.claims.claim_communications.occurred_on	field	insurance	insurance.claims	Claim note	Occurred on	\N	f	12008	\N	t	insurance.claims.details	\N	\N	f	f
insurance.claims.claim_communications.party	field	insurance	insurance.claims	Claim note	Party	\N	f	12009	\N	t	insurance.claims.details	\N	\N	f	f
insurance.claims.claim_communications.summary	field	insurance	insurance.claims	Claim note	Summary	\N	f	12012	\N	t	insurance.claims.details	\N	\N	f	f
insurance.claims.claim_communications.who	field	insurance	insurance.claims	Claim note	Who	\N	f	12010	\N	t	insurance.claims.details	\N	\N	f	f
insurance.claims.claim_documents.active	field	insurance	insurance.claims	Claim document	Active	\N	f	12110	\N	t	insurance.claims.documents	\N	\N	f	f
insurance.claims.claim_documents.file_name	field	insurance	insurance.claims	Claim document	File name	\N	f	12109	\N	t	insurance.claims.documents	\N	\N	f	f
insurance.claims.claim_documents.kind	field	insurance	insurance.claims	Claim document	Kind	\N	f	12108	\N	t	insurance.claims.documents	\N	\N	f	f
insurance.claims.claim_documents.uploaded_at	field	insurance	insurance.claims	Claim document	Uploaded at	\N	f	12111	\N	t	insurance.claims.documents	\N	\N	f	f
insurance.claims.claims.adjuster_email	field	insurance	insurance.claims	Claim	Adjuster email	\N	t	11918	\N	t	insurance.claims.adjuster	\N	\N	f	f
insurance.claims.claims.adjuster_name	field	insurance	insurance.claims	Claim	Adjuster name	\N	f	11917	\N	t	insurance.claims.details	\N	\N	f	f
insurance.claims.claims.adjuster_phone	field	insurance	insurance.claims	Claim	Adjuster phone	\N	t	11919	\N	t	insurance.claims.adjuster	\N	\N	f	f
insurance.claims.claims.cause	field	insurance	insurance.claims	Claim	Cause	\N	f	11913	\N	t	insurance.claims.details	\N	\N	f	f
insurance.claims.claims.claim_number	field	insurance	insurance.claims	Claim	Claim number	\N	f	11908	\N	t	insurance.claims.details	\N	\N	f	f
insurance.claims.claims.closed_date	field	insurance	insurance.claims	Claim	Closed date	\N	f	11920	\N	t	insurance.claims.details	\N	\N	f	f
insurance.claims.claims.date_of_loss	field	insurance	insurance.claims	Claim	Date of loss	\N	f	11909	\N	t	insurance.claims.details	\N	\N	f	f
insurance.claims.claims.deductible	field	insurance	insurance.claims	Claim	Deductible	\N	f	11916	\N	t	insurance.claims.amounts	\N	\N	f	f
insurance.claims.claims.description	field	insurance	insurance.claims	Claim	Description	\N	f	11912	\N	t	insurance.claims.details	\N	\N	f	f
insurance.claims.claims.outcome	field	insurance	insurance.claims	Claim	Outcome	\N	f	11921	\N	t	insurance.claims.details	\N	\N	f	f
insurance.claims.claims.paid_amount	field	insurance	insurance.claims	Claim	Paid amount	\N	f	11915	\N	t	insurance.claims.amounts	\N	\N	f	f
insurance.claims.claims.reported_date	field	insurance	insurance.claims	Claim	Reported date	\N	f	11910	\N	t	insurance.claims.details	\N	\N	f	f
insurance.claims.claims.reserve_amount	field	insurance	insurance.claims	Claim	Reserve amount	\N	f	11914	\N	t	insurance.claims.amounts	\N	\N	f	f
insurance.claims.claims.status	field	insurance	insurance.claims	Claim	Status	\N	f	11911	\N	t	insurance.claims.details	\N	\N	f	f
insurance.claims.details	part	insurance	insurance.claims	\N	Claim details and notes	What happened and what was said, and the policy’s terms.	f	25	\N	f	\N	\N	\N	f	f
insurance.claims.documents	part	insurance	insurance.claims	\N	Documents	The claim’s files.	f	28	\N	f	\N	\N	\N	f	f
insurance.credentials	area	insurance	\N	\N	Carrier portal logins	Saved usernames and passwords for carrier and broker websites.	f	6	\N	t	\N	\N	\N	f	f
insurance.credentials.portal_credentials.label	field	insurance	insurance.credentials	Carrier portal login	Label	\N	f	13708	\N	t	\N	\N	\N	f	f
insurance.credentials.portal_credentials.notes	field	insurance	insurance.credentials	Carrier portal login	Notes	\N	f	13711	\N	t	\N	\N	\N	f	f
insurance.credentials.portal_credentials.portal_url	field	insurance	insurance.credentials	Carrier portal login	Portal url	\N	t	13709	\N	t	\N	\N	\N	f	f
insurance.credentials.portal_credentials.username	field	insurance	insurance.credentials	Carrier portal login	Username	\N	t	13710	\N	t	\N	\N	\N	f	f
insurance.delete_claim	action	insurance	insurance.claims	\N	Delete	Removes a claim or a log entry.	f	29	\N	f	\N	\N	edit	f	f
insurance.delete_document	action	insurance	insurance.policies	\N	Delete a policy document	Removes an uploaded document from a policy.	f	30	part	t	insurance.delete_policy	\N	\N	f	f
insurance.delete_notice	action	insurance	insurance.notices	\N	Delete a carrier notice	Removes a notice and its answer dates.	f	32	\N	t	insurance.delete_policy	\N	\N	f	f
insurance.delete_policy	action	insurance	insurance.policies	\N	Delete	Removes a policy, a document or a notice for good.	f	13	\N	f	\N	\N	edit	f	f
insurance.delete_recommendation	action	insurance	insurance.recommendations	\N	Delete	Removes a recommendation, a note or a letter.	f	35	\N	f	\N	\N	edit	f	f
insurance.delete_renewal	action	insurance	insurance.renewals	\N	Delete a renewal	Removes a renewal with its quotes.	f	23	\N	f	\N	\N	edit	f	f
insurance.email_brokers	action	insurance	insurance.renewals	\N	Email brokers	Sends quote requests and follow-ups.	f	20	\N	f	\N	\N	edit	f	f
insurance.end_policy	action	insurance	insurance.policies	\N	Cancel, rewrite or undo	Writes off, refunds, rewrites or reverses posted changes, or reopens a policy.	f	12	\N	f	\N	\N	edit	f	f
insurance.go_live	action	insurance	insurance.policies	\N	Post a schedule (go live)	Generates and posts the accruals and payments for a draft.	f	11	\N	f	\N	\N	edit	f	f
insurance.lists	page	insurance	\N	\N	Setup	Properties and what Rent Manager says of them, groups, carriers, brokers, policy types and accounts.	f	39	view	f	\N	\N	\N	f	f
insurance.lists.broker_contacts.active	field	insurance	insurance.lists	Broker contact	Active	\N	f	12812	view	t	insurance.lists.carriers	\N	\N	f	f
insurance.lists.broker_contacts.email	field	insurance	insurance.lists	Broker contact	Email	\N	f	12809	view	t	insurance.lists.carriers	\N	\N	f	f
insurance.lists.broker_contacts.extension	field	insurance	insurance.lists	Broker contact	Extension	\N	f	12811	view	t	insurance.lists.carriers	\N	\N	f	f
insurance.lists.broker_contacts.name	field	insurance	insurance.lists	Broker contact	Name	\N	f	12808	view	t	insurance.lists.carriers	\N	\N	f	f
insurance.lists.broker_contacts.phone	field	insurance	insurance.lists	Broker contact	Phone	\N	f	12810	view	t	insurance.lists.carriers	\N	\N	f	f
insurance.lists.brokerages.active	field	insurance	insurance.lists	Brokerage	Active	\N	f	12709	view	t	insurance.lists.carriers	\N	\N	f	f
insurance.lists.brokerages.name	field	insurance	insurance.lists	Brokerage	Name	\N	f	12708	view	t	insurance.lists.carriers	\N	\N	f	f
insurance.lists.carriers	part	insurance	insurance.lists	\N	Carriers and brokers	Who we buy from: carriers, brokerages, contacts, finance companies.	f	42	\N	f	\N	\N	\N	f	f
insurance.lists.carriers.active	field	insurance	insurance.lists	Carrier	Active	\N	f	12609	view	t	insurance.lists.carriers	\N	\N	f	f
insurance.lists.carriers.aliases	field	insurance	insurance.lists	Carrier	Aliases	\N	f	12610	view	t	insurance.lists.carriers	\N	\N	f	f
insurance.lists.carriers.name	field	insurance	insurance.lists	Carrier	Name	\N	f	12608	view	t	insurance.lists.carriers	\N	\N	f	f
insurance.lists.coverage_standards.active	field	insurance	insurance.lists	Coverage standard	Active	\N	f	13114	view	t	insurance.renewals.standards	\N	\N	f	f
insurance.lists.coverage_standards.minimum_amount	field	insurance	insurance.lists	Coverage standard	Minimum amount	\N	f	13110	view	t	insurance.renewals.standards	\N	\N	f	f
insurance.lists.coverage_standards.name	field	insurance	insurance.lists	Coverage standard	Name	\N	f	13108	view	t	insurance.renewals.standards	\N	\N	f	f
insurance.lists.coverage_standards.note	field	insurance	insurance.lists	Coverage standard	Note	\N	f	13112	view	t	insurance.renewals.standards	\N	\N	f	f
insurance.lists.coverage_standards.requirement	field	insurance	insurance.lists	Coverage standard	Requirement	\N	f	13109	view	t	insurance.renewals.standards	\N	\N	f	f
insurance.lists.coverage_standards.severity	field	insurance	insurance.lists	Coverage standard	Severity	\N	f	13111	view	t	insurance.renewals.standards	\N	\N	f	f
insurance.lists.coverage_standards.sort	field	insurance	insurance.lists	Coverage standard	Sort	\N	f	13113	view	t	insurance.renewals.standards	\N	\N	f	f
insurance.lists.exclusions.active	field	insurance	insurance.lists	Exclusion	Active	\N	f	13211	view	t	insurance.renewals.standards	\N	\N	f	f
insurance.lists.exclusions.name	field	insurance	insurance.lists	Exclusion	Name	\N	f	13208	view	t	insurance.renewals.standards	\N	\N	f	f
insurance.lists.exclusions.note	field	insurance	insurance.lists	Exclusion	Note	\N	f	13210	view	t	insurance.renewals.standards	\N	\N	f	f
insurance.lists.exclusions.stance	field	insurance	insurance.lists	Exclusion	Stance	\N	f	13209	view	t	insurance.renewals.standards	\N	\N	f	f
insurance.lists.finance_companies.active	field	insurance	insurance.lists	Finance company	Active	\N	f	12909	view	t	insurance.lists.carriers	\N	\N	f	f
insurance.lists.finance_companies.name	field	insurance	insurance.lists	Finance company	Name	\N	f	12908	view	t	insurance.lists.carriers	\N	\N	f	f
insurance.lists.groups	part	insurance	insurance.lists	\N	Property groups	Portfolios and location groups.	f	41	\N	f	\N	\N	\N	f	f
insurance.lists.policy_types.active	field	insurance	insurance.lists	Policy type	Active	\N	f	13013	view	t	insurance.lists.types	\N	\N	f	f
insurance.lists.policy_types.category	field	insurance	insurance.lists	Policy type	Category	\N	f	13014	view	t	insurance.lists.types	\N	\N	f	f
insurance.lists.policy_types.code	field	insurance	insurance.lists	Policy type	Code	\N	f	13008	view	t	insurance.lists.types	\N	\N	f	f
insurance.lists.policy_types.gl_account_billing_fee	field	insurance	insurance.lists	Policy type	Gl account billing fee	\N	f	13012	view	t	insurance.lists.types	\N	\N	f	f
insurance.lists.policy_types.gl_account_finance	field	insurance	insurance.lists	Policy type	Gl account finance	\N	f	13011	view	t	insurance.lists.types	\N	\N	f	f
insurance.lists.policy_types.gl_account_premium	field	insurance	insurance.lists	Policy type	Gl account premium	\N	f	13010	view	t	insurance.lists.types	\N	\N	f	f
insurance.lists.policy_types.name	field	insurance	insurance.lists	Policy type	Name	\N	f	13009	view	t	insurance.lists.types	\N	\N	f	f
insurance.lists.policy_types.sort_order	field	insurance	insurance.lists	Policy type	Sort order	\N	f	13015	view	t	insurance.lists.types	\N	\N	f	f
insurance.lists.properties	part	insurance	insurance.lists	\N	Properties and buildings	The property list every module uses.	f	40	\N	f	\N	\N	\N	f	f
insurance.lists.property_groups.active	field	insurance	insurance.lists	Property group	Active	\N	f	13411	view	t	insurance.lists.groups	\N	\N	f	f
insurance.lists.property_groups.kind	field	insurance	insurance.lists	Property group	Kind	\N	f	13409	view	t	insurance.lists.groups	\N	\N	f	f
insurance.lists.property_groups.name	field	insurance	insurance.lists	Property group	Name	\N	f	13408	view	t	insurance.lists.groups	\N	\N	f	f
insurance.lists.property_groups.note	field	insurance	insurance.lists	Property group	Note	\N	f	13410	view	t	insurance.lists.groups	\N	\N	f	f
insurance.lists.rec_settings.default_assignee	field	insurance	insurance.lists	Recommendation settings	Default assignee	\N	f	13608	view	t	insurance.recommendations.settings	\N	\N	f	f
insurance.lists.renewal_settings.band_mid_max	field	insurance	insurance.lists	Renewal settings	Band mid max	\N	f	13518	view	t	insurance.renewals.reminders	\N	\N	f	f
insurance.lists.renewal_settings.band_small_max	field	insurance	insurance.lists	Renewal settings	Band small max	\N	f	13517	view	t	insurance.renewals.reminders	\N	\N	f	f
insurance.lists.renewal_settings.broker_reply_to	field	insurance	insurance.lists	Renewal settings	Broker reply to	\N	f	13519	view	t	insurance.renewals.reminders	\N	\N	f	f
insurance.lists.renewal_settings.business_days_only	field	insurance	insurance.lists	Renewal settings	Business days only	\N	f	13512	view	t	insurance.renewals.reminders	\N	\N	f	f
insurance.lists.renewal_settings.days_before_start	field	insurance	insurance.lists	Renewal settings	Days before start	\N	f	13509	view	t	insurance.renewals.reminders	\N	\N	f	f
insurance.lists.renewal_settings.days_incumbent_due	field	insurance	insurance.lists	Renewal settings	Days incumbent due	\N	f	13510	view	t	insurance.renewals.reminders	\N	\N	f	f
insurance.lists.renewal_settings.days_others_due	field	insurance	insurance.lists	Renewal settings	Days others due	\N	f	13511	view	t	insurance.renewals.reminders	\N	\N	f	f
insurance.lists.renewal_settings.hurdle_large_pct	field	insurance	insurance.lists	Renewal settings	Hurdle large pct	\N	f	13516	view	t	insurance.renewals.reminders	\N	\N	f	f
insurance.lists.renewal_settings.hurdle_mid_pct	field	insurance	insurance.lists	Renewal settings	Hurdle mid pct	\N	f	13515	view	t	insurance.renewals.reminders	\N	\N	f	f
insurance.lists.renewal_settings.hurdle_small_pct	field	insurance	insurance.lists	Renewal settings	Hurdle small pct	\N	f	13514	view	t	insurance.renewals.reminders	\N	\N	f	f
insurance.lists.renewal_settings.notice_nudges_active	field	insurance	insurance.lists	Renewal settings	Notice nudges active	\N	f	13520	view	t	insurance.renewals.reminders	\N	\N	f	f
insurance.lists.renewal_settings.recipients	field	insurance	insurance.lists	Renewal settings	Recipients	\N	f	13508	view	t	insurance.renewals.reminders	\N	\N	f	f
insurance.lists.renewal_settings.reminders_active	field	insurance	insurance.lists	Renewal settings	Reminders active	\N	f	13513	view	t	insurance.renewals.reminders	\N	\N	f	f
insurance.lists.sublimits.active	field	insurance	insurance.lists	Sublimit	Active	\N	f	13311	view	t	insurance.renewals.standards	\N	\N	f	f
insurance.lists.sublimits.minimum_amount	field	insurance	insurance.lists	Sublimit	Minimum amount	\N	f	13309	view	t	insurance.renewals.standards	\N	\N	f	f
insurance.lists.sublimits.name	field	insurance	insurance.lists	Sublimit	Name	\N	f	13308	view	t	insurance.renewals.standards	\N	\N	f	f
insurance.lists.sublimits.note	field	insurance	insurance.lists	Sublimit	Note	\N	f	13310	view	t	insurance.renewals.standards	\N	\N	f	f
insurance.lists.types	part	insurance	insurance.lists	\N	Policy types and accounts	Policy types, the chart of accounts and entities.	f	43	\N	f	\N	\N	\N	f	f
insurance.notices	area	insurance	\N	\N	Carrier notices	Cancellation, non-renewal and other notices with their answer dates.	f	1	\N	t	insurance.policies.notices	\N	\N	f	f
insurance.notices.policy_notices.deadline_date	field	insurance	insurance.notices	Carrier notice	Deadline date	\N	f	10911	\N	t	insurance.policies.notices	\N	\N	f	f
insurance.notices.policy_notices.effective_date	field	insurance	insurance.notices	Carrier notice	Effective date	\N	f	10910	\N	t	insurance.policies.notices	\N	\N	f	f
insurance.notices.policy_notices.extended_to	field	insurance	insurance.notices	Carrier notice	Extended to	\N	f	10919	\N	t	insurance.policies.notices	\N	\N	f	f
insurance.notices.policy_notices.extension_note	field	insurance	insurance.notices	Carrier notice	Extension note	\N	f	10920	\N	t	insurance.policies.notices	\N	\N	f	f
insurance.notices.policy_notices.kind	field	insurance	insurance.notices	Carrier notice	Kind	\N	f	10908	\N	t	insurance.policies.notices	\N	\N	f	f
insurance.notices.policy_notices.received_date	field	insurance	insurance.notices	Carrier notice	Received date	\N	f	10909	\N	t	insurance.policies.notices	\N	\N	f	f
insurance.notices.policy_notices.reference	field	insurance	insurance.notices	Carrier notice	Reference	\N	f	10913	\N	t	insurance.policies.notices	\N	\N	f	f
insurance.notices.policy_notices.reinstated_at	field	insurance	insurance.notices	Carrier notice	Reinstated at	\N	f	10917	\N	t	insurance.policies.notices	\N	\N	f	f
insurance.notices.policy_notices.reinstatement_note	field	insurance	insurance.notices	Carrier notice	Reinstatement note	\N	f	10918	\N	t	insurance.policies.notices	\N	\N	f	f
insurance.notices.policy_notices.resolution	field	insurance	insurance.notices	Carrier notice	Resolution	\N	f	10916	\N	t	insurance.policies.notices	\N	\N	f	f
insurance.notices.policy_notices.resolved_at	field	insurance	insurance.notices	Carrier notice	Resolved at	\N	f	10915	\N	t	insurance.policies.notices	\N	\N	f	f
insurance.notices.policy_notices.source	field	insurance	insurance.notices	Carrier notice	Source	\N	f	10912	\N	t	insurance.policies.notices	\N	\N	f	f
insurance.notices.policy_notices.summary	field	insurance	insurance.notices	Carrier notice	Summary	\N	f	10914	\N	t	insurance.policies.notices	\N	\N	f	f
insurance.overview	page	insurance	\N	\N	Today	What needs someone now, the drafts and gaps to finish, what insurance costs, and where coverage falls short.	f	1	part	f	\N	\N	\N	f	f
insurance.overview.cost	part	insurance	insurance.overview	\N	Cost and cash	Key figures, the 12-month expense, cash forecast and refunds outstanding.	f	3	\N	f	\N	\N	\N	f	f
insurance.overview.coverage	part	insurance	insurance.overview	\N	Coverage check	Where coverage falls short of our standards.	f	4	\N	f	\N	\N	\N	f	f
insurance.overview.queue	part	insurance	insurance.overview	\N	Work queue	Notices, renewals and recommendations needing someone; drafts to finish.	f	2	\N	f	\N	\N	\N	f	f
insurance.policies	page	insurance	\N	\N	Policies	Each policy, its money, documents, claims and carrier notices.	f	5	part	f	\N	\N	\N	f	f
insurance.policies.accrual_entries.amount	field	insurance	insurance.policies	Accrual entry	Amount	\N	f	10011	part	t	insurance.policies.money	\N	\N	f	f
insurance.policies.accrual_entries.category	field	insurance	insurance.policies	Accrual entry	Category	\N	f	10009	part	t	insurance.policies.money	\N	\N	f	f
insurance.policies.accrual_entries.memo	field	insurance	insurance.policies	Accrual entry	Memo	\N	f	10012	part	t	insurance.policies.money	\N	\N	f	f
insurance.policies.accrual_entries.period_month	field	insurance	insurance.policies	Accrual entry	Period month	\N	f	10008	part	t	insurance.policies.money	\N	\N	f	f
insurance.policies.accrual_entries.source	field	insurance	insurance.policies	Accrual entry	Source	\N	f	10010	part	t	insurance.policies.money	\N	\N	f	f
insurance.policies.cash_events.amount	field	insurance	insurance.policies	Scheduled payment	Amount	\N	f	10110	part	t	insurance.policies.money	\N	\N	f	f
insurance.policies.cash_events.due_date	field	insurance	insurance.policies	Scheduled payment	Due date	\N	f	10108	part	t	insurance.policies.money	\N	\N	f	f
insurance.policies.cash_events.is_computed	field	insurance	insurance.policies	Scheduled payment	Is computed	\N	f	10111	part	t	insurance.policies.money	\N	\N	f	f
insurance.policies.cash_events.kind	field	insurance	insurance.policies	Scheduled payment	Kind	\N	f	10109	part	t	insurance.policies.money	\N	\N	f	f
insurance.policies.cash_events.notes	field	insurance	insurance.policies	Scheduled payment	Notes	\N	f	10112	part	t	insurance.policies.money	\N	\N	f	f
insurance.policies.claims	part	insurance	insurance.policies	\N	Claims on this policy	The claims made against this policy.	f	9	\N	f	\N	\N	\N	f	f
insurance.policies.details	part	insurance	insurance.policies	\N	Policy details	What a policy is and what it covers: record, properties, links, history and activity.	f	6	\N	f	\N	\N	\N	f	f
insurance.policies.documents	part	insurance	insurance.policies	\N	Documents	The policy’s files.	f	8	\N	f	\N	\N	\N	f	f
insurance.policies.finance_agreement_policies.premium	field	insurance	insurance.policies	Policy on an agreement	Premium	\N	f	10608	part	t	insurance.policies.money	\N	\N	f	f
insurance.policies.money	part	insurance	insurance.policies	\N	Money and accruals	Premium, financing, the payment schedule and the journal.	f	7	\N	f	\N	\N	\N	f	t
insurance.policies.notices	part	insurance	insurance.policies	\N	Carrier notices	Cancellation and non-renewal notices and their answer dates.	f	10	open	f	\N	\N	\N	f	f
insurance.policies.policies.actual_refund_amount	field	insurance	insurance.policies	Policy	Actual refund amount	\N	f	10217	part	t	insurance.policies.money	\N	\N	f	f
insurance.policies.policies.cancellation_basis	field	insurance	insurance.policies	Policy	Cancellation basis	\N	f	10215	part	t	insurance.policies.details	\N	\N	f	f
insurance.policies.policies.cancellation_date	field	insurance	insurance.policies	Policy	Cancellation date	\N	f	10214	part	t	insurance.policies.details	\N	\N	f	f
insurance.policies.policies.effective_date	field	insurance	insurance.policies	Policy	Effective date	\N	f	10209	part	t	insurance.policies.details	\N	\N	f	f
insurance.policies.policies.expected_refund	field	insurance	insurance.policies	Policy	Expected refund	\N	f	10216	part	t	insurance.policies.money	\N	\N	f	f
insurance.policies.policies.expiration_date	field	insurance	insurance.policies	Policy	Expiration date	\N	f	10210	part	t	insurance.policies.details	\N	\N	f	f
insurance.policies.policies.is_draft	field	insurance	insurance.policies	Policy	Is draft	\N	f	10220	part	t	insurance.policies.details	\N	\N	f	f
insurance.policies.policies.notes	field	insurance	insurance.policies	Policy	Notes	\N	f	10219	part	t	insurance.policies.details	\N	\N	f	f
insurance.policies.policies.pay_type	field	insurance	insurance.policies	Policy	Pay type	\N	f	10212	part	t	insurance.policies.details	\N	\N	f	f
insurance.policies.policies.policy_number	field	insurance	insurance.policies	Policy	Policy number	\N	f	10208	part	t	insurance.policies.details	\N	\N	f	f
insurance.policies.policies.refund_received_date	field	insurance	insurance.policies	Policy	Refund received date	\N	f	10218	part	t	insurance.policies.details	\N	\N	f	f
insurance.policies.policies.source_row	field	insurance	insurance.policies	Policy	Source row	\N	f	10221	part	t	insurance.policies.details	\N	\N	f	f
insurance.policies.policies.status	field	insurance	insurance.policies	Policy	Status	\N	f	10213	part	t	insurance.policies.details	\N	\N	f	f
insurance.policies.policies.taxes_and_fees	field	insurance	insurance.policies	Policy	Taxes and fees	\N	f	10222	part	t	insurance.policies.money	\N	\N	f	f
insurance.policies.policies.total_premium	field	insurance	insurance.policies	Policy	Total premium	\N	f	10211	part	t	insurance.policies.money	\N	\N	f	f
insurance.policies.policy_actions.kind	field	insurance	insurance.policies	Policy activity	Kind	\N	f	10808	part	t	insurance.policies.details	\N	\N	f	f
insurance.policies.policy_actions.performed_at	field	insurance	insurance.policies	Policy activity	Performed at	\N	f	10810	part	t	insurance.policies.details	\N	\N	f	f
insurance.policies.policy_actions.summary	field	insurance	insurance.policies	Policy activity	Summary	\N	f	10809	part	t	insurance.policies.details	\N	\N	f	f
insurance.policies.policy_actions.undone_at	field	insurance	insurance.policies	Policy activity	Undone at	\N	f	10811	part	t	insurance.policies.details	\N	\N	f	f
insurance.policies.policy_allocations.effective_date	field	insurance	insurance.policies	Property on a policy	Effective date	\N	f	10309	part	t	insurance.policies.details	\N	\N	f	f
insurance.policies.policy_allocations.ended_date	field	insurance	insurance.policies	Property on a policy	Ended date	\N	f	10310	part	t	insurance.policies.details	\N	\N	f	f
insurance.policies.policy_allocations.endorsement_note	field	insurance	insurance.policies	Property on a policy	Endorsement note	\N	f	10311	part	t	insurance.policies.details	\N	\N	f	f
insurance.policies.policy_allocations.premium	field	insurance	insurance.policies	Property on a policy	Premium	\N	f	10308	part	t	insurance.policies.money	\N	\N	f	f
insurance.policies.policy_documents.active	field	insurance	insurance.policies	Policy document	Active	\N	f	10411	part	t	insurance.policies.documents	\N	\N	f	f
insurance.policies.policy_documents.file_name	field	insurance	insurance.policies	Policy document	File name	\N	f	10409	part	t	insurance.policies.documents	\N	\N	f	f
insurance.policies.policy_documents.kind	field	insurance	insurance.policies	Policy document	Kind	\N	f	10408	part	t	insurance.policies.documents	\N	\N	f	f
insurance.policies.policy_documents.notes	field	insurance	insurance.policies	Policy document	Notes	\N	f	10410	part	t	insurance.policies.documents	\N	\N	f	f
insurance.policies.policy_documents.uploaded_at	field	insurance	insurance.policies	Policy document	Uploaded at	\N	f	10412	part	t	insurance.policies.documents	\N	\N	f	f
insurance.policies.policy_finance_terms.active	field	insurance	insurance.policies	Finance agreement	Active	\N	f	10516	part	t	insurance.policies.money	\N	\N	f	f
insurance.policies.policy_finance_terms.agreement_number	field	insurance	insurance.policies	Finance agreement	Agreement number	\N	f	10513	part	t	insurance.policies.money	\N	\N	f	f
insurance.policies.policy_finance_terms.agreement_total_premium	field	insurance	insurance.policies	Finance agreement	Agreement total premium	\N	f	10518	part	t	insurance.policies.money	\N	\N	f	f
insurance.policies.policy_finance_terms.apr	field	insurance	insurance.policies	Finance agreement	APR	\N	f	10519	part	t	insurance.policies.money	\N	\N	f	f
insurance.policies.policy_finance_terms.covers_premium	field	insurance	insurance.policies	Finance agreement	Covers premium	\N	f	10514	part	t	insurance.policies.money	\N	\N	f	f
insurance.policies.policy_finance_terms.down_payment_date	field	insurance	insurance.policies	Finance agreement	Down payment date	\N	f	10517	part	t	insurance.policies.money	\N	\N	f	f
insurance.policies.policy_finance_terms.down_payment	field	insurance	insurance.policies	Finance agreement	Down payment	\N	f	10508	part	t	insurance.policies.money	\N	\N	f	f
insurance.policies.policy_finance_terms.due_day	field	insurance	insurance.policies	Finance agreement	Due day	\N	f	10521	part	t	insurance.policies.money	\N	\N	f	f
insurance.policies.policy_finance_terms.finance_fee	field	insurance	insurance.policies	Finance agreement	Finance fee	\N	f	10511	part	t	insurance.policies.money	\N	\N	f	f
insurance.policies.policy_finance_terms.first_installment_date	field	insurance	insurance.policies	Finance agreement	First installment date	\N	f	10510	part	t	insurance.policies.money	\N	\N	f	f
insurance.policies.policy_finance_terms.installment_amount	field	insurance	insurance.policies	Finance agreement	Installment amount	\N	f	10520	part	t	insurance.policies.money	\N	\N	f	f
insurance.policies.policy_finance_terms.installment_count	field	insurance	insurance.policies	Finance agreement	Installment count	\N	f	10509	part	t	insurance.policies.money	\N	\N	f	f
insurance.policies.policy_finance_terms.installment_fee	field	insurance	insurance.policies	Finance agreement	Installment fee	\N	f	10522	part	t	insurance.policies.money	\N	\N	f	f
insurance.policies.policy_finance_terms.note	field	insurance	insurance.policies	Finance agreement	Note	\N	f	10515	part	t	insurance.policies.money	\N	\N	f	f
insurance.policies.policy_finance_terms.stated_installment	field	insurance	insurance.policies	Finance agreement	Stated installment	\N	f	10512	part	t	insurance.policies.money	\N	\N	f	f
insurance.policies.policy_links.effective_date	field	insurance	insurance.policies	Policy link	Effective date	\N	f	10709	part	t	insurance.policies.details	\N	\N	f	f
insurance.policies.policy_links.kind	field	insurance	insurance.policies	Policy link	Kind	\N	f	10708	part	t	insurance.policies.details	\N	\N	f	f
insurance.policies.policy_links.note	field	insurance	insurance.policies	Policy link	Note	\N	f	10710	part	t	insurance.policies.details	\N	\N	f	f
insurance.read_documents_ai	action	insurance	insurance.policies	\N	Read documents with AI	Fills in figures from documents, using the AI budget.	f	14	\N	f	\N	\N	edit	f	f
insurance.recommendations	page	insurance	\N	\N	Recommendations	Carrier inspection recommendations, letters and submissions.	f	30	\N	f	\N	\N	\N	f	f
insurance.recommendations.items	part	insurance	insurance.recommendations	\N	Recommendations	What the carrier asked us to fix, and by when.	f	31	\N	f	\N	\N	\N	f	f
insurance.recommendations.letters	part	insurance	insurance.recommendations	\N	Letters and sign-off	The carrier’s letters, what they threaten, and sign-off.	f	32	\N	f	\N	\N	\N	f	f
insurance.recommendations.notes	part	insurance	insurance.recommendations	\N	Notes and submissions	What we sent the carrier and what was said.	f	33	\N	f	\N	\N	\N	f	f
insurance.recommendations.rec_events.channel	field	insurance	insurance.recommendations	Recommendation note	Channel	\N	f	12411	\N	t	insurance.recommendations.notes	\N	\N	f	f
insurance.recommendations.rec_events.kind	field	insurance	insurance.recommendations	Recommendation note	Kind	\N	f	12409	\N	t	insurance.recommendations.notes	\N	\N	f	f
insurance.recommendations.rec_events.occurred_on	field	insurance	insurance.recommendations	Recommendation note	Occurred on	\N	f	12408	\N	t	insurance.recommendations.notes	\N	\N	f	f
insurance.recommendations.rec_events.summary	field	insurance	insurance.recommendations	Recommendation note	Summary	\N	f	12412	\N	t	insurance.recommendations.notes	\N	\N	f	f
insurance.recommendations.rec_events.with_whom	field	insurance	insurance.recommendations	Recommendation note	With whom	\N	f	12410	\N	t	insurance.recommendations.notes	\N	\N	f	f
insurance.recommendations.rec_letters.asap	field	insurance	insurance.recommendations	Recommendation letter	Asap	\N	f	12310	\N	t	insurance.recommendations.letters	\N	\N	f	f
insurance.recommendations.rec_letters.blocks_renewal_note	field	insurance	insurance.recommendations	Recommendation letter	Blocks renewal note	\N	f	12318	\N	t	insurance.recommendations.letters	\N	\N	f	f
insurance.recommendations.rec_letters.blocks_renewal	field	insurance	insurance.recommendations	Recommendation letter	Blocks renewal	\N	f	12317	\N	t	insurance.recommendations.letters	\N	\N	f	f
insurance.recommendations.rec_letters.carrier_signed_off_at	field	insurance	insurance.recommendations	Recommendation letter	Carrier signed off at	\N	f	12314	\N	t	insurance.recommendations.letters	\N	\N	f	f
insurance.recommendations.rec_letters.due_date	field	insurance	insurance.recommendations	Recommendation letter	Due date	\N	f	12309	\N	t	insurance.recommendations.letters	\N	\N	f	f
insurance.recommendations.rec_letters.notes	field	insurance	insurance.recommendations	Recommendation letter	Notes	\N	f	12316	\N	t	insurance.recommendations.letters	\N	\N	f	f
insurance.recommendations.rec_letters.received_date	field	insurance	insurance.recommendations	Recommendation letter	Received date	\N	f	12308	\N	t	insurance.recommendations.letters	\N	\N	f	f
insurance.recommendations.rec_letters.reference	field	insurance	insurance.recommendations	Recommendation letter	Reference	\N	f	12311	\N	t	insurance.recommendations.letters	\N	\N	f	f
insurance.recommendations.rec_letters.reinspection_book_by	field	insurance	insurance.recommendations	Recommendation letter	Reinspection book by	\N	f	12322	\N	t	insurance.recommendations.letters	\N	\N	f	f
insurance.recommendations.rec_letters.reinspection_note	field	insurance	insurance.recommendations	Recommendation letter	Reinspection note	\N	f	12324	\N	t	insurance.recommendations.letters	\N	\N	f	f
insurance.recommendations.rec_letters.reinspection_offered_on	field	insurance	insurance.recommendations	Recommendation letter	Reinspection offered on	\N	f	12321	\N	t	insurance.recommendations.letters	\N	\N	f	f
insurance.recommendations.rec_letters.reinspection_on	field	insurance	insurance.recommendations	Recommendation letter	Reinspection on	\N	f	12323	\N	t	insurance.recommendations.letters	\N	\N	f	f
insurance.recommendations.rec_letters.renewal_released_at	field	insurance	insurance.recommendations	Recommendation letter	Renewal released at	\N	f	12319	\N	t	insurance.recommendations.letters	\N	\N	f	f
insurance.recommendations.rec_letters.renewal_released_note	field	insurance	insurance.recommendations	Recommendation letter	Renewal released note	\N	f	12320	\N	t	insurance.recommendations.letters	\N	\N	f	f
insurance.recommendations.rec_letters.signature_due_by	field	insurance	insurance.recommendations	Recommendation letter	Signature due by	\N	f	12326	\N	t	insurance.recommendations.letters	\N	\N	f	f
insurance.recommendations.rec_letters.signature_required	field	insurance	insurance.recommendations	Recommendation letter	Signature required	\N	f	12325	\N	t	insurance.recommendations.letters	\N	\N	f	f
insurance.recommendations.rec_letters.signed_off_note	field	insurance	insurance.recommendations	Recommendation letter	Signed off note	\N	f	12315	\N	t	insurance.recommendations.letters	\N	\N	f	f
insurance.recommendations.rec_letters.signed_returned_on	field	insurance	insurance.recommendations	Recommendation letter	Signed returned on	\N	f	12327	\N	t	insurance.recommendations.letters	\N	\N	f	f
insurance.recommendations.rec_letters.threat_note	field	insurance	insurance.recommendations	Recommendation letter	Threat note	\N	f	12313	\N	t	insurance.recommendations.letters	\N	\N	f	f
insurance.recommendations.rec_letters.threatens_cancellation	field	insurance	insurance.recommendations	Recommendation letter	Threatens cancellation	\N	f	12312	\N	t	insurance.recommendations.letters	\N	\N	f	f
insurance.recommendations.rec_submissions.channel	field	insurance	insurance.recommendations	Submission to carrier	Channel	\N	f	12510	\N	t	insurance.recommendations.notes	\N	\N	f	f
insurance.recommendations.rec_submissions.note	field	insurance	insurance.recommendations	Submission to carrier	Note	\N	f	12511	\N	t	insurance.recommendations.notes	\N	\N	f	f
insurance.recommendations.rec_submissions.sent_on	field	insurance	insurance.recommendations	Submission to carrier	Sent on	\N	f	12508	\N	t	insurance.recommendations.notes	\N	\N	f	f
insurance.recommendations.rec_submissions.sent_to	field	insurance	insurance.recommendations	Submission to carrier	Sent to	\N	f	12509	\N	t	insurance.recommendations.notes	\N	\N	f	f
insurance.recommendations.recommendations.assigned_to	field	insurance	insurance.recommendations	Recommendation	Assigned to	\N	f	12220	\N	t	insurance.recommendations.items	\N	\N	f	f
insurance.recommendations.recommendations.carrier_approved	field	insurance	insurance.recommendations	Recommendation	Carrier approved	\N	f	12214	\N	t	insurance.recommendations.items	\N	\N	f	f
insurance.recommendations.recommendations.completed_at	field	insurance	insurance.recommendations	Recommendation	Completed at	\N	f	12216	\N	t	insurance.recommendations.items	\N	\N	f	f
insurance.recommendations.recommendations.due_date_estimated	field	insurance	insurance.recommendations	Recommendation	Due date estimated	\N	f	12226	\N	t	insurance.recommendations.items	\N	\N	f	f
insurance.recommendations.recommendations.due_date	field	insurance	insurance.recommendations	Recommendation	Due date	\N	f	12211	\N	t	insurance.recommendations.items	\N	\N	f	f
insurance.recommendations.recommendations.extension_granted_by	field	insurance	insurance.recommendations	Recommendation	Extension granted by	\N	f	12223	\N	t	insurance.recommendations.items	\N	\N	f	f
insurance.recommendations.recommendations.extension_note	field	insurance	insurance.recommendations	Recommendation	Extension note	\N	f	12224	\N	t	insurance.recommendations.items	\N	\N	f	f
insurance.recommendations.recommendations.last_chased_on	field	insurance	insurance.recommendations	Recommendation	Last chased on	\N	f	12221	\N	t	insurance.recommendations.items	\N	\N	f	f
insurance.recommendations.recommendations.notes	field	insurance	insurance.recommendations	Recommendation	Notes	\N	f	12215	\N	t	insurance.recommendations.items	\N	\N	f	f
insurance.recommendations.recommendations.original_due_date	field	insurance	insurance.recommendations	Recommendation	Original due date	\N	f	12222	\N	t	insurance.recommendations.items	\N	\N	f	f
insurance.recommendations.recommendations.photos_sent_on	field	insurance	insurance.recommendations	Recommendation	Photos sent on	\N	f	12225	\N	t	insurance.recommendations.items	\N	\N	f	f
insurance.recommendations.recommendations.photos_sent	field	insurance	insurance.recommendations	Recommendation	Photos sent	\N	f	12213	\N	t	insurance.recommendations.items	\N	\N	f	f
insurance.recommendations.recommendations.rec_number	field	insurance	insurance.recommendations	Recommendation	Number	\N	f	12209	\N	t	insurance.recommendations.items	\N	\N	f	f
insurance.recommendations.recommendations.rec_text	field	insurance	insurance.recommendations	Recommendation	Recommendation	\N	f	12210	\N	t	insurance.recommendations.items	\N	\N	f	f
insurance.recommendations.recommendations.received_date	field	insurance	insurance.recommendations	Recommendation	Received date	\N	f	12208	\N	t	insurance.recommendations.items	\N	\N	f	f
insurance.recommendations.recommendations.resolution_kind	field	insurance	insurance.recommendations	Recommendation	Resolution kind	\N	f	12217	\N	t	insurance.recommendations.items	\N	\N	f	f
insurance.recommendations.recommendations.resolution_note	field	insurance	insurance.recommendations	Recommendation	Resolution note	\N	f	12218	\N	t	insurance.recommendations.items	\N	\N	f	f
insurance.recommendations.recommendations.resolved_on	field	insurance	insurance.recommendations	Recommendation	Resolved on	\N	f	12219	\N	t	insurance.recommendations.items	\N	\N	f	f
insurance.recommendations.recommendations.status	field	insurance	insurance.recommendations	Recommendation	Status	\N	f	12212	\N	t	insurance.recommendations.items	\N	\N	f	f
insurance.recommendations.settings	part	insurance	insurance.recommendations	\N	Settings	The default assignee.	f	34	view	f	\N	\N	\N	f	f
insurance.renewal_settings	action	insurance	insurance.lists	\N	Change reminder settings	Who gets renewal and notice reminders, and when.	f	38	view	t	insurance.renewals.reminders	edit	\N	f	f
insurance.renewals_ai	action	insurance	insurance.renewals	\N	Read quotes with AI	Reads and compares quotes, using the AI budget.	f	22	\N	f	\N	\N	edit	f	f
insurance.renewals	page	insurance	\N	\N	Renewals	Each renewal step by step, quotes, our standards and reminders.	f	15	part	f	\N	\N	\N	f	f
insurance.renewals.broker_emails.body	field	insurance	insurance.renewals	Broker email	Body	\N	f	11812	part	t	insurance.renewals.work	\N	\N	f	f
insurance.renewals.broker_emails.delivered	field	insurance	insurance.renewals	Broker email	Delivered	\N	f	11814	part	t	insurance.renewals.work	\N	\N	f	f
insurance.renewals.broker_emails.kind	field	insurance	insurance.renewals	Broker email	Kind	\N	f	11808	part	t	insurance.renewals.work	\N	\N	f	f
insurance.renewals.broker_emails.reply_to	field	insurance	insurance.renewals	Broker email	Reply to	\N	f	11810	part	t	insurance.renewals.work	\N	\N	f	f
insurance.renewals.broker_emails.sent_at	field	insurance	insurance.renewals	Broker email	Sent at	\N	f	11813	part	t	insurance.renewals.work	\N	\N	f	f
insurance.renewals.broker_emails.subject	field	insurance	insurance.renewals	Broker email	Subject	\N	f	11811	part	t	insurance.renewals.work	\N	\N	f	f
insurance.renewals.broker_emails.to_addresses	field	insurance	insurance.renewals	Broker email	To addresses	\N	f	11809	part	t	insurance.renewals.work	\N	\N	f	f
insurance.renewals.quote_exclusions.note	field	insurance	insurance.renewals	Quote exclusion	Note	\N	f	11708	part	t	insurance.renewals.quotes	\N	\N	f	f
insurance.renewals.quote_revisions.note	field	insurance	insurance.renewals	Quote revision	Note	\N	f	11410	part	t	insurance.renewals.quotes	\N	\N	f	f
insurance.renewals.quote_revisions.noted_at	field	insurance	insurance.renewals	Quote revision	Noted at	\N	f	11409	part	t	insurance.renewals.quotes	\N	\N	f	f
insurance.renewals.quote_revisions.premium	field	insurance	insurance.renewals	Quote revision	Premium	\N	f	11408	part	t	insurance.renewals.quotes	\N	\N	f	f
insurance.renewals.quote_standards.note	field	insurance	insurance.renewals	Quote standard check	Note	\N	f	11509	part	t	insurance.renewals.quotes	\N	\N	f	f
insurance.renewals.quote_standards.status	field	insurance	insurance.renewals	Quote standard check	Status	\N	f	11508	part	t	insurance.renewals.quotes	\N	\N	f	f
insurance.renewals.quote_sublimits.amount	field	insurance	insurance.renewals	Quote sublimit	Amount	\N	f	11608	part	t	insurance.renewals.quotes	\N	\N	f	f
insurance.renewals.quotes	part	insurance	insurance.renewals	\N	Quotes and premiums	What each broker quoted and how they compare.	f	17	\N	f	\N	\N	\N	f	f
insurance.renewals.reminders	part	insurance	insurance.renewals	\N	Reminder settings	Who is reminded about renewals and notices, and when; the monthly AI budget.	f	19	view	f	\N	\N	\N	f	f
insurance.renewals.renewal_cycles.cancelled_reason	field	insurance	insurance.renewals	Renewal	Cancelled reason	\N	f	11014	part	t	insurance.renewals.work	\N	\N	f	f
insurance.renewals.renewal_cycles.closed_at	field	insurance	insurance.renewals	Renewal	Closed at	\N	f	11013	part	t	insurance.renewals.work	\N	\N	f	f
insurance.renewals.renewal_cycles.decision_note	field	insurance	insurance.renewals	Renewal	Decision note	\N	f	11011	part	t	insurance.renewals.work	\N	\N	f	f
insurance.renewals.renewal_cycles.expiration_date	field	insurance	insurance.renewals	Renewal	Expiration date	\N	f	11008	part	t	insurance.renewals.work	\N	\N	f	f
insurance.renewals.renewal_cycles.incumbent_premium	field	insurance	insurance.renewals	Renewal	Incumbent premium	\N	f	11009	part	t	insurance.renewals.work	\N	\N	f	f
insurance.renewals.renewal_cycles.opened_at	field	insurance	insurance.renewals	Renewal	Opened at	\N	f	11012	part	t	insurance.renewals.work	\N	\N	f	f
insurance.renewals.renewal_cycles.stage	field	insurance	insurance.renewals	Renewal	Stage	\N	f	11010	part	t	insurance.renewals.work	\N	\N	f	f
insurance.renewals.renewal_events.body	field	insurance	insurance.renewals	Renewal note	Body	\N	f	11110	part	t	insurance.renewals.work	\N	\N	f	f
insurance.renewals.renewal_events.indicated_premium	field	insurance	insurance.renewals	Renewal note	Indicated premium	\N	f	11111	part	t	insurance.renewals.work	\N	\N	f	f
insurance.renewals.renewal_events.kind	field	insurance	insurance.renewals	Renewal note	Kind	\N	f	11108	part	t	insurance.renewals.work	\N	\N	f	f
insurance.renewals.renewal_events.occurred_at	field	insurance	insurance.renewals	Renewal note	Occurred at	\N	f	11109	part	t	insurance.renewals.work	\N	\N	f	f
insurance.renewals.renewal_quotes.additional_insured	field	insurance	insurance.renewals	Quote	Additional insured	\N	f	11213	part	t	insurance.renewals.quotes	\N	\N	f	f
insurance.renewals.renewal_quotes.coverage	field	insurance	insurance.renewals	Quote	Coverage	\N	f	11212	part	t	insurance.renewals.quotes	\N	\N	f	f
insurance.renewals.renewal_quotes.is_incumbent	field	insurance	insurance.renewals	Quote	Is incumbent	\N	f	11208	part	t	insurance.renewals.quotes	\N	\N	f	f
insurance.renewals.renewal_quotes.notes	field	insurance	insurance.renewals	Quote	Notes	\N	f	11217	part	t	insurance.renewals.quotes	\N	\N	f	f
insurance.renewals.renewal_quotes.premium	field	insurance	insurance.renewals	Quote	Premium	\N	f	11210	part	t	insurance.renewals.quotes	\N	\N	f	f
insurance.renewals.renewal_quotes.quoted_at	field	insurance	insurance.renewals	Quote	Quoted at	\N	f	11215	part	t	insurance.renewals.quotes	\N	\N	f	f
insurance.renewals.renewal_quotes.requires_bor	field	insurance	insurance.renewals	Quote	Requires broker of record	\N	f	11214	part	t	insurance.renewals.quotes	\N	\N	f	f
insurance.renewals.renewal_quotes.status	field	insurance	insurance.renewals	Quote	Status	\N	f	11209	part	t	insurance.renewals.quotes	\N	\N	f	f
insurance.renewals.renewal_quotes.taxes_and_fees	field	insurance	insurance.renewals	Quote	Taxes and fees	\N	f	11211	part	t	insurance.renewals.quotes	\N	\N	f	f
insurance.renewals.renewal_quotes.valid_until	field	insurance	insurance.renewals	Quote	Valid until	\N	f	11216	part	t	insurance.renewals.quotes	\N	\N	f	f
insurance.renewals.renewal_tasks.detail	field	insurance	insurance.renewals	Renewal task	Detail	\N	f	11309	part	t	insurance.renewals.work	\N	\N	f	f
insurance.renewals.renewal_tasks.done_at	field	insurance	insurance.renewals	Renewal task	Done at	\N	f	11310	part	t	insurance.renewals.work	\N	\N	f	f
insurance.renewals.renewal_tasks.label	field	insurance	insurance.renewals	Renewal task	Label	\N	f	11308	part	t	insurance.renewals.work	\N	\N	f	f
insurance.renewals.renewal_tasks.note	field	insurance	insurance.renewals	Renewal task	Note	\N	f	11311	part	t	insurance.renewals.work	\N	\N	f	f
insurance.renewals.standards	part	insurance	insurance.renewals	\N	Our standards	The coverage we require of every quote.	f	18	view	f	\N	\N	\N	f	f
insurance.renewals.work	part	insurance	insurance.renewals	\N	Renewal work	Each renewal, step by step: tasks, notes, start, close and reopen.	f	16	\N	f	\N	\N	\N	f	f
insurance.reports	area	insurance	\N	\N	Insurance reports	Overview, analytics and premium history (read only).	f	7	part	t	insurance.overview	\N	\N	f	f
insurance.reports.data.premium_totals	field	insurance	insurance.reports	Reports	Premium and cost totals	\N	f	20908	part	t	insurance.overview.cost	\N	\N	f	f
insurance.see_credentials	action	insurance	insurance.credentials	\N	Reveal saved passwords	Shows the password of a carrier or broker website login.	f	39	\N	t	\N	\N	\N	f	f
insurance.send_test_reminder	action	insurance	insurance.renewals	\N	Send a test reminder	Sends a sample reminder email now.	f	21	\N	f	\N	\N	view	f	f
insurance.undo	action	insurance	insurance.policies	\N	Undo a posted change	Reverses a go-live, endorsement, cancellation or other recorded action, or reopens a policy.	f	28	part	t	insurance.end_policy	\N	\N	f	f
inventory.activity	page	inventory	\N	\N	Activity	Every take, bring-back, install and move, by unit, property, person and week.	f	508	\N	f	\N	\N	\N	f	f
inventory.activity.moves	part	inventory	inventory.activity	\N	Activity	Each movement, who made it and its photo; voiding one before it is billed.	f	509	\N	f	\N	\N	\N	f	f
inventory.appliances	page	inventory	\N	\N	Appliances	Every appliance by its serial number: where it is, its history, what it cost and was billed.	f	506	\N	f	\N	\N	\N	f	f
inventory.appliances.appliances	part	inventory	inventory.appliances	\N	Appliances	Each appliance, its unit, status and cost.	f	507	\N	f	\N	\N	\N	f	f
inventory.bill_planned	action	inventory	inventory.appliances	\N	Bill an appliance to its planned unit	Bills an appliance to its planned unit before it is installed or its serial number is in.	f	521	\N	f	\N	\N	edit	f	f
inventory.billing	page	inventory	\N	\N	Billing	The weekly runs: what each portfolio is billed, the Rent Manager invoices and bills, and whether they are paid.	f	510	\N	f	\N	\N	\N	f	f
inventory.billing.runs	part	inventory	inventory.billing	\N	Weekly runs	Each run’s bills and lines, credits and refunds, and the Rent Manager postings.	f	511	\N	f	\N	\N	\N	f	f
inventory.field	page	inventory	\N	\N	Field (phone)	The technicians’ phone pages in English or Spanish: take and bring back stock, appliances by their sticker, the count.	f	518	\N	f	\N	\N	\N	f	f
inventory.field.entries	part	inventory	inventory.field	\N	Field entries	Takes, bring-backs, receiving and installing appliances, and counting. No costs.	f	519	\N	f	\N	\N	\N	f	f
inventory.post_rm	action	inventory	inventory.billing	\N	Post to Rent Manager	Posts purchases and weekly runs to Rent Manager: purchase orders, bills and invoices.	f	512	\N	f	\N	\N	edit	f	f
inventory.purchases	page	inventory	\N	\N	Purchases	Vendors’ documents uploaded and read, what each piece cost, and their Rent Manager purchase orders and bills.	f	502	\N	f	\N	\N	\N	f	f
inventory.purchases.purchases	part	inventory	inventory.purchases	\N	Purchases	Each document, its lines, the extras spread over them, and the stock it added.	f	503	\N	f	\N	\N	\N	f	f
inventory.read_now	action	inventory	inventory.setup	\N	Read Rent Manager now	Reads the units, vendors and accounts from Rent Manager now (it never writes there).	f	517	\N	f	\N	\N	edit	f	f
inventory.setup	page	inventory	\N	\N	Inventory setup	The catalog and its prices, the Rent Manager accounts for each location, the cap per check and the switches.	f	513	view	f	\N	\N	\N	f	f
inventory.setup.catalog	part	inventory	inventory.setup	\N	Catalog and prices	Each item, its Spanish name, its Rent Manager item, price rule, photo rule and reorder point.	f	514	\N	f	\N	\N	\N	f	f
inventory.setup.general	part	inventory	inventory.setup	\N	Billing switches	The cap per check, posting by itself, and when an appliance waits too long.	f	516	\N	f	\N	\N	\N	f	f
inventory.setup.rm	part	inventory	inventory.setup	\N	Rent Manager accounts	For each location: the customer account, vendor, bank and expense accounts; and the units list.	f	515	\N	f	\N	\N	\N	f	f
inventory.stock	page	inventory	\N	\N	Stock	On hand and its value for each item, reorder points and the monthly counts.	f	504	\N	f	\N	\N	\N	f	f
inventory.stock.stock	part	inventory	inventory.stock	\N	Stock and counts	On hand, value, and opening and closing each month’s count.	f	505	\N	f	\N	\N	\N	f	f
inventory.today	page	inventory	\N	\N	Inventory today	What needs someone: uploads to review, appliances waiting, low stock, posts that stopped, the week’s run.	f	500	\N	f	\N	\N	\N	f	f
inventory.today.queue	part	inventory	inventory.today	\N	What needs someone	Each item waiting, with the one thing that fixes it.	f	501	\N	f	\N	\N	\N	f	f
leasing.brokers	page	leasing	\N	\N	Units for brokers	The units Nova shares with outside brokers: what each is, its rent and where it is, while it is free to lease.	f	418	\N	f	\N	\N	\N	f	f
leasing.brokers.units	part	leasing	leasing.brokers	\N	Shared units	Each unit shared with the broker signed in (Nova’s own people see every shared unit).	f	419	\N	f	\N	\N	\N	f	f
leasing.calendar	page	leasing	\N	\N	Showings calendar	The week’s showings by agent and day, what came of each, and the ones still waiting for their result.	f	416	\N	f	\N	\N	\N	f	f
leasing.calendar.showings	part	leasing	leasing.calendar	\N	Showings	Each showing: when, with whom, which unit, and whether they came.	f	417	\N	f	\N	\N	\N	f	f
leasing.leads	page	leasing	\N	\N	Leads	Every lead, its details and timeline, and adding a lead by hand.	f	402	\N	f	\N	\N	\N	f	f
leasing.leads.leads	part	leasing	leasing.leads	\N	Leads	Each lead, its stage, agent and timeline.	f	403	\N	f	\N	\N	\N	f	f
leasing.move_in_rm	action	leasing	leasing.units	\N	Change move-in dates in Rent Manager	Sets a reserved unit’s move-in date on its Rent Manager prospect (owner, Dec 29 2026).	f	421	\N	f	\N	\N	edit	f	f
leasing.read_inbox	action	leasing	leasing.settings	\N	Read everything now	Reads Zillow’s emails, the leasing calendar, calls, emails, texts and Rent Manager’s outcomes now, not at the next scheduled read.	f	409	\N	f	\N	\N	edit	f	f
leasing.read_units	action	leasing	leasing.units	\N	Read units now	Reads every property’s units from Rent Manager now (it never writes there).	f	413	\N	f	\N	\N	edit	f	f
leasing.reports	page	leasing	\N	\N	Leasing reports	How leads turn into move-ins, by property, source, agent and month, how fast they are answered, why they are lost, and what stands out.	f	414	\N	f	\N	\N	\N	f	f
leasing.reports.reports	part	leasing	leasing.reports	\N	Reports	The funnel, answer times, lost reasons, calls and showings, and the insights drawn from them.	f	415	\N	f	\N	\N	\N	f	f
leasing.reserve_unit	action	leasing	leasing.leads	\N	Reserve units in Rent Manager	Reserves a unit for a lead on the lead’s Rent Manager prospect, making the prospect first when there is none (owner, Dec 29 2026).	f	420	\N	f	\N	\N	edit	f	f
leasing.settings	page	leasing	\N	\N	Leasing setup	The leasing inbox, Zillow listings and their properties, agents, targets and lost reasons.	f	404	view	f	\N	\N	\N	f	f
leasing.settings.agents	part	leasing	leasing.settings	\N	Agents	Leasing agents and the properties each covers.	f	407	\N	f	\N	\N	\N	f	f
leasing.settings.brokers	part	leasing	leasing.settings	\N	Outside brokers	The outside brokers who may see the units shared with them, each tied to their sign-in.	f	410	\N	f	\N	\N	\N	f	f
leasing.settings.general	part	leasing	leasing.settings	\N	Inbox and targets	The inbox read, its label, the answer target and the lost reasons.	f	405	\N	f	\N	\N	\N	f	f
leasing.settings.inbox	part	leasing	leasing.settings	\N	Inbox reads	Each read of the inbox and the emails it couldn’t read.	f	408	\N	f	\N	\N	\N	f	f
leasing.settings.listings	part	leasing	leasing.settings	\N	Listings	Each Zillow listing and the property it is for.	f	406	\N	f	\N	\N	\N	f	f
leasing.today	page	leasing	\N	\N	Leasing today	New leads waiting for a first answer, renters who wrote again, and leads to follow up.	f	400	\N	f	\N	\N	\N	f	f
leasing.today.queue	part	leasing	leasing.today	\N	Leads needing someone	New, waiting and follow-up leads, and how fast they were answered.	f	401	\N	f	\N	\N	\N	f	f
leasing.units	page	leasing	\N	\N	Units	Every unit from Rent Manager: what is vacant or on notice, its type, size and asking rent, and what the team knows about it.	f	411	\N	f	\N	\N	\N	f	f
leasing.units.units	part	leasing	leasing.units	\N	Units	Each unit’s status, type and rent from Rent Manager, and its floor, elevator, step-free access and whether to offer it.	f	412	\N	f	\N	\N	\N	f	f
payroll.accept_answers	action	payroll	payroll.runs	\N	Accept the reviewer’s answers	“Not an exception” answers need someone else to accept them. Also opens the review as the reviewer sees it.	f	62	\N	f	\N	\N	edit	f	f
payroll.answer_exceptions	action	payroll	payroll.exceptions	\N	Answer time-card exceptions	Marks exceptions fixed or not an exception, and signs off the run.	f	51	none	t	payroll.accept_answers	\N	\N	f	f
payroll.close_run	action	payroll	payroll.runs	\N	Close, reopen or delete a run	Closes the run so its figures stop changing, reopens it, or removes it.	f	64	\N	f	\N	\N	edit	f	f
payroll.confirm_ctsavings	action	payroll	payroll.people	\N	Confirm MyCTSavings matches	Confirms which employee each MyCTSavings participant is.	f	55	none	t	payroll.people.ctsavings	edit	\N	f	f
payroll.decide_tubs	action	payroll	payroll.tubs	\N	Decide tubs	Pulls tub jobs from AppWork and records what is billed.	f	54	none	t	payroll.runs.tubs	edit	\N	f	f
payroll.delete_run	action	payroll	payroll.runs	\N	Delete a run	Removes a run and its figures.	f	49	part	t	payroll.close_run	\N	\N	f	f
payroll.edit_punches	action	payroll	payroll.runs	\N	Change punches in Fingercheck	Adds, changes and deletes punches on a time card, in Fingercheck.	f	66	\N	f	\N	\N	edit	f	f
payroll.exceptions	area	payroll	\N	\N	Time-card exceptions	Daily exceptions, answers to them and the run sign-off.	f	9	none	t	payroll.runs.hours	\N	\N	f	f
payroll.exceptions.payroll_employee_work_state.check_date	field	payroll	payroll.exceptions	Employee work state	Check date	\N	f	15412	none	t	payroll.runs.hours	\N	\N	f	f
payroll.exceptions.payroll_employee_work_state.employee_name	field	payroll	payroll.exceptions	Employee work state	Employee name	\N	f	15409	none	t	payroll.runs.hours	\N	\N	f	f
payroll.exceptions.payroll_employee_work_state.employee_number	field	payroll	payroll.exceptions	Employee work state	Employee number	\N	f	15408	none	t	payroll.runs.hours	\N	\N	f	f
payroll.exceptions.payroll_employee_work_state.state	field	payroll	payroll.exceptions	Employee work state	State	\N	f	15410	none	t	payroll.runs.hours	\N	\N	f	f
payroll.exceptions.payroll_employee_work_state.sui_code	field	payroll	payroll.exceptions	Employee work state	SUI code	\N	t	15411	none	t	payroll.runs.hours	\N	\N	f	f
payroll.exceptions.payroll_exception_reviews.accepted_at	field	payroll	payroll.exceptions	Exception answer	Accepted at	\N	f	15015	none	t	payroll.runs.hours	\N	\N	f	f
payroll.exceptions.payroll_exception_reviews.detail	field	payroll	payroll.exceptions	Exception answer	Detail	\N	f	15014	none	t	payroll.runs.hours	\N	\N	f	f
payroll.exceptions.payroll_exception_reviews.item_date	field	payroll	payroll.exceptions	Exception answer	Item date	\N	f	15013	none	t	payroll.runs.hours	\N	\N	f	f
payroll.exceptions.payroll_exception_reviews.note	field	payroll	payroll.exceptions	Exception answer	Note	\N	f	15009	none	t	payroll.runs.hours	\N	\N	f	f
payroll.exceptions.payroll_exception_reviews.reviewed_at	field	payroll	payroll.exceptions	Exception answer	Reviewed at	\N	f	15010	none	t	payroll.runs.hours	\N	\N	f	f
payroll.exceptions.payroll_exception_reviews.rule	field	payroll	payroll.exceptions	Exception answer	Rule	\N	f	15008	none	t	payroll.runs.hours	\N	\N	f	f
payroll.exceptions.payroll_exception_reviews.status	field	payroll	payroll.exceptions	Exception answer	Status	\N	f	15011	none	t	payroll.runs.hours	\N	\N	f	f
payroll.exceptions.payroll_exception_reviews.who	field	payroll	payroll.exceptions	Exception answer	Who	\N	f	15012	none	t	payroll.runs.hours	\N	\N	f	f
payroll.exceptions.payroll_exception_sends.is_test	field	payroll	payroll.exceptions	Exceptions email	Is test	\N	f	15110	none	t	payroll.runs.hours	\N	\N	f	f
payroll.exceptions.payroll_exception_sends.item_count	field	payroll	payroll.exceptions	Exceptions email	Item count	\N	f	15111	none	t	payroll.runs.hours	\N	\N	f	f
payroll.exceptions.payroll_exception_sends.sent_at	field	payroll	payroll.exceptions	Exceptions email	Sent at	\N	f	15108	none	t	payroll.runs.hours	\N	\N	f	f
payroll.exceptions.payroll_exception_sends.to_email	field	payroll	payroll.exceptions	Exceptions email	To email	\N	f	15109	none	t	payroll.runs.hours	\N	\N	f	f
payroll.exceptions.payroll_review_confirmations.confirmed_at	field	payroll	payroll.exceptions	Run sign-off	Confirmed at	\N	f	15308	none	t	payroll.runs.hours	\N	\N	f	f
payroll.exceptions.payroll_review_confirmations.notified	field	payroll	payroll.exceptions	Run sign-off	Notified	\N	f	15309	none	t	payroll.runs.hours	\N	\N	f	f
payroll.exceptions.payroll_review_rows.answer	field	payroll	payroll.exceptions	Sign-off answer	Answer	\N	f	15208	none	t	payroll.runs.hours	\N	\N	f	f
payroll.exceptions.payroll_review_rows.answered_at	field	payroll	payroll.exceptions	Sign-off answer	Answered at	\N	f	15211	none	t	payroll.runs.hours	\N	\N	f	f
payroll.exceptions.payroll_review_rows.note	field	payroll	payroll.exceptions	Sign-off answer	Note	\N	f	15209	none	t	payroll.runs.hours	\N	\N	f	f
payroll.exceptions.payroll_review_rows.seen	field	payroll	payroll.exceptions	Sign-off answer	Seen	\N	f	15210	none	t	payroll.runs.hours	\N	\N	f	f
payroll.fingercheck_diagnostics	action	payroll	payroll.setup	\N	Test the Fingercheck connection	Runs the connection check and shows what Fingercheck returned.	f	85	\N	f	\N	\N	view	f	f
payroll.insights	page	payroll	\N	\N	Payroll insights	What payroll costs against what is recovered, across runs.	f	67	none	f	\N	\N	\N	f	f
payroll.insights.data.cost_by_person	field	payroll	payroll.insights	Insights	Cost by person	\N	t	20708	none	t	payroll.insights.person	\N	\N	f	f
payroll.insights.data.cost_by_property	field	payroll	payroll.insights	Insights	Cost by property	\N	f	20709	none	t	payroll.insights.property	\N	\N	f	f
payroll.insights.person	part	payroll	payroll.insights	\N	Cost by person	What each person costs.	t	69	\N	f	\N	\N	\N	f	f
payroll.insights.property	part	payroll	payroll.insights	\N	Cost by property	What payroll costs each property against what is recovered.	f	68	\N	f	\N	\N	\N	f	f
payroll.manage_settings	action	payroll	payroll.setup	\N	Change payroll settings	Notifications and employee payroll settings.	f	56	none	t	payroll.people.settings	edit	\N	f	f
payroll.map_rm	action	payroll	payroll.setup	\N	Read Rent Manager to map	Reads Rent Manager’s accounts and properties.	f	83	\N	f	\N	\N	edit	f	f
payroll.mark_bill_paid	action	payroll	payroll.runs	\N	Mark a bill paid	Records that an owner bill was paid.	f	60	\N	f	\N	\N	edit	f	f
payroll.override_rm_gl	action	payroll	payroll.runs	\N	Change a bill’s GL account	Posts one bill line to another account.	f	59	\N	f	\N	\N	edit	f	f
payroll.overview	page	payroll	\N	\N	Payroll overview	Which runs are open, late or waiting, and the rates in force.	f	47	part	f	\N	\N	\N	f	f
payroll.overview.rates	part	payroll	payroll.overview	\N	Rates reference	The rates in force.	t	49	\N	f	\N	\N	\N	f	f
payroll.overview.runs	part	payroll	payroll.overview	\N	Open runs	Which runs are open, late or waiting, and on what.	f	48	\N	f	\N	\N	\N	f	f
payroll.people	page	payroll	\N	\N	Employees	Who is on payroll, their payroll settings and MyCTSavings.	f	70	none	f	\N	\N	\N	f	f
payroll.people.ctsavings	part	payroll	payroll.people	\N	MyCTSavings	Who contributes, how much, and the matches.	f	73	\N	f	\N	\N	\N	f	f
payroll.people.list	part	payroll	payroll.people	\N	Employee list	Who is on payroll, their position and department.	f	71	\N	f	\N	\N	\N	f	f
payroll.people.payroll_ctsavings_matches.confirmed_at	field	payroll	payroll.people	MyCTSavings match	Confirmed at	\N	f	16011	none	t	payroll.people.ctsavings	\N	\N	f	f
payroll.people.payroll_ctsavings_matches.employee_name	field	payroll	payroll.people	MyCTSavings match	Employee name	\N	f	16009	none	t	payroll.people.ctsavings	\N	\N	f	f
payroll.people.payroll_ctsavings_matches.employee_number	field	payroll	payroll.people	MyCTSavings match	Employee number	\N	f	16008	none	t	payroll.people.ctsavings	\N	\N	f	f
payroll.people.payroll_ctsavings_matches.participant_name	field	payroll	payroll.people	MyCTSavings match	Participant name	\N	f	16010	none	t	payroll.people.ctsavings	\N	\N	f	f
payroll.people.payroll_ctsavings_roster.contribution_pct	field	payroll	payroll.people	MyCTSavings participant	Contribution pct	\N	t	15911	none	t	payroll.people.ctsavings	\N	\N	f	f
payroll.people.payroll_ctsavings_roster.effective_date	field	payroll	payroll.people	MyCTSavings participant	Effective date	\N	f	15913	none	t	payroll.people.ctsavings	\N	\N	f	f
payroll.people.payroll_ctsavings_roster.employee_name	field	payroll	payroll.people	MyCTSavings participant	Employee name	\N	f	15909	none	t	payroll.people.ctsavings	\N	\N	f	f
payroll.people.payroll_ctsavings_roster.employee_number	field	payroll	payroll.people	MyCTSavings participant	Employee number	\N	f	15908	none	t	payroll.people.ctsavings	\N	\N	f	f
payroll.people.payroll_ctsavings_roster.flat_amount	field	payroll	payroll.people	MyCTSavings participant	Flat amount	\N	t	15912	none	t	payroll.people.ctsavings	\N	\N	f	f
payroll.people.payroll_ctsavings_roster.note	field	payroll	payroll.people	MyCTSavings participant	Note	\N	f	15914	none	t	payroll.people.ctsavings	\N	\N	f	f
payroll.people.payroll_ctsavings_roster.status	field	payroll	payroll.people	MyCTSavings participant	Status	\N	f	15910	none	t	payroll.people.ctsavings	\N	\N	f	f
payroll.people.payroll_employee_settings.bill_as_position	field	payroll	payroll.people	Employee payroll settings	Bill as position	\N	f	15811	none	t	payroll.people.settings	\N	\N	f	f
payroll.people.payroll_employee_settings.cts_reason	field	payroll	payroll.people	Employee payroll settings	MyCTSavings reason	\N	f	15817	none	t	payroll.people.settings	\N	\N	f	f
payroll.people.payroll_employee_settings.cts_required	field	payroll	payroll.people	Employee payroll settings	MyCTSavings required	\N	f	15816	none	t	payroll.people.settings	\N	\N	f	f
payroll.people.payroll_employee_settings.employee_name	field	payroll	payroll.people	Employee payroll settings	Employee name	\N	f	15809	none	t	payroll.people.settings	\N	\N	f	f
payroll.people.payroll_employee_settings.employee_number	field	payroll	payroll.people	Employee payroll settings	Employee number	\N	f	15808	none	t	payroll.people.settings	\N	\N	f	f
payroll.people.payroll_employee_settings.gas_eligible	field	payroll	payroll.people	Employee payroll settings	Gas eligible	\N	t	15812	none	t	payroll.people.settings	\N	\N	f	f
payroll.people.payroll_employee_settings.offhours_excluded	field	payroll	payroll.people	Employee payroll settings	Offhours excluded	\N	f	15813	none	t	payroll.people.settings	\N	\N	f	f
payroll.people.payroll_employee_settings.offhours_from	field	payroll	payroll.people	Employee payroll settings	Offhours from	\N	f	15815	none	t	payroll.people.settings	\N	\N	f	f
payroll.people.payroll_employee_settings.offhours_reason	field	payroll	payroll.people	Employee payroll settings	Offhours reason	\N	f	15814	none	t	payroll.people.settings	\N	\N	f	f
payroll.people.payroll_employee_settings.tax_type	field	payroll	payroll.people	Employee payroll settings	Tax type	\N	f	15810	none	t	payroll.people.settings	\N	\N	f	f
payroll.people.payroll_employees.active	field	payroll	payroll.people	Employee	Active	\N	f	15712	none	t	payroll.people.list	\N	\N	f	f
payroll.people.payroll_employees.display_name	field	payroll	payroll.people	Employee	Display name	\N	f	15709	none	t	payroll.people.list	\N	\N	f	f
payroll.people.payroll_employees.hourly_rate	field	payroll	payroll.people	Employee	Hourly rate	\N	t	15710	none	t	payroll.people.list	\N	\N	f	f
payroll.people.payroll_employees.kind	field	payroll	payroll.people	Employee	Kind	\N	f	15711	none	t	payroll.people.list	\N	\N	f	f
payroll.people.payroll_employees.name	field	payroll	payroll.people	Employee	Name	\N	f	15708	none	t	payroll.people.list	\N	\N	f	f
payroll.people.settings	part	payroll	payroll.people	\N	Payroll settings	Tax type, gas, off-hours and how each person is billed.	f	72	\N	f	\N	\N	\N	f	f
payroll.post_rm	action	payroll	payroll.runs	\N	Post to Rent Manager	Posts the bills and invoices.	f	58	\N	f	\N	\N	edit	f	f
payroll.pull_fingercheck	action	payroll	payroll.runs	\N	Pull from Fingercheck	Reads time cards and payroll from Fingercheck now.	f	56	\N	f	\N	\N	edit	f	f
payroll.runs	page	payroll	\N	\N	Pay runs	Each run: time cards, pay, owner bills, tubs, approval and posting.	f	50	part	f	\N	\N	\N	f	f
payroll.runs.approvals	part	payroll	payroll.runs	\N	Approvals, posting and close	Getting the run approved, posted, ledgered and closed.	f	55	\N	f	\N	\N	\N	f	f
payroll.runs.billing	part	payroll	payroll.runs	\N	Billing and back-charges	What owners are billed: bills, invoices, back-charges, totals and tie-outs.	f	53	\N	f	\N	\N	\N	f	f
payroll.runs.change_log.changed_at	field	payroll	payroll.runs	Change log entry	Changed at	\N	f	14913	part	t	admin.changelog.payroll	\N	\N	f	f
payroll.runs.change_log.field_name	field	payroll	payroll.runs	Change log entry	Field name	\N	f	14910	part	t	admin.changelog.payroll	\N	\N	f	f
payroll.runs.change_log.new_value	field	payroll	payroll.runs	Change log entry	New value	\N	f	14912	part	t	admin.changelog.payroll	\N	\N	f	f
payroll.runs.change_log.old_value	field	payroll	payroll.runs	Change log entry	Old value	\N	f	14911	part	t	admin.changelog.payroll	\N	\N	f	f
payroll.runs.change_log.operation	field	payroll	payroll.runs	Change log entry	Operation	\N	f	14909	part	t	admin.changelog.payroll	\N	\N	f	f
payroll.runs.change_log.table_name	field	payroll	payroll.runs	Change log entry	Table name	\N	f	14908	part	t	admin.changelog.payroll	\N	\N	f	f
payroll.runs.data.bills	field	payroll	payroll.runs	Pay run	Owner bills and back-charges	\N	f	20616	part	t	payroll.runs.billing	\N	\N	f	f
payroll.runs.data.commissions	field	payroll	payroll.runs	Pay run	Commission amounts	\N	t	20614	part	t	payroll.runs.pay	\N	\N	f	f
payroll.runs.data.contractor_pay	field	payroll	payroll.runs	Pay run	Contractor pay	\N	t	20613	part	t	payroll.runs.pay	\N	\N	f	f
payroll.runs.data.deductions	field	payroll	payroll.runs	Pay run	401(k) and other deductions	\N	t	20615	part	t	payroll.runs.pay	\N	\N	f	f
payroll.runs.data.employer_tax	field	payroll	payroll.runs	Pay run	Employer taxes	\N	t	20612	part	t	payroll.runs.pay	\N	\N	f	f
payroll.runs.data.gas_pay	field	payroll	payroll.runs	Pay run	Gas pay amounts	\N	t	20611	part	t	payroll.runs.pay	\N	\N	f	f
payroll.runs.data.gross_pay	field	payroll	payroll.runs	Pay run	Employee gross pay	\N	t	20608	part	t	payroll.runs.pay	\N	\N	f	f
payroll.runs.data.hours	field	payroll	payroll.runs	Pay run	Hours and punches	\N	f	20617	part	t	payroll.runs.hours	\N	\N	f	f
payroll.runs.data.net_pay	field	payroll	payroll.runs	Pay run	Employee net pay	\N	t	20609	part	t	payroll.runs.pay	\N	\N	f	f
payroll.runs.data.pay_rates	field	payroll	payroll.runs	Pay run	Pay rates used in the run	\N	t	20610	part	t	payroll.runs.pay	\N	\N	f	f
payroll.runs.data.totals	field	payroll	payroll.runs	Pay run	Run totals	\N	f	20618	part	t	payroll.runs.billing	\N	\N	f	f
payroll.runs.hours	part	payroll	payroll.runs	\N	Hours and time cards	Time cards, hours, Fingercheck pulls and the office’s time-card review.	f	51	\N	f	\N	\N	\N	f	f
payroll.runs.pay	part	payroll	payroll.runs	\N	Pay and rates	What each person is paid and at what rate; the Preview register and the MyCTSavings export.	t	52	\N	f	\N	\N	\N	f	f
payroll.runs.payroll_approvals.answer	field	payroll	payroll.runs	Approval request	Answer	\N	f	14413	part	t	payroll.runs.approvals	\N	\N	f	f
payroll.runs.payroll_approvals.answered_at	field	payroll	payroll.runs	Approval request	Answered at	\N	f	14412	part	t	payroll.runs.approvals	\N	\N	f	f
payroll.runs.payroll_approvals.for_email	field	payroll	payroll.runs	Approval request	For email	\N	f	14408	part	t	payroll.runs.approvals	\N	\N	f	f
payroll.runs.payroll_approvals.for_name	field	payroll	payroll.runs	Approval request	For name	\N	f	14409	part	t	payroll.runs.approvals	\N	\N	f	f
payroll.runs.payroll_approvals.note	field	payroll	payroll.runs	Approval request	Note	\N	f	14414	part	t	payroll.runs.approvals	\N	\N	f	f
payroll.runs.payroll_approvals.opened_at	field	payroll	payroll.runs	Approval request	Opened at	\N	f	14411	part	t	payroll.runs.approvals	\N	\N	f	f
payroll.runs.payroll_approvals.revoked_at	field	payroll	payroll.runs	Approval request	Revoked at	\N	f	14415	part	t	payroll.runs.approvals	\N	\N	f	f
payroll.runs.payroll_approvals.sent_at	field	payroll	payroll.runs	Approval request	Sent at	\N	f	14410	part	t	payroll.runs.approvals	\N	\N	f	f
payroll.runs.payroll_ctsavings_uploads.file_name	field	payroll	payroll.runs	MyCTSavings upload	File name	\N	f	14809	part	t	payroll.runs.pay	\N	\N	f	f
payroll.runs.payroll_ctsavings_uploads.row_count	field	payroll	payroll.runs	MyCTSavings upload	Row count	\N	f	14810	part	t	payroll.runs.pay	\N	\N	f	f
payroll.runs.payroll_ctsavings_uploads.uploaded_at	field	payroll	payroll.runs	MyCTSavings upload	Uploaded at	\N	f	14808	part	t	payroll.runs.pay	\N	\N	f	f
payroll.runs.payroll_fc_snapshots.check_date	field	payroll	payroll.runs	Fingercheck pull	Check date	\N	f	14212	part	t	payroll.runs.hours	\N	\N	f	f
payroll.runs.payroll_fc_snapshots.counts	field	payroll	payroll.runs	Fingercheck pull	Counts	\N	f	14214	part	t	payroll.runs.hours	\N	\N	f	f
payroll.runs.payroll_fc_snapshots.errors	field	payroll	payroll.runs	Fingercheck pull	Errors	\N	f	14215	part	t	payroll.runs.hours	\N	\N	f	f
payroll.runs.payroll_fc_snapshots.mode	field	payroll	payroll.runs	Fingercheck pull	Mode	\N	f	14213	part	t	payroll.runs.hours	\N	\N	f	f
payroll.runs.payroll_fc_snapshots.period_end	field	payroll	payroll.runs	Fingercheck pull	Period end	\N	f	14211	part	t	payroll.runs.hours	\N	\N	f	f
payroll.runs.payroll_fc_snapshots.period_start	field	payroll	payroll.runs	Fingercheck pull	Period start	\N	f	14210	part	t	payroll.runs.hours	\N	\N	f	f
payroll.runs.payroll_fc_snapshots.pulled_at	field	payroll	payroll.runs	Fingercheck pull	Pulled at	\N	f	14208	part	t	payroll.runs.hours	\N	\N	f	f
payroll.runs.payroll_fc_snapshots.trigger	field	payroll	payroll.runs	Fingercheck pull	Trigger	\N	f	14209	part	t	payroll.runs.hours	\N	\N	f	f
payroll.runs.payroll_gl.check_date	field	payroll	payroll.runs	General ledger check	Check date	\N	f	14308	part	t	payroll.runs.approvals	\N	\N	f	f
payroll.runs.payroll_gl.checked_at	field	payroll	payroll.runs	General ledger check	Checked at	\N	f	14309	part	t	payroll.runs.approvals	\N	\N	f	f
payroll.runs.payroll_gl.fc_error	field	payroll	payroll.runs	General ledger check	Fingercheck error	\N	f	14312	part	t	payroll.runs.approvals	\N	\N	f	f
payroll.runs.payroll_gl.fc_file_name	field	payroll	payroll.runs	General ledger check	Fingercheck file	\N	f	14311	part	t	payroll.runs.approvals	\N	\N	f	f
payroll.runs.payroll_gl.result	field	payroll	payroll.runs	General ledger check	Result	\N	f	14310	part	t	payroll.runs.approvals	\N	\N	f	f
payroll.runs.payroll_periods.ends_on	field	payroll	payroll.runs	Pay period	Ends on	\N	f	13910	part	t	payroll.runs.approvals	\N	\N	f	f
payroll.runs.payroll_periods.note	field	payroll	payroll.runs	Pay period	Note	\N	f	13912	\N	t	\N	\N	\N	f	f
payroll.runs.payroll_periods.process_on	field	payroll	payroll.runs	Pay period	Process on	\N	f	13911	part	t	payroll.runs.approvals	\N	\N	f	f
payroll.runs.payroll_periods.run_type	field	payroll	payroll.runs	Pay period	Run type	\N	f	13908	part	t	payroll.runs.approvals	\N	\N	f	f
payroll.runs.payroll_periods.starts_on	field	payroll	payroll.runs	Pay period	Starts on	\N	f	13909	part	t	payroll.runs.approvals	\N	\N	f	f
payroll.runs.payroll_rm_gl_overrides.cleared_at	field	payroll	payroll.runs	GL account override	Cleared at	\N	f	14714	part	t	payroll.runs.approvals	\N	\N	f	f
payroll.runs.payroll_rm_gl_overrides.line_label	field	payroll	payroll.runs	GL account override	Line label	\N	f	14708	part	t	payroll.runs.approvals	\N	\N	f	f
payroll.runs.payroll_rm_gl_overrides.location_id	field	payroll	payroll.runs	GL account override	Location id	\N	f	14709	part	t	payroll.runs.approvals	\N	\N	f	f
payroll.runs.payroll_rm_gl_overrides.new_gl_label	field	payroll	payroll.runs	GL account override	New gl label	\N	f	14712	part	t	payroll.runs.approvals	\N	\N	f	f
payroll.runs.payroll_rm_gl_overrides.new_gl_ref	field	payroll	payroll.runs	GL account override	New gl ref	\N	f	14711	part	t	payroll.runs.approvals	\N	\N	f	f
payroll.runs.payroll_rm_gl_overrides.old_gl_ref	field	payroll	payroll.runs	GL account override	Old gl ref	\N	f	14710	part	t	payroll.runs.approvals	\N	\N	f	f
payroll.runs.payroll_rm_gl_overrides.set_at	field	payroll	payroll.runs	GL account override	Set at	\N	f	14713	part	t	payroll.runs.approvals	\N	\N	f	f
payroll.runs.payroll_rm_jobs.done	field	payroll	payroll.runs	Posting job	Done	\N	f	14609	part	t	payroll.runs.approvals	\N	\N	f	f
payroll.runs.payroll_rm_jobs.finished_at	field	payroll	payroll.runs	Posting job	Finished at	\N	f	14613	part	t	payroll.runs.approvals	\N	\N	f	f
payroll.runs.payroll_rm_jobs.message	field	payroll	payroll.runs	Posting job	Message	\N	f	14611	part	t	payroll.runs.approvals	\N	\N	f	f
payroll.runs.payroll_rm_jobs.started_at	field	payroll	payroll.runs	Posting job	Started at	\N	f	14612	part	t	payroll.runs.approvals	\N	\N	f	f
payroll.runs.payroll_rm_jobs.status	field	payroll	payroll.runs	Posting job	Status	\N	f	14610	part	t	payroll.runs.approvals	\N	\N	f	f
payroll.runs.payroll_rm_jobs.total	field	payroll	payroll.runs	Posting job	Total	\N	f	14608	part	t	payroll.runs.approvals	\N	\N	f	f
payroll.runs.payroll_rm_postings.amount	field	payroll	payroll.runs	Rent Manager posting	Amount	\N	f	14511	part	t	payroll.runs.billing	\N	\N	f	f
payroll.runs.payroll_rm_postings.doc_kind	field	payroll	payroll.runs	Rent Manager posting	Doc kind	\N	f	14508	part	t	payroll.runs.billing	\N	\N	f	f
payroll.runs.payroll_rm_postings.error	field	payroll	payroll.runs	Rent Manager posting	Error	\N	f	14515	part	t	payroll.runs.billing	\N	\N	f	f
payroll.runs.payroll_rm_postings.finished_at	field	payroll	payroll.runs	Rent Manager posting	Finished at	\N	f	14516	part	t	payroll.runs.billing	\N	\N	f	f
payroll.runs.payroll_rm_postings.label	field	payroll	payroll.runs	Rent Manager posting	Label	\N	f	14510	part	t	payroll.runs.billing	\N	\N	f	f
payroll.runs.payroll_rm_postings.location_name	field	payroll	payroll.runs	Rent Manager posting	Location name	\N	f	14509	part	t	payroll.runs.billing	\N	\N	f	f
payroll.runs.payroll_rm_postings.rm_id	field	payroll	payroll.runs	Rent Manager posting	Rent Manager ID	\N	f	14513	part	t	payroll.runs.billing	\N	\N	f	f
payroll.runs.payroll_rm_postings.status	field	payroll	payroll.runs	Rent Manager posting	Status	\N	f	14512	part	t	payroll.runs.billing	\N	\N	f	f
payroll.runs.payroll_rm_postings.tie_ok	field	payroll	payroll.runs	Rent Manager posting	Ties out	\N	f	14514	part	t	payroll.runs.billing	\N	\N	f	f
payroll.runs.payroll_run_adjustments.key	field	payroll	payroll.runs	Run adjustment	Key	\N	f	14109	part	t	payroll.runs.pay	\N	\N	f	f
payroll.runs.payroll_run_adjustments.kind	field	payroll	payroll.runs	Run adjustment	Kind	\N	f	14108	part	t	payroll.runs.pay	\N	\N	f	f
payroll.runs.payroll_run_adjustments.value	field	payroll	payroll.runs	Run adjustment	Value	\N	f	14110	part	t	payroll.runs.pay	\N	\N	f	f
payroll.runs.payroll_run_inputs.control	field	payroll	payroll.runs	Run input file	Control	\N	f	14013	part	t	payroll.runs.pay	\N	\N	f	f
payroll.runs.payroll_run_inputs.excluded	field	payroll	payroll.runs	Run input file	Excluded	\N	f	14012	part	t	payroll.runs.pay	\N	\N	f	f
payroll.runs.payroll_run_inputs.file_name	field	payroll	payroll.runs	Run input file	File name	\N	f	14011	part	t	payroll.runs.pay	\N	\N	f	f
payroll.runs.payroll_run_inputs.imported_at	field	payroll	payroll.runs	Run input file	Imported at	\N	f	14010	part	t	payroll.runs.pay	\N	\N	f	f
payroll.runs.payroll_run_inputs.row_count	field	payroll	payroll.runs	Run input file	Row count	\N	f	14009	part	t	payroll.runs.pay	\N	\N	f	f
payroll.runs.payroll_run_inputs.source	field	payroll	payroll.runs	Run input file	Source	\N	f	14008	part	t	payroll.runs.pay	\N	\N	f	f
payroll.runs.payroll_runs.closed_at	field	payroll	payroll.runs	Pay run	Closed at	\N	f	13811	part	t	payroll.runs.approvals	\N	\N	f	f
payroll.runs.payroll_runs.input_source	field	payroll	payroll.runs	Pay run	Input source	\N	f	13812	part	t	payroll.runs.approvals	\N	\N	f	f
payroll.runs.payroll_runs.note	field	payroll	payroll.runs	Pay run	Note	\N	f	13810	part	t	payroll.runs.approvals	\N	\N	f	f
payroll.runs.payroll_runs.run_type	field	payroll	payroll.runs	Pay run	Run type	\N	f	13808	part	t	payroll.runs.approvals	\N	\N	f	f
payroll.runs.payroll_runs.status	field	payroll	payroll.runs	Pay run	Status	\N	f	13809	part	t	payroll.runs.approvals	\N	\N	f	f
payroll.runs.tubs	part	payroll	payroll.runs	\N	Tubs	Tub jobs from AppWork and what is billed for them.	f	54	none	f	\N	\N	\N	f	f
payroll.send_for_approval	action	payroll	payroll.runs	\N	Send for approval	Emails Someone4 the approval link or the commission summary.	f	57	\N	f	\N	\N	edit	f	f
payroll.send_for_review	action	payroll	payroll.runs	\N	Send exceptions for review	Emails the time-card exceptions to the reviewer.	f	61	\N	f	\N	\N	view	f	f
payroll.set_gl_code	action	payroll	payroll.setup	\N	Set the Fingercheck ledger code	Changes the ledger code Fingercheck uses.	f	84	\N	f	\N	\N	edit	f	f
payroll.setup	page	payroll	\N	\N	Payroll setup	Every Payroll setting, one section at a time.	f	74	none	f	\N	\N	\N	f	f
payroll.setup.accounts	part	payroll	payroll.setup	\N	Accounts and invoices	GL accounts, bill groups and invoice targets.	f	78	\N	f	\N	\N	\N	f	f
payroll.setup.appwork_rm_units.aw_property_name	field	payroll	payroll.setup	AppWork unit match	Aw property name	\N	f	17908	none	t	payroll.setup.properties	\N	\N	f	f
payroll.setup.appwork_rm_units.aw_unit_number	field	payroll	payroll.setup	AppWork unit match	Aw unit number	\N	f	17909	none	t	payroll.setup.properties	\N	\N	f	f
payroll.setup.appwork_rm_units.confirmed_at	field	payroll	payroll.setup	AppWork unit match	Confirmed at	\N	f	17911	none	t	payroll.setup.properties	\N	\N	f	f
payroll.setup.appwork_rm_units.unit_code	field	payroll	payroll.setup	AppWork unit match	Unit code	\N	f	17910	none	t	payroll.setup.properties	\N	\N	f	f
payroll.setup.calendar	part	payroll	payroll.setup	\N	Pay calendar	Run types and pay periods.	f	79	\N	f	\N	\N	\N	f	f
payroll.setup.departments	part	payroll	payroll.setup	\N	Departments and locations	Departments, workers’ comp class and payroll locations.	f	76	\N	f	\N	\N	\N	f	f
payroll.setup.emails	part	payroll	payroll.setup	\N	Emails and notices	Who gets the reviewer, approval and notice emails.	f	81	\N	f	\N	\N	\N	f	f
payroll.setup.payroll_bill_groups.account_name	field	payroll	payroll.setup	Bill group	Account name	\N	f	16812	none	t	payroll.setup.accounts	\N	\N	f	f
payroll.setup.payroll_bill_groups.active	field	payroll	payroll.setup	Bill group	Active	\N	f	16815	none	t	payroll.setup.accounts	\N	\N	f	f
payroll.setup.payroll_bill_groups.has_unit	field	payroll	payroll.setup	Bill group	Has unit	\N	f	16813	none	t	payroll.setup.accounts	\N	\N	f	f
payroll.setup.payroll_bill_groups.key	field	payroll	payroll.setup	Bill group	Key	\N	f	16808	none	t	payroll.setup.accounts	\N	\N	f	f
payroll.setup.payroll_bill_groups.kind	field	payroll	payroll.setup	Bill group	Kind	\N	f	16814	none	t	payroll.setup.accounts	\N	\N	f	f
payroll.setup.payroll_bill_groups.label	field	payroll	payroll.setup	Bill group	Label	\N	f	16810	none	t	payroll.setup.accounts	\N	\N	f	f
payroll.setup.payroll_bill_groups.location_key	field	payroll	payroll.setup	Bill group	Location key	\N	f	16811	none	t	payroll.setup.accounts	\N	\N	f	f
payroll.setup.payroll_bill_groups.run_type	field	payroll	payroll.setup	Bill group	Run type	\N	f	16809	none	t	payroll.setup.accounts	\N	\N	f	f
payroll.setup.payroll_commission_types.bills	field	payroll	payroll.setup	Commission type	Bills	\N	f	16916	none	t	payroll.setup.rates	\N	\N	f	f
payroll.setup.payroll_commission_types.charge_mode	field	payroll	payroll.setup	Commission type	Charge mode	\N	f	16910	none	t	payroll.setup.rates	\N	\N	f	f
payroll.setup.payroll_commission_types.code	field	payroll	payroll.setup	Commission type	Code	\N	f	16908	none	t	payroll.setup.rates	\N	\N	f	f
payroll.setup.payroll_commission_types.fixed_amount	field	payroll	payroll.setup	Commission type	Fixed amount	\N	f	16911	none	t	payroll.setup.rates	\N	\N	f	f
payroll.setup.payroll_commission_types.label	field	payroll	payroll.setup	Commission type	Label	\N	f	16909	none	t	payroll.setup.rates	\N	\N	f	f
payroll.setup.payroll_commission_types.needs_rent	field	payroll	payroll.setup	Commission type	Needs rent	\N	f	16914	none	t	payroll.setup.rates	\N	\N	f	f
payroll.setup.payroll_commission_types.percent_floor	field	payroll	payroll.setup	Commission type	Percent floor	\N	f	16913	none	t	payroll.setup.rates	\N	\N	f	f
payroll.setup.payroll_commission_types.percent_of_rent	field	payroll	payroll.setup	Commission type	Percent of rent	\N	f	16912	none	t	payroll.setup.rates	\N	\N	f	f
payroll.setup.payroll_commission_types.verify_paid_over	field	payroll	payroll.setup	Commission type	Verify paid over	\N	f	16915	none	t	payroll.setup.rates	\N	\N	f	f
payroll.setup.payroll_departments.active	field	payroll	payroll.setup	Department	Active	\N	f	16113	none	t	payroll.setup.departments	\N	\N	f	f
payroll.setup.payroll_departments.bill_group	field	payroll	payroll.setup	Department	Bill group	\N	f	16111	none	t	payroll.setup.departments	\N	\N	f	f
payroll.setup.payroll_departments.code	field	payroll	payroll.setup	Department	Code	\N	f	16108	none	t	payroll.setup.departments	\N	\N	f	f
payroll.setup.payroll_departments.description	field	payroll	payroll.setup	Department	Description	\N	f	16109	none	t	payroll.setup.departments	\N	\N	f	f
payroll.setup.payroll_departments.is_sbm_trade	field	payroll	payroll.setup	Department	SBM trade	\N	f	16112	none	t	payroll.setup.departments	\N	\N	f	f
payroll.setup.payroll_departments.sort_order	field	payroll	payroll.setup	Department	Sort order	\N	f	16114	none	t	payroll.setup.departments	\N	\N	f	f
payroll.setup.payroll_departments.wc_type	field	payroll	payroll.setup	Department	Workers' comp class	\N	f	16110	none	t	payroll.setup.departments	\N	\N	f	f
payroll.setup.payroll_gl_accounts.active	field	payroll	payroll.setup	Payroll GL account	Active	\N	f	17112	none	t	payroll.setup.accounts	\N	\N	f	f
payroll.setup.payroll_gl_accounts.code	field	payroll	payroll.setup	Payroll GL account	Code	\N	f	17108	none	t	payroll.setup.accounts	\N	\N	f	f
payroll.setup.payroll_gl_accounts.label	field	payroll	payroll.setup	Payroll GL account	Label	\N	f	17109	none	t	payroll.setup.accounts	\N	\N	f	f
payroll.setup.payroll_gl_accounts.role	field	payroll	payroll.setup	Payroll GL account	Role	\N	f	17111	none	t	payroll.setup.accounts	\N	\N	f	f
payroll.setup.payroll_gl_accounts.used_for	field	payroll	payroll.setup	Payroll GL account	Used for	\N	f	17110	none	t	payroll.setup.accounts	\N	\N	f	f
payroll.setup.payroll_invoice_targets.account_number	field	payroll	payroll.setup	Invoice target	Account number	\N	f	17009	none	t	payroll.setup.accounts	\N	\N	f	f
payroll.setup.payroll_invoice_targets.active	field	payroll	payroll.setup	Invoice target	Active	\N	f	17014	none	t	payroll.setup.accounts	\N	\N	f	f
payroll.setup.payroll_invoice_targets.catch_all	field	payroll	payroll.setup	Invoice target	Catch all	\N	f	17015	none	t	payroll.setup.accounts	\N	\N	f	f
payroll.setup.payroll_invoice_targets.charge_prefix	field	payroll	payroll.setup	Invoice target	Charge prefix	\N	f	17010	none	t	payroll.setup.accounts	\N	\N	f	f
payroll.setup.payroll_invoice_targets.label	field	payroll	payroll.setup	Invoice target	Label	\N	f	17011	none	t	payroll.setup.accounts	\N	\N	f	f
payroll.setup.payroll_invoice_targets.note	field	payroll	payroll.setup	Invoice target	Note	\N	f	17016	none	t	payroll.setup.accounts	\N	\N	f	f
payroll.setup.payroll_invoice_targets.run_type	field	payroll	payroll.setup	Invoice target	Run type	\N	f	17008	none	t	payroll.setup.accounts	\N	\N	f	f
payroll.setup.payroll_invoice_targets.short_names	field	payroll	payroll.setup	Invoice target	Short names	\N	f	17012	none	t	payroll.setup.accounts	\N	\N	f	f
payroll.setup.payroll_invoice_targets.source_group	field	payroll	payroll.setup	Invoice target	Source group	\N	f	17013	none	t	payroll.setup.accounts	\N	\N	f	f
payroll.setup.payroll_listing_locations.active	field	payroll	payroll.setup	Listing location	Active	\N	f	17211	none	t	payroll.setup.properties	\N	\N	f	f
payroll.setup.payroll_listing_locations.commission_location	field	payroll	payroll.setup	Listing location	Commission location	\N	f	17210	none	t	payroll.setup.properties	\N	\N	f	f
payroll.setup.payroll_listing_locations.listing_label	field	payroll	payroll.setup	Listing location	Listing label	\N	f	17208	none	t	payroll.setup.properties	\N	\N	f	f
payroll.setup.payroll_listing_locations.payroll_location	field	payroll	payroll.setup	Listing location	Payroll location	\N	f	17209	none	t	payroll.setup.properties	\N	\N	f	f
payroll.setup.payroll_locations.active	field	payroll	payroll.setup	Payroll location	Active	\N	f	16212	none	t	payroll.setup.departments	\N	\N	f	f
payroll.setup.payroll_locations.key	field	payroll	payroll.setup	Payroll location	Key	\N	f	16208	none	t	payroll.setup.departments	\N	\N	f	f
payroll.setup.payroll_locations.label	field	payroll	payroll.setup	Payroll location	Label	\N	f	16209	none	t	payroll.setup.departments	\N	\N	f	f
payroll.setup.payroll_locations.note	field	payroll	payroll.setup	Payroll location	Note	\N	f	16211	none	t	payroll.setup.departments	\N	\N	f	f
payroll.setup.payroll_locations.rm_account	field	payroll	payroll.setup	Payroll location	Rent Manager account	\N	f	16210	none	t	payroll.setup.departments	\N	\N	f	f
payroll.setup.payroll_manager_assignments.active	field	payroll	payroll.setup	Manager assignment	Active	\N	f	17312	none	t	payroll.setup.properties	\N	\N	f	f
payroll.setup.payroll_manager_assignments.manager_name	field	payroll	payroll.setup	Manager assignment	Manager name	\N	f	17309	none	t	payroll.setup.properties	\N	\N	f	f
payroll.setup.payroll_manager_assignments.note	field	payroll	payroll.setup	Manager assignment	Note	\N	f	17311	none	t	payroll.setup.properties	\N	\N	f	f
payroll.setup.payroll_manager_assignments.short_name	field	payroll	payroll.setup	Manager assignment	Short name	\N	f	17308	none	t	payroll.setup.properties	\N	\N	f	f
payroll.setup.payroll_manager_assignments.units	field	payroll	payroll.setup	Manager assignment	Units	\N	f	17310	none	t	payroll.setup.properties	\N	\N	f	f
payroll.setup.payroll_options.key	field	payroll	payroll.setup	Payroll option	Key	\N	f	17408	none	t	payroll.setup.emails	\N	\N	f	f
payroll.setup.payroll_options.label	field	payroll	payroll.setup	Payroll option	Label	\N	f	17410	none	t	payroll.setup.emails	\N	\N	f	f
payroll.setup.payroll_options.value	field	payroll	payroll.setup	Payroll option	Value	\N	f	17409	none	t	payroll.setup.emails	\N	\N	f	f
payroll.setup.payroll_properties.active	field	payroll	payroll.setup	Payroll property	Active	\N	f	16315	none	t	payroll.setup.properties	\N	\N	f	f
payroll.setup.payroll_properties.add_maintenance_dept	field	payroll	payroll.setup	Payroll property	Add maintenance dept	\N	f	16313	none	t	payroll.setup.properties	\N	\N	f	f
payroll.setup.payroll_properties.janitor_dept	field	payroll	payroll.setup	Payroll property	Janitor dept	\N	f	16311	none	t	payroll.setup.properties	\N	\N	f	f
payroll.setup.payroll_properties.listing_location	field	payroll	payroll.setup	Payroll property	Listing location	\N	f	16316	none	t	payroll.setup.properties	\N	\N	f	f
payroll.setup.payroll_properties.maintenance_dept	field	payroll	payroll.setup	Payroll property	Maintenance dept	\N	f	16310	none	t	payroll.setup.properties	\N	\N	f	f
payroll.setup.payroll_properties.note	field	payroll	payroll.setup	Payroll property	Note	\N	f	16314	none	t	payroll.setup.properties	\N	\N	f	f
payroll.setup.payroll_properties.portfolio	field	payroll	payroll.setup	Payroll property	Portfolio	\N	f	16317	none	t	payroll.setup.properties	\N	\N	f	f
payroll.setup.payroll_properties.rm_property	field	payroll	payroll.setup	Payroll property	Rent Manager property	\N	f	16318	none	t	payroll.setup.properties	\N	\N	f	f
payroll.setup.payroll_properties.security_dept	field	payroll	payroll.setup	Payroll property	Security dept	\N	f	16312	none	t	payroll.setup.properties	\N	\N	f	f
payroll.setup.payroll_properties.short_name	field	payroll	payroll.setup	Payroll property	Short name	\N	f	16308	none	t	payroll.setup.properties	\N	\N	f	f
payroll.setup.payroll_properties.units	field	payroll	payroll.setup	Payroll property	Units	\N	f	16309	none	t	payroll.setup.properties	\N	\N	f	f
payroll.setup.payroll_rate_kinds.active	field	payroll	payroll.setup	Rate type	Active	\N	f	16612	none	t	payroll.setup.rates	\N	\N	f	f
payroll.setup.payroll_rate_kinds.blurb	field	payroll	payroll.setup	Rate type	Blurb	\N	f	16610	none	t	payroll.setup.rates	\N	\N	f	f
payroll.setup.payroll_rate_kinds.key	field	payroll	payroll.setup	Rate type	Key	\N	f	16608	none	t	payroll.setup.rates	\N	\N	f	f
payroll.setup.payroll_rate_kinds.label	field	payroll	payroll.setup	Rate type	Label	\N	f	16609	none	t	payroll.setup.rates	\N	\N	f	f
payroll.setup.payroll_rate_kinds.unit	field	payroll	payroll.setup	Rate type	Unit	\N	f	16611	none	t	payroll.setup.rates	\N	\N	f	f
payroll.setup.payroll_rates.effective_from	field	payroll	payroll.setup	Rate	Effective from	\N	f	16510	none	t	payroll.setup.rates	\N	\N	f	f
payroll.setup.payroll_rates.kind_key	field	payroll	payroll.setup	Rate	Kind key	\N	f	16508	none	t	payroll.setup.rates	\N	\N	f	f
payroll.setup.payroll_rates.note	field	payroll	payroll.setup	Rate	Note	\N	f	16511	none	t	payroll.setup.rates	\N	\N	f	f
payroll.setup.payroll_rates.value	field	payroll	payroll.setup	Rate	Value	\N	t	16509	none	t	payroll.setup.rates	\N	\N	f	f
payroll.setup.payroll_rm_location_checks.confirmed_at	field	payroll	payroll.setup	Location check	Confirmed at	\N	f	17809	none	t	payroll.setup.rm	\N	\N	f	f
payroll.setup.payroll_rm_location_checks.location_name	field	payroll	payroll.setup	Location check	Location name	\N	f	17808	none	t	payroll.setup.rm	\N	\N	f	f
payroll.setup.payroll_rm_location_checks.note	field	payroll	payroll.setup	Location check	Note	\N	f	17810	none	t	payroll.setup.rm	\N	\N	f	f
payroll.setup.payroll_rm_mappings.confirmed_at	field	payroll	payroll.setup	Rent Manager mapping	Confirmed at	\N	f	17712	none	t	payroll.setup.rm	\N	\N	f	f
payroll.setup.payroll_rm_mappings.kind	field	payroll	payroll.setup	Rent Manager mapping	Kind	\N	f	17709	none	t	payroll.setup.rm	\N	\N	f	f
payroll.setup.payroll_rm_mappings.location_name	field	payroll	payroll.setup	Rent Manager mapping	Location name	\N	f	17708	none	t	payroll.setup.rm	\N	\N	f	f
payroll.setup.payroll_rm_mappings.portal_key	field	payroll	payroll.setup	Rent Manager mapping	Portal key	\N	f	17710	none	t	payroll.setup.rm	\N	\N	f	f
payroll.setup.payroll_rm_mappings.rm_label	field	payroll	payroll.setup	Rent Manager mapping	Rm label	\N	f	17711	none	t	payroll.setup.rm	\N	\N	f	f
payroll.setup.payroll_run_types.active	field	payroll	payroll.setup	Run type	Active	\N	f	17614	none	t	payroll.setup.calendar	\N	\N	f	f
payroll.setup.payroll_run_types.cadence	field	payroll	payroll.setup	Run type	Cadence	\N	f	17610	none	t	payroll.setup.calendar	\N	\N	f	f
payroll.setup.payroll_run_types.key	field	payroll	payroll.setup	Run type	Key	\N	f	17608	none	t	payroll.setup.calendar	\N	\N	f	f
payroll.setup.payroll_run_types.label	field	payroll	payroll.setup	Run type	Label	\N	f	17609	none	t	payroll.setup.calendar	\N	\N	f	f
payroll.setup.payroll_run_types.month_start_day	field	payroll	payroll.setup	Run type	Month start day	\N	f	17612	none	t	payroll.setup.calendar	\N	\N	f	f
payroll.setup.payroll_run_types.period_anchor_end	field	payroll	payroll.setup	Run type	Period anchor end	\N	f	17611	none	t	payroll.setup.calendar	\N	\N	f	f
payroll.setup.payroll_run_types.process_lag_days	field	payroll	payroll.setup	Run type	Process lag days	\N	f	17613	none	t	payroll.setup.calendar	\N	\N	f	f
payroll.setup.payroll_settings.key	field	payroll	payroll.setup	Payroll setting	Key	\N	f	17508	none	t	payroll.setup.emails	\N	\N	f	f
payroll.setup.payroll_settings.value	field	payroll	payroll.setup	Payroll setting	Value	\N	f	17509	none	t	payroll.setup.emails	\N	\N	f	f
payroll.setup.payroll_units.active	field	payroll	payroll.setup	Unit	Active	\N	f	16420	none	t	payroll.setup.properties	\N	\N	f	f
payroll.setup.payroll_units.building	field	payroll	payroll.setup	Unit	Building	\N	f	16417	none	t	payroll.setup.properties	\N	\N	f	f
payroll.setup.payroll_units.city	field	payroll	payroll.setup	Unit	City	\N	f	16412	none	t	payroll.setup.properties	\N	\N	f	f
payroll.setup.payroll_units.code	field	payroll	payroll.setup	Unit	Code	\N	f	16408	none	t	payroll.setup.properties	\N	\N	f	f
payroll.setup.payroll_units.is_property	field	payroll	payroll.setup	Unit	Is property	\N	f	16421	none	t	payroll.setup.properties	\N	\N	f	f
payroll.setup.payroll_units.listing_location	field	payroll	payroll.setup	Unit	Listing location	\N	f	16415	none	t	payroll.setup.properties	\N	\N	f	f
payroll.setup.payroll_units.note	field	payroll	payroll.setup	Unit	Note	\N	f	16419	none	t	payroll.setup.properties	\N	\N	f	f
payroll.setup.payroll_units.portfolio	field	payroll	payroll.setup	Unit	Portfolio	\N	f	16416	none	t	payroll.setup.properties	\N	\N	f	f
payroll.setup.payroll_units.rm_property	field	payroll	payroll.setup	Unit	Rent Manager property	\N	f	16418	none	t	payroll.setup.properties	\N	\N	f	f
payroll.setup.payroll_units.rm_unit	field	payroll	payroll.setup	Unit	Rent Manager unit	\N	f	16409	none	t	payroll.setup.properties	\N	\N	f	f
payroll.setup.payroll_units.short_name	field	payroll	payroll.setup	Unit	Short name	\N	f	16410	none	t	payroll.setup.properties	\N	\N	f	f
payroll.setup.payroll_units.state	field	payroll	payroll.setup	Unit	State	\N	f	16413	none	t	payroll.setup.properties	\N	\N	f	f
payroll.setup.payroll_units.street	field	payroll	payroll.setup	Unit	Street	\N	f	16411	none	t	payroll.setup.properties	\N	\N	f	f
payroll.setup.payroll_units.zip	field	payroll	payroll.setup	Unit	Zip	\N	f	16414	none	t	payroll.setup.properties	\N	\N	f	f
payroll.setup.payroll_wc_types.name	field	payroll	payroll.setup	Workers' comp class	Name	\N	f	16708	none	t	payroll.setup.departments	\N	\N	f	f
payroll.setup.payroll_wc_types.note	field	payroll	payroll.setup	Workers' comp class	Note	\N	f	16710	none	t	payroll.setup.departments	\N	\N	f	f
payroll.setup.payroll_wc_types.rate_per_100	field	payroll	payroll.setup	Workers' comp class	Rate per $100	\N	t	16709	none	t	payroll.setup.departments	\N	\N	f	f
payroll.setup.properties	part	payroll	payroll.setup	\N	Properties, units and managers	Which property and unit each code bills to, and who manages it.	f	75	\N	f	\N	\N	\N	f	f
payroll.setup.rates	part	payroll	payroll.setup	\N	Rates and rules	Pay rates and billing rules.	f	77	\N	f	\N	\N	\N	f	f
payroll.setup.rm	part	payroll	payroll.setup	\N	Rent Manager mapping	Which Rent Manager accounts and properties each location uses.	f	80	\N	f	\N	\N	\N	f	f
payroll.skip_step	action	payroll	payroll.runs	\N	Skip a step	Passes a step without its check, with a reason.	f	63	\N	f	\N	\N	edit	f	f
payroll.test_runs	action	payroll	payroll.runs	\N	Start a test run	Runs an old period again to compare, posting nothing.	f	65	\N	f	\N	\N	edit	f	f
payroll.tubs	area	payroll	\N	\N	Tubs	Tub refinishing jobs from AppWork and the decisions on them.	f	10	none	t	payroll.runs.tubs	\N	\N	f	f
payroll.tubs.appwork_tub_jobs.decided_at	field	payroll	payroll.tubs	Tub decision	Decided at	\N	f	15513	none	t	payroll.runs.tubs	\N	\N	f	f
payroll.tubs.appwork_tub_jobs.decision	field	payroll	payroll.tubs	Tub decision	Decision	\N	f	15508	none	t	payroll.runs.tubs	\N	\N	f	f
payroll.tubs.appwork_tub_jobs.note	field	payroll	payroll.tubs	Tub decision	Note	\N	f	15512	none	t	payroll.runs.tubs	\N	\N	f	f
payroll.tubs.appwork_tub_jobs.photos_ok	field	payroll	payroll.tubs	Tub decision	Photos ok	\N	f	15509	none	t	payroll.runs.tubs	\N	\N	f	f
payroll.tubs.appwork_tub_jobs.scope	field	payroll	payroll.tubs	Tub decision	Scope	\N	f	15510	none	t	payroll.runs.tubs	\N	\N	f	f
payroll.tubs.appwork_tub_jobs.tile_count	field	payroll	payroll.tubs	Tub decision	Tile count	\N	f	15515	none	t	payroll.runs.tubs	\N	\N	f	f
payroll.tubs.appwork_tub_jobs.tile	field	payroll	payroll.tubs	Tub decision	Tile	\N	f	15511	none	t	payroll.runs.tubs	\N	\N	f	f
payroll.tubs.appwork_tub_jobs.tub_count	field	payroll	payroll.tubs	Tub decision	Tub count	\N	f	15514	none	t	payroll.runs.tubs	\N	\N	f	f
payroll.tubs.appwork_tub_orders.assigned_to	field	payroll	payroll.tubs	Tub work order	Assigned to	\N	f	15613	none	t	payroll.runs.tubs	\N	\N	f	f
payroll.tubs.appwork_tub_orders.category	field	payroll	payroll.tubs	Tub work order	Category	\N	f	15610	none	t	payroll.runs.tubs	\N	\N	f	f
payroll.tubs.appwork_tub_orders.completed_at	field	payroll	payroll.tubs	Tub work order	Completed at	\N	f	15614	none	t	payroll.runs.tubs	\N	\N	f	f
payroll.tubs.appwork_tub_orders.description	field	payroll	payroll.tubs	Tub work order	Description	\N	f	15612	none	t	payroll.runs.tubs	\N	\N	f	f
payroll.tubs.appwork_tub_orders.property_name	field	payroll	payroll.tubs	Tub work order	Property name	\N	f	15608	none	t	payroll.runs.tubs	\N	\N	f	f
payroll.tubs.appwork_tub_orders.subcategory	field	payroll	payroll.tubs	Tub work order	Subcategory	\N	f	15611	none	t	payroll.runs.tubs	\N	\N	f	f
payroll.tubs.appwork_tub_orders.unit_number	field	payroll	payroll.tubs	Tub work order	Unit number	\N	f	15609	none	t	payroll.runs.tubs	\N	\N	f	f
payroll.view_as_reviewer	action	payroll	payroll.exceptions	\N	View as the reviewer	Opens the review page exactly as the reviewer sees it.	f	53	none	t	payroll.accept_answers	\N	\N	f	f
sensitive.pay	sensitive	payroll	\N	\N	Pay and rates	Every pay figure, rate and amount in Payroll, and every note typed in Payroll.	t	0	\N	f	\N	\N	\N	f	f
\.

COPY public.perm_overrides (profile_id, perm_key, level, note, set_by, set_at) FROM stdin;
3c0d12d0-f5b2-4a46-89c7-1ebc7a75f8eb	collections.cases	none	Set on the invitation	37c1c3ec-8d7e-477c-b512-5540b7e0f7b7	2026-11-18 04:27:05.569549+00
3c0d12d0-f5b2-4a46-89c7-1ebc7a75f8eb	collections.payments	none	Set on the invitation	37c1c3ec-8d7e-477c-b512-5540b7e0f7b7	2026-11-18 04:27:05.569549+00
3c0d12d0-f5b2-4a46-89c7-1ebc7a75f8eb	collections.performance	none	Set on the invitation	37c1c3ec-8d7e-477c-b512-5540b7e0f7b7	2026-11-18 04:27:05.569549+00
3c0d12d0-f5b2-4a46-89c7-1ebc7a75f8eb	collections.review	none	Set on the invitation	37c1c3ec-8d7e-477c-b512-5540b7e0f7b7	2026-11-18 04:27:05.569549+00
3c0d12d0-f5b2-4a46-89c7-1ebc7a75f8eb	collections.settings	none	Set on the invitation	37c1c3ec-8d7e-477c-b512-5540b7e0f7b7	2026-11-18 04:27:05.569549+00
3c0d12d0-f5b2-4a46-89c7-1ebc7a75f8eb	compliance.settings	none	Set on the invitation	37c1c3ec-8d7e-477c-b512-5540b7e0f7b7	2026-11-18 04:27:05.569549+00
3c0d12d0-f5b2-4a46-89c7-1ebc7a75f8eb	insurance.claims	none	Set on the invitation	37c1c3ec-8d7e-477c-b512-5540b7e0f7b7	2026-11-18 04:27:05.569549+00
3c0d12d0-f5b2-4a46-89c7-1ebc7a75f8eb	insurance.lists	none	Set on the invitation	37c1c3ec-8d7e-477c-b512-5540b7e0f7b7	2026-11-18 04:27:05.569549+00
3c0d12d0-f5b2-4a46-89c7-1ebc7a75f8eb	insurance.policies	none	Set on the invitation	37c1c3ec-8d7e-477c-b512-5540b7e0f7b7	2026-11-18 04:27:05.569549+00
3c0d12d0-f5b2-4a46-89c7-1ebc7a75f8eb	insurance.recommendations	none	Set on the invitation	37c1c3ec-8d7e-477c-b512-5540b7e0f7b7	2026-11-18 04:27:05.569549+00
3c0d12d0-f5b2-4a46-89c7-1ebc7a75f8eb	insurance.renewals	none	Set on the invitation	37c1c3ec-8d7e-477c-b512-5540b7e0f7b7	2026-11-18 04:27:05.569549+00
3c0d12d0-f5b2-4a46-89c7-1ebc7a75f8eb	payroll.insights	none	Set on the invitation	37c1c3ec-8d7e-477c-b512-5540b7e0f7b7	2026-11-18 04:27:05.569549+00
3c0d12d0-f5b2-4a46-89c7-1ebc7a75f8eb	payroll.people	none	Set on the invitation	37c1c3ec-8d7e-477c-b512-5540b7e0f7b7	2026-11-18 04:27:05.569549+00
3c0d12d0-f5b2-4a46-89c7-1ebc7a75f8eb	payroll.runs	none	Set on the invitation	37c1c3ec-8d7e-477c-b512-5540b7e0f7b7	2026-11-18 04:27:05.569549+00
3c0d12d0-f5b2-4a46-89c7-1ebc7a75f8eb	payroll.setup	none	Set on the invitation	37c1c3ec-8d7e-477c-b512-5540b7e0f7b7	2026-11-18 04:27:05.569549+00
bb353a63-d1c6-4ff3-b2ec-5ab0d2f7450b	payroll.insights.person	view	Moved to pages and parts	\N	2026-11-18 16:00:50.262165+00
bb353a63-d1c6-4ff3-b2ec-5ab0d2f7450b	payroll.overview.rates	view	Moved to pages and parts	\N	2026-11-18 16:00:50.262165+00
bb353a63-d1c6-4ff3-b2ec-5ab0d2f7450b	payroll.runs.pay	view	Moved to pages and parts	\N	2026-11-18 16:00:50.262165+00
bb353a63-d1c6-4ff3-b2ec-5ab0d2f7450b	sensitive.pay	none	Moved to pages and parts	\N	2026-11-18 16:00:50.262165+00
bc9a51d6-568e-42ff-838d-010c891c105b	collections.setup_test_case	allow	Moved to pages and parts	\N	2026-11-18 16:00:50.262165+00
f381cad6-ca06-44fd-9c07-62f9df43d808	admin.deactivate	none	Test: Technicians only	\N	2026-11-18 04:03:18.263148+00
f381cad6-ca06-44fd-9c07-62f9df43d808	admin.invite	none	Test: Technicians only	\N	2026-11-18 04:03:18.263148+00
f381cad6-ca06-44fd-9c07-62f9df43d808	admin.people	none	Test: Technicians only	\N	2026-11-18 04:03:18.263148+00
f381cad6-ca06-44fd-9c07-62f9df43d808	admin.permissions	none	Test: Technicians only	\N	2026-11-18 04:03:18.263148+00
f381cad6-ca06-44fd-9c07-62f9df43d808	collections.cases	none	Not on the invitation	\N	2026-11-18 04:03:13.403299+00
f381cad6-ca06-44fd-9c07-62f9df43d808	collections.fix_payments	none	Not on the invitation	\N	2026-11-18 04:03:13.403299+00
f381cad6-ca06-44fd-9c07-62f9df43d808	collections.import_sheet	none	Not on the invitation	\N	2026-11-18 04:03:13.403299+00
f381cad6-ca06-44fd-9c07-62f9df43d808	collections.payments	none	Not on the invitation	\N	2026-11-18 04:03:13.403299+00
f381cad6-ca06-44fd-9c07-62f9df43d808	collections.performance	none	Not on the invitation	\N	2026-11-18 04:03:13.403299+00
f381cad6-ca06-44fd-9c07-62f9df43d808	collections.refresh	none	Not on the invitation	\N	2026-11-18 04:03:13.403299+00
f381cad6-ca06-44fd-9c07-62f9df43d808	collections.review	none	Not on the invitation	\N	2026-11-18 04:03:13.403299+00
f381cad6-ca06-44fd-9c07-62f9df43d808	collections.send_attorney	none	Not on the invitation	\N	2026-11-18 04:03:13.403299+00
f381cad6-ca06-44fd-9c07-62f9df43d808	collections.send_email	none	Not on the invitation	\N	2026-11-18 04:03:13.403299+00
f381cad6-ca06-44fd-9c07-62f9df43d808	collections.settings	none	Not on the invitation	\N	2026-11-18 04:03:13.403299+00
f381cad6-ca06-44fd-9c07-62f9df43d808	collections.write_rm	none	Not on the invitation	\N	2026-11-18 04:03:13.403299+00
f381cad6-ca06-44fd-9c07-62f9df43d808	compliance.change_tasks	none	Copied from Move-out inspections when the make-ready board got its own permission	\N	2026-11-18 22:46:41.082945+00
f381cad6-ca06-44fd-9c07-62f9df43d808	compliance.make_ready	none	Copied from Move-out inspections when the make-ready board got its own permission	\N	2026-11-18 22:46:41.082945+00
f381cad6-ca06-44fd-9c07-62f9df43d808	compliance.move_outs	none	Test: Technicians only	\N	2026-11-18 04:03:13.403299+00
f381cad6-ca06-44fd-9c07-62f9df43d808	compliance.refresh	none	Test: Technicians only	\N	2026-11-18 04:03:13.403299+00
f381cad6-ca06-44fd-9c07-62f9df43d808	compliance.settings	none	Test: Technicians only	\N	2026-11-18 04:03:13.403299+00
f381cad6-ca06-44fd-9c07-62f9df43d808	compliance.technicians	view	Test: Technicians only	\N	2026-11-18 04:03:13.403299+00
f381cad6-ca06-44fd-9c07-62f9df43d808	insurance.claims	none	Not on the invitation	\N	2026-11-18 04:03:13.403299+00
f381cad6-ca06-44fd-9c07-62f9df43d808	insurance.delete_claim	none	Not on the invitation	\N	2026-11-18 04:03:13.403299+00
f381cad6-ca06-44fd-9c07-62f9df43d808	insurance.delete_policy	none	Not on the invitation	\N	2026-11-18 04:03:13.403299+00
f381cad6-ca06-44fd-9c07-62f9df43d808	insurance.delete_recommendation	none	Not on the invitation	\N	2026-11-18 04:03:13.403299+00
f381cad6-ca06-44fd-9c07-62f9df43d808	insurance.delete_renewal	none	Not on the invitation	\N	2026-11-18 04:03:13.403299+00
f381cad6-ca06-44fd-9c07-62f9df43d808	insurance.email_brokers	none	Not on the invitation	\N	2026-11-18 04:03:13.403299+00
f381cad6-ca06-44fd-9c07-62f9df43d808	insurance.end_policy	none	Not on the invitation	\N	2026-11-18 04:03:13.403299+00
f381cad6-ca06-44fd-9c07-62f9df43d808	insurance.go_live	none	Not on the invitation	\N	2026-11-18 04:03:13.403299+00
f381cad6-ca06-44fd-9c07-62f9df43d808	insurance.lists	none	Not on the invitation	\N	2026-11-18 04:03:13.403299+00
f381cad6-ca06-44fd-9c07-62f9df43d808	insurance.policies	none	Not on the invitation	\N	2026-11-18 04:03:13.403299+00
f381cad6-ca06-44fd-9c07-62f9df43d808	insurance.read_documents_ai	none	Not on the invitation	\N	2026-11-18 04:03:13.403299+00
f381cad6-ca06-44fd-9c07-62f9df43d808	insurance.recommendations	none	Not on the invitation	\N	2026-11-18 04:03:13.403299+00
f381cad6-ca06-44fd-9c07-62f9df43d808	insurance.renewals	none	Not on the invitation	\N	2026-11-18 04:03:13.403299+00
f381cad6-ca06-44fd-9c07-62f9df43d808	insurance.send_test_reminder	none	Not on the invitation	\N	2026-11-18 04:03:13.403299+00
f381cad6-ca06-44fd-9c07-62f9df43d808	payroll.accept_answers	none	Not on the invitation	\N	2026-11-18 04:03:13.403299+00
f381cad6-ca06-44fd-9c07-62f9df43d808	payroll.close_run	none	Not on the invitation	\N	2026-11-18 04:03:13.403299+00
f381cad6-ca06-44fd-9c07-62f9df43d808	payroll.fingercheck_diagnostics	none	Not on the invitation	\N	2026-11-18 04:03:13.403299+00
f381cad6-ca06-44fd-9c07-62f9df43d808	payroll.insights	none	Not on the invitation	\N	2026-11-18 04:03:13.403299+00
f381cad6-ca06-44fd-9c07-62f9df43d808	payroll.map_rm	none	Not on the invitation	\N	2026-11-18 04:03:13.403299+00
f381cad6-ca06-44fd-9c07-62f9df43d808	payroll.mark_bill_paid	none	Not on the invitation	\N	2026-11-18 04:03:13.403299+00
f381cad6-ca06-44fd-9c07-62f9df43d808	payroll.override_rm_gl	none	Not on the invitation	\N	2026-11-18 04:03:13.403299+00
f381cad6-ca06-44fd-9c07-62f9df43d808	payroll.people	none	Not on the invitation	\N	2026-11-18 04:03:13.403299+00
f381cad6-ca06-44fd-9c07-62f9df43d808	payroll.post_rm	none	Not on the invitation	\N	2026-11-18 04:03:13.403299+00
f381cad6-ca06-44fd-9c07-62f9df43d808	payroll.pull_fingercheck	none	Not on the invitation	\N	2026-11-18 04:03:13.403299+00
f381cad6-ca06-44fd-9c07-62f9df43d808	payroll.runs	none	Not on the invitation	\N	2026-11-18 04:03:13.403299+00
f381cad6-ca06-44fd-9c07-62f9df43d808	payroll.send_for_approval	none	Not on the invitation	\N	2026-11-18 04:03:13.403299+00
f381cad6-ca06-44fd-9c07-62f9df43d808	payroll.send_for_review	none	Not on the invitation	\N	2026-11-18 04:03:13.403299+00
f381cad6-ca06-44fd-9c07-62f9df43d808	payroll.set_gl_code	none	Not on the invitation	\N	2026-11-18 04:03:13.403299+00
f381cad6-ca06-44fd-9c07-62f9df43d808	payroll.setup	none	Not on the invitation	\N	2026-11-18 04:03:13.403299+00
f381cad6-ca06-44fd-9c07-62f9df43d808	payroll.skip_step	none	Not on the invitation	\N	2026-11-18 04:03:13.403299+00
f381cad6-ca06-44fd-9c07-62f9df43d808	payroll.test_runs	none	Not on the invitation	\N	2026-11-18 04:03:13.403299+00
\.

COPY public.perm_scope (profile_id, kind, ref, set_by, set_at) FROM stdin;
bc9a51d6-568e-42ff-838d-010c891c105b	property	22222222-0000-4000-8000-000000000001	\N	2026-11-17 14:36:14.173305+00
\.

COPY public.perm_template_grants (template_key, perm_key, level) FROM stdin;
back_charges	payroll.overview	edit
back_charges	payroll.people	view
back_charges	payroll.pull_fingercheck	allow
back_charges	payroll.runs	edit
back_charges	payroll.runs.tubs	view
back_charges	payroll.setup	view
collections_staff	collections.cases	edit
collections_staff	collections.cases.identity	edit
collections_staff	collections.payments	view
collections_staff	collections.performance	view
collections_staff	collections.refresh	allow
collections_staff	collections.review_read	allow
collections_staff	collections.review	edit
collections_staff	collections.send_attorney	allow
collections_staff	collections.settings	view
collections_staff	collections.today	edit
field_staff	inventory.field	edit
insurance_data_entry	admin.changelog	view
insurance_data_entry	admin.changelog.payroll	none
insurance_data_entry	insurance.analytics	view
insurance_data_entry	insurance.claims	edit
insurance_data_entry	insurance.lists	view
insurance_data_entry	insurance.overview	view
insurance_data_entry	insurance.policies	edit
insurance_data_entry	insurance.recommendations	edit
insurance_data_entry	insurance.recommendations.settings	view
insurance_data_entry	insurance.renewals	edit
insurance_data_entry	insurance.renewals.reminders	view
insurance_data_entry	insurance.renewals.standards	view
office_editor	admin.changelog	edit
office_editor	collections.cases	edit
office_editor	collections.cases.identity	edit
office_editor	collections.fix_payments	allow
office_editor	collections.payments	edit
office_editor	collections.performance	edit
office_editor	collections.refresh	allow
office_editor	collections.review_read	allow
office_editor	collections.review_rm	allow
office_editor	collections.review	edit
office_editor	collections.send_attorney	allow
office_editor	collections.send_email	allow
office_editor	collections.settings	edit
office_editor	collections.settings.automation	view
office_editor	collections.settings.letters	view
office_editor	collections.settings.payments	view
office_editor	collections.settings.people	view
office_editor	collections.settings.timeline	view
office_editor	collections.setup_test_case	allow
office_editor	collections.setup_test_email	allow
office_editor	collections.today	edit
office_editor	collections.write_rm	allow
office_editor	compliance.change_tasks	allow
office_editor	compliance.create_orders	allow
office_editor	compliance.make_ready	edit
office_editor	compliance.move_outs	edit
office_editor	compliance.read_letters	allow
office_editor	compliance.refresh	allow
office_editor	compliance.settings	view
office_editor	compliance.tech_refresh	allow
office_editor	compliance.technicians	edit
office_editor	compliance.today_refresh	allow
office_editor	compliance.today	edit
office_editor	compliance.violations	edit
office_editor	insurance.analytics	edit
office_editor	insurance.claims	edit
office_editor	insurance.email_brokers	allow
office_editor	insurance.end_policy	allow
office_editor	insurance.go_live	allow
office_editor	insurance.lists	edit
office_editor	insurance.overview	edit
office_editor	insurance.policies	edit
office_editor	insurance.read_documents_ai	allow
office_editor	insurance.recommendations	edit
office_editor	insurance.renewals_ai	allow
office_editor	insurance.renewals	edit
office_editor	insurance.renewals.reminders	view
office_editor	insurance.send_test_reminder	allow
office_editor	inventory.activity	edit
office_editor	inventory.appliances	edit
office_editor	inventory.billing	edit
office_editor	inventory.field	edit
office_editor	inventory.purchases	edit
office_editor	inventory.read_now	allow
office_editor	inventory.setup	edit
office_editor	inventory.stock	edit
office_editor	inventory.today	edit
office_editor	leasing.brokers	view
office_editor	leasing.calendar	view
office_editor	leasing.leads	edit
office_editor	leasing.read_inbox	allow
office_editor	leasing.read_units	allow
office_editor	leasing.reports	view
office_editor	leasing.settings	edit
office_editor	leasing.today	edit
office_editor	leasing.units	edit
office_editor	payroll.close_run	allow
office_editor	payroll.insights	edit
office_editor	payroll.mark_bill_paid	allow
office_editor	payroll.overview	edit
office_editor	payroll.people	edit
office_editor	payroll.people.ctsavings	view
office_editor	payroll.people.settings	view
office_editor	payroll.runs	edit
office_editor	payroll.send_for_approval	allow
office_editor	payroll.setup	edit
office_editor	payroll.setup.emails	view
office_editor	sensitive.pay	allow
outside_broker	leasing.brokers	view
read_only	admin.changelog	view
read_only	collections.cases	view
read_only	collections.payments	view
read_only	collections.performance	view
read_only	collections.review	view
read_only	collections.settings	view
read_only	collections.today	view
read_only	compliance.change_tasks	none
read_only	compliance.make_ready	view
read_only	compliance.move_outs	view
read_only	compliance.refresh	allow
read_only	compliance.settings	view
read_only	compliance.tech_refresh	allow
read_only	compliance.technicians	view
read_only	compliance.today_refresh	allow
read_only	compliance.today	view
read_only	compliance.violations	view
read_only	insurance.analytics	view
read_only	insurance.claims	view
read_only	insurance.lists	view
read_only	insurance.overview	view
read_only	insurance.policies	view
read_only	insurance.recommendations	view
read_only	insurance.renewals	view
read_only	inventory.activity	view
read_only	inventory.appliances	view
read_only	inventory.billing	view
read_only	inventory.field	view
read_only	inventory.purchases	view
read_only	inventory.setup	view
read_only	inventory.stock	view
read_only	inventory.today	view
read_only	leasing.brokers	view
read_only	leasing.calendar	view
read_only	leasing.leads	view
read_only	leasing.reports	view
read_only	leasing.settings	view
read_only	leasing.today	view
read_only	leasing.units	view
read_only	payroll.insights	view
read_only	payroll.overview	view
read_only	payroll.people	view
read_only	payroll.runs	view
read_only	payroll.setup	view
read_only	sensitive.pay	allow
\.

COPY public.perm_templates (key, label, description, all_access, is_system, sort, created_by, updated_at) FROM stdin;
administrator	Administrator	Everything, including pages added later, people and their permissions.	t	t	0	\N	2026-11-18 16:00:50.262165+00
back_charges	Back-charges	Works the pay run up to the owner bills: pulls Fingercheck and calculates back-charges. Does not see individual pay or post to Rent Manager.	f	t	5	\N	2026-11-18 16:00:50.262165+00
collections_staff	Collections staff	Works the monthly review and NTQ and legal cases. Setup, payment fixes and sharing stay with an editor.	f	t	6	\N	2026-11-18 16:00:50.262165+00
field_staff	Field staff	The Inventory phone pages only: taking and bringing back stock, appliances and the count, in English or Spanish. No money.	f	t	7	\N	2026-12-09 20:58:59.376822+00
insurance_data_entry	Insurance data entry	Enters policies, notices, renewals, claims and recommendations. Posting, cancelling and deleting stay with an editor.	f	t	4	\N	2026-11-18 16:00:50.262165+00
no_access	No access	Opens nothing. A start for someone who needs one page, or who only answers time-card exceptions (the reviewer switch).	f	t	3	\N	2026-11-18 16:00:50.262165+00
office_editor	Office editor	Sees and changes everything in the modules they are given. Does not manage people.	f	t	1	\N	2026-11-18 16:00:50.262165+00
outside_broker	Outside broker	A broker outside Nova: the Units for brokers page only, to see the units Nova shares with them. Nothing else.	f	t	8	\N	2026-12-29 21:36:12.460509+00
read_only	Read-only	Sees everything in the modules they are given and changes nothing.	f	t	2	\N	2026-11-18 16:00:50.262165+00
\.

COPY public.policy_types (id, code, name, gl_account_premium, gl_account_finance, active, category, sort_order, gl_account_billing_fee) FROM stdin;
0440a87d-9c25-42d9-85fd-4ada6f6b2adc	PKG	Property & Liability Package	5351	6003	t	package	10	5010
0c54ea71-28fb-4299-af27-1dffd833ae12	CPKG	Commercial Package / GLIA (merged)	5351	6003	f	package	100	5010
0d865022-3e1c-490e-8b1f-975de481bf59	BOP	Businessowners Policy	5351	6003	t	package	10	5010
0eb5469b-50d3-4514-a86f-22a635f02fa6	VAC	Vacant Property	5352	6003	t	property	40	5010
36fa70cc-7480-4cbd-8bfc-15a42cb9e95f	UMB	Umbrella	5354	6003	t	umbrella	30	5010
4445f052-b7ab-4e04-ac35-f2fb1864f806	EQBD	Equipment Breakdown	5361	6003	t	property_extra	50	5010
644b6ee8-f5c3-404a-afe1-73d155c5184a	WC	Workers Compensation	5355	6003	t	corporate	60	5010
6ca27110-8f8c-4b59-92a0-3cd172ea43ff	GL	General Liability	5353	6003	t	liability	20	5010
6de8314f-13c8-4524-9a9b-98ad89aa221e	PROP	Property	5352	6003	t	property	40	5010
74d5b6a5-27d4-4240-8e37-17233b8688cb	XS	Excess Liability	5353	6003	t	liability	20	5010
74fd2b3f-874f-4430-ba72-8755a289b905	CUMB	Commercial Umbrella (merged)	5354	6003	f	umbrella	100	5010
87646737-393c-40db-b1cb-01c8eaee0daf	EO	Errors & Omissions	5356	6003	t	corporate	60	5010
8871148b-92ea-45b0-b5e1-6557ad59214d	EPLI	Employment Practices Liability	5358	6003	t	corporate	60	5010
8d0243d7-5eef-4a79-99ed-774907dc7f31	XSFLD	Excess Flood	5352	6003	t	property_extra	50	5010
b45de173-ee1b-4630-b31e-fc6720c79c12	DBL	NY Disability & Paid Family Leave	5362	6003	t	corporate	61	\N
b8a0acda-886f-4c30-bd28-4bafa585252f	FLOOD	Flood	5352	6003	t	property_extra	50	5010
cb319fa1-859c-484b-ad7b-8d514b350dc1	XSPRP	Excess Property	5352	6003	t	property	40	5010
e082c0ec-975b-4221-9180-98921a453d5a	TERR	Terrorism	5352	6003	t	property_extra	50	5010
\.

COPY public.profiles (id, full_name, email, active, created_at, last_sign_in_at, email_confirmed_at, invited_by, perm_template, time_card_reviewer, language) FROM stdin;
03a2364f-3d06-41fa-b51e-879600ac011d	Test Reviewer	reviewer@test.novaportal.invalid	t	2026-11-15 16:21:41.175628+00	2026-12-16 23:15:58.750979+00	2026-11-15 16:21:41.175628+00	\N	no_access	t	en
06b66987-a0f0-4531-ae8b-5c8d7658ff67	Test Admin	admin@test.novaportal.invalid	t	2026-11-15 16:21:41.175628+00	2026-12-30 19:41:48.949285+00	2026-11-15 16:21:41.175628+00	\N	administrator	f	en
37c1c3ec-8d7e-477c-b512-5540b7e0f7b7	Session Admin (temporary)	session-admin@test.novaportal.invalid	f	2026-11-18 04:22:06.321021+00	2026-11-18 05:39:39.817646+00	2026-11-18 04:22:06.321021+00	\N	administrator	f	en
3c0d12d0-f5b2-4a46-89c7-1ebc7a75f8eb	Planned Test	planned@test.novaportal.invalid	f	2026-11-18 04:27:05.569549+00	2026-11-18 04:27:11.101177+00	2026-11-18 04:27:05.569549+00	37c1c3ec-8d7e-477c-b512-5540b7e0f7b7	read_only	f	en
bb353a63-d1c6-4ff3-b2ec-5ab0d2f7450b	Test Viewer	viewer@test.novaportal.invalid	t	2026-11-15 16:21:41.175628+00	2026-12-15 21:35:10.477766+00	2026-11-15 16:21:41.175628+00	\N	read_only	f	en
bc9a51d6-568e-42ff-838d-010c891c105b	Test Editor	editor@test.novaportal.invalid	t	2026-11-15 16:21:41.175628+00	2026-11-24 23:28:37.431146+00	2026-11-15 16:21:41.175628+00	\N	office_editor	f	en
f381cad6-ca06-44fd-9c07-62f9df43d808	Test Technicians Only	tech@test.novaportal.invalid	f	2026-11-18 04:03:13.403299+00	2026-11-18 04:09:08.190841+00	2026-11-18 04:03:13.403299+00	06b66987-a0f0-4531-ae8b-5c8d7658ff67	read_only	f	en
\.

COPY public.properties (id, entity_id, name, street, city, state, zip, active, created_at, unit_count, in_rent_manager, parent_property_id, payroll_short_name, rm_location_id, rm_property_id, rm_synced_at, source, status, counts_under_id) FROM stdin;
22222222-0000-4000-8000-000000000001	11111111-0000-4000-8000-000000000001	10 Example Street	10 Example Street	Hartford	CT	06100	t	2026-11-15 16:20:57.723065+00	12	t	\N	TestProp10	900	1	\N	rent_manager	managed	\N
22222222-0000-4000-8000-000000000002	11111111-0000-4000-8000-000000000002	22 Sample Avenue	22 Sample Avenue	Hartford	CT	06100	t	2026-11-15 16:20:57.723065+00	24	t	\N	TestProp22	900	2	\N	rent_manager	managed	\N
22222222-0000-4000-8000-000000000003	11111111-0000-4000-8000-000000000003	5 Placeholder Court	5 Placeholder Court	New Britain	CT	06050	t	2026-11-15 16:20:57.723065+00	8	t	\N	\N	900	3	\N	rent_manager	managed	\N
22222222-0000-4000-8000-000000000004	11111111-0000-4000-8000-000000000001	Test Office	1 Office Way	Hartford	CT	06100	t	2026-11-15 16:20:57.723065+00	\N	t	\N	\N	900	4	\N	rent_manager	managed	\N
5eed0002-5eed-4000-8000-000000000001	5eed0001-5eed-4000-8000-000000000001	42 Elm Street	42 Elm Street	Hartford	CT	06106	t	2026-11-18 16:37:52.373591+00	6	t	\N	ELM42	900	101	\N	rent_manager	managed	\N
5eed0002-5eed-4000-8000-000000000002	5eed0001-5eed-4000-8000-000000000002	Oak Ridge Apartments	137 Park Avenue	New Britain	CT	06051	t	2026-11-18 16:37:52.373591+00	102	t	\N	OAKRDG	900	102	\N	rent_manager	managed	\N
5eed0002-5eed-4000-8000-000000000003	5eed0001-5eed-4000-8000-000000000003	118-124 Chestnut Street	118-124 Chestnut Street	West Hartford	CT	06119	t	2026-11-18 16:37:52.373591+00	24	t	\N	CHSTNT	900	103	\N	rent_manager	managed	\N
5eed0002-5eed-4000-8000-000000000004	5eed0001-5eed-4000-8000-000000000004	West Main Street Residences	211 Washington Boulevard	Wethersfield	CT	06109	t	2026-11-18 16:37:52.373591+00	48	t	\N	WMAIN	900	104	\N	rent_manager	managed	\N
5eed0002-5eed-4000-8000-000000000005	5eed0001-5eed-4000-8000-000000000005	Alden Court	248 Farmington Street	East Hartford	CT	06108	t	2026-11-18 16:37:52.373591+00	32	t	\N	ALDEN	900	105	\N	rent_manager	managed	\N
5eed0002-5eed-4000-8000-000000000006	5eed0001-5eed-4000-8000-000000000006	Silas Invented person 51	285 Albany Avenue	Bristol	CT	06010	t	2026-11-18 16:37:52.373591+00	60	t	\N	SDEANE	900	106	\N	rent_manager	managed	\N
5eed0002-5eed-4000-8000-000000000007	5eed0001-5eed-4000-8000-000000000007	15 Acton Place	15 Acton Place	Meriden	CT	06450	t	2026-11-18 16:37:52.373591+00	12	t	\N	ACTON	900	107	\N	rent_manager	managed	\N
5eed0002-5eed-4000-8000-000000000008	5eed0001-5eed-4000-8000-000000000008	Lisbon Terrace	359 Franklin Boulevard	Middletown	CT	06457	t	2026-11-18 16:37:52.373591+00	18	t	\N	LISBON	900	108	\N	rent_manager	managed	\N
5eed0002-5eed-4000-8000-000000000009	5eed0001-5eed-4000-8000-000000000009	Invented person 52	396 Main Street	Manchester	CT	06040	t	2026-11-18 16:37:52.373591+00	72	t	\N	WTHRS	900	109	\N	rent_manager	managed	\N
5eed0002-5eed-4000-8000-000000000010	5eed0001-5eed-4000-8000-000000000010	Invented person 53	433 Park Avenue	Bloomfield	CT	06002	t	2026-11-18 16:37:52.373591+00	40	t	\N	WHTMR	900	110	\N	rent_manager	managed	\N
5eed0002-5eed-4000-8000-000000000011	5eed0001-5eed-4000-8000-000000000011	7 Maple Avenue	7 Maple Avenue	Hartford	CT	06106	t	2026-11-18 16:37:52.373591+00	3	t	\N	MAPLE7	900	111	\N	rent_manager	managed	\N
5eed0002-5eed-4000-8000-000000000012	5eed0001-5eed-4000-8000-000000000012	Farmington Avenue Lofts	507 Washington Boulevard	New Britain	CT	06051	t	2026-11-18 16:37:52.373591+00	28	t	\N	FRMGTN	900	112	\N	rent_manager	managed	\N
5eed0002-5eed-4000-8000-000000000013	5eed0001-5eed-4000-8000-000000000013	Parkside Village at Colt Park	544 Farmington Street	West Hartford	CT	06119	t	2026-11-18 16:37:52.373591+00	92	t	\N	PARKSD	900	113	\N	rent_manager	managed	\N
5eed0002-5eed-4000-8000-000000000014	5eed0001-5eed-4000-8000-000000000014	Broad Street Apartments	581 Albany Avenue	Wethersfield	CT	06109	t	2026-11-18 16:37:52.373591+00	20	t	\N	BRDST	900	114	\N	rent_manager	managed	\N
5eed0002-5eed-4000-8000-000000000015	5eed0001-5eed-4000-8000-000000000015	231 Zion Street	231 Zion Street	East Hartford	CT	06108	t	2026-11-18 16:37:52.373591+00	9	t	\N	ZION	900	115	\N	rent_manager	managed	\N
5eed0002-5eed-4000-8000-000000000016	5eed0001-5eed-4000-8000-000000000016	Capitol Avenue Flats	655 Franklin Boulevard	Bristol	CT	06010	t	2026-11-18 16:37:52.373591+00	16	t	\N	CPTL	900	116	\N	rent_manager	managed	\N
5eed0002-5eed-4000-8000-000000000017	5eed0001-5eed-4000-8000-000000000017	Invented person 55 Residences	692 Main Street	Meriden	CT	06450	t	2026-11-18 16:37:52.373591+00	36	t	\N	ASYLM	900	117	\N	rent_manager	managed	\N
5eed0002-5eed-4000-8000-000000000018	5eed0001-5eed-4000-8000-000000000018	Woodland Street Townhomes	729 Park Avenue	Middletown	CT	06457	t	2026-11-18 16:37:52.373591+00	22	t	\N	WOODLD	900	118	\N	rent_manager	managed	\N
5eed0002-5eed-4000-8000-000000000019	5eed0001-5eed-4000-8000-000000000019	Sigourney Square	766 Broad Road	Manchester	CT	06040	t	2026-11-18 16:37:52.373591+00	30	t	\N	SIGRNY	900	119	\N	rent_manager	managed	\N
5eed0002-5eed-4000-8000-000000000020	5eed0001-5eed-4000-8000-000000000020	1450 Albany Avenue	1450 Albany Avenue	Bloomfield	CT	06002	t	2026-11-18 16:37:52.373591+00	14	t	\N	ALBNY	900	120	\N	rent_manager	managed	\N
5eed0002-5eed-4000-8000-000000000021	5eed0001-5eed-4000-8000-000000000021	Invented person 56	840 Farmington Street	Hartford	CT	06106	t	2026-11-18 16:37:52.373591+00	44	t	\N	BLMFLD	900	121	\N	rent_manager	managed	\N
5eed0002-5eed-4000-8000-000000000022	5eed0001-5eed-4000-8000-000000000022	Invented person 58 Lofts	877 Albany Avenue	New Britain	CT	06051	t	2026-11-18 16:37:52.373591+00	52	t	\N	BRSTL	900	122	\N	rent_manager	managed	\N
5eed0002-5eed-4000-8000-000000000023	5eed0001-5eed-4000-8000-000000000023	Meriden Heights	914 Wethersfield Road	West Hartford	CT	06119	t	2026-11-18 16:37:52.373591+00	66	t	\N	MRDN	900	123	\N	rent_manager	managed	\N
5eed0002-5eed-4000-8000-000000000024	5eed0001-5eed-4000-8000-000000000024	Invented person 62	951 Franklin Boulevard	Wethersfield	CT	06109	t	2026-11-18 16:37:52.373591+00	38	t	\N	MDLTN	900	124	\N	rent_manager	managed	\N
5eed0002-5eed-4000-8000-000000000025	5eed0001-5eed-4000-8000-000000000025	Manchester Green	988 Main Street	East Hartford	CT	06108	t	2026-11-18 16:37:52.373591+00	26	t	\N	MNCHR	900	125	\N	rent_manager	managed	\N
5eed0002-5eed-4000-8000-000000000026	5eed0001-5eed-4000-8000-000000000026	88 Arch Street	88 Arch Street	Bristol	CT	06010	t	2026-11-18 16:37:52.373591+00	8	t	\N	NBRIT	900	126	\N	rent_manager	managed	\N
5eed0002-5eed-4000-8000-000000000027	5eed0001-5eed-4000-8000-000000000001	Stanley Quarter Apartments	1062 Broad Road	Meriden	CT	06450	t	2026-11-18 16:37:52.373591+00	46	t	\N	STANLY	900	127	\N	rent_manager	managed	\N
5eed0002-5eed-4000-8000-000000000028	5eed0001-5eed-4000-8000-000000000002	East Hartford Gardens	1099 Washington Boulevard	Middletown	CT	06457	t	2026-11-18 16:37:52.373591+00	54	t	\N	EHART	900	128	\N	rent_manager	managed	\N
5eed0002-5eed-4000-8000-000000000029	5eed0001-5eed-4000-8000-000000000003	Burnside Avenue Apartments	1136 Farmington Street	Manchester	CT	06040	t	2026-11-18 16:37:52.373591+00	18	t	\N	BURNSD	900	129	\N	rent_manager	managed	\N
5eed0002-5eed-4000-8000-000000000030	5eed0001-5eed-4000-8000-000000000004	501-509 Prospect Avenue	501-509 Prospect Avenue	Bloomfield	CT	06002	t	2026-11-18 16:37:52.373591+00	15	t	\N	PROSPT	900	130	\N	rent_manager	managed	\N
5eed0002-5eed-4000-8000-000000000031	5eed0001-5eed-4000-8000-000000000005	Fairview Terrace	1210 Wethersfield Road	Hartford	CT	06106	t	2026-11-18 16:37:52.373591+00	12	t	\N	FAIRVW	900	131	\N	rent_manager	managed	\N
5eed0002-5eed-4000-8000-000000000032	5eed0001-5eed-4000-8000-000000000006	The Residences at Long View Hill, Buildings A through D	1247 Franklin Boulevard	New Britain	CT	06051	t	2026-11-18 16:37:52.373591+00	130	t	\N	LONGV	900	132	\N	rent_manager	managed	\N
5eed0002-5eed-4000-8000-000000000033	5eed0001-5eed-4000-8000-000000000007	Commercial Street Garden Apartments and Townhouses	1284 Main Street	West Hartford	CT	06119	t	2026-11-18 16:37:52.373591+00	64	t	\N	CMMRCL	900	133	\N	rent_manager	managed	\N
5eed0002-5eed-4000-8000-000000000034	5eed0001-5eed-4000-8000-000000000008	Washington Street Victorian	1321 Park Avenue	Wethersfield	CT	06109	t	2026-11-18 16:37:52.373591+00	4	t	\N	WSHTN	900	134	\N	rent_manager	managed	\N
5eed0002-5eed-4000-8000-000000000035	5eed0001-5eed-4000-8000-000000000009	Greenwood Court	1358 Broad Road	East Hartford	CT	06108	t	2026-11-18 16:37:52.373591+00	10	t	\N	GRNWD	900	135	\N	rent_manager	managed	\N
5eed0002-5eed-4000-8000-000000000036	5eed0001-5eed-4000-8000-000000000010	Hillside Avenue Apartments	1395 Washington Boulevard	Bristol	CT	06010	t	2026-11-18 16:37:52.373591+00	21	t	\N	HLLSD	900	136	\N	rent_manager	managed	\N
5eed0002-5eed-4000-8000-000000000037	5eed0001-5eed-4000-8000-000000000011	Blue Invented person 63	1432 Farmington Street	Meriden	CT	06450	t	2026-11-18 16:37:52.373591+00	33	t	\N	BLUHLS	900	137	\N	rent_manager	managed	\N
5eed0002-5eed-4000-8000-000000000038	5eed0001-5eed-4000-8000-000000000012	Montgomery Invented person 64 Units	1469 Albany Avenue	Middletown	CT	06457	t	2026-11-18 16:37:52.373591+00	11	t	\N	MNTGM	900	138	\N	rent_manager	managed	\N
5eed0002-5eed-4000-8000-000000000039	5eed0001-5eed-4000-8000-000000000013	Riverside Drive Duplexes	1506 Wethersfield Road	Manchester	CT	06040	t	2026-11-18 16:37:52.373591+00	8	t	\N	RVRSD	900	139	\N	rent_manager	managed	\N
5eed0002-5eed-4000-8000-000000000040	5eed0001-5eed-4000-8000-000000000014	17 Pine Street	17 Pine Street	Bloomfield	CT	06002	t	2026-11-18 16:37:52.373591+00	3	t	\N	PINE	900	140	\N	rent_manager	managed	\N
5eed0002-5eed-4000-8000-000000000041	5eed0001-5eed-4000-8000-000000000015	Cedar Hill Apartments	1580 Main Street	Hartford	CT	06106	t	2026-11-18 16:37:52.373591+00	27	t	\N	CDRHL	900	141	\N	rent_manager	managed	\N
5eed0002-5eed-4000-8000-000000000042	\N	Homestead Avenue Rowhouses	1617 Park Avenue	New Britain	CT	06051	t	2026-11-18 16:37:52.373591+00	26	t	\N	HMSTD	900	142	\N	rent_manager	managed	\N
5eed0002-5eed-4000-8000-000000000043	5eed0001-5eed-4000-8000-000000000025	Nova Realty Management Office	1654 Broad Road	West Hartford	CT	06119	t	2026-11-18 16:37:52.373591+00	\N	t	\N	\N	900	143	\N	rent_manager	managed	\N
5eed0002-5eed-4000-8000-000000000044	5eed0001-5eed-4000-8000-000000000018	Vacant Lot - 300 Park Street	1691 Washington Boulevard	Wethersfield	CT	06109	t	2026-11-18 16:37:52.373591+00	\N	t	\N	\N	900	144	\N	rent_manager	managed	\N
5eed0003-5eed-4000-8000-000000000001	5eed0001-5eed-4000-8000-000000000002	Oak Ridge Apartments - Building C (senior wing)	137 Park Avenue	New Britain	CT	06051	t	2026-11-18 16:37:53.289379+00	6	t	5eed0002-5eed-4000-8000-000000000002	\N	\N	\N	\N	part	managed	\N
5eed0003-5eed-4000-8000-000000000002	5eed0001-5eed-4000-8000-000000000002	Oak Ridge Apartments - Garage Block	137 Park Avenue	New Britain	CT	06051	t	2026-11-18 16:37:53.289379+00	\N	t	5eed0002-5eed-4000-8000-000000000002	\N	\N	\N	\N	part	managed	\N
5eed0003-5eed-4000-8000-000000000003	5eed0001-5eed-4000-8000-000000000013	Parkside Village - Phase II	544 Farmington Street	West Hartford	CT	06119	t	2026-11-18 16:37:53.289379+00	8	t	5eed0002-5eed-4000-8000-000000000013	\N	\N	\N	\N	part	managed	\N
5eed0003-5eed-4000-8000-000000000004	5eed0001-5eed-4000-8000-000000000009	Invented person 52 - Clubhouse and Leasing Office	396 Main Street	Manchester	CT	06040	t	2026-11-18 16:37:53.289379+00	\N	t	5eed0002-5eed-4000-8000-000000000009	\N	\N	\N	\N	part	managed	\N
5eed0003-5eed-4000-8000-000000000005	5eed0001-5eed-4000-8000-000000000006	Long View Hill - Building D	1247 Franklin Boulevard	New Britain	CT	06051	t	2026-11-18 16:37:53.289379+00	10	t	5eed0002-5eed-4000-8000-000000000032	\N	\N	\N	\N	part	managed	\N
5eed0003-5eed-4000-8000-000000000006	5eed0001-5eed-4000-8000-000000000023	Meriden Heights - 40 Hanover Street	914 Wethersfield Road	West Hartford	CT	06119	t	2026-11-18 16:37:53.289379+00	\N	t	5eed0002-5eed-4000-8000-000000000023	\N	\N	\N	\N	part	managed	\N
5eed0003-5eed-4000-8000-000000000007	\N	Homestead Avenue Rowhouses - 211 Homestead	1617 Park Avenue	New Britain	CT	06051	t	2026-11-18 16:37:53.289379+00	12	t	5eed0002-5eed-4000-8000-000000000042	\N	\N	\N	\N	part	managed	\N
5eed0003-5eed-4000-8000-000000000008	5eed0001-5eed-4000-8000-000000000006	Silas Invented person 51 - North Court	285 Albany Avenue	Bristol	CT	06010	t	2026-11-18 16:37:53.289379+00	\N	t	5eed0002-5eed-4000-8000-000000000006	\N	\N	\N	\N	part	managed	\N
5eed0003-5eed-4000-8000-000000000009	5eed0001-5eed-4000-8000-000000000013	Parkside Village - 12 Colt Street	544 Farmington Street	West Hartford	CT	06119	t	2026-12-16 20:56:29.032467+00	\N	t	5eed0003-5eed-4000-8000-000000000003	\N	\N	\N	\N	part	managed	\N
5eed0003-5eed-4000-8000-000000000010	5eed0001-5eed-4000-8000-000000000013	Parkside Village - 18 Colt Street	544 Farmington Street	West Hartford	CT	06119	t	2026-12-16 20:56:29.032467+00	\N	t	5eed0003-5eed-4000-8000-000000000003	\N	\N	\N	\N	part	managed	\N
\.

COPY public.property_group_members (group_id, property_id) FROM stdin;
0bf2544e-2a56-413e-b73a-e262e48fab83	5eed0002-5eed-4000-8000-000000000002
0bf2544e-2a56-413e-b73a-e262e48fab83	5eed0002-5eed-4000-8000-000000000006
0bf2544e-2a56-413e-b73a-e262e48fab83	5eed0002-5eed-4000-8000-000000000010
0bf2544e-2a56-413e-b73a-e262e48fab83	5eed0002-5eed-4000-8000-000000000014
0bf2544e-2a56-413e-b73a-e262e48fab83	5eed0002-5eed-4000-8000-000000000018
0bf2544e-2a56-413e-b73a-e262e48fab83	5eed0002-5eed-4000-8000-000000000022
0bf2544e-2a56-413e-b73a-e262e48fab83	5eed0002-5eed-4000-8000-000000000026
0bf2544e-2a56-413e-b73a-e262e48fab83	5eed0002-5eed-4000-8000-000000000030
0bf2544e-2a56-413e-b73a-e262e48fab83	5eed0002-5eed-4000-8000-000000000034
0bf2544e-2a56-413e-b73a-e262e48fab83	5eed0002-5eed-4000-8000-000000000038
0bf2544e-2a56-413e-b73a-e262e48fab83	5eed0002-5eed-4000-8000-000000000042
112e6be8-b2a4-488c-8b10-5e2cd562ec12	5eed0002-5eed-4000-8000-000000000001
112e6be8-b2a4-488c-8b10-5e2cd562ec12	5eed0002-5eed-4000-8000-000000000005
112e6be8-b2a4-488c-8b10-5e2cd562ec12	5eed0002-5eed-4000-8000-000000000009
112e6be8-b2a4-488c-8b10-5e2cd562ec12	5eed0002-5eed-4000-8000-000000000013
112e6be8-b2a4-488c-8b10-5e2cd562ec12	5eed0002-5eed-4000-8000-000000000017
112e6be8-b2a4-488c-8b10-5e2cd562ec12	5eed0002-5eed-4000-8000-000000000021
112e6be8-b2a4-488c-8b10-5e2cd562ec12	5eed0002-5eed-4000-8000-000000000025
112e6be8-b2a4-488c-8b10-5e2cd562ec12	5eed0002-5eed-4000-8000-000000000029
112e6be8-b2a4-488c-8b10-5e2cd562ec12	5eed0002-5eed-4000-8000-000000000033
112e6be8-b2a4-488c-8b10-5e2cd562ec12	5eed0002-5eed-4000-8000-000000000037
112e6be8-b2a4-488c-8b10-5e2cd562ec12	5eed0002-5eed-4000-8000-000000000041
1e6522c7-1992-4753-8462-2e6cea50c6ea	5eed0002-5eed-4000-8000-000000000001
1e6522c7-1992-4753-8462-2e6cea50c6ea	5eed0002-5eed-4000-8000-000000000003
1e6522c7-1992-4753-8462-2e6cea50c6ea	5eed0002-5eed-4000-8000-000000000005
1e6522c7-1992-4753-8462-2e6cea50c6ea	5eed0002-5eed-4000-8000-000000000007
1e6522c7-1992-4753-8462-2e6cea50c6ea	5eed0002-5eed-4000-8000-000000000009
1e6522c7-1992-4753-8462-2e6cea50c6ea	5eed0002-5eed-4000-8000-000000000011
1e6522c7-1992-4753-8462-2e6cea50c6ea	5eed0002-5eed-4000-8000-000000000013
1e6522c7-1992-4753-8462-2e6cea50c6ea	5eed0002-5eed-4000-8000-000000000015
1e6522c7-1992-4753-8462-2e6cea50c6ea	5eed0002-5eed-4000-8000-000000000017
1e6522c7-1992-4753-8462-2e6cea50c6ea	5eed0002-5eed-4000-8000-000000000019
1e6522c7-1992-4753-8462-2e6cea50c6ea	5eed0002-5eed-4000-8000-000000000021
1e6522c7-1992-4753-8462-2e6cea50c6ea	5eed0002-5eed-4000-8000-000000000023
1e6522c7-1992-4753-8462-2e6cea50c6ea	5eed0002-5eed-4000-8000-000000000025
1e6522c7-1992-4753-8462-2e6cea50c6ea	5eed0002-5eed-4000-8000-000000000027
1e6522c7-1992-4753-8462-2e6cea50c6ea	5eed0002-5eed-4000-8000-000000000029
1e6522c7-1992-4753-8462-2e6cea50c6ea	5eed0002-5eed-4000-8000-000000000031
1e6522c7-1992-4753-8462-2e6cea50c6ea	5eed0002-5eed-4000-8000-000000000033
1e6522c7-1992-4753-8462-2e6cea50c6ea	5eed0002-5eed-4000-8000-000000000035
1e6522c7-1992-4753-8462-2e6cea50c6ea	5eed0002-5eed-4000-8000-000000000037
1e6522c7-1992-4753-8462-2e6cea50c6ea	5eed0002-5eed-4000-8000-000000000039
1e6522c7-1992-4753-8462-2e6cea50c6ea	5eed0002-5eed-4000-8000-000000000041
1e6522c7-1992-4753-8462-2e6cea50c6ea	5eed0002-5eed-4000-8000-000000000043
4aab185f-b818-4aa6-ba27-2bf20b0f6cd8	5eed0002-5eed-4000-8000-000000000004
4aab185f-b818-4aa6-ba27-2bf20b0f6cd8	5eed0002-5eed-4000-8000-000000000008
4aab185f-b818-4aa6-ba27-2bf20b0f6cd8	5eed0002-5eed-4000-8000-000000000012
4aab185f-b818-4aa6-ba27-2bf20b0f6cd8	5eed0002-5eed-4000-8000-000000000016
4aab185f-b818-4aa6-ba27-2bf20b0f6cd8	5eed0002-5eed-4000-8000-000000000020
4aab185f-b818-4aa6-ba27-2bf20b0f6cd8	5eed0002-5eed-4000-8000-000000000024
4aab185f-b818-4aa6-ba27-2bf20b0f6cd8	5eed0002-5eed-4000-8000-000000000028
4aab185f-b818-4aa6-ba27-2bf20b0f6cd8	5eed0002-5eed-4000-8000-000000000032
4aab185f-b818-4aa6-ba27-2bf20b0f6cd8	5eed0002-5eed-4000-8000-000000000036
4aab185f-b818-4aa6-ba27-2bf20b0f6cd8	5eed0002-5eed-4000-8000-000000000040
4aab185f-b818-4aa6-ba27-2bf20b0f6cd8	5eed0002-5eed-4000-8000-000000000044
da3c71e8-4c18-4b99-9727-e8d0173dc341	5eed0002-5eed-4000-8000-000000000003
da3c71e8-4c18-4b99-9727-e8d0173dc341	5eed0002-5eed-4000-8000-000000000007
da3c71e8-4c18-4b99-9727-e8d0173dc341	5eed0002-5eed-4000-8000-000000000011
da3c71e8-4c18-4b99-9727-e8d0173dc341	5eed0002-5eed-4000-8000-000000000015
da3c71e8-4c18-4b99-9727-e8d0173dc341	5eed0002-5eed-4000-8000-000000000019
da3c71e8-4c18-4b99-9727-e8d0173dc341	5eed0002-5eed-4000-8000-000000000023
da3c71e8-4c18-4b99-9727-e8d0173dc341	5eed0002-5eed-4000-8000-000000000027
da3c71e8-4c18-4b99-9727-e8d0173dc341	5eed0002-5eed-4000-8000-000000000031
da3c71e8-4c18-4b99-9727-e8d0173dc341	5eed0002-5eed-4000-8000-000000000035
da3c71e8-4c18-4b99-9727-e8d0173dc341	5eed0002-5eed-4000-8000-000000000039
da3c71e8-4c18-4b99-9727-e8d0173dc341	5eed0002-5eed-4000-8000-000000000043
\.

COPY public.property_groups (id, name, kind, note, active, created_at) FROM stdin;
0bf2544e-2a56-413e-b73a-e262e48fab83	Elm Hill Holdings	portfolio	Test data: make-ready seed	t	2026-11-30 18:58:48.168678+00
112e6be8-b2a4-488c-8b10-5e2cd562ec12	Riverbend Portfolio	portfolio	Test data: make-ready seed	t	2026-11-30 18:58:47.975553+00
1e6522c7-1992-4753-8462-2e6cea50c6ea	Central Valley	group	Test data: make-ready seed	t	2026-11-30 18:58:49.16752+00
4aab185f-b818-4aa6-ba27-2bf20b0f6cd8	Calloway Square	portfolio	Test data: make-ready seed	t	2026-11-30 18:58:48.967526+00
da3c71e8-4c18-4b99-9727-e8d0173dc341	Northgate Portfolio	portfolio	Test data: make-ready seed	t	2026-11-30 18:58:48.772602+00
\.

COPY public.rec_settings (id, default_assignee, updated_at, updated_by) FROM stdin;
t	Test Assignee	2026-12-15 21:36:18.531+00	06b66987-a0f0-4531-ae8b-5c8d7658ff67
\.

COPY public.renewal_settings (id, recipients, days_before_start, days_incumbent_due, days_others_due, business_days_only, reminders_active, hurdle_small_pct, hurdle_mid_pct, hurdle_large_pct, band_small_max, band_mid_max, updated_at, hurdle_bands, broker_reply_to, notice_nudges_active) FROM stdin;
t	{renewals@test.novaportal.invalid}	40	21	7	t	f	10.00	8.00	5.00	20000.00	50000.00	2026-11-15 16:20:57.723065+00	[{"pct": 10, "upTo": 20000}, {"pct": 8, "upTo": 50000}, {"pct": 5, "upTo": null}]	office@test.novaportal.invalid	f
\.

COPY public.rm_properties (location_id, property_id, location_name, short_name, name, is_property, marked_by, marked_at, seen_at, gone_at, billing_name, owner_name, unit_count) FROM stdin;
900	1	Test location	TEST1	10 Example Street	t	\N	\N	2026-11-18 13:28:54.825988+00	\N	\N	\N	\N
900	101	Test location	ELM42	42 Elm Street	t	\N	\N	2026-11-18 09:40:00+00	\N	\N	\N	\N
900	102	Test location	OAKRDG	Oak Ridge Apartments	t	\N	\N	2026-11-18 09:40:00+00	\N	\N	\N	\N
900	103	Test location	CHSTNT	118-124 Chestnut Street	t	\N	\N	2026-11-18 09:40:00+00	\N	\N	\N	\N
900	104	Test location	WMAIN	West Main Street Residences	t	\N	\N	2026-11-18 09:40:00+00	\N	\N	\N	\N
900	105	Test location	ALDEN	Alden Court	t	\N	\N	2026-11-18 09:40:00+00	\N	\N	\N	\N
900	106	Test location	SDEANE	Silas Invented person 51	t	\N	\N	2026-11-18 09:40:00+00	\N	\N	\N	\N
900	107	Test location	ACTON	15 Acton Place	t	\N	\N	2026-11-18 09:40:00+00	\N	\N	\N	\N
900	108	Test location	LISBON	Lisbon Terrace	t	\N	\N	2026-11-18 09:40:00+00	\N	\N	\N	\N
900	109	Test location	WTHRS	Invented person 52	t	\N	\N	2026-11-18 09:40:00+00	\N	\N	\N	\N
900	110	Test location	WHTMR	Invented person 53	t	\N	\N	2026-11-18 09:40:00+00	\N	\N	\N	\N
900	111	Test location	MAPLE7	7 Maple Avenue	t	\N	\N	2026-11-18 09:40:00+00	\N	\N	\N	\N
900	112	Test location	FRMGTN	Farmington Avenue Lofts	t	\N	\N	2026-11-18 09:40:00+00	\N	\N	\N	\N
900	113	Test location	PARKSD	Parkside Village at Colt Park	t	\N	\N	2026-11-18 09:40:00+00	\N	\N	\N	\N
900	114	Test location	BRDST	Broad Street Apartments	t	\N	\N	2026-11-18 09:40:00+00	\N	\N	\N	\N
900	115	Test location	ZION	231 Zion Street	t	\N	\N	2026-11-18 09:40:00+00	\N	\N	\N	\N
900	116	Test location	CPTL	Capitol Avenue Flats	t	\N	\N	2026-11-18 09:40:00+00	\N	\N	\N	\N
900	117	Test location	ASYLM	Invented person 55 Residences	t	\N	\N	2026-11-18 09:40:00+00	\N	\N	\N	\N
900	118	Test location	WOODLD	Woodland Street Townhomes	t	\N	\N	2026-11-18 09:40:00+00	\N	\N	\N	\N
900	119	Test location	SIGRNY	Sigourney Square	t	\N	\N	2026-11-18 09:40:00+00	\N	\N	\N	\N
900	120	Test location	ALBNY	1450 Albany Avenue	t	\N	\N	2026-11-18 09:40:00+00	\N	\N	\N	\N
900	121	Test location	BLMFLD	Invented person 56	t	\N	\N	2026-11-18 09:40:00+00	\N	\N	\N	\N
900	122	Test location	BRSTL	Invented person 58 Lofts	t	\N	\N	2026-11-18 09:40:00+00	\N	\N	\N	\N
900	123	Test location	MRDN	Meriden Heights	t	\N	\N	2026-11-18 09:40:00+00	\N	\N	\N	\N
900	124	Test location	MDLTN	Invented person 62	t	\N	\N	2026-11-18 09:40:00+00	\N	\N	\N	\N
900	125	Test location	MNCHR	Manchester Green	t	\N	\N	2026-11-18 09:40:00+00	\N	\N	\N	\N
900	126	Test location	NBRIT	88 Arch Street	t	\N	\N	2026-11-18 09:40:00+00	\N	\N	\N	\N
900	127	Test location	STANLY	Stanley Quarter Apartments	t	\N	\N	2026-11-18 09:40:00+00	\N	\N	\N	\N
900	128	Test location	EHART	East Hartford Gardens	t	\N	\N	2026-11-18 09:40:00+00	\N	\N	\N	\N
900	129	Test location	BURNSD	Burnside Avenue Apartments	t	\N	\N	2026-11-18 09:40:00+00	\N	\N	\N	\N
900	130	Test location	PROSPT	501-509 Prospect Avenue	t	\N	\N	2026-11-18 09:40:00+00	\N	\N	\N	\N
900	131	Test location	FAIRVW	Fairview Terrace	t	\N	\N	2026-11-18 09:40:00+00	\N	\N	\N	\N
900	132	Test location	LONGV	The Residences at Long View Hill, Buildings A through D	t	\N	\N	2026-11-18 09:40:00+00	\N	\N	\N	\N
900	133	Test location	CMMRCL	Commercial Street Garden Apartments and Townhouses	t	\N	\N	2026-11-18 09:40:00+00	\N	\N	\N	\N
900	134	Test location	WSHTN	Washington Street Victorian	t	\N	\N	2026-11-18 09:40:00+00	\N	\N	\N	\N
900	135	Test location	GRNWD	Greenwood Court	t	\N	\N	2026-11-18 09:40:00+00	\N	\N	\N	\N
900	136	Test location	HLLSD	Hillside Avenue Apartments	t	\N	\N	2026-11-18 09:40:00+00	\N	\N	\N	\N
900	137	Test location	BLUHLS	Blue Invented person 63	t	\N	\N	2026-11-18 09:40:00+00	\N	\N	\N	\N
900	138	Test location	MNTGM	Montgomery Invented person 64 Units	t	\N	\N	2026-11-18 09:40:00+00	\N	\N	\N	\N
900	139	Test location	RVRSD	Riverside Drive Duplexes	t	\N	\N	2026-11-18 09:40:00+00	\N	\N	\N	\N
900	140	Test location	PINE	17 Pine Street	t	\N	\N	2026-11-18 09:40:00+00	\N	\N	\N	\N
900	141	Test location	CDRHL	Cedar Hill Apartments	t	\N	\N	2026-11-18 09:40:00+00	\N	\N	\N	\N
900	142	Test location	HMSTD	Homestead Avenue Rowhouses	t	\N	\N	2026-11-18 09:40:00+00	\N	\N	\N	\N
900	143	Test location	NOVAHQ	Nova Realty Management Office	t	\N	\N	2026-11-18 09:40:00+00	\N	\N	\N	\N
900	144	Test location	VACLOT	Vacant Lot - 300 Park Street	t	\N	\N	2026-11-18 09:40:00+00	\N	\N	\N	\N
900	190	Test location	GENRL	General Ledger - Corporate	f	\N	\N	2026-11-18 09:40:00+00	\N	\N	\N	\N
900	191	Test location	ESCRW	Security Deposit Escrow Holding	f	\N	\N	2026-11-18 09:40:00+00	\N	\N	\N	\N
900	192	Test location	SOLD12	12 Grove Street (sold)	t	\N	\N	2026-09-30 08:40:00+00	2026-10-01 08:40:00+00	\N	\N	\N
900	2	Test location	TEST2	22 Sample Avenue	t	\N	\N	2026-11-18 13:28:54.825988+00	\N	\N	\N	\N
900	3	Test location	TEST3	5 Placeholder Court	t	\N	\N	2026-11-18 13:28:54.825988+00	\N	\N	\N	\N
900	4	Test location	TEST4	Test Office	t	\N	\N	2026-11-18 13:28:54.825988+00	\N	\N	\N	\N
\.

SET session_replication_role = DEFAULT;

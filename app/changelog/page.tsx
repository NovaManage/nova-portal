import { supabaseServer } from '@/lib/supabase/server';
import { fieldReader, tableReader } from '@/lib/permissions/pay-reader';
import { CHANGE_LOG_PAY, CLAIM_LOG_TABLES, redactChangeRow, redactClaimChangeRow } from '@/lib/permissions/redact';
import { CASE_LOG_TABLES, redactCaseChangeRow } from '@/lib/permissions/redact-cases';
import ChangeLogView from './ChangeLogView';
import { holds, isLimited, myPermissions, refusal } from '@/lib/permissions/server';
import { PAGES, TABLE_OWNER } from '@/lib/permissions/pages';
import { CHANGE_SECTIONS, changeLogSection, type ChangeSection } from '@/lib/change-log';
import { Alert, Footnote, Page, PageHead } from '@/components/ui';

export const dynamic = 'force-dynamic';

/**
 * Administration › Change log (owner, Nov 26 2026: moved from Insurance, and it records every section).
 * Each section's changes are a part, and a section's rows show only to someone who also has a page in
 * that section, as the database decides (private.change_log_section, scripts/sql/2026-11-26-change-log-sections.sql).
 */
export default async function ChangeLog() {
  const sb = await supabaseServer();
  const refused = await refusal(sb, 'admin.changelog', 'view');
  if (refused) return <Page template="reading"><PageHead title="Change log" /><Alert tone="info" title={refused} /></Page>;
  // The change log is across every record and property: not shown to a limited person.
  if (await isLimited(sb)) {
    return (
      <Page template="reading">
        <PageHead title="Change log" />
        <Alert tone="info" title="The change log covers every property, so it isn’t shown to people limited to certain properties." />
      </Page>
    );
  }
  const perms = await myPermissions(sb);
  // A section opens with its part and a page of that section's own (the change log itself doesn't count).
  const sectionOpen = (s: ChangeSection) => PAGES.some((pg) => pg.module === s && pg.key !== 'admin.changelog' && holds(perms, pg.key));
  const mine = CHANGE_SECTIONS.filter((s) => holds(perms, s.part) && sectionOpen(s.key));
  const sees = new Set(mine.map((s) => s.key));

  /* How long rows are kept is set in one place, the database (public.change_log_kept_months); the
     nightly job deletes older ones, so the page reads that far back. */
  const { data: kept } = await sb.rpc('change_log_kept_months');
  const months = Number(kept) > 0 ? Number(kept) : null;
  const PAGE = 1000, MAX = 10000;
  const since = new Date();
  since.setMonth(since.getMonth() - (months ?? 12));

  /* The database hands back at most 1,000 rows a request, whatever the request asks for, so the year
     (about 6,000 changes) is read a page at a time, newest first, up to MAX. Before this the page asked
     for 4,000, got 1,000, and its title counted only those. */
  const read = async (db: any, only?: (q: any) => any): Promise<any[]> => {
    const out: any[] = [];
    for (let from = 0; from < MAX; from += PAGE) {
      const q = db.from('v_change_log').select('*').gte('changed_at', since.toISOString());
      const { data, error } = await (only ? only(q) : q).order('changed_at', { ascending: false }).order('id').range(from, from + PAGE - 1);
      if (error || !data) break;
      out.push(...data);
      if (data.length < PAGE) break;
    }
    return out;
  };

  /* Three kinds of row carry a value some people may not see, so the database lets someone read them
     with their own session only when they hold all of it:
       - payroll rows show rates and pay before and after: every pay figure and the rate columns;
       - a claim's rows show the adjuster's email and phone: Claims and both fields;
       - a case's rows show its balances and what Rent Manager said (Tenant identity): both parts.
     For anyone else who may see the section they are read for them here, after that check, and stripped
     of what they may not see (lib/permissions/redact). The section's own check comes first every time. */
  const [own, reader, claimReader, caseReader] = await Promise.all([
    read(sb),
    fieldReader(sb, 'admin.changelog.payroll', CHANGE_LOG_PAY),
    tableReader(sb, 'claims'),
    fieldReader(sb, 'admin.changelog.collections', ['collections.cases.balances', 'collections.cases.identity']),
  ]);
  const isPayroll = (r: any) => changeLogSection(r?.table_name) === 'payroll';
  const isClaim = (r: any) => CLAIM_LOG_TABLES.includes(String(r?.table_name ?? ''));
  const isCase = (r: any) => CASE_LOG_TABLES.includes(String(r?.table_name ?? ''));
  // Read for them on the server only within a section they may see.
  const payServed = sees.has('payroll') && !reader.refused && !reader.full;
  const claimServed = sees.has('insurance') && !claimReader.refused && !claimReader.full;
  const caseServed = sees.has('collections') && !caseReader.refused && !caseReader.full;

  let data: any[] = own.filter((r) => sees.has(changeLogSection(r.table_name)))
    // Without Claims, no claims rows at all, whatever the own read returned.
    .filter((r) => !isClaim(r) || (!claimReader.refused && claimReader.full))
    .filter((r) => !(payServed && isPayroll(r)) && !(caseServed && isCase(r)));
  const [payRows, claimRows, caseRows] = await Promise.all([
    payServed ? read(reader.db, (q) => q.like('table_name', 'payroll\\_%')) : [],
    claimServed ? read(claimReader.db, (q) => q.in('table_name', CLAIM_LOG_TABLES)) : [],
    caseServed ? read(caseReader.db, (q) => q.in('table_name', CASE_LOG_TABLES)) : [],
  ]);
  data = [...data,
    ...payRows.map((r) => redactChangeRow(r, reader.perms)),
    ...claimRows.map((r) => redactClaimChangeRow(r, claimReader.perms)),
    ...caseRows.map((r) => redactCaseChangeRow(r, caseReader.perms))]
    .sort((a, b) => String(b.changed_at).localeCompare(String(a.changed_at)))
    .slice(0, MAX);

  /* A part at None hides its rows here too (security review H2): Pay runs › Billing's tables (the
     owner bills posted to Rent Manager) for someone without it. */
  const billingTables = [...TABLE_OWNER].filter(([, part]) => part === 'payroll.runs.billing').map(([t]) => t);
  if (!holds(reader.perms, 'payroll.runs.billing', 'view')) data = data.filter((r: any) => !billingTables.includes(String(r.table_name)));
  data = data.map((r) => ({ ...r, section: changeLogSection(r.table_name) }));

  return (
    <Page template="list">
      <ChangeLogView rows={data as any} capped={data.length >= MAX} sections={mine.map((s) => ({ key: s.key, label: s.label }))} />
      <Footnote>
        Written by the database itself, not the app, so it records edits made anywhere, including directly in Supabase.
        Nobody can edit or delete these rows; {months
          ? <>they are kept {months} months, and the database deletes older ones every night.</>
          : <>the database deletes old rows every night.</>}
        {' '}Every section is recorded. For Collections and Compliance that is what people change (cases, review decisions,
        make-ready plans, crews, move-out reasons, setup), not the readings Rent Manager and AppWork send every morning.
        Entries marked &ldquo;Automatic&rdquo; have no person behind them: the portal&rsquo;s own jobs, sign-in times the portal records
        itself (left out unless &ldquo;Show sign-in times&rdquo; is ticked), and the first load of the old sheet.
        A bulk action (taking a policy live writes a dozen accrual entries) shows as one entry.
        {data.length >= MAX && <> The period holds more than {MAX.toLocaleString('en-US')} changes; the newest {MAX.toLocaleString('en-US')} are shown.</>}
      </Footnote>
    </Page>
  );
}

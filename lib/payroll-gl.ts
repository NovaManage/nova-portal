/**
 * Step 10: the general ledger in Rent Manager.
 *
 * Read, never written: the portal posts bills and charges, and the ledger is imported by
 * hand (see rm-posting-rules). What the portal does is
 *  - ask Fingercheck for its ledger file (the "RM2 - Rent Manager" ledger, by its code),
 *  - rebuild the same ledger from the checks, with the setup learned from the last ledger
 *    already in Rent Manager, so there is a file to import even when Fingercheck has none,
 *  - and read Nova South's journals for the check date: every check's journal and the
 *    ACH, tied to the checks, and Fingercheck's file account by account against them. The
 *    step is done when they all tie.
 *
 * Server-only. Called by the step's button and by the watcher.
 */

import { fingercheckGet, fingercheckGeneralLedger } from '@/lib/fingercheck';
import { withRm, rmConfigured } from '@/lib/rm-client';
import {
  type GlCheck, type GlJournal, type GlMap, type GlLayout, learnGlMap, mergeMaps, rebuildGl, tieGl, retirementOnWages,
  isPayrollJournal, parseGlFile, layoutOf, fileAgainstJournals, r2,
} from '@/lib/payroll-gl-core';

export const GL_CODE_KEY = 'fc_gl_code';
/** How Fingercheck's own file writes the bank and the property, kept from the last file it handed over. */
export const GL_LAYOUT_KEY = 'gl_layout';
const DAY = 24 * 60 * 60 * 1000;
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso.slice(0, 10)}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10);

/** Fingercheck's checks for one date, with their deductions and taxes, as the ledger sees them. */
async function checksOn(date: string) {
  const [c, d] = await Promise.all([
    fingercheckGet('checks', 'v1/Reports/GetAllPayrollChecksForDateRange', { startDate: date, endDate: date }),
    fingercheckGet('check_details', 'v1/Reports/GetAllPayrollCheckDetailsForDateRange', { startDate: date, endDate: date }),
  ]);
  if (!Array.isArray(c.body)) throw new Error(`Fingercheck’s checks for ${date}: HTTP ${c.status ?? 'no response'}`);
  if (!Array.isArray(d.body)) throw new Error(`Fingercheck’s check lines for ${date}: HTTP ${d.status ?? 'no response'}`);
  const ded = new Map<string, Record<string, number>>();
  const tax = new Map<string, Record<string, number>>();
  for (const x of d.body as any[]) {
    const into = x.RecordType === 'D' ? ded : x.RecordType === 'T' ? tax : null;
    if (!into) continue;
    const k = String(x.CheckHeaderID);
    const code = String(x.Code).trim();
    const m = into.get(k) ?? {};
    m[code] = r2((m[code] ?? 0) + Number(x.Amount ?? 0));
    into.set(k, m);
  }
  const iso = (v: unknown) => String(v ?? '').slice(0, 10);
  const checks: (GlCheck & { run: number | null; void: boolean })[] = (c.body as any[]).map((x) => ({
    headerId: Number(x.CheckHeaderID),
    number: x.CheckNumber ? String(x.CheckNumber) : x.VoucherNumber ? String(x.VoucherNumber) : null,
    name: String(x.LastFirst ?? '').trim(),
    cc1: String(x.cc1Code ?? '').trim(),
    cc2: String(x.cc2Code ?? '').trim(),
    periodBegin: iso(x.PeriodBegin),
    periodEnd: iso(x.PeriodEnd),
    gross: Number(x.GrossAmount ?? 0),
    net: Number(x.NetPay ?? 0),
    /* The deposit part is what was not paid on paper. */
    dd: x.NetCheckAmount == null ? null : r2(Number(x.NetPay ?? 0) - Number(x.NetCheckAmount)),
    eeTax: Number(x.TotalEmployeeTaxes ?? 0),
    erTax: Number(x.TotalEmployerTaxes ?? 0),
    deductions: ded.get(String(x.CheckHeaderID)) ?? {},
    taxCodes: tax.get(String(x.CheckHeaderID)) ?? {},
    run: x.RunNumber == null ? null : Number(x.RunNumber),
    void: Boolean(x.VoidCheckNumber),
  }));
  return checks.filter((x) => !x.void);
}

const toJournal = (j: any): GlJournal => ({
  id: Number(j.JournalID), reference: String(j.Reference ?? ''), comment: String(j.Comment ?? ''),
  date: String(j.TransactionDate ?? '').slice(0, 10), createdAt: j.CreateDate ?? null, createdBy: j.CreateUserID ?? null,
  lines: (j.Details ?? []).map((l: any) => ({ account: l.GLAccountID == null ? null : Number(l.GLAccountID),
    amount: Number(l.Amount ?? 0), comment: String(l.Comment ?? '') })),
});

export type GlResult = {
  checkDate: string;
  period: string;
  runNumbers: number[];
  checks: number;
  /** Checks in the same Fingercheck run for another period, and whether their department is billed to owners. */
  otherPeriod: { name: string; number: string | null; period: string; gross: number; dept: string; position: string; billed: boolean }[];
  tie: ReturnType<typeof tieGl>;
  rebuilt: { journals: GlJournal[]; gaps: string[]; learnedFrom: string | null; unexplained: string[] };
  retirement: ReturnType<typeof retirementOnWages>;
  /** The 401(k) liability, for the correcting journal. */
  retirementLiability: number | null;
  /** The journal that already moved it, when there is one: same date, a 401K- reference, the same total onto the liability. */
  retirementFixed: { journalId: number | null; reference: string } | null;
  /** Employee tax withheld that the tax service does not pay, on this ledger. */
  notInService: { codes: string[]; amount: number; people: string[]; account: number | null };
  /** Fingercheck's own file against Rent Manager, when Fingercheck handed it over. */
  fileCheck: ReturnType<typeof fileAgainstJournals> | null;
  accounts: Record<string, { number: string; name: string }>;
  /** The account the ACH pays out of, written by name in the file. */
  bank: number | null;
  /** Where employee tax withheld is credited (2099). */
  withholding: number | null;
  layout: GlLayout;
  importedByName: string | null;
  locationId: number;
  property: string;
};

/**
 * Work the step out for one run and keep it. Returns the error in words when it cannot,
 * and keeps the last good result when a read fails.
 */
export async function checkGl(db: any, runId: string, by: string | null = null): Promise<{ ok: true; result: GlResult } | { ok: false; error: string }> {
  const [{ data: run }, { data: snap0 }, { data: guide }] = await Promise.all([
    db.from('payroll_runs').select('id, run_type, payroll_periods(starts_on, ends_on)').eq('id', runId).maybeSingle(),
    db.from('payroll_fc_snapshots').select('mode, check_date').eq('run_id', runId).order('pulled_at', { ascending: false }).limit(1).maybeSingle(),
    db.from('payroll_run_guide').select('state').eq('run_id', runId).maybeSingle(),
  ]);
  if (!run) return { ok: false, error: 'No such run.' };
  /* A commission run's checks are found on its own (lib/payroll-commission-fc): its ledger is
     the commission special payroll's, on that payroll's check date — the same steps from there. */
  const processed = (run as any).run_type === 'commission' ? (guide as any)?.state?.commission?.processed ?? null : null;
  const snap = processed?.checks?.checkDate ? { mode: 'actual', check_date: processed.checks.checkDate } : snap0;
  if (snap?.mode !== 'actual' || !snap?.check_date) return { ok: false, error: 'The payroll is not processed yet, so there is no ledger to look for.' };
  if (!rmConfigured()) return { ok: false, error: 'Rent Manager is not connected.' };
  const date = String(snap.check_date).slice(0, 10);
  const per = (run as any).payroll_periods;
  const [{ data: loc }, { data: depts }, { data: codeRow }, { data: layoutRow }, { data: had }] = await Promise.all([
    db.from('payroll_rm_mappings').select('location_id, location_name')
      .eq('kind', 'location').eq('portal_key', 'Nova').not('confirmed_at', 'is', null).maybeSingle(),
    db.from('payroll_departments').select('code, bill_group'),
    db.from('payroll_settings').select('value').eq('key', GL_CODE_KEY).maybeSingle(),
    db.from('payroll_settings').select('value').eq('key', GL_LAYOUT_KEY).maybeSingle(),
    db.from('payroll_gl').select('fc_file, fc_file_base64, fc_error').eq('run_id', runId).maybeSingle(),
  ]);
  if (!loc?.location_id) return { ok: false, error: 'Nova South’s Rent Manager location is not confirmed (Payroll setup → Rent Manager).' };
  const locationId = Number(loc.location_id);

  try {
    const all = await checksOn(date);
    /* The ledger is one payroll run's: this period's checks and anything else Fingercheck
       paid in the same run that day (a late check for an earlier period goes in with them). */
    const mine = all.filter((c) => c.periodBegin === per.starts_on && c.periodEnd === per.ends_on);
    if (!mine.length) return { ok: false, error: `Fingercheck has no checks dated ${date} for this period.` };
    const runs = [...new Set(mine.map((c) => c.run).filter((n): n is number => n != null))];
    const checks = all.filter((c) => !runs.length || c.run == null || runs.includes(c.run));

    const read = await withRm(async (rm) => {
      const fields = 'JournalID,Reference,Comment,TransactionDate,Amount,CreateDate,CreateUserID,Details';
      const embed = { embeds: 'Details' };
      const today = (await rm.getAll('Journals', locationId, { fields, ...embed, filters: `TransactionDate,eq,${date}` })).map(toJournal);
      /* The last ledger before this one, to learn Fingercheck's setup from. */
      const before = await rm.getAll('Journals', locationId, { fields: 'JournalID,TransactionDate,Comment',
        filters: `Reference,eq,ACH;TransactionDate,bt,(${addDays(date, -45)},${addDays(date, -1)})` });
      const prev = before.map(toJournal).filter((j) => isPayrollJournal({ ...j, reference: 'ACH' }))
        .sort((a, b) => b.date.localeCompare(a.date))[0]?.date ?? null;
      const prevJournals = prev ? (await rm.getAll('Journals', locationId, { fields, ...embed, filters: `TransactionDate,eq,${prev}` })).map(toJournal) : [];
      const ids = [...new Set([...today, ...prevJournals].flatMap((j) => j.lines.map((l) => l.account)).filter((x): x is number => x != null))];
      const accounts = ids.length ? await rm.getAll('GLAccounts', locationId, { fields: 'GLAccountID,Reference,Name',
        filters: `GLAccountID,in,(${ids.join(',')})` }) : [];
      const creator = today.filter(isPayrollJournal).map((j) => j.createdBy).find((x) => x != null) ?? null;
      const user = creator != null ? (await rm.getAll('Users', locationId, { fields: 'UserID,Name', filters: `UserID,eq,${creator}` }))[0] : null;
      const props = await rm.getAll('Properties', locationId, { fields: 'PropertyID,ShortName,Name', filters: 'ShortName,eq,Nova' });
      return { today, prev, prevJournals, accounts, user, short: String(props[0]?.ShortName ?? 'Nova'),
        propertyName: String(props[0]?.Name ?? 'Nova Realty Management LLC') };
    }, { waitMs: 15_000 });

    /* Learn from the ledger before; the rebuild for this date uses only that. This ledger's
       own booking, once it is in, says what Fingercheck's setup is now. */
    let learned: GlMap | null = null;
    let unexplained: string[] = [];
    if (read.prev) {
      const prevChecks = await checksOn(read.prev);
      const l = learnGlMap(prevChecks, read.prevJournals, read.prev);
      learned = l.map; unexplained = l.unexplained;
    }
    const rebuilt = learned ? rebuildGl(checks, learned, date) : { journals: [], gaps: ['No earlier ledger in Rent Manager to learn Fingercheck’s setup from'] };
    const tie = tieGl(checks, read.today, rebuilt.journals.length ? rebuilt.journals : null);
    const own = tie.imported ? learnGlMap(checks, read.today, date).map : null;
    const now = mergeMaps(learned, own);
    const retirement = own ? retirementOnWages(checks, now) : [];
    const liability = Object.entries(now.ded).find(([k, v]) => /^401K/i.test(k) && typeof v === 'number')?.[1] as number | undefined;
    const accounts: GlResult['accounts'] = {};
    for (const a of read.accounts) accounts[String(a.GLAccountID)] = { number: String(a.Reference ?? ''), name: String(a.Name ?? '') };
    const kept = now.notInService;
    const notInService = {
      codes: kept,
      account: kept.map((code) => now.taxAcct[code]).find((x) => x != null) ?? now.eeTax,
      amount: r2(checks.reduce((t, c) => t + kept.reduce((s, code) => s + (c.taxCodes?.[code] ?? 0), 0), 0)),
      people: checks.filter((c) => kept.some((code) => (c.taxCodes?.[code] ?? 0) > 0))
        .map((c) => `${c.name.split(',').reverse().join(' ').trim()} (check ${c.number ?? '?'})`),
    };
    const billedDept = new Map<string, boolean>(((depts ?? []) as any[]).map((d) => [String(d.code), Boolean(d.bill_group)]));

    /* Fingercheck's own file, when the ledger code is set. A refusal is kept, in words. */
    const code = String(codeRow?.value ?? '').trim();
    let fc: Record<string, unknown> = {};
    let fileText: string | null = had?.fc_file && !had.fc_file_base64 ? had.fc_file : null;
    if (code && runs.length && !had?.fc_file) {
      const f = await fingercheckGeneralLedger(code, date, runs[0]);
      fc = f.error ? { fc_error: f.error, fc_tried_at: new Date().toISOString() }
        : { fc_file: f.text ?? f.base64, fc_file_type: f.contentType, fc_file_name: f.fileName, fc_file_base64: Boolean(f.base64),
          fc_error: null, fc_tried_at: new Date().toISOString() };
      if (f.text) fileText = f.text;
    } else if (!code) fc = { fc_error: null };

    /* The file, read: against Rent Manager, and its layout kept for the rebuilds to follow. */
    let layout: GlLayout | null = null;
    try { layout = layoutRow?.value ? JSON.parse(layoutRow.value) : null; } catch { layout = null; }
    let fileCheck: GlResult['fileCheck'] = null;
    if (fileText) {
      try {
        const rows = parseGlFile(fileText);
        const byNumber = new Map(Object.entries(accounts).map(([id, a]) => [a.number, Number(id)]));
        const byName = new Map(Object.entries(accounts).map(([id, a]) => [a.name.trim().toLowerCase(), Number(id)]));
        fileCheck = fileAgainstJournals(rows, read.today,
          (label) => (/^\d+$/.test(label) ? byNumber.get(label) : byName.get(label.trim().toLowerCase())) ?? null);
        const seen = layoutOf(rows);
        if (seen && JSON.stringify(seen) !== JSON.stringify(layout)) {
          layout = seen;
          await db.from('payroll_settings').upsert({ key: GL_LAYOUT_KEY, value: JSON.stringify(seen), updated_at: new Date().toISOString() },
            { onConflict: 'key' });
        }
      } catch (e: any) {
        fileCheck = { lines: 0, references: 0, unknown: [String(e?.message ?? e).slice(0, 200)], diffs: [], ok: false };
      }
    }
    const bank = now.bank;
    const result: GlResult = {
      checkDate: date,
      period: `${per.starts_on} – ${per.ends_on}`,
      runNumbers: runs,
      checks: checks.length,
      otherPeriod: checks.filter((c) => !mine.includes(c)).map((c) => ({ name: c.name, number: c.number,
        period: `${c.periodBegin} – ${c.periodEnd}`, gross: c.gross, dept: c.cc1, position: c.cc2,
        billed: billedDept.get(c.cc1) ?? false })),
      tie,
      rebuilt: { journals: rebuilt.journals, gaps: rebuilt.gaps, learnedFrom: learned?.from ?? null, unexplained },
      retirement,
      retirementLiability: liability ?? null,
      retirementFixed: (() => {
        const owed = r2(retirement.reduce((t, x) => t + x.amount, 0));
        const j = owed > 0 && liability != null ? read.today.find((x) => /^401K-/i.test(x.reference)
          && x.lines.some((l) => l.account === liability && Math.abs(l.amount + owed) < 0.005)) : null;
        return j ? { journalId: j.id ?? null, reference: j.reference } : null;
      })(),
      notInService,
      fileCheck,
      accounts,
      bank,
      withholding: now.eeTax,
      layout: layout ?? { bankLabel: bank != null ? accounts[String(bank)]?.name ?? null : null,
        bankProperty: read.propertyName, property: read.propertyName, short: read.short },
      importedByName: read.user ? String(read.user.Name ?? '') : null,
      locationId,
      property: read.short,
    };

    const { error } = await db.from('payroll_gl').upsert({ run_id: runId, check_date: date, checked_at: new Date().toISOString(),
      checked_by: by, result, ...fc }, { onConflict: 'run_id' });
    if (error) return { ok: false, error: `Could not keep the result: ${error.message}` };
    return { ok: true, result };
  } catch (e: any) {
    return { ok: false, error: String(e?.message ?? e).slice(0, 300) };
  }
}

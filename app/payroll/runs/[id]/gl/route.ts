import { NextResponse } from 'next/server';
import { supabaseServer } from '@/lib/supabase/server';
import { glCsv, periodComment, type GlJournal } from '@/lib/payroll-gl-core';
import { payReader } from '@/lib/permissions/pay-reader';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/**
 * Step 10's files, each in the layout Rent Manager's import takes (Fingercheck's RM2 file):
 *  - `?f=fingercheck`: Fingercheck's own general ledger, as its API handed it over;
 *  - `?f=rebuilt`: the portal's rebuild of it from the checks;
 *  - `?f=fix401k`: the journal that moves 401(k) the ledger put back on wages to the 401(k)
 *    liability, the same correction as the 2026 restatement's.
 * All three come from what the last look at Step 10 kept; nothing is fetched.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const which = new URL(req.url).searchParams.get('f');
  const sb = await supabaseServer();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  /* Every one of these files is the checks themselves — each person's gross, net, taxes and
     deductions — and a ledger with them taken out could not be imported. So they are only
     for someone who holds every pay figure, who reads them with their own session. */
  const reader = await payReader(sb);
  if (reader.refused) return NextResponse.json({ error: reader.refused }, { status: 403 });
  if (!reader.full) {
    return NextResponse.json({ error: 'The general ledger shows each person\u2019s pay, which you don\u2019t have access to. '
      + 'Ask someone who can see individual pay to download it.' }, { status: 403 });
  }
  const { data: row } = await sb.from('payroll_gl')
    .select('check_date, result, fc_file, fc_file_type, fc_file_name, fc_file_base64').eq('run_id', id).maybeSingle();
  if (!row) return NextResponse.json({ error: 'Step 10 has not looked for the general ledger yet.' }, { status: 404 });
  const date = String(row.check_date ?? '').slice(0, 10);
  const csv = (body: string, name: string) => new NextResponse(body, { headers: {
    'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name.replace(/"/g, '')}"` } });

  if (which === 'fingercheck') {
    if (!row.fc_file) return NextResponse.json({ error: 'Fingercheck has not handed over its ledger file for this run.' }, { status: 404 });
    const body = row.fc_file_base64 ? Buffer.from(row.fc_file, 'base64') : row.fc_file;
    return new NextResponse(body, { headers: {
      'Content-Type': row.fc_file_type || 'application/octet-stream',
      'Content-Disposition': `attachment; filename="${(row.fc_file_name || `Fingercheck general ledger ${date}.csv`).replace(/"/g, '')}"`,
    } });
  }

  const r: any = row.result ?? {};
  const accounts = new Map<number, { number: string; name: string }>(
    Object.entries(r.accounts ?? {}).map(([k, v]: any) => [Number(k), v]));
  const layout = r.layout ?? { bankLabel: null, bankProperty: 'Nova Realty Management LLC', property: 'Nova Realty Management LLC', short: r.property ?? 'Nova' };

  if (which === 'fix401k') {
    const moves = (r.retirement ?? []) as { account: number; amount: number }[];
    if (!moves.length) return NextResponse.json({ error: 'This ledger put no 401(k) on wages: there is nothing to correct.' }, { status: 404 });
    if (r.retirementLiability == null) return NextResponse.json({ error: 'The 401(k) liability account is not known from this ledger.' }, { status: 404 });
    const [y, m, d] = date.split('-');
    const p = String(r.period ?? '').split(' – ');
    const period = p.length === 2 ? periodComment(p[0], p[1]) : '';
    const total = Math.round(moves.reduce((t, x) => t + x.amount, 0) * 100) / 100;
    const journal: GlJournal = { reference: `401K-${m}${d}${y}`, date,
      comment: `401K deductions to ${accounts.get(r.retirementLiability)?.number ?? '2098'} (imported to wages) - payroll ${period}`,
      lines: [
        ...moves.map((x) => ({ account: x.account, amount: x.amount,
          comment: `401KRP credited to ${accounts.get(x.account)?.number ?? x.account} on the GL import` })),
        { account: r.retirementLiability, amount: -total, comment: `401K withheld ${period}` },
      ] };
    return csv(glCsv([journal], accounts, layout, r.bank ?? null), `401K correction ${date}.csv`);
  }

  /* NY SDI and PFL withheld this year onto the withholding account, before they had a
     liability of their own: one journal moving it, from Fingercheck's own check lines.
     `to` is the new account's number, which has to exist in Rent Manager. */
  if (which === 'nyreclass') {
    const url = new URL(req.url);
    const to = String(url.searchParams.get('to') ?? '').trim();
    const codes = (url.searchParams.get('codes') ?? (r.notInService?.codes ?? []).join(',')).split(',').map((s) => s.trim()).filter(Boolean);
    const from = accounts.get(r.withholding)?.number;
    if (!/^\d+$/.test(to)) return NextResponse.json({ error: 'Say which account it moves to: ?to=<account number>.' }, { status: 400 });
    if (!codes.length || !from) return NextResponse.json({ error: 'This ledger shows no tax kept off the tax service to move.' }, { status: 404 });
    const { fingercheckGet } = await import('@/lib/fingercheck');
    const year = date.slice(0, 4);
    const byDate = new Map<string, number>();
    for (let m = 1; m <= Number(date.slice(5, 7)); m++) {
      const start = `${year}-${String(m).padStart(2, '0')}-01`;
      const last = new Date(Date.UTC(Number(year), m, 0)).toISOString().slice(0, 10);
      const end = last < date ? last : date;
      const res = await fingercheckGet('check_details', 'v1/Reports/GetAllPayrollCheckDetailsForDateRange', { startDate: start, endDate: end });
      if (!Array.isArray(res.body)) return NextResponse.json({ error: `Fingercheck’s check lines for ${start} – ${end}: HTTP ${res.status ?? 'no response'}` }, { status: 502 });
      for (const x of res.body as any[]) {
        if (x.RecordType !== 'T' || !codes.includes(String(x.Code).trim())) continue;
        const d = String(x.CheckDate ?? '').slice(0, 10);
        byDate.set(d, Math.round(((byDate.get(d) ?? 0) + Number(x.Amount ?? 0)) * 100) / 100);
      }
    }
    const dates = [...byDate.keys()].sort();
    const total = Math.round(dates.reduce((t, d) => t + byDate.get(d)!, 0) * 100) / 100;
    if (url.searchParams.get('summary')) return NextResponse.json({ codes, from, to, total, byCheckDate: Object.fromEntries(dates.map((d) => [d, byDate.get(d)])) });
    const us = (d: string) => `${d.slice(5, 7)}/${d.slice(8, 10)}/${d.slice(0, 4)}`;
    const amt = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const cell = (s: unknown) => (s === '' || s == null ? '' : `"${String(s).replace(/"/g, '""')}"`);
    const memo = `${codes.join(' and ')} withheld ${us(dates[0] ?? date)} - ${us(date)}, moved from ${from} to ${to}`;
    const row = (acct: string, debit: number, credit: number, detail: string) => [acct, layout.property, layout.short, '', us(date),
      debit ? amt(debit) : '', credit ? amt(credit) : '', `NYDBL-${year}`, memo, detail].map(cell).join(',') + ',,,,,';
    const lines = [['GL Acct Number', 'Property Name', 'Prop Short Name', 'Unit Name', 'Date', 'Debit Amount', 'Credit Amount',
      'Reference', 'Journal Memo', 'Detail Memo'].map(cell).join(',') + ',,,,,',
      ...dates.map((d) => row(from, byDate.get(d)!, 0, `${codes.join('+')} on the checks of ${us(d)}`)),
      row(to, 0, total, `${codes.join('+')} withheld in ${year} to ${us(date)}`)];
    return csv(lines.join('\r\n') + '\r\n', `NY SDI-PFL reclass ${year} to ${date}.csv`);
  }

  const journals = r.rebuilt?.journals ?? [];
  if (!journals.length) return NextResponse.json({ error: 'There was no earlier ledger to rebuild this one from.' }, { status: 404 });
  return csv(glCsv(journals, accounts, layout, r.bank ?? null), `General ledger ${date} (rebuilt by the portal).csv`);
}

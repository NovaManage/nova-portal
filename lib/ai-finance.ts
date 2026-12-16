/**
 * Reading a premium finance agreement, and holding it against what the portal
 * already believes.
 *
 * The agreement is the document the office reconciles by hand: a down payment,
 * a count of instalments, an amount, a first due date, a finance charge, and a
 * schedule of policies the note covers. All of it is typed into the portal
 * today, and a digit typed wrong is not visible until a payment does not tie.
 *
 * So the reading only reads. The comparison underneath is arithmetic done in
 * code — the model is never asked whether two numbers are the same, because a
 * model that says "close enough" about a finance charge is worse than nothing.
 */

import { ask, type AskResult } from '@/lib/ai';
import { fmtMoney } from '@/components/ui/format';

export const FINANCE_READING_VERSION = 1;

export type FinanceReading = {
  finance_company: string | null;
  agreement_number: string | null;
  /** The whole premium the note is written against. */
  total_premium: number | null;
  down_payment: number | null;
  amount_financed: number | null;
  finance_charge: number | null;
  apr: number | null;
  total_of_payments: number | null;
  installment_count: number | null;
  installment_amount: number | null;
  first_due_date: string | null;
  /** The policies the note lists, as the schedule prints them. */
  policies: { policy_number: string; carrier: string | null; premium: number | null }[];
  not_stated: string[];
  summary: string;
};

const text = (description: string) => ({ type: 'string', description });
const figure = (description: string) => ({
  type: 'string',
  description: `${description} Digits only — no currency sign, no commas. Empty when the `
    + 'document does not state it.',
});
const obj = (props: Record<string, unknown>) => ({
  type: 'object', additionalProperties: false,
  required: Object.keys(props), properties: props,
});

const SCHEMA = obj({
  finance_company: text('The lender named on the agreement, not the broker.'),
  agreement_number: text('The note or account number.'),
  total_premium: figure('The total premium the note is written against.'),
  down_payment: figure('The cash down payment.'),
  amount_financed: figure('The amount financed, after the down payment.'),
  finance_charge: figure('The finance charge — the cost of spreading it.'),
  apr: figure('The annual percentage rate, as a number of percent.'),
  total_of_payments: figure('The total of the instalments.'),
  installment_count: figure('How many instalments.'),
  installment_amount: figure('Each instalment, where they are equal.'),
  first_due_date: text('YYYY-MM-DD, or empty.'),
  policies: {
    type: 'array',
    description: 'The schedule of policies the note covers, one row each.',
    items: obj({
      policy_number: text('As printed.'),
      carrier: text('As printed, or empty.'),
      premium: figure('The premium shown against this policy.'),
    }),
  },
  not_stated: {
    type: 'array', description: 'What the office would need and this document does not give.',
    items: { type: 'string' },
  },
  summary: text('Two sentences at most, plain English.'),
});

const SYSTEM = `You read premium finance agreements for a New York landlord's own
office — the note a broker writes so a year's premium can be paid monthly.

Rules:

1. Report only what the document prints. Where a figure is not on the page, leave it
   empty. Never infer a finance charge from other numbers, and never total anything.
2. The finance company is the lender whose name is on the note — not the brokerage
   that arranged it and not the carrier.
3. The schedule of policies is whatever rows the note lists, even when it lists one.
   Copy policy numbers exactly, spaces and all.
4. A figure is digits only. Dates are YYYY-MM-DD.
5. not_stated is for what the office needs and the page does not answer: no first due
   date, no instalment count, a schedule that names no carrier, a late charge rule the
   document refers to but does not state.`;

export async function readFinanceAgreement(input: {
  text?: string;
  pdfBase64?: string;
  fileName: string;
  context?: string;
  ref?: { table: string; id: string | null };
}): Promise<AskResult<FinanceReading>> {
  const content: any[] = [];
  if (input.pdfBase64) {
    content.push({
      type: 'document',
      source: { type: 'base64', media_type: 'application/pdf', data: input.pdfBase64 },
    });
  }
  content.push({
    type: 'text',
    text: [
      `File: ${input.fileName}`,
      input.context ? `\nWhat the portal already records:\n${input.context}` : '',
      input.text ? `\n--- the document's text ---\n${input.text}` : '',
    ].join('\n'),
  });

  const res = await ask<any>({
    purpose: 'finance_read',
    system: SYSTEM,
    content,
    schema: SCHEMA,
    maxTokens: 4000,
    effort: 'medium',
    ref: input.ref,
  });

  return { ...res, data: normalise(res.data) };
}

const str = (v: unknown): string | null => {
  const s = String(v ?? '').trim();
  return !s || /^(not stated|none|n\/a|unknown)$/i.test(s) ? null : s;
};
const num = (v: unknown): number | null => {
  const s = String(v ?? '').replace(/[$,\s%]/g, '');
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};

function normalise(r: any): FinanceReading {
  return {
    finance_company: str(r.finance_company),
    agreement_number: str(r.agreement_number),
    total_premium: num(r.total_premium),
    down_payment: num(r.down_payment),
    amount_financed: num(r.amount_financed),
    finance_charge: num(r.finance_charge),
    apr: num(r.apr),
    total_of_payments: num(r.total_of_payments),
    installment_count: num(r.installment_count),
    installment_amount: num(r.installment_amount),
    first_due_date: str(r.first_due_date),
    policies: (r.policies ?? []).map((p: any) => ({
      policy_number: String(p.policy_number ?? '').trim(),
      carrier: str(p.carrier),
      premium: num(p.premium),
    })).filter((p: any) => p.policy_number),
    not_stated: (r.not_stated ?? []).filter(Boolean),
    summary: String(r.summary ?? '').trim(),
  };
}

/* ------------------------------------------- what the portal already holds */

export type FinanceCheck = {
  item: string;
  document: string;
  portal: string;
  agrees: boolean | null;
};

const money = (n: number | null | undefined) => fmtMoney(n);

const same = (a: number | null, b: number | null) =>
  a == null || b == null ? null : Math.abs(a - b) < 0.005;

/**
 * The agreement against the record, line by line.
 *
 * Every comparison here is done in code. A cent of difference on a finance
 * charge is a real difference, and only arithmetic can be trusted to say so.
 */
export function checkFinanceAgainstPortal(
  read: FinanceReading,
  terms: {
    agreement_number?: string | null; down_payment?: number | null;
    installment_count?: number | null; installment_amount?: number | null;
    first_installment_date?: string | null; finance_fee?: number | null;
    apr?: number | null; agreement_total_premium?: number | null;
    covers_premium?: number | null;
  } | null,
  /** The payments the portal has scheduled against this note. */
  scheduled: { count: number; total: number } | null,
): FinanceCheck[] {
  if (!terms) return [];
  const n = (v: any) => (v == null ? null : Number(v));
  const rows: FinanceCheck[] = [
    { item: 'Agreement number',
      document: read.agreement_number ?? '—',
      portal: terms.agreement_number ?? '—',
      agrees: read.agreement_number && terms.agreement_number
        ? read.agreement_number.replace(/\s/g, '').toLowerCase()
          === terms.agreement_number.replace(/\s/g, '').toLowerCase()
        : null },
    { item: 'Premium financed',
      document: money(read.total_premium),
      portal: money(n(terms.agreement_total_premium) ?? n(terms.covers_premium)),
      agrees: same(read.total_premium,
        n(terms.agreement_total_premium) ?? n(terms.covers_premium)) },
    { item: 'Down payment',
      document: money(read.down_payment), portal: money(n(terms.down_payment)),
      agrees: same(read.down_payment, n(terms.down_payment)) },
    { item: 'Finance charge',
      document: money(read.finance_charge), portal: money(n(terms.finance_fee)),
      agrees: same(read.finance_charge, n(terms.finance_fee)) },
    { item: 'APR',
      document: read.apr == null ? '—' : `${read.apr}%`,
      portal: terms.apr == null ? '—' : `${Number(terms.apr)}%`,
      agrees: same(read.apr, n(terms.apr)) },
    { item: 'Instalments',
      document: read.installment_count == null ? '—' : String(read.installment_count),
      portal: terms.installment_count == null ? '—' : String(terms.installment_count),
      agrees: same(read.installment_count, n(terms.installment_count)) },
    { item: 'Each instalment',
      document: money(read.installment_amount), portal: money(n(terms.installment_amount)),
      agrees: same(read.installment_amount, n(terms.installment_amount)) },
    { item: 'First due',
      document: read.first_due_date ?? '—',
      portal: terms.first_installment_date ?? '—',
      agrees: read.first_due_date && terms.first_installment_date
        ? read.first_due_date === terms.first_installment_date : null },
  ];

  if (scheduled && read.total_of_payments != null) {
    rows.push({
      item: 'Payments scheduled',
      document: `${read.installment_count ?? '?'} totalling `
        + money(read.total_of_payments),
      portal: `${scheduled.count} totalling ${money(scheduled.total)}`,
      agrees: null,
    });
  }
  return rows;
}

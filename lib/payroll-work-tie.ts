/**
 * A person paid by the job (the tub man, a painter): what Fingercheck pays them against the jobs
 * the run includes, to the cent. Pure, so the rule is tested without a database
 * (scripts/test-appwork-paint.mts).
 *
 * Jobs marked "paid outside the portal" do not count towards it: Fingercheck has to pay exactly
 * what the included jobs pay (owner, Dec 8 2026, after one run where the painters were paid in the
 * payroll and their owners back-charged by hand: "the portal has to match Fingercheck to the penny,
 * because this is a one off and should not happen again").
 */

export type WorkTie = { label: string; note: string; expected: number; billed: number; difference: number; ok: boolean };

const r2 = (n: number) => Math.round(n * 100) / 100;
const many = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`;

export function workPayTie(o: {
  label: string;
  /** What Fingercheck pays the person, in dollars. */
  paid: number;
  /** What the included jobs pay at the rates. */
  owed: number;
  /** How many jobs are included in this run. */
  included: number;
  /** "tub" or "unit paint", for the words. */
  job: { one: string; many: string };
  /** What to do when it does not tie, said after the figures. */
  fix: string;
}): WorkTie {
  const paid = r2(o.paid), owed = r2(o.owed);
  const difference = r2(paid - owed);
  const included = o.included ? `${many(o.included, o.job.one, o.job.many)} included at the rates` : `no ${o.job.many} included`;
  if (Math.abs(difference) < 0.005) {
    return { label: o.label, note: included, expected: owed, billed: paid, difference: 0, ok: true };
  }
  return { label: o.label,
    note: `${included}; Fingercheck pays ${paid.toFixed(2)}${o.included ? `, the included ones ${owed.toFixed(2)}` : ''}. ${o.fix}`,
    expected: owed, billed: paid, difference, ok: false };
}

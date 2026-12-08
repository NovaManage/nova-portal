/**
 * A person paid by the job (the tub man, a painter): what Fingercheck pays them against the jobs
 * the run includes. Pure, so the rule is tested without a database (scripts/test-appwork-paint.mts).
 *
 * A job marked "paid outside the portal" on this run is one the office paid in this payroll and
 * billed to its owner by hand (owner, Dec 8 2026: the two painters were paid in the payroll and
 * their owners back-charged manually). It has no rate recorded, so the portal cannot price it: what
 * Fingercheck pays beyond the included jobs is taken as those jobs' pay, said in the note, and
 * billed to no owner. Before this, the check told the office to mark the jobs paid outside the
 * portal and then still failed when they did, which held the posting to Rent Manager.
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
  /** How many of their jobs are marked paid outside the portal on this run. */
  settled: number;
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
  /* Only pay beyond the included jobs can be theirs: paying less than the included jobs is a
     difference whatever else was marked. */
  if (o.settled > 0 && difference > 0) {
    return { label: o.label,
      note: `${included}; ${many(o.settled, o.job.one, o.job.many)} marked paid outside the portal on this run. `
        + `The $${difference.toFixed(2)} Fingercheck pays beyond ${o.included ? 'the included ones' : 'that'} is taken as their pay, `
        + 'and the portal bills no owner for them.',
      expected: paid, billed: paid, difference: 0, ok: true };
  }
  return { label: o.label,
    note: `${included}; Fingercheck pays ${paid.toFixed(2)}${o.included ? `, the included ones ${owed.toFixed(2)}` : ''}. ${o.fix}`,
    expected: owed, billed: paid, difference, ok: false };
}

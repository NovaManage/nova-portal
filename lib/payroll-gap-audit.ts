import { fmtMoney } from '@/components/ui/format';
/**
 * A guided audit of one contractor the Preview register does not match: the steps the office
 * follows to find out why, one at a time (owner, Dec 7 2026: "I need you to replicate that in the
 * portal so I can do it myself later and not take me to a page that has a ton of information").
 *
 * The steps are the ones an audit of the Dec 2026 flags went through, in the order that finds the
 * cause quickest:
 *
 *  1. What was flagged: the register's pay against the punches', and which way the gap goes.
 *  2. Punches from before this pay period: earlier punches the pull brought in. When they are the
 *     whole gap, the register is right and the punches are not this run's to pay.
 *  3. Pay on the register that is never on a punch: holiday pay and on-call. Both are standard and
 *     never on the contractor back bill, so they explain a gap rather than raise one.
 *  4. This period's punches, day by day, against the register's hours: hours the register does not
 *     pay, or pays without a punch.
 *  5. What to do: the cause found, and the one fix for it.
 *
 * Pure: it reads the working the register step already holds (lib/preview-register
 * contractorDifferences), so the audit can never say something the step does not.
 */

export type AuditLine = { date: string; code: string; job: string; hours: number; amount: number; carried?: boolean };
export type AuditInput = {
  name: string; register: number; punches: number; difference: number;
  registerHours: number; punchHours: number;
  lines: AuditLine[];
  /** The register's own pay types against the punches', in cents (only with the register PDF). */
  byType?: { name: string; register: number; punches: number; registerHours: number; punchHours: number }[] | null;
  explained?: boolean; accepted?: boolean; fromRegister?: boolean;
};
export type AuditTone = 'ok' | 'look' | 'info';
export type AuditStep = {
  key: 'flag' | 'earlier' | 'register_only' | 'days' | 'fix';
  title: string;
  tone: AuditTone;
  /** One or two plain sentences: what this step found. */
  says: string[];
  /** What to check yourself, in Fingercheck or here, when there is something to check. */
  check?: string | null;
  /** The few rows this step is about, when it is about rows. */
  rows?: { label: string; hours: number | null; amount: number; note?: string }[];
};
export type AuditCause = 'earlier' | 'register_only' | 'held' | 'typed_in' | 'rate' | 'none';
export type Audit = { steps: AuditStep[]; cause: AuditCause; fix: string };

const r2 = (n: number) => Math.round(n * 100) / 100;
// The size of a gap: the words around it say which way (more, less), so no brackets.
const usd = (n: number) => fmtMoney(Math.abs(n));
const hrs = (n: number) => `${r2(n)} h`;
const usDay = (d: string) => { const [y, m, dd] = d.split('-'); return y && m && dd ? `${Number(m)}/${Number(dd)}/${y}` : d; };
/** Five cents: the allowance the register step gives a contractor's gap. */
const NEAR = 0.05;
const EXPECTED = new Set(['Holiday', 'On-call']);

export function gapAudit(w: AuditInput, period: { start: string; end: string }): Audit {
  const gap = r2(Number(w.difference ?? 0));
  const less = gap < 0;
  const first = w.name;
  const lines = (w.lines ?? []).map((l) => ({ ...l, hours: Number(l.hours ?? 0), amount: Number(l.amount ?? 0) }));
  const steps: AuditStep[] = [];

  /* 1 · The flag, in one sentence. */
  steps.push({
    key: 'flag', title: 'What was flagged', tone: Math.abs(gap) <= NEAR ? 'ok' : 'look',
    says: [
      `Fingercheck’s Preview register pays ${first} ${usd(w.register)} for ${hrs(w.registerHours)}. `
        + `Their punches come to ${usd(w.punches)} for ${hrs(w.punchHours)}.`,
      Math.abs(gap) <= NEAR ? 'They match, so there is nothing to find.'
        : less ? `So the register pays ${usd(gap)} less than the punches. Either some punches are not this run’s to pay, or hours are being held back.`
        : `So the register pays ${usd(gap)} more than the punches. Something is paid that is not on a punch.`,
    ],
  });

  /* 2 · Punches from before this pay period. */
  const earlier = lines.filter((l) => l.carried || (l.date && (l.date < period.start || l.date > period.end)));
  const earlierPay = r2(earlier.reduce((t, l) => t + l.amount, 0));
  const earlierHours = r2(earlier.reduce((t, l) => t + l.hours, 0));
  const earlierIsGap = earlier.length > 0 && less && Math.abs(earlierPay + gap) <= NEAR;
  const earlierInGap = earlier.length > 0 && less && !earlierIsGap && earlierPay > 0 && earlierPay <= Math.abs(gap) + NEAR;
  steps.push({
    key: 'earlier', title: 'Punches from before this pay period',
    tone: !earlier.length ? 'ok' : earlierIsGap || earlierInGap ? 'look' : 'info',
    says: !earlier.length
      ? [`Every punch counted is inside this pay period (${usDay(period.start)} to ${usDay(period.end)}). Nothing older was pulled in.`]
      : [`${earlier.length} punch${earlier.length === 1 ? '' : 'es'} from before ${usDay(period.start)} ${earlier.length === 1 ? 'was' : 'were'} counted with this run: `
          + `${hrs(earlierHours)}, ${usd(earlierPay)}. The portal brings in an earlier punch only when it looks like an adjustment no earlier check paid.`,
        earlierIsGap ? `They are the whole gap: the register does not pay them. Most likely they were paid on an earlier check already, so they are not this run’s.`
          : earlierInGap ? `They are ${usd(earlierPay)} of the ${usd(gap)} gap.`
          : 'The register pays them, so they are not the problem here.'],
    check: earlier.length && (earlierIsGap || earlierInGap)
      ? `In Fingercheck, open ${first}’s time card for ${[...new Set(earlier.map((l) => usDay(l.date)))].join(', ')} and see whether those hours were on an earlier check.`
      : null,
    rows: earlier.map((l) => ({ label: `${usDay(l.date)} · ${l.code}${l.job ? ` · job ${l.job}` : ''}`, hours: l.hours, amount: l.amount,
      note: 'Earlier period' })),
  });

  /* 3 · Pay on the register that is never on a punch. */
  const types = w.byType ?? null;
  const expected = (types ?? []).filter((t) => EXPECTED.has(t.name) && t.register > t.punches);
  const expectedPay = r2(expected.reduce((t, x) => t + (x.register - x.punches), 0) / 100);
  const typedIn = (types ?? []).filter((t) => !EXPECTED.has(t.name) && t.register > 0 && t.punches === 0);
  /* Money on a pay type the punches have, with no hours behind it: an amount typed in at Payroll Entry as, say,
     Regular 1 with no hours (Dec 7 2026: four $700.00 Regular 1 lines at 0 hours on one contractor's register). */
  const flat = (types ?? []).filter((t) => !EXPECTED.has(t.name) && t.punches > 0 && t.register - t.punches > 100
    && Math.abs(t.registerHours - t.punchHours) < 0.02);
  const flatPay = r2(flat.reduce((t, x) => t + x.register - x.punches, 0) / 100);
  const typedPay = r2(typedIn.reduce((t, x) => t + x.register, 0) / 100) + flatPay;
  steps.push({
    key: 'register_only', title: 'Pay on the register that is not on any punch',
    tone: !types ? 'info' : typedIn.length || flat.length ? 'look' : 'ok',
    says: !types
      ? ['This register file has no pay types (the .xls Check Register), so the portal cannot split the register’s pay by type. Load the Payroll Preview Register (PDF) to see it.']
      : [
          expected.length
            ? `${expected.map((t) => `${t.name === 'Holiday' ? 'Holiday pay' : 'On-call'} ${usd((t.register - t.punches) / 100)}`).join(' and ')}: `
              + 'standard pay typed in at Payroll Entry or from expense requests. It is never on a punch and never on the contractor back bill, so it is not a problem.'
            : 'No holiday pay or on-call on the register.',
          typedIn.length
            ? `Also on the register and on no punch: ${typedIn.map((t) => `${t.name} ${usd(t.register / 100)}`).join(', ')}. That was typed in at Payroll Entry.`
            : '',
          flat.length
            ? `${flat.map((t) => `${t.name}: ${usd((t.register - t.punches) / 100)} more on the register with no more hours`).join('; ')}. `
              + 'That is an amount typed in at Payroll Entry with no hours, not a punch.'
            : '',
        ].filter(Boolean),
    check: typedIn.length || flat.length ? `In Fingercheck › Payroll Entry, find ${[...typedIn, ...flat].map((t) => t.name).join(', ')} `
      + `amounts with no hours on ${first}’s check and confirm Nova means to pay them.` : null,
    rows: (types ?? []).filter((t) => Math.abs(t.register - t.punches) > 1).map((t) => ({
      label: t.name, hours: r2(t.registerHours - t.punchHours) || null, amount: r2((t.register - t.punches) / 100),
      note: EXPECTED.has(t.name) ? 'Expected' : t.punches === 0 ? 'Register only' : t.register === 0 ? 'Punches only' : 'Differs' })),
  });

  /* 4 · This period's punches against the register's hours. */
  const inPeriod = lines.filter((l) => !earlier.includes(l));
  const days = new Map<string, { hours: number; amount: number }>();
  for (const l of inPeriod) {
    const d = days.get(l.date) ?? { hours: 0, amount: 0 };
    d.hours += l.hours; d.amount += l.amount;
    days.set(l.date, d);
  }
  const inHours = r2(inPeriod.reduce((t, l) => t + l.hours, 0));
  const extraRegHours = r2(expected.reduce((t, x) => t + (x.registerHours - x.punchHours), 0) + typedIn.reduce((t, x) => t + x.registerHours, 0));
  const workedOnRegister = r2(w.registerHours - extraRegHours);
  const short = r2(inHours - workedOnRegister);
  steps.push({
    key: 'days', title: 'This period’s punches, day by day',
    tone: Math.abs(short) < 0.02 ? 'ok' : 'look',
    says: [
      `${days.size} day${days.size === 1 ? '' : 's'} punched in this period, ${hrs(inHours)} in all. The register pays ${hrs(workedOnRegister)} of worked time`
        + `${extraRegHours ? ` (its ${hrs(w.registerHours)} less ${hrs(extraRegHours)} of holiday, on-call or typed-in pay)` : ''}.`,
      Math.abs(short) < 0.02 ? 'The hours match.'
        : short > 0 ? `${hrs(short)} on the time cards is not on the register: taken off at Payroll Entry, or held for a later payroll.`
        : `The register pays ${hrs(-short)} more than the time cards have.`,
    ],
    check: Math.abs(short) >= 0.02
      ? `In Fingercheck › Payroll Entry, compare ${first}’s hours with the days below.` : null,
    rows: [...days.entries()].sort((a, b) => a[0].localeCompare(b[0]))
      .map(([d, v]) => ({ label: usDay(d), hours: r2(v.hours), amount: r2(v.amount) })),
  });

  /* 5 · The cause, and the one fix for it. */
  let cause: AuditCause = 'none';
  let fix = 'Nothing to fix: the register and the punches agree.';
  if (Math.abs(gap) <= NEAR || w.explained || w.fromRegister) {
    cause = Math.abs(gap) <= NEAR ? 'none' : 'register_only';
    fix = Math.abs(gap) <= NEAR ? fix
      : w.accepted ? 'Already accepted as it is, with a reason: nothing more to do.'
      : 'Explained already (holiday pay or on-call on the register, or marked as on-call): nothing more to do.';
  } else if (earlierIsGap || earlierInGap) {
    cause = 'earlier';
    fix = `Pull from Fingercheck again (Step 1). The portal now matches earlier punches to earlier checks by the hour, so punches already paid stay out. `
      + `If ${usd(earlierPay)} of earlier punches is still here after the pull, and Fingercheck shows them paid on an earlier check, accept the gap as `
      + '“already paid on an earlier check”. If they were never paid, they belong on this check: add them at Payroll Entry and load the register again.';
  } else if (!less && Math.abs(r2(expectedPay - gap)) <= NEAR) {
    cause = 'register_only';
    fix = 'Holiday pay and on-call explain the whole gap: nothing to fix.';
  } else if (!less && (typedIn.length || flat.length)) {
    cause = 'typed_in';
    fix = `Confirm the ${usd(typedPay)} typed in at Payroll Entry is right. If it is a mistake, take it off at Payroll Entry and load the register again. `
      + 'If it is pay Nova gives and does not bill (a bonus, a reimbursement), accept it with that reason. If an owner should pay it, it needs a punch with a job code instead.';
  } else if (less && short > 0) {
    cause = 'held';
    fix = `Find the ${hrs(short)} in Fingercheck › Payroll Entry. If it was taken off or held for a later payroll on purpose, accept the gap with that reason; `
      + 'if not, put the hours back, go to Preview again and load the new register.';
  } else if (!less && short < 0) {
    cause = 'typed_in';
    fix = `The register pays ${hrs(-short)} that no punch has. Find them at Payroll Entry: if they are on-call, mark them on-call; if they should be billed, they need a punch with a job code.`;
  } else {
    cause = 'rate';
    fix = `The hours match but the pay does not: check ${first}’s Base rate in Fingercheck for the days in this period. The portal prices each punch at the rate in effect that day.`;
  }
  steps.push({ key: 'fix', title: 'What to do', tone: cause === 'none' || (cause === 'register_only') ? 'ok' : 'look', says: [fix] });

  return { steps, cause, fix };
}

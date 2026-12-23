/**
 * The thirteen steps of a guided contractors & payroll run, as one list.
 *
 * The guide (lib/payroll-guide.ts) works out where each step stands; this is only
 * what the steps are called and in what order, so the overview on the Payroll page,
 * the "What do I do now?" card and the run's own step card all number and name
 * them the same way: "Step 7 of 13 · Approve & process".
 */

import { PHASES } from '@/lib/payroll';

export const GUIDE_STEPS: { key: string; n: number; title: string; line: string }[] = [
  { key: 'start', n: 1, title: 'Start the run',
    line: 'Opens by itself; the 7:00 AM weekday pull from Fingercheck fills it.' },
  { key: 'review', n: 2, title: 'Review time cards',
    line: 'The Payroll reviewer fixes odd punches in Fingercheck and confirms each person; the next pull checks the fixes.' },
  { key: 'tubs', n: 3, title: 'The tubs and unit paints',
    line: 'Each tub job and unit paint finished in AppWork is included in this run, left for the next, or marked paid already.' },
  { key: 'entry', n: 4, title: 'Payroll Entry in Fingercheck',
    line: 'Hand-entered pay, gas, positions and MyCTSavings, from one checklist.' },
  { key: 'register', n: 5, title: 'Load the Preview register',
    line: 'Exported from Fingercheck’s Preview step: the exact figures before processing.' },
  { key: 'figures', n: 6, title: 'Review the back-charges',
    line: 'What each owner will be billed, checked against the register.' },
  { key: 'tovi', n: 7, title: 'Get the payroll approved',
    line: 'The packet goes to the approver; nothing is processed until it is approved.' },
  { key: 'process', n: 8, title: 'Process in Fingercheck',
    line: 'Payroll is processed; the next pull reads the checks and the run moves to final figures.' },
  { key: 'post', n: 9, title: 'Post to Rent Manager',
    line: 'One bill per location and the invoice charges, posted from the run when you press the button.' },
  { key: 'gl', n: 10, title: 'General ledger in Rent Manager',
    line: 'Fingercheck’s general ledger is imported into Nova South; the portal reads it back until it ties.' },
  { key: 'pay', n: 11, title: 'Pay the bills in Rent Manager',
    line: 'Paid from each location’s bank account; the portal ticks each off once Rent Manager shows it paid.' },
  { key: 'wire', n: 12, title: 'Send the wire to Fingercheck',
    line: 'Fingercheck pays the direct deposits once Nova’s wire arrives; emailed each morning and afternoon from the day after processing until ticked.' },
  { key: 'close', n: 13, title: 'Close the run',
    line: 'Everything is kept with the run: what was read, what changed and who did it.' },
];

export const STEP_COUNT = GUIDE_STEPS.length;

export const stepTitle = (key: string) => GUIDE_STEPS.find((s) => s.key === key)?.title ?? key;

/** "Step 7 of 13 · Approve & process" — the step's number in the run and the phase it sits in. */
export function stepLabel(key: string) {
  const s = GUIDE_STEPS.find((x) => x.key === key);
  const phase = PHASES.find((p) => p.steps.includes(key));
  return `${s ? `Step ${s.n} of ${STEP_COUNT}` : 'Step'}${phase ? ` · ${phase.title}` : ''}`;
}

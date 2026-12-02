/**
 * The steps a reminder can be ticked on (owner, Nov 23 2026: "any step in the payroll process"):
 * every step of the regular run, by its key. A commission run has its own steps; a reminder shows
 * on the commission step of the same key where there is one (the approver, processing, posting, the ledger,
 * paying the bills, the wire, closing), and with its wire otherwise. Pure: used on pages and actions.
 */
import { GUIDE_STEPS } from '@/lib/payroll-steps';

export type ReminderStep = typeof GUIDE_STEPS[number]['key'];
export const REMINDER_STEPS = GUIDE_STEPS.map((s) => ({ key: s.key, n: s.n, title: s.title }));
export const isReminderStep = (k: unknown): k is string => REMINDER_STEPS.some((s) => s.key === k);

/** "Payroll Entry in Fingercheck (Step 4)". */
export const reminderStepWords = (k: string) => {
  const s = REMINDER_STEPS.find((x) => x.key === k);
  return s ? `${s.title} (Step ${s.n})` : k;
};

/** The commission run's steps that share a regular step's key. */
const COMMISSION_KEYS = new Set(['tovi', 'process', 'post', 'gl', 'pay', 'wire', 'close']);
/** Which commission step shows a reminder set on a regular step's key. */
export const commissionStepFor = (k: string) => (COMMISSION_KEYS.has(k) ? k : 'wire');

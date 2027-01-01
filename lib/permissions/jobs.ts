/**
 * The jobs on Permissions › Jobs: who does a step, named on screens and in emails. One list, read
 * by the screen (app/users/permissions) and by the action that sets a job (lib/permission-actions),
 * so a job added in one place can never be refused, or left unnamed, in the other.
 */
export const JOBS = [
  { key: 'exception_reviewer', label: 'Exception reviewer', what: 'Answers the daily time-card exceptions and signs off the run.' },
  { key: 'run_preparer', label: 'Run preparer', what: 'Works the pay run and is told when it is waiting.' },
  { key: 'approver', label: 'Approver', what: 'Approves the run from the emailed link. Can be someone without an account.' },
  // Anything that goes wrong is emailed to the Overseer (owner, Dec 22 2026; lib/notify/overseer-watch).
  { key: 'overseer', label: 'Overseer', what: 'Is emailed whenever something goes wrong: a scheduled job that fails, a Compliance read that fails or doesn’t match AppWork. Also gets the weekly security check and the Collections Dashboard’s morning email when something needs a look.' },
  { key: 'inventory_lead', label: 'Inventory lead', what: 'Checks and posts the weekly Inventory run, and gets its email each Monday morning.' },
  // Last month's move-outs, on the 5th (owner, Dec 23 2026; lib/compliance-move-out-report).
  { key: 'move_out_report', label: 'Move-out report', what: 'Is emailed last month’s move-outs on the 5th, or the Monday after a weekend: length of stay, evictions and inspections. Not sent while nobody is chosen. Can be someone without an account.' },
  // Callers nobody has got back to (owner, Jan 1 2027; lib/phone-unreturned).
  { key: 'unreturned_callers', label: 'Unreturned callers', what: 'Is emailed in the afternoon on working days, only when callers have tried twice or more and nobody has got back to them. Not sent while nobody is chosen.' },
] as const;
export type JobKey = (typeof JOBS)[number]['key'];
export const JOB_KEYS: readonly string[] = JOBS.map((j) => j.key);
export const JOB_LABEL: Record<string, string> = Object.fromEntries(JOBS.map((j) => [j.key, j.label]));

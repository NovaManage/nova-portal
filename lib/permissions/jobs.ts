/**
 * The jobs on Permissions › Jobs: who does a step, named on screens and in emails. One list, read
 * by the screen (app/users/permissions) and by the action that sets a job (lib/permission-actions),
 * so a job added in one place can never be refused, or left unnamed, in the other.
 */
export const JOBS = [
  { key: 'exception_reviewer', label: 'Exception reviewer', what: 'Answers the daily time-card exceptions and signs off the run.' },
  { key: 'run_preparer', label: 'Run preparer', what: 'Works the pay run and is told when it is waiting.' },
  { key: 'approver', label: 'Approver', what: 'Approves the run from the emailed link. Can be someone without an account.' },
  { key: 'overseer', label: 'Overseer', what: 'Copied when a step stalls, and gets the weekly security check.' },
  { key: 'inventory_lead', label: 'Inventory lead', what: 'Checks and posts the weekly Inventory run, and gets Inventory’s morning email.' },
] as const;
export type JobKey = (typeof JOBS)[number]['key'];
export const JOB_KEYS: readonly string[] = JOBS.map((j) => j.key);
export const JOB_LABEL: Record<string, string> = Object.fromEntries(JOBS.map((j) => [j.key, j.label]));

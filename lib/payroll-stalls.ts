/**
 * When a run's step has waited past its due time (a "stall"), and the notice that copies the Overseer.
 *
 * Permissions › Jobs promises that the Overseer is "copied when a step stalls" (owner, Dec 15 2026:
 * build it). The due times are the ones the Payroll overview already shows, so the email and the page
 * never disagree about what is late:
 *   - prep: the Prepare steps are open after the Friday before payroll Monday (the period's last day less one);
 *   - approval: the approver's link has waited more than APPROVAL_STALL_H hours unanswered;
 *   - process: the payroll is not processed and its process date has gone by;
 *   - wire: the wire to Fingercheck is not ticked after the day it was due.
 *
 * Each stall is told once per run (`event`, recorded in payroll_notifications_sent): the reminders that
 * repeat (the wire's morning and afternoon emails) keep going to the notice list as before; the Overseer
 * is copied on one notice per stall, not on every repeat. A new approval link that stalls is a new stall.
 * Pure, so it is tested (npm run test:exceptions).
 */

/** Hours the approver's link may wait before it is a stall (the Payroll overview's warning uses the same). */
export const APPROVAL_STALL_H = 3;

export type Stall = { key: string; event: string; step: string; text: string };

type GuideStep = { key: string; n: number; title: string; status: string; data?: any };
type Guide = { steps: GuideStep[]; phases?: { key: string; steps: string[] }[] };

const open = (s: GuideStep | undefined) => Boolean(s && s.status !== 'done' && s.status !== 'skipped');
import { dayWords } from '@/lib/dates';

const dayBefore = (d: string) => new Date(Date.parse(`${d}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

/**
 * The stalls on one open run. `today` is New York's day (todayNY), `now` the moment; `period` the run's
 * pay period. A closed run has none.
 */
export function runStalls(g: Guide | null | undefined, run: { status?: string | null },
  period: { ends_on?: string | null; process_on?: string | null } | null | undefined, today: string, now: Date): Stall[] {
  if (!g || run.status === 'closed') return [];
  const out: Stall[] = [];
  const step = (k: string) => g.steps.find((s) => s.key === k);

  /* Prep: due by the Friday before payroll Monday, the period's last working day. */
  const prepKeys = g.phases?.find((p) => p.key === 'prepare')?.steps ?? g.phases?.[0]?.steps ?? [];
  const prepLeft = g.steps.filter((s) => prepKeys.includes(s.key) && open(s));
  const friday = period?.ends_on ? dayBefore(period.ends_on) : null;
  if (friday && today > friday && prepLeft.length) {
    out.push({ key: 'prep', event: 'stall:prep', step: prepLeft[0].key,
      text: `Prep was due by ${dayWords(friday, { weekday: true })} and ${prepLeft.length} step${prepLeft.length === 1 ? ' is' : 's are'} still open: `
        + prepLeft.map((s) => `Step ${s.n}, ${s.title}`).join('; ') + '.' });
  }

  /* The approval: the link went and has not been answered for APPROVAL_STALL_H hours. Each link is its own stall. */
  const tovi = step('tovi');
  const link = tovi?.data?.link;
  if (open(tovi) && link?.sentAt && !link.answeredAt && !link.stale
    && now.getTime() - Date.parse(link.sentAt) > APPROVAL_STALL_H * 3600_000) {
    out.push({ key: 'approval', event: `stall:approval:${link.sentAt}`, step: 'tovi',
      text: `Step ${tovi!.n}, ${tovi!.title}: the approval link has waited more than ${APPROVAL_STALL_H} hours without an answer.` });
  }

  /* Processing: its process date has gone by and the payroll is not processed. */
  const proc = step('process');
  if (open(proc) && period?.process_on && today > period.process_on) {
    out.push({ key: 'process', event: 'stall:process', step: 'process',
      text: `Step ${proc!.n}, ${proc!.title}: the process date, ${dayWords(period.process_on, { weekday: true })}, has gone by and the payroll is not processed.` });
  }

  /* The wire: not ticked after the day it was due (lib/payroll-wire; off when Fingercheck drafts the account). */
  const wire = step('wire');
  if (open(wire) && wire!.data?.late && !wire!.data?.off) {
    out.push({ key: 'wire', event: 'stall:wire', step: 'wire',
      text: `Step ${wire!.n}, ${wire!.title}: the wire was due ${wire!.data.dueOn ? dayWords(wire!.data.dueOn, { weekday: true }) : 'the day after processing'} and is not ticked as sent.` });
  }
  return out;
}

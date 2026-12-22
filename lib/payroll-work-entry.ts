/**
 * The painters at Payroll Entry (Step 4): what to type in for each, from the unit paints included in
 * this run, as the tub man's line is. Pure, so it is tested without a database (npm run test:paint).
 *
 * Until Dec 22 2026 the painters had no line of their own, and what was typed in for them on the run
 * before was listed to "enter again": another run's paints, another amount.
 */
import type { PaintJob, Painter } from '@/lib/appwork-paint';
import { fmtMoney } from '@/components/ui/format';

const digits = (x: unknown) => String(x ?? '').trim().replace(/^0+/, '');

/** The painters' Fingercheck numbers, to leave last run's pay of theirs out of what is carried forward. */
export const painterNumbers = (painters: Painter[]) => painters.map((p) => digits(p.fcNumber)).filter(Boolean);

/**
 * One line to tick for each painter with paints in this run. The key changes whenever what is included
 * changes, so the tick is asked for again; it goes to everyone who sees the run, so it never says the pay.
 */
export function painterEntries(view: { jobs: Pick<PaintJob, 'status' | 'painter' | 'itemId' | 'unitNumber' | 'type' | 'coats' | 'price'>[]; painters?: Pick<Painter, 'name' | 'fcNumber'>[] }) {
  const by = new Map<string, typeof view.jobs>();
  for (const j of view.jobs) if (j.status === 'included') by.set(j.painter, [...(by.get(j.painter) ?? []), j]);
  return [...by].map(([who, jobs]) => {
    const pay = Math.round(jobs.reduce((t, j) => t + (j.price.pay ?? 0), 0) * 100) / 100;
    const numbered = !view.painters || view.painters.some((p) => p.name === who && digits(p.fcNumber));
    const units = `(${jobs.map((j) => j.unitNumber).slice(0, 8).join(', ')}${jobs.length > 8 ? ', …' : ''})`;
    const rest = `for ${jobs.length} unit paint${jobs.length === 1 ? '' : 's'} ${units}. ${numbered ? 'Step 5 checks the register against it.'
      : 'No Fingercheck number is set for them on the Unit paints page, so Step 5 cannot check it: set it first.'}`;
    return { key: `paint_enter:${jobs.map((j) => `${j.itemId}.${j.type ?? ''}.${j.coats}`).sort().join(',')}`, tick: true,
      pay: ['contractor', 'rateValue'],
      text: `Enter ${who}’s unit paints: ${fmtMoney(pay)} as flat pay ${rest}`,
      plain: `Enter ${who}’s unit paints as flat pay ${rest}` };
  });
}

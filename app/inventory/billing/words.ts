/** Billing's words, shared by the list and one run (a plain module, so the server pages can read them too). */
import { fmtDate } from '@/components/ui/format';

/** A run's name: the week a Monday run bills, or the day a run made now billed up to (owner, Dec 23 2026). */
export const runName = (r: { kind?: string | null; week_start: string; week_end: string }) =>
  r.kind === 'now' ? `Billed now, up to ${fmtDate(r.week_end)}` : `Week of ${fmtDate(r.week_start)}`;
export const RUN_STATUS: Record<string, { label: string; tone: 'ok' | 'info' | 'warn' | 'stop' | 'neutral' }> = {
  prepared: { label: 'Ready to post', tone: 'info' }, posting: { label: 'Posting', tone: 'info' }, posted: { label: 'Posted', tone: 'ok' },
  stopped: { label: 'Stopped', tone: 'stop' }, empty: { label: 'Nothing to bill', tone: 'neutral' },
};
export const POST_KIND: Record<string, string> = { purchase_order: 'Purchase order', vendor_bill: 'Vendor bill', invoice: 'Invoice to a property',
  location_bill: 'Bill in a location', attachment: 'Document attached' };
export const POST_STATE: Record<string, { label: string; tone: 'ok' | 'info' | 'warn' | 'stop' | 'neutral'; line: string }> = {
  posting: { label: 'Posting', tone: 'info', line: 'Rent Manager hasn’t answered yet.' },
  posted: { label: 'Posted', tone: 'ok', line: '' },
  unknown: { label: 'Check in Rent Manager', tone: 'warn', line: 'The answer was lost. Look for it in Rent Manager before anything posts again.' },
  failed: { label: 'Not posted', tone: 'stop', line: 'Rent Manager refused it. Fix the reason, then post the run again.' },
  closed_period: { label: 'Period closed', tone: 'stop', line: 'The month is closed in Rent Manager. Open it there, then post again.' },
  waiting_check: { label: 'Check the first one', tone: 'warn', line: 'The first of its kind in this location. Open it in Rent Manager; if it’s right, confirm it and the rest post.' },
};

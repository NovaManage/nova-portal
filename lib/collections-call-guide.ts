/**
 * What to say on a call at each stage of a case, and the calling rules the
 * portal checks itself (hours, how often, spacing). Safe for the browser.
 */
import { addDays } from '@/lib/collections';

export type CallStage = 'review' | 'ntq' | 'pre_quit' | 'quit' | 'legal' | 'stipulation' | 'reinstating' | 'closed';

const d10 = (v: any) => (v ? String(v).slice(0, 10) : null);

/** Which stage the case was in on a day. */
export function stageAt(c: any, day: string): CallStage {
  const ct = c?.court ?? {};
  if (c?.closed_on && day > d10(c.closed_on)!) return 'closed';
  if (c?.invalid_on && day >= d10(c.invalid_on)!) return 'reinstating';
  const stip = String(ct.stipulation ?? '').toLowerCase() === 'yes' && ct.judgment_on;
  if (stip && day >= d10(ct.judgment_on)!) return 'stipulation';
  if (c?.sent_attorney_on && day >= d10(c.sent_attorney_on)!) return 'legal';
  if (c?.quit_on && day >= d10(c.quit_on)!) return 'quit';
  if (c?.quit_on && day >= addDays(d10(c.quit_on)!, -3)) return 'pre_quit';
  if (c?.issued_on && day >= d10(c.issued_on)!) return 'ntq';
  return 'review';
}

export const STAGE_LABEL: Record<CallStage, string> = {
  review: 'Before the NTQ', ntq: 'NTQ served', pre_quit: 'Before the quit date', quit: 'After the quit date',
  legal: 'With the attorney', stipulation: 'Stipulation', reinstating: 'Reinstating', closed: 'After closing',
};

/** What to say (and not) at each stage — shown on the case and used to read the calls. */
export const STAGE_GUIDE: Record<CallStage, { say: string[]; avoid: string[] }> = {
  review: {
    say: ['Say who you are: your name, Nova Management.', 'State the balance and ask when it will be paid.', 'Offer the ways to pay; log the answer in Rent Manager.'],
    avoid: ['Threatening eviction before a NTQ is decided.', 'Discussing the balance with anyone but the tenant on the lease.'],
  },
  ntq: {
    say: ['Say who you are: your name, Nova Management.', 'The NTQ was served; the balance must be paid in full by the quit date.', 'Payments now are accepted for use and occupancy.'],
    avoid: ['Promising the NTQ will be withdrawn.', 'Negotiating terms or giving legal advice.', 'Calling before 8 AM or after 9 PM.'],
  },
  pre_quit: {
    say: ['“Your balance must be paid in full by [quit date]. If it is not, your case goes to our attorney to file in court, and an eviction stays on your record.”',
      'No answer: call again later the same day (not within 15 minutes), leave a voicemail, then text or email.'],
    avoid: ['Negotiating terms, promising outcomes or giving legal advice.', 'More than 7 calls in 7 days.', 'Leaving balance details on a voicemail others may hear.'],
  },
  quit: {
    say: ['The quit date has passed; the balance is still due in full.', 'The case is being reviewed for the attorney.'],
    avoid: ['Promising the case will stop.', 'Taking a payment plan without approval.'],
  },
  legal: {
    say: ['The case is with our attorney; questions about the case go to the attorney.', 'Payments are accepted for use and occupancy and do not stop the case.'],
    avoid: ['Agreeing to terms, dates or a stipulation — that is the attorney’s.', 'Giving legal advice or telling the tenant what to do in court.'],
  },
  stipulation: {
    say: ['Remind the tenant of the next payment and its date under the court agreement.', 'If a payment is missed, say it was not received.'],
    avoid: ['Changing the agreed schedule — only the attorney can.', 'Promising not to file non-compliance.'],
  },
  reinstating: {
    say: ['The notice to quit was canceled; the tenancy is reinstated.', 'The PM emails the reinstatement letter.'],
    avoid: ['Discussing a new notice before the wait is over.'],
  },
  closed: { say: ['The case is closed.'], avoid: [] },
};

export type CallRule = { key: string; ok: boolean; text: string };

const nyHour = (iso: string) => {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: 'numeric', hour12: false }).formatToParts(new Date(iso));
  return Number(p.find((x) => x.type === 'hour')?.value ?? 0) % 24 + Number(p.find((x) => x.type === 'minute')?.value ?? 0) / 60;
};

/** The rules the portal checks itself, call by call (calls newest first). */
export function callRules(calls: any[], c: any): Map<string, CallRule[]> {
  const out = new Map<string, CallRule[]>();
  const outbound = calls.filter((x) => x.direction === 'out').map((x) => ({ id: String(x.call_id), t: Date.parse(x.at) })).sort((a, b) => a.t - b.t);
  for (const x of calls) {
    const rules: CallRule[] = [];
    if (x.direction === 'out') {
      const h = nyHour(x.at);
      rules.push(h >= 8 && h < 21 ? { key: 'hours', ok: true, text: 'Within calling hours' }
        : { key: 'hours', ok: false, text: 'Outside 8 AM–9 PM' });
      const t = Date.parse(x.at);
      const week = outbound.filter((o) => o.t <= t && o.t > t - 7 * 86400_000).length;
      if (week > 7) rules.push({ key: 'freq', ok: false, text: `${week} calls in 7 days (limit 7)` });
      const prev = outbound.filter((o) => o.t < t).pop();
      if (stageAt(c, String(x.at).slice(0, 10)) === 'pre_quit' && prev && t - prev.t < 15 * 60_000) {
        rules.push({ key: 'spacing', ok: false, text: 'Called again within 15 minutes' });
      }
    }
    out.set(String(x.call_id), rules);
  }
  return out;
}


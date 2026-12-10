/**
 * Leasing: reading 24 months of the leasing inbox to learn how the team answers renters (owner, Dec 10 2026:
 * "Use the portal job to read the leasing inbox"). Pure, so it is tested (scripts/test-leasing-research.mts).
 *
 * Code works out what can be counted: who wrote when, how long the first answer took, whether it came in out of
 * hours. Claude (lib/leasing-research.ts, the light model) reads each conversation, with every address, phone,
 * email and the people's own names taken out first, and answers in categories and invented paraphrases only.
 * What is kept holds no name, address, phone, email or message text (leasing_research_threads).
 */
import { addressesIn, cleanEmail } from '@/lib/leasing-contacts-core';

/** The first day of each month from `n - 1` months before `today`'s month to `today`'s month, oldest first. */
export function monthsBack(today: string, n = 24): string[] {
  const [y, m] = today.split('-').map(Number);
  const out: string[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    out.push(d.toISOString().slice(0, 10));
  }
  return out;
}

/** The month after a month's first day ("2026-12-01" → "2027-01-01"). */
export function nextMonth(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
}

/** Gmail's search for one month's conversations, chats, spam and trash left out. */
export function monthQuery(month: string): string {
  const g = (d: string) => d.replace(/-/g, '/');
  return `after:${g(month)} before:${g(nextMonth(month))} -in:chats -in:spam -in:trash`;
}

/* ------------------------------------------------------------------ a conversation */

export type Mail = { from: string; to: string; at: Date; text: string | null; headers?: Record<string, string> };

const ZILLOW = /@([a-z0-9-]+\.)*(zillow|zillowrentals|zillowgroup|hotpads|trulia)\.com$/i;
const AUTOMATED = /^(no-?reply|do-?not-?reply|notifications?|mailer-daemon|postmaster|alerts?|support|billing|info)@/i;

/** Who wrote a message: the team (the inbox's own domain), Zillow passing on a renter, an automated sender, or someone outside. */
export function sideOf(m: Mail, ownDomain: string): 'team' | 'zillow' | 'automated' | 'outside' {
  const from = addressesIn(m.from)[0] ?? '';
  if (ownDomain && from.endsWith(`@${ownDomain.toLowerCase()}`)) return 'team';
  if (ZILLOW.test(from)) return 'zillow';
  const h = (n: string) => String(m.headers?.[n] ?? '').toLowerCase();
  if (AUTOMATED.test(from) || /telebroad/.test(from) || h('list-unsubscribe') || h('list-id') || /bulk|list|junk/.test(h('precedence'))
    || /auto-(generated|replied)/.test(h('auto-submitted'))) return 'automated';
  return 'outside';
}

/** A weekday between 9 AM and 5 PM in New York is office hours; anything else is out of hours. */
export function outOfHours(at: Date): boolean {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', hourCycle: 'h23' }).formatToParts(at);
  const day = p.find((x) => x.type === 'weekday')?.value ?? '';
  const hour = Number(p.find((x) => x.type === 'hour')?.value ?? 0);
  return day === 'Sat' || day === 'Sun' || hour < 9 || hour >= 17;
}

export type ThreadCount = { messages: number; inbound: number; outbound: number; first_in_at: string | null; first_reply_minutes: number | null;
  after_hours: boolean | null; zillow: boolean; candidate: boolean };

/**
 * What code can count in a conversation: messages each way, when the renter first wrote (a Zillow inquiry counts
 * as the renter's), how many minutes until the team's first answer after it, and whether that first message came
 * in out of hours. A conversation is worth reading (`candidate`) when someone outside, or Zillow, wrote in it and
 * it isn't only automated mail.
 */
export function countThread(mails: Mail[], ownDomain: string): ThreadCount {
  const list = [...mails].sort((a, b) => +a.at - +b.at);
  const sides = list.map((m) => sideOf(m, ownDomain));
  const isIn = (s: string) => s === 'outside' || s === 'zillow';
  const firstIn = list.findIndex((_, i) => isIn(sides[i]));
  const reply = firstIn < 0 ? -1 : list.findIndex((m, i) => i > firstIn && sides[i] === 'team');
  return {
    messages: list.length,
    inbound: sides.filter(isIn).length,
    outbound: sides.filter((s) => s === 'team').length,
    first_in_at: firstIn < 0 ? null : list[firstIn].at.toISOString(),
    first_reply_minutes: reply < 0 ? null : Math.max(0, Math.round((+list[reply].at - +list[firstIn].at) / 60_000)),
    after_hours: firstIn < 0 ? null : outOfHours(list[firstIn].at),
    zillow: sides.includes('zillow'),
    candidate: firstIn >= 0,
  };
}

/* ------------------------------------------------------------------ what Claude may see */

/** The display names in From/To headers ("Jordan Sample <j@x>"), so they can be taken out of the words. */
export function namesIn(headers: string[]): string[] {
  const out = new Set<string>();
  for (const h of headers) {
    for (const m of String(h ?? '').matchAll(/(?:^|,)\s*"?([^"<,@]+?)"?\s*</g)) {
      for (const w of m[1].split(/\s+/)) if (/^[A-Za-zÀ-ÿ'’-]{2,}$/.test(w) && !/^(the|team|leasing|office|nova|realty|management|zillow|rentals?)$/i.test(w)) out.add(w);
    }
  }
  return [...out];
}

/**
 * The words with what identifies anyone taken out: email addresses, web links, phone numbers, long numbers,
 * street addresses and the names in the headers. Rents ($1,250) stay: they are the business's, not a person's.
 */
export function redact(text: string, names: string[] = []): string {
  let t = String(text ?? '');
  t = t.replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[email]');
  t = t.replace(/\bhttps?:\/\/\S+|\bwww\.\S+/gi, '[link]');
  t = t.replace(/(\+?1[\s.-]?)?\(?\b\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/g, '[phone]');
  t = t.replace(/\b\d{1,5}(-\d{1,5})?\s+([A-Z][a-z]+\.?\s){1,3}(St|Street|Ave|Avenue|Rd|Road|Blvd|Boulevard|Dr|Drive|Ln|Lane|Ct|Court|Pl|Place|Way|Ter|Terrace)\b\.?(\s*(#|Apt\.?|Unit)\s*[\w-]+)?/g, '[address]');
  t = t.replace(/\b\d{6,}\b/g, '[number]');
  for (const n of names) t = t.replace(new RegExp(`\\b${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi'), '[name]');
  return t;
}

/**
 * A conversation as Claude reads it: each message as RENTER, ZILLOW (a renter's inquiry passed on), TEAM or OTHER,
 * with the time since the one before, the person's own words only (quoted replies and signatures cut), each
 * redacted. Capped so a long conversation costs no more than a short one.
 */
export function threadForModel(mails: Mail[], ownDomain: string, o: { perMessage?: number; total?: number } = {}): string {
  const list = [...mails].sort((a, b) => +a.at - +b.at);
  const names = namesIn(list.flatMap((m) => [m.from, m.to]));
  const out: string[] = [];
  let prev: Date | null = null;
  for (const m of list) {
    const side = sideOf(m, ownDomain);
    const who = side === 'team' ? 'TEAM' : side === 'zillow' ? 'ZILLOW' : side === 'outside' ? 'RENTER' : 'OTHER';
    const gap = prev ? `+${gapWords(+m.at - +prev)}` : outOfHours(m.at) ? 'out of hours' : 'office hours';
    const words = redact(cleanEmail(m.text ?? '', 8000), names).slice(0, o.perMessage ?? 1500);
    out.push(`${who} (${gap}): ${words}`);
    prev = m.at;
  }
  return out.join('\n\n').slice(0, o.total ?? 6000);
}

/** "3h 12m", "2d 4h", "45m". */
export function gapWords(ms: number): string {
  const min = Math.max(0, Math.round(ms / 60_000));
  if (min < 60) return `${min}m`;
  if (min < 1440) return `${Math.floor(min / 60)}h ${min % 60}m`;
  return `${Math.floor(min / 1440)}d ${Math.floor((min % 1440) / 60)}h`;
}

/* ------------------------------------------------------------------ what Claude answers */

export const TOPICS = ['availability', 'price', 'size', 'location', 'showing', 'application', 'application_status', 'requirements', 'income', 'credit',
  'voucher', 'pets', 'parking', 'utilities', 'move_in_date', 'move_in_money', 'deposit', 'lease_length', 'special_offer', 'accessibility',
  'maintenance_or_tenant_issue', 'other'] as const;

export const RESEARCH_SYSTEM = `You help a property manager learn how its leasing team answers people looking to rent. You read email conversations from the leasing inbox. Identifying details have been replaced with [name], [email], [phone], [address], [link]. Write nothing that could identify anyone: no names, no addresses, no phone numbers, no unit numbers, no quotes. Paraphrases must be invented, in your own words, with any name replaced by an invented one such as Jordan or Casey.

For each conversation, answer in the schema:
- prospect: true only when someone is looking to rent (or their case worker or relative is). False for tenants, vendors, agencies, owners, spam, internal mail.
- For a prospect, what they asked (topics), and how the team answered: whether it answered at all, the tone, how it greets and signs off, what it offered when the unit asked for was gone, how it set up a showing, how it asked for an application, which requirements it stated and how (generic wording, e.g. "income 3x the rent", "no evictions in 5 years"), what the conversation ended with, and one short line on what seemed to work or not.
- paraphrase_renter and paraphrase_team: one invented sentence each in the spirit of what was written. Empty when there is nothing.`;

export const RESEARCH_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['threads'],
  properties: {
    threads: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        required: ['n', 'prospect', 'channel_hint', 'topics', 'team_answered', 'tone', 'greeting', 'sign_off', 'unit_gone', 'offered_instead', 'showing',
          'application', 'requirements', 'spanish', 'outcome', 'lesson', 'paraphrase_renter', 'paraphrase_team'],
        properties: {
          n: { type: 'integer', description: 'The conversation number given.' },
          prospect: { type: 'boolean' },
          channel_hint: { type: 'string', enum: ['zillow', 'website', 'direct_email', 'agency_or_caseworker', 'other'] },
          topics: { type: 'array', items: { type: 'string', enum: [...TOPICS] } },
          team_answered: { type: 'boolean' },
          tone: { type: 'array', items: { type: 'string', enum: ['warm', 'brief', 'formal', 'casual', 'detailed', 'templated', 'pushy', 'unclear', 'apologetic'] } },
          greeting: { type: 'string', enum: ['first_name', 'hi_there', 'formal', 'none', 'other'] },
          sign_off: { type: 'string', enum: ['agent_name', 'team', 'company', 'full_signature', 'none', 'other'] },
          unit_gone: { type: 'boolean', description: 'The unit they asked about was no longer available.' },
          offered_instead: { type: 'string', enum: ['none', 'same_building', 'nearby', 'same_city', 'other_city', 'list_of_units', 'asked_what_they_need', 'not_applicable'] },
          showing: { type: 'string', enum: ['none', 'offered_times', 'asked_for_their_times', 'booked', 'self_show', 'call_to_book', 'link_to_book'] },
          application: { type: 'string', enum: ['none', 'link_sent', 'asked_to_apply_after_showing', 'in_office', 'paper', 'explained_process'] },
          requirements: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['kind', 'stated'],
            properties: { kind: { type: 'string', enum: ['income', 'credit', 'voucher', 'pets', 'deposit', 'fees', 'documents', 'background', 'occupancy', 'other'] },
              stated: { type: 'string', description: 'The rule as stated, generic, under 80 characters, no names or numbers that identify anyone.' } } } },
          spanish: { type: 'boolean' },
          outcome: { type: 'string', enum: ['booked_showing', 'applied', 'no_reply_from_renter', 'renter_lost_interest', 'not_qualified', 'unit_rented', 'unknown'] },
          lesson: { type: 'string', description: 'One short line on what worked or did not, under 140 characters. Empty when nothing stands out.' },
          paraphrase_renter: { type: 'string', description: 'An invented sentence in the spirit of the renter, under 160 characters.' },
          paraphrase_team: { type: 'string', description: 'An invented sentence in the spirit of the team, under 200 characters.' },
        },
      },
    },
  },
} as const;

/**
 * Claude's answer as kept: only the schema's own fields, each string redacted again and cut to its length, so
 * nothing identifying is stored even when an answer slips.
 */
export function keepFacts(x: any, names: string[] = []): Record<string, unknown> {
  const s = (v: unknown, n: number) => redact(String(v ?? ''), names).replace(/\[(email|phone|address|link|number)\]/g, '').replace(/\s+/g, ' ').trim().slice(0, n);
  const pick = (v: unknown, allowed: readonly string[]) => (allowed.includes(String(v)) ? String(v) : 'other');
  return {
    prospect: x?.prospect === true,
    channel_hint: String(x?.channel_hint ?? 'other'),
    topics: (Array.isArray(x?.topics) ? x.topics : []).filter((t: string) => (TOPICS as readonly string[]).includes(t)),
    team_answered: x?.team_answered === true,
    tone: Array.isArray(x?.tone) ? x.tone.slice(0, 5).map(String) : [],
    greeting: String(x?.greeting ?? 'other'), sign_off: String(x?.sign_off ?? 'other'),
    unit_gone: x?.unit_gone === true, offered_instead: String(x?.offered_instead ?? 'not_applicable'),
    showing: String(x?.showing ?? 'none'), application: String(x?.application ?? 'none'),
    requirements: (Array.isArray(x?.requirements) ? x.requirements : []).slice(0, 8)
      .map((r: any) => ({ kind: pick(r?.kind, ['income', 'credit', 'voucher', 'pets', 'deposit', 'fees', 'documents', 'background', 'occupancy', 'other']), stated: s(r?.stated, 80) })),
    spanish: x?.spanish === true, outcome: String(x?.outcome ?? 'unknown'),
    lesson: s(x?.lesson, 140), paraphrase_renter: s(x?.paraphrase_renter, 160), paraphrase_team: s(x?.paraphrase_team, 200),
  };
}

/** What the research may spend on Claude in all, in dollars: well inside the monthly cap. */
export const RESEARCH_BUDGET_USD = 15;

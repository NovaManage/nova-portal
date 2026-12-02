/**
 * Writing the renewal briefs, once a day, with nobody watching.
 *
 * It runs on the same weekday request as the reminders. Two things keep it
 * cheap: a brief is only written for a renewal that is actually in play, and
 * only when the facts underneath it have moved since the last one — the hash
 * is of the facts themselves, so a week of nothing happening costs nothing.
 *
 * Everything the model is given is computed here: premium differences, the
 * switching hurdle, the day counts. It is asked for the words.
 */

import { todayNY } from '@/lib/dates';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { createHash } from 'crypto';
import { writeBrief, BRIEF_VERSION } from '@/lib/ai-brief';
import { AiUnavailable } from '@/lib/ai';
import { hurdlePct, STAGE_LABEL, type Settings } from '@/lib/renewal';
import { businessDaysBetween } from '@/lib/notices';

/** How far ahead a renewal has to be before it is worth a brief. */
const WINDOW_DAYS = 120;
/** A ceiling on one night's writing, so a bad day cannot run away. */
const MAX_PER_RUN = 6;

const money = (n: number | null | undefined) =>
  n == null ? 'not recorded' : `$${Number(n).toLocaleString('en-US',
    { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const today = () => todayNY();
const daysBetween = (a: string, b: string) =>
  Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);

/** A date that has passed reads as having passed, not as a negative number. */
function whenItEnds(expiry: string): string {
  const days = daysBetween(today(), expiry);
  const working = Math.abs(businessDaysBetween(
    days < 0 ? expiry : today(), days < 0 ? today() : expiry));
  return days < 0
    ? `Expired ${expiry} — ${-days} calendar days ago, ${working} working days ago`
    : `Expires ${expiry} — ${days} calendar days away, ${working} working days`;
}
/**
 * Text handed over whole wherever it fits. Notes used to be cut at a fixed
 * length, mid-word, and the brief then reported the cut as a fact — "the text
 * stops there, so the condition is unknown". A note too long to send is ended
 * at a sentence and says so in a way the model is told to ignore.
 */
function whole(raw: unknown, max: number): string {
  const t = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('; '));
  return `${cut.slice(0, end > max * 0.6 ? end + 1 : max).trim()} [rest of note omitted]`;
}

export type BriefRun = {
  ok: boolean;
  checked: number;
  written: number;
  skipped: string[];
  cost: number;
  error?: string;
};

export async function runRenewalBriefs(opts: { dryRun?: boolean } = {}): Promise<BriefRun> {
  const sb = supabaseAdmin();
  if (!sb) return { ok: false, checked: 0, written: 0, skipped: [], cost: 0,
    error: 'No service role key, so the briefs cannot be written.' };

  const { data: settingsRow } = await sb.from('renewal_settings').select('*').maybeSingle();
  const settings = (settingsRow ?? {}) as unknown as Settings;

  const horizon = new Date(Date.now() + WINDOW_DAYS * 86400000).toISOString().slice(0, 10);

  const { data: cycles, error } = await sb.from('renewal_cycles_seen')
    .select(`id, stage, incumbent_premium, decision_note, chosen_quote_id, expiration_date,
             closed_at,
             policies!renewal_cycles_policy_id_fkey (
               id, policy_number, effective_date, expiration_date, total_premium,
               carriers ( name ), brokerages ( name ),
               policy_types ( code, name ),
               policy_allocations ( ended_date, properties ( name ) )
             ),
             renewal_quotes (
               id, is_incumbent, status, premium, taxes_and_fees, coverage,
               additional_insured, quoted_at, valid_until, notes, brokerage_id,
               carriers ( name ), brokerages ( name ), broker_contacts ( name ),
               quote_documents ( file_name, kind, uploaded_at ),
               quote_exclusions ( exclusions ( name, stance ) ),
               quote_sublimits ( amount, sublimits ( name, minimum_amount ) ),
               renewal_comparisons ( findings )
             ),
             renewal_tasks ( label, detail, done_at, sort ),
             renewal_events ( kind, occurred_at, body )`)
    .is('closed_at', null)
    .neq('stage', 'abandoned')
    .lte('expiration_date', horizon)
    .order('expiration_date', { ascending: true });

  if (error) {
    return { ok: false, checked: 0, written: 0, skipped: [], cost: 0, error: error.message };
  }

  const { data: existing } = await sb.from('renewal_briefs').select('cycle_id, fact_hash');
  const hashOf = new Map((existing ?? []).map((b: any) => [b.cycle_id, b.fact_hash]));

  const skipped: string[] = [];
  let written = 0;
  let cost = 0;

  for (const c of (cycles ?? [])) {
    if (written >= MAX_PER_RUN) { skipped.push('reached the nightly ceiling'); break; }

    const facts = factsFor(c, settings);
    const hash = createHash('sha256')
      .update(`${BRIEF_VERSION}\n${facts}`).digest('hex').slice(0, 32);
    if (hashOf.get(c.id) === hash) continue;

    if (opts.dryRun) { written++; continue; }

    try {
      const res = await writeBrief({ facts, db: sb as any,
        ref: { table: 'renewal_cycles', id: c.id } });
      await sb.from('renewal_briefs').upsert({
        cycle_id: c.id, fact_hash: hash, findings: res.data,
        model: res.model, cost_usd: Number(res.cost.toFixed(4)),
        written_at: new Date().toISOString(),
      }, { onConflict: 'cycle_id' });
      written++;
      cost += res.cost;
    } catch (e: any) {
      // A cap reached, or a call that failed: stop rather than hammer it.
      skipped.push(String(e?.message ?? e).slice(0, 160));
      if (e instanceof AiUnavailable) break;
    }
  }

  return { ok: true, checked: (cycles ?? []).length, written, skipped,
    cost: Number(cost.toFixed(4)) };
}

/** Everything the brief is written from, as plain lines. */
function factsFor(c: any, settings: Settings): string {
  const p = c.policies ?? {};
  const expiry = c.expiration_date ?? p.expiration_date;
  const incumbent = c.incumbent_premium == null ? null : Number(c.incumbent_premium);
  const properties = (p.policy_allocations ?? []).filter((a: any) => !a.ended_date)
    .map((a: any) => a.properties?.name).filter(Boolean);

  const lines: string[] = [
    `Policy ${p.policy_number} — ${p.policy_types?.name ?? p.policy_types?.code ?? 'policy'}`,
    `Property: ${properties.join(', ') || 'not recorded'}`,
    `Expiring carrier: ${p.carriers?.name ?? 'not recorded'}, through `
      + `${p.brokerages?.name ?? 'no brokerage recorded'}`,
    whenItEnds(expiry),
    // Never the policy's premium: the brief is shown to everyone on the renewal, and the premium is
    // Policies › Money and accruals (security review H2).
    `Stage: ${STAGE_LABEL[c.stage] ?? c.stage}`,
  ];

  if (incumbent != null) {
    lines.push(`A challenger has to be ${hurdlePct(incumbent, settings)}% cheaper than the `
      + 'incumbent on equivalent cover before Nova would move broker.');
  }

  const quotes = (c.renewal_quotes ?? []);
  const incQ = quotes.find((q: any) => q.is_incumbent);
  lines.push('', `Quotes (${quotes.length}):`);
  for (const q of quotes) {
    const prem = q.premium == null ? null : Number(q.premium);
    const delta = prem != null && incumbent != null ? prem - incumbent : null;
    const pct = delta != null && incumbent ? (delta / incumbent) * 100 : null;
    lines.push(
      `- ${q.brokerages?.name ?? 'unnamed broker'}`
      + `${q.is_incumbent ? ' (incumbent)' : ''}`
      + (!q.is_incumbent && incQ && q.brokerage_id && q.brokerage_id === incQ.brokerage_id
        ? ' (the current broker, on another carrier — choosing it does not change broker, '
          + 'so the switching hurdle does not apply)' : '')
      + `${q.broker_contacts?.name ? `, ${q.broker_contacts.name}` : ''}`
      + ` — carrier ${q.carriers?.name ?? 'not stated'}`
      + `, status ${q.status}`
      + `, premium ${money(prem)}`
      + (delta != null
        ? `, which is ${money(Math.abs(delta))} ${delta < 0 ? 'below' : 'above'} the expiring `
          + `premium (${pct == null ? '' : `${Math.abs(pct).toFixed(1)}%`})`
        : '')
      + `, cover recorded as ${q.coverage ?? 'unknown'}`
      + `, Nova as additional insured: ${q.additional_insured === true ? 'yes'
          : q.additional_insured === false ? 'no' : 'not confirmed'}`
      + (q.valid_until ? `, valid until ${q.valid_until}` : ''),
    );
    const ex = (q.quote_exclusions ?? []).map((x: any) => x.exclusions)
      .filter(Boolean).map((e: any) => `${e.name} (${e.stance})`);
    if (ex.length) lines.push(`  exclusions on it: ${ex.join('; ')}`);
    const short = (q.quote_sublimits ?? []).filter((s: any) =>
      s.amount != null && s.sublimits?.minimum_amount != null
      && Number(s.amount) < Number(s.sublimits.minimum_amount));
    if (short.length) {
      lines.push('  sub-limits under what Nova asks: ' + short.map((s: any) =>
        `${s.sublimits.name} at ${money(Number(s.amount))} against `
        + `${money(Number(s.sublimits.minimum_amount))}`).join('; '));
    }
    const docs = (q.quote_documents ?? []);
    lines.push(docs.length
      ? `  documents attached: ${docs.map((d: any) => `${d.file_name} (${d.kind ?? 'document'}`
          + `${d.uploaded_at ? `, ${String(d.uploaded_at).slice(0, 10)}` : ''})`).join('; ')}`
      : '  documents attached: none');
    if (q.notes) lines.push(`  notes (may be older than the documents): ${whole(q.notes, 4000)}`);
    const cmp = Array.isArray(q.renewal_comparisons) ? q.renewal_comparisons[0]
      : q.renewal_comparisons;
    if (cmp?.findings?.position) {
      lines.push(`  compared with the expiring policy and the other quotes: `
        + whole(cmp.findings.position, 800));
    }
  }

  if (c.decision_note) lines.push('', `Decision recorded: ${c.decision_note}`);

  const open = (c.renewal_tasks ?? []).filter((t: any) => !t.done_at)
    .sort((a: any, b: any) => a.sort - b.sort).map((t: any) => t.label);
  lines.push('', `Roadmap steps still open (${open.length}): ${open.join('; ') || 'none'}`);

  const events = (c.renewal_events ?? [])
    .sort((a: any, b: any) => String(b.occurred_at).localeCompare(String(a.occurred_at)))
    .slice(0, 8);
  if (events.length) {
    lines.push('', 'The last of the correspondence, newest first:');
    for (const e of events) {
      lines.push(`- ${String(e.occurred_at).slice(0, 10)} ${e.kind}: `
        + `${whole(e.body, 1500)}`);
    }
  }

  return lines.join('\n');
}

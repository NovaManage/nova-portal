/**
 * Phone calls, read for the stage the case was in when they were made.
 *
 * Two kinds of check:
 *  - Rules the portal applies itself: calling hours (8 AM–9 PM Eastern, the
 *    hours Connecticut and federal collection rules treat as reasonable), no
 *    more than 7 calls to the tenant in 7 days, and before the quit date the
 *    script's spacing (no second attempt within 15 minutes).
 *  - What was said, read from Telebroad's transcript against the stage's
 *    script: who called and why, the balance and the date, nothing that sounds
 *    like a threat, harassment, legal advice or a promise; once the case is with
 *    the attorney, terms are left to the attorney.
 *
 * The reading is kept on the call, so each call is read once.
 */
import { ask, aiConfigured, type Db } from '@/lib/ai';

import { stageAt, STAGE_GUIDE, STAGE_LABEL, type CallStage } from '@/lib/collections-call-guide';
import { callsDb } from '@/lib/collections-calls';
export * from '@/lib/collections-call-guide';

export type CallReview = {
  stage: CallStage; ok: boolean;
  /** Things that should not have been said or done. */
  flags: string[];
  /** Script points covered / missed for the stage. */
  covered: string[]; missed: string[];
  /** What the tenant promised, if anything. */
  promise: string | null;
  /** One line for the next call. */
  next: string | null;
  at: string;
};

const SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['ok', 'flags', 'covered', 'missed', 'promise', 'next'],
  properties: {
    ok: { type: 'boolean' },
    flags: { type: 'array', items: { type: 'string' } },
    covered: { type: 'array', items: { type: 'string' } },
    missed: { type: 'array', items: { type: 'string' } },
    promise: { type: ['string', 'null'] },
    next: { type: ['string', 'null'] },
  },
};

const SYSTEM = `You review a phone call between a property management office (Nova Management, Connecticut) and a tenant who owes rent, for a supervisor.
You get the stage the tenant's case was in, the script for that stage (what to say and what to avoid), and the transcript.
Answer in JSON:
- ok: false only if something in "flags" is real.
- flags: short, specific problems in what the staff member said or did: threats beyond the lawful process, harassment or abusive language, false or misleading statements about the balance or the process, legal advice, promises the office cannot make, agreeing to terms that belong to the attorney once the case is with the attorney, discussing the debt with someone who is not the tenant. Empty if none. Never flag the tenant's own words.
- covered / missed: the stage's "say" points the staff member did or did not cover (only for calls where staff spoke with the tenant; empty for voicemails and wrong numbers).
- promise: what the tenant promised (amount and date) in a few words, or null.
- next: one short line on what to say on the next call, or null.
Be brief and plain. Do not invent anything that is not in the transcript.`;

/** Reads the calls of these cases that have a transcript and no reading yet (a few per run), until `until`. */
export async function reviewCalls(db: Db, caseIds: string[], cap = 25, until = Infinity): Promise<number> {
  if (!aiConfigured() || !caseIds.length) return 0;
  const { data: cases } = await db.from('collections_cases_seen').select('id, location_id, tenant_id, issued_on, quit_on, sent_attorney_on, invalid_on, closed_on, court').in('id', caseIds);
  let n = 0;
  for (const c of cases ?? []) {
    if (n >= cap || Date.now() >= until) break;
    const { data: calls } = await (await callsDb(db)).from('collections_calls').select('call_id, location_id, tenant_id, at, direction, staff_name, transcript_text, summary')
      .eq('location_id', c.location_id).eq('tenant_id', c.tenant_id).eq('transcript', 'ok').is('review', null).not('transcript_text', 'is', null)
      .order('at', { ascending: false }).limit(cap - n);
    for (const x of calls ?? []) {
      if (Date.now() >= until) return n;
      const stage = stageAt(c, String(x.at).slice(0, 10));
      const g = STAGE_GUIDE[stage];
      try {
        const r = await ask<Omit<CallReview, 'stage' | 'at'>>({
          purpose: 'collections_call_review', system: SYSTEM, db, maxTokens: 700, effort: 'low',
          ref: { table: 'collections_calls', id: null },
          content: [{ type: 'text', text: `Stage: ${STAGE_LABEL[stage]}\nSay:\n- ${g.say.join('\n- ')}\nAvoid:\n- ${g.avoid.join('\n- ')}\n\n`
            + `Call: ${x.direction === 'in' ? 'the tenant called the office' : `${x.staff_name ?? 'the office'} called the tenant`}.\n\nTranscript:\n${String(x.transcript_text).slice(0, 12000)}` }],
          schema: SCHEMA,
        });
        await (await callsDb(db)).from('collections_calls').update({ review: { ...r.data, stage, at: new Date().toISOString() } })
          .eq('call_id', x.call_id).eq('location_id', x.location_id).eq('tenant_id', x.tenant_id);
        n++;
      } catch { return n; /* budget or service: try again next run */ }
    }
  }
  return n;
}

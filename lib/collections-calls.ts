/**
 * A tenant's phone calls with the office, from Telebroad, matched by every
 * number the tenant has in Rent Manager.
 *
 * Telebroad's search also matches transcript text, so a call is kept only when
 * the tenant's number is really one end of it. Each call with real talk time
 * gets Telebroad's AI summary — what was promised, the tone, the purpose —
 * once Telebroad has transcribed it; calls still waiting are asked again later.
 * Calls are stored (collections_calls) so a page never waits on Telebroad.
 */

import type { RmClient } from '@/lib/rm-client';
import { callsForNumber, transcriptOf, telebroadConfigured, TelebroadError, type TbCall } from '@/lib/telebroad';
import { addDays, todayNY } from '@/lib/collections';

type Db = any;

/*
 * The calls are readable with a person's own session only if they hold the transcript, the
 * recording and the tenant's number. An action run for someone without them (the database
 * gives them no rows) registers here, after its permission check, the client that reads and
 * writes the calls for them (lib/permissions/pay-reader tableReader); everything in the
 * collections module that touches collections_calls goes through callsDb(). Nothing read
 * this way reaches the person unstripped: pages strip with stripCalls. The morning job runs
 * with the service client and registers nothing.
 */
const callsClients = new WeakMap<object, () => Promise<Db>>();
export function setCallsClient(db: Db, client: () => Promise<Db>) {
  if (db && typeof db === 'object') callsClients.set(db, client);
}
export async function callsDb(db: Db): Promise<Db> {
  const f = db && typeof db === 'object' ? callsClients.get(db) : undefined;
  return f ? f() : db;
}

const digits = (s: any) => String(s ?? '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');

/** Every phone number on each tenant's contacts, as ten digits. */
export async function tenantPhones(rm: RmClient, loc: number, tenantIds: number[]): Promise<Map<number, string[]>> {
  const out = new Map<number, string[]>();
  const ids = [...new Set(tenantIds)];
  for (let i = 0; i < ids.length; i += 100) {
    const contacts = await rm.getAll('Contacts', loc, { fields: 'ContactID,ParentID,ParentType,PhoneNumbers', embeds: 'PhoneNumbers',
      filters: `ParentID,in,(${ids.slice(i, i + 100).join(',')})` });
    for (const c of contacts) {
      if (c.ParentType && c.ParentType !== 'Tenant') continue;
      const nums = ((c.PhoneNumbers ?? []) as any[]).map((p) => digits(p.StrippedPhoneNumber || p.PhoneNumber)).filter((n) => n.length === 10);
      const id = Number(c.ParentID);
      out.set(id, [...new Set([...(out.get(id) ?? []), ...nums])]);
    }
  }
  return out;
}

/** `done`: the tenants whose calls were read; one not reached in the time given is read next time. */
export type SyncResult = { calls: number; summaries: number; done: number[]; note?: string };

/**
 * Reads the calls of these tenants from `since`, stores them, and fetches
 * summaries for answered calls that do not have one yet. Never throws for
 * Telebroad trouble: the reason comes back in `note`, so the rest of the
 * morning's work is not lost to it.
 *
 * The phone numbers (tenantPhones) are read before and handed in: Telebroad takes minutes, and until
 * Dec 23 2026 the portal's one Rent Manager login was held all that time, so every other job waited
 * and failed. `until` is when to stop, between two tenants.
 */
export async function syncCalls(db: Db, phones: Map<number, string[]>, loc: number, tenants: { tenant_id: number; since: string }[], until = Infinity): Promise<SyncResult> {
  const done: number[] = [];
  if (!telebroadConfigured() || !tenants.length) return { calls: 0, summaries: 0, done, note: telebroadConfigured() ? undefined : 'Telebroad is not connected.' };
  let calls = 0; let summaries = 0; let note: string | undefined;
  let canReadTranscripts = true;

  for (const t of tenants) {
    if (Date.now() >= until) break;
    const nums = phones.get(t.tenant_id) ?? [];
    const seen = new Map<string, { c: TbCall; n: string }>();
    try {
      for (const n of nums) {
        for (const c of await callsForNumber(n, t.since, todayNY())) {
          const ends = [c.from, c.to, c.dialled].map(digits);
          if (ends.includes(n)) seen.set(c.id, { c, n });
        }
      }
    } catch (e: any) {
      note = e instanceof TelebroadError ? e.message : `Telebroad: ${e?.message ?? e}`;
      if (e instanceof TelebroadError && e.kind === 'key') break;
      done.push(t.tenant_id);   // one tenant Telebroad can't answer for doesn't hold up the rest: next time round
      continue;
    }
    const rows = [...seen.values()].map(({ c, n }) => {
      const inbound = digits(c.from) === n;
      return { call_id: c.id, location_id: loc, tenant_id: t.tenant_id, at: c.time, direction: inbound ? 'in' : 'out',
        tenant_number: n, staff_name: (inbound ? c.toName : c.fromName) ?? null, staff_number: inbound ? c.to : c.from,
        status: c.status, talk_sec: c.talkSec ?? 0, recorded: c.recorded ?? null, fetched_at: new Date().toISOString() };
    });
    if (rows.length) await (await callsDb(db)).from('collections_calls').upsert(rows, { onConflict: 'call_id,location_id,tenant_id', ignoreDuplicates: false });
    calls += rows.length;
    done.push(t.tenant_id);

    // Summaries: answered calls with real talk, not yet summarised, up to a week of retries.
    if (!canReadTranscripts) continue;
    const { data: need } = await (await callsDb(db)).from('collections_calls').select('call_id, at, transcript').eq('location_id', loc).eq('tenant_id', t.tenant_id)
      .in('transcript', ['none', 'pending']).gte('talk_sec', 20).gte('at', addDays(todayNY(), -60));
    for (const r of need ?? []) {
      try {
        const tr = await transcriptOf(r.call_id);
        const old = String(r.at).slice(0, 10) < addDays(todayNY(), -7);
        await (await callsDb(db)).from('collections_calls').update(tr
          ? { transcript: 'ok', summary: tr.summary, bullets: tr.bullets, purpose: tr.purpose, sentiment: tr.sentiment, scores: tr.scores, action_required: tr.actionRequired, transcript_text: tr.text ?? null }
          : { transcript: old ? 'none' : 'pending' })
          .eq('call_id', r.call_id).eq('location_id', loc).eq('tenant_id', t.tenant_id);
        if (tr) summaries++;
      } catch (e: any) {
        if (e instanceof TelebroadError && e.kind !== 'other') {
          canReadTranscripts = false; note = e.message;
          await (await callsDb(db)).from('collections_calls').update({ transcript: 'no_access' }).eq('location_id', loc).eq('tenant_id', t.tenant_id).in('transcript', ['none', 'pending']).gte('talk_sec', 20);
          break;
        }
      }
    }
  }
  return { calls, summaries, done, note };
}

/** The calls as notes the AI reader understands, for the review's reading of a tenant. */
export function callsAsNotes(rows: any[]) {
  return rows.map((r) => ({
    at: String(r.at),
    category: `Phone call (${r.direction === 'in' ? 'tenant called' : 'office called'})`,
    text: [`${r.status}${r.talk_sec ? `, ${Math.round(r.talk_sec / 60)} min` : ''}${r.staff_name ? ` with ${r.staff_name}` : ''}.`,
      r.summary ? `Summary: ${r.summary}` : '', r.sentiment ? `Sentiment: ${r.sentiment}.` : ''].filter(Boolean).join(' ').slice(0, 900),
  }));
}

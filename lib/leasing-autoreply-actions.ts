'use server';

/**
 * Leasing: what a person does with automatic replies, the signature, where buildings are and what renters are told
 * about them (owner, Dec 10 and Dec 14 2026).
 *
 * Drafting and sending use the service client (a draft is made by the server, and the send writes the reply's
 * row, the timeline and the lead together), but only after the person's own permission is checked here
 * (Edit on Leads) and the lead is read through their own session, so their property limit holds. Setup is
 * saved with the person's own session (Edit on Leasing setup's general part), and a place with theirs (Edit on Units).
 */
import { revalidatePath } from 'next/cache';
import { supabaseServer } from '@/lib/supabase/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { signedIn } from '@/lib/supabase/who';
import { refusalAll, type Need } from '@/lib/permissions/server';
import { draftFor, sendDraft } from '@/lib/leasing-autoreply';
import { AUTOREPLY_SOURCES, KNOWLEDGE_TOPICS } from '@/lib/leasing-autoreply-core';
import { readLatLng } from '@/lib/leasing-places-core';
import { normEmail } from '@/lib/leasing-core';

type Result = { ok: true; message: string } | { ok: false; error: string };
const isId = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v);
const touch = () => revalidatePath('/leasing', 'layout');

async function who(checks: Array<[string, Need]>): Promise<{ sb: any; id: string } | { error: string }> {
  const sb = await supabaseServer();
  const me = await signedIn(sb);
  if (!me) return { error: 'Not signed in.' };
  const refused = await refusalAll(sb, checks);
  return refused ? { error: refused } : { sb, id: me.id };
}

/** The reply's lead, read as the person: none when it is outside their properties. */
async function replyOf(sb: any, id: string): Promise<{ id: string; lead_id: string; status: string } | null> {
  const { data } = await sb.from('leasing_autoreplies').select('id, lead_id, status').eq('id', id).maybeSingle();
  return data ?? null;
}

/**
 * Writes a draft for a lead now (also for a lead that came in before replies were turned on, or the next message
 * in a conversation): by `channel` when given, else the way they last reached us.
 */
export async function draftReplyNow(leadId: string, channel?: 'email' | 'text'): Promise<Result> {
  const me = await who([['leasing.leads.leads', 'edit']]);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isId(leadId)) return { ok: false, error: 'No such lead.' };
  const { data: lead } = await me.sb.from('leasing_leads').select('id').eq('id', leadId).maybeSingle();
  if (!lead) return { ok: false, error: 'No such lead, or it isn’t yours to see.' };
  const admin = supabaseAdmin();
  if (!admin) return { ok: false, error: 'The server isn’t set up to write drafts.' };
  // Claude's call is logged as the person who asked (lib/ai.ts reads the person from their own client).
  const r = await draftFor(admin, leadId, { by: me.id, aiDb: me.sb, channel: channel === 'text' || channel === 'email' ? channel : undefined });
  if (r.ok === false) return { ok: false, error: r.error };
  touch();
  return { ok: true, message: r.status === 'held' ? 'Drafted. Check what it flags before sending.' : 'Drafted. Read it, change anything, and send it.' };
}

/** Sends a draft as the person approved it (possibly edited), signed. Never a second time. */
export async function sendReply(id: string, subject: string, body: string): Promise<Result> {
  const me = await who([['leasing.leads.leads', 'edit']]);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isId(id)) return { ok: false, error: 'No such reply.' };
  const r = await replyOf(me.sb, id);
  if (!r) return { ok: false, error: 'No such reply, or it isn’t yours to see.' };
  const admin = supabaseAdmin();
  if (!admin) return { ok: false, error: 'The server isn’t set up to send.' };
  const s = await sendDraft(admin, id, { by: me.id, auto: false, subject, body });
  if (s.ok === false) return s;
  touch();
  return { ok: true, message: `${s.message} It is on the timeline.` };
}

/** Sets a draft aside: it is never sent, and a new one can be drafted later. */
export async function discardReply(id: string): Promise<Result> {
  const me = await who([['leasing.leads.leads', 'edit']]);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isId(id)) return { ok: false, error: 'No such reply.' };
  const r = await replyOf(me.sb, id);
  if (!r) return { ok: false, error: 'No such reply, or it isn’t yours to see.' };
  const iso = new Date().toISOString();
  const up = await me.sb.from('leasing_autoreplies').update({ status: 'discarded', updated_at: iso, updated_by: me.id })
    .eq('id', id).in('status', ['draft', 'held', 'failed']).select('id');
  if (up.error || !up.data?.length) return { ok: false, error: 'It wasn’t set aside: it may have been sent already.' };
  await me.sb.from('leasing_events').insert({ lead_id: r.lead_id, at: iso, kind: 'autoreply', source: 'person', by: me.id, detail: { title: 'Automatic reply set aside', autoreply: id } });
  touch();
  return { ok: true, message: 'Set aside. Nothing was sent.' };
}

/**
 * Leasing setup › Automatic replies (off by default). Turning drafting on starts it from now: leads that
 * came in before are left to people. Sending without approval needs drafting on.
 */
export async function saveAutoReplySettings(x: { draft: boolean; send: boolean; sources: string[] }): Promise<Result> {
  const me = await who([['leasing.settings.general', 'edit']]);
  if ('error' in me) return { ok: false, error: me.error };
  const keys = AUTOREPLY_SOURCES.map((s) => s.key) as string[];
  const sources = [...new Set((x.sources ?? []).filter((s) => keys.includes(s)))];
  if (x.draft && !sources.length) return { ok: false, error: 'Choose at least one kind of lead to answer.' };
  if (x.send && !x.draft) return { ok: false, error: 'Replies are sent without approval only while drafting is on.' };
  const { data: was } = await me.sb.from('leasing_settings').select('autoreply_draft').eq('id', 1).maybeSingle();
  const iso = new Date().toISOString();
  const up = await me.sb.from('leasing_settings').update({
    autoreply_draft: Boolean(x.draft), autoreply_send: Boolean(x.send && x.draft), autoreply_sources: sources,
    ...(x.draft && !was?.autoreply_draft ? { autoreply_since: iso } : {}),
    updated_at: iso, updated_by: me.id,
  }).eq('id', 1).select('id');
  if (up.error || !up.data?.length) return { ok: false, error: `Setup wasn’t saved${up.error ? `: ${up.error.message}` : ''}.` };
  touch();
  return { ok: true, message: x.draft ? (x.send ? 'Saved. New leads are answered by themselves.' : 'Saved. New leads get a draft to approve.') : 'Saved. Automatic replies are off.' };
}

/**
 * The email signature's parts (Leasing setup › Signature). The person's name, title and extension are never
 * typed here: they are the sender's, from Leasing setup › Agents.
 */
export async function saveSignature(x: { closing: string; company: string; phone: string; website: string; email: string; address: string; fax: string }): Promise<Result> {
  const me = await who([['leasing.settings.general', 'edit']]);
  if ('error' in me) return { ok: false, error: me.error };
  const one = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
  const closing = one(x.closing, 60), company = one(x.company, 100), phone = one(x.phone, 30), website = one(x.website, 200), emailTyped = one(x.email, 320);
  const address = one(x.address, 200), fax = one(x.fax, 30);
  if (!company) return { ok: false, error: 'Give the company’s name.' };
  if (phone && phone.replace(/\D/g, '').length < 10) return { ok: false, error: 'The phone needs ten digits.' };
  if (fax && fax.replace(/\D/g, '').length < 10) return { ok: false, error: 'The fax needs ten digits.' };
  if (website && !/^(https?:\/\/)?[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(website)) return { ok: false, error: 'The website doesn’t look right (novaexample.com).' };
  const email = emailTyped ? normEmail(emailTyped) : null;
  if (emailTyped && !email) return { ok: false, error: 'The email address doesn’t look right.' };
  const up = await me.sb.from('leasing_settings').update({ signature_closing: closing, signature_company: company, signature_phone: phone || null,
    signature_website: website || null, signature_email: email, signature_address: address || null, signature_fax: fax || null,
    updated_at: new Date().toISOString(), updated_by: me.id }).eq('id', 1).select('id');
  if (up.error || !up.data?.length) return { ok: false, error: `The signature wasn’t saved${up.error ? `: ${up.error.message}` : ''}.` };
  touch();
  return { ok: true, message: 'Signature saved.' };
}

/* ------------------------------------------------------------------ what each building comes with */

const TOPIC_KEYS = KNOWLEDGE_TOPICS.map((t) => t.key) as string[];

/**
 * A fact a reply may tell renters, confirmed by a person (Units › What renters are told): the reading's suggestion
 * as it is, or as the person wrote it. `placeId` null is true of every building. Saved with the person's own
 * session (Edit on Units), so their property limit holds.
 */
export async function confirmKnowledge(x: { id?: string | null; placeId?: string | null; topic: string; answer: string }): Promise<Result> {
  const me = await who([['leasing.units.units', 'edit']]);
  if ('error' in me) return { ok: false, error: me.error };
  const answer = String(x.answer ?? '').replace(/[ \t]+/g, ' ').trim().slice(0, 500);
  if (!answer) return { ok: false, error: 'Write what renters may be told.' };
  const iso = new Date().toISOString();
  if (x.id) {
    if (!isId(x.id)) return { ok: false, error: 'No such fact.' };
    const up = await me.sb.from('leasing_knowledge').update({ answer, status: 'confirmed', updated_at: iso, updated_by: me.id }).eq('id', x.id).select('id');
    if (up.error || !up.data?.length) return { ok: false, error: 'It wasn’t saved: you may not have Edit on Units for this building.' };
  } else {
    if (!TOPIC_KEYS.includes(x.topic)) return { ok: false, error: 'Choose what it is about.' };
    let property_id: string | null = null;
    if (x.placeId) {
      if (!isId(x.placeId)) return { ok: false, error: 'No such building.' };
      const { data: p } = await me.sb.from('leasing_places').select('property_id').eq('id', x.placeId).maybeSingle();
      if (!p) return { ok: false, error: 'No such building, or it isn’t yours to see.' };
      property_id = p.property_id;
    }
    const { data: had } = await (x.placeId ? me.sb.from('leasing_knowledge').select('id').eq('place_id', x.placeId) : me.sb.from('leasing_knowledge').select('id').is('place_id', null))
      .eq('topic', x.topic).maybeSingle();
    const write = had
      ? await me.sb.from('leasing_knowledge').update({ answer, status: 'confirmed', updated_at: iso, updated_by: me.id }).eq('id', had.id).select('id')
      : await me.sb.from('leasing_knowledge').insert({ place_id: x.placeId ?? null, property_id, topic: x.topic, answer, status: 'confirmed', updated_by: me.id }).select('id');
    if (write.error || !write.data?.length) return { ok: false, error: `It wasn’t saved${write.error ? `: ${write.error.message}` : ''}.` };
  }
  touch();
  return { ok: true, message: 'Saved. Replies may say it from now on.' };
}

/** Sets a fact aside: replies never say it, and the next reading of the inbox doesn't suggest it again. */
export async function dismissKnowledge(id: string): Promise<Result> {
  const me = await who([['leasing.units.units', 'edit']]);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isId(id)) return { ok: false, error: 'No such fact.' };
  const up = await me.sb.from('leasing_knowledge').update({ status: 'dismissed', answer: null, updated_at: new Date().toISOString(), updated_by: me.id }).eq('id', id).select('id');
  if (up.error || !up.data?.length) return { ok: false, error: 'It wasn’t set aside: you may not have Edit on Units for this building.' };
  touch();
  return { ok: true, message: 'Set aside. Replies won’t say it.' };
}

/**
 * Confirms, as the reading wrote them, every suggestion the team said the same way each time (no conflict) and
 * said at least twice. One with a conflict, or said once, waits for a person to read it.
 */
export async function confirmAgreedKnowledge(): Promise<Result> {
  const me = await who([['leasing.units.units', 'edit']]);
  if ('error' in me) return { ok: false, error: me.error };
  const { data, error } = await me.sb.from('leasing_knowledge').select('id, suggested').eq('status', 'suggested').is('conflict', null).gte('said_count', 2).not('suggested', 'is', null);
  if (error) return { ok: false, error: error.message };
  const iso = new Date().toISOString();
  let n = 0;
  for (const r of (data ?? []) as any[]) {
    const up = await me.sb.from('leasing_knowledge').update({ answer: r.suggested, status: 'confirmed', updated_at: iso, updated_by: me.id }).eq('id', r.id).eq('status', 'suggested').select('id');
    if (up.data?.length) n++;
  }
  touch();
  return { ok: true, message: n ? `Confirmed ${n}. Replies may say them from now on.` : 'Nothing to confirm: each one left has a conflict or was said once.' };
}

/** A building's neighbourhood, and its position when the geocoder couldn't find it ("41.76, -72.67"); blank position leaves it. */
export async function savePlace(id: string, x: { neighbourhood: string; position: string }): Promise<Result> {
  const me = await who([['leasing.units.units', 'edit']]);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isId(id)) return { ok: false, error: 'No such building.' };
  const neighbourhood = String(x.neighbourhood ?? '').replace(/\s+/g, ' ').trim().slice(0, 80) || null;
  const typed = String(x.position ?? '').trim();
  const pos = typed ? readLatLng(typed) : null;
  if (typed && !pos) return { ok: false, error: 'Write the position as latitude, longitude (41.7637, -72.6851).' };
  const iso = new Date().toISOString();
  const up = await me.sb.from('leasing_places').update({ neighbourhood, updated_at: iso, updated_by: me.id,
    ...(pos ? { lat: pos.lat, lng: pos.lng, located_by: 'person', located_at: iso, locate_error: null } : {}) }).eq('id', id).select('id');
  if (up.error || !up.data?.length) return { ok: false, error: 'It wasn’t saved: you may not have Edit on Units for this property.' };
  touch();
  return { ok: true, message: 'Saved.' };
}

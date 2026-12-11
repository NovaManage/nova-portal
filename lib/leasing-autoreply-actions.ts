'use server';

/**
 * Leasing: what a person does with automatic replies, the signature and where buildings are (owner, Dec 10 2026).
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
import { AUTOREPLY_SOURCES } from '@/lib/leasing-autoreply-core';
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

/** Writes a draft for a lead now (also for a lead that came in before replies were turned on). */
export async function draftReplyNow(leadId: string): Promise<Result> {
  const me = await who([['leasing.leads.leads', 'edit']]);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isId(leadId)) return { ok: false, error: 'No such lead.' };
  const { data: lead } = await me.sb.from('leasing_leads').select('id').eq('id', leadId).maybeSingle();
  if (!lead) return { ok: false, error: 'No such lead, or it isn’t yours to see.' };
  const admin = supabaseAdmin();
  if (!admin) return { ok: false, error: 'The server isn’t set up to write drafts.' };
  // Claude's call is logged as the person who asked (lib/ai.ts reads the person from their own client).
  const r = await draftFor(admin, leadId, { by: me.id, aiDb: me.sb });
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
  return { ok: true, message: 'Reply sent. It is on the timeline.' };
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

/** The email signature's parts (Leasing setup › Signature). The agent's name is never typed: it is the sender's. */
export async function saveSignature(x: { closing: string; company: string; phone: string; website: string; email: string }): Promise<Result> {
  const me = await who([['leasing.settings.general', 'edit']]);
  if ('error' in me) return { ok: false, error: me.error };
  const one = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
  const closing = one(x.closing, 60), company = one(x.company, 100), phone = one(x.phone, 30), website = one(x.website, 200), emailTyped = one(x.email, 320);
  if (!company) return { ok: false, error: 'Give the company’s name.' };
  if (phone && phone.replace(/\D/g, '').length < 10) return { ok: false, error: 'The phone needs ten digits.' };
  if (website && !/^(https?:\/\/)?[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(website)) return { ok: false, error: 'The website doesn’t look right (novaexample.com).' };
  const email = emailTyped ? normEmail(emailTyped) : null;
  if (emailTyped && !email) return { ok: false, error: 'The email address doesn’t look right.' };
  const up = await me.sb.from('leasing_settings').update({ signature_closing: closing, signature_company: company, signature_phone: phone || null,
    signature_website: website || null, signature_email: email, updated_at: new Date().toISOString(), updated_by: me.id }).eq('id', 1).select('id');
  if (up.error || !up.data?.length) return { ok: false, error: `The signature wasn’t saved${up.error ? `: ${up.error.message}` : ''}.` };
  touch();
  return { ok: true, message: 'Signature saved.' };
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

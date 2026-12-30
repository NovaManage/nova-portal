'use server';

/**
 * Leasing: what people change (owner, Dec 4 2026). Leads, their timelines and Leasing setup are the
 * portal's own and are written with the person's own session, so row level security and their
 * property limit decide. Each action checks the person's permission first and says what to fix in
 * words. Nothing here writes to Rent Manager. Renters are answered by phone, text or email, never in a Zillow
 * chat (owner, Dec 17 2026); the one exception asks a Zillow chat lead with no phone or email for one.
 *
 * "Read the inbox now" is the one action that reaches outside: it reads (and, when archiving is on,
 * archives) the leasing inbox's Zillow emails, with the service client, after the person's own
 * permission (leasing.read_inbox) is checked.
 */
import { revalidatePath } from 'next/cache';
import { supabaseServer } from '@/lib/supabase/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { signedIn } from '@/lib/supabase/who';
import { refusalAll, type Need } from '@/lib/permissions/server';
import {
  checkNewLead, cleanName, isStage, likelySame, LOGGABLE, CONTACT_KINDS, normEmail, normPhone, STAGE_LABEL,
  stampFirstContact, SOURCE_IS_CONTACT, type EventKind, type NewLeadInput, type Stage,
} from '@/lib/leasing-core';
import { readLeasingInbox } from '@/lib/leasing-inbox';
import { readCalls, readOutcomes } from '@/lib/leasing-sync';
import { readEmails, readTextHistory } from '@/lib/leasing-contacts';
import { readCalendar } from '@/lib/leasing-calendar-import';
import { cleanHours, cleanSender, senderIgnored, senderKey, isWebsiteForm, addressesIn, type Hours } from '@/lib/leasing-contacts-core';
import { plural } from '@/components/ui/format';
import { loadLeasingSettings } from '@/lib/leasing-data';
import { sendSms, TelebroadError } from '@/lib/telebroad';
import { googleConfigured } from '@/lib/google-workspace';
import { checkEmail, checkText } from '@/lib/leasing-mail';
import { LEASING_LOGO_CID, sendFromInbox } from '@/lib/leasing-mail-send';
import { emailHtml, isZillowRelay, signatureText, signed } from '@/lib/leasing-autoreply-core';
import { sendContactAsk, signerFor } from '@/lib/leasing-autoreply';
import { findFile } from '@/lib/leasing-closing';
import { letterVerdict } from '@/lib/leasing-closing-core';
import { rewriteShowingEvents } from '@/lib/leasing-showing-calendar';
import type { Result as Done } from '@/lib/actions';

// The shared answer (lib/actions.ts), with the new lead's id, and the lead it looks like when it refuses a duplicate.
type Result = Done & { id?: string; same?: { id: string; name: string | null } };

const LEADS: Array<[string, Need]> = [['leasing.leads.leads', 'edit']];
const touch = () => revalidatePath('/leasing', 'layout');
const isId = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v);

async function who(checks: Array<[string, Need]>): Promise<{ sb: any; id: string } | { error: string }> {
  const sb = await supabaseServer();
  const me = await signedIn(sb);
  if (!me) return { error: 'Not signed in.' };
  const refused = await refusalAll(sb, checks);
  return refused ? { error: refused } : { sb, id: me.id };
}

/* ------------------------------------------------------------------ adding a lead by hand */

/**
 * A lead from a call, a text, an email, a walk-in or another site (the leasing team's ask, Dec 4 2026).
 * Warns, without adding, when an open lead for the same property already has the phone or email;
 * `anyway` adds it all the same. A call or a walk-in was already a conversation, so the lead starts
 * as Contacted and the contact is on its timeline.
 */
export async function addLead(x: NewLeadInput & { anyway?: boolean }): Promise<Result> {
  const me = await who(LEADS);
  if ('error' in me) return { ok: false, error: me.error };
  const now = new Date();
  const c = checkNewLead(x, now);
  if (c.ok === false) return { ok: false, error: c.error };
  const lead = c.lead;
  if (lead.property_id && !isId(lead.property_id)) return { ok: false, error: 'Choose the property from the list.' };
  if (lead.agent_id && !isId(lead.agent_id)) return { ok: false, error: 'Choose the agent from the list.' };

  if (!x.anyway && (lead.phone || lead.email)) {
    const ors = [lead.phone && `phone.eq."${lead.phone}"`, lead.email && `email.eq."${lead.email}"`].filter(Boolean).join(',');
    const { data: near } = await me.sb.from('leasing_leads').select('id, name, phone, email, property_id, stage').or(ors).limit(50);
    const same = likelySame((near ?? []) as any[], lead);
    if (same) return { ok: false, error: `${same.name ?? 'This person'} is already an open lead${same.property_id && same.property_id === lead.property_id ? ' for this property' : ''}, with the same phone or email. Open that lead, or add this one anyway.`, same: { id: same.id, name: same.name } };
  }

  const contacted = Boolean(SOURCE_IS_CONTACT[lead.source]);
  const row = {
    ...lead, stage: contacted ? 'contacted' : 'new', first_contact_at: contacted ? lead.received_at : null,
    last_activity_at: lead.received_at, created_by: me.id, updated_by: me.id,
  };
  const { data, error } = await me.sb.from('leasing_leads').insert(row).select('id').single();
  if (error || !data) return { ok: false, error: `The lead wasn’t saved: ${error?.message ?? 'no answer'}.` };

  const kind: EventKind = lead.source === 'phone' ? 'call' : lead.source === 'walk_in' ? 'visit' : lead.source === 'text' ? 'text' : lead.source === 'email' ? 'email' : 'note';
  await me.sb.from('leasing_events').insert({
    lead_id: data.id, at: lead.received_at, kind, body: lead.message, source: 'person', by: me.id,
    detail: { title: 'Added by hand', source: lead.source, ...(lead.source_detail ? { source_detail: lead.source_detail } : {}) },
  });
  touch();
  return { ok: true, id: data.id, message: `Added ${lead.name ?? 'the lead'}${contacted ? ' as Contacted' : ''}.` };
}

/* ------------------------------------------------------------------ working a lead */

async function leadOf(sb: any, id: string) {
  const { data } = await sb.from('leasing_leads').select('id, stage, first_contact_at, agent_id, waiting_since').eq('id', id).maybeSingle();
  return data as { id: string; stage: Stage; first_contact_at: string | null; agent_id: string | null; waiting_since: string | null } | null;
}

/**
 * A call, text, email, visit or note on the lead's timeline. Any contact but a note moves a new lead to
 * Contacted (stamping its first answer) and clears "wrote again".
 */
export async function logContact(leadId: string, kind: string, body: string, at?: string | null): Promise<Result> {
  const me = await who(LEADS);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isId(leadId)) return { ok: false, error: 'No such lead.' };
  if (!LOGGABLE.includes(kind as EventKind)) return { ok: false, error: 'Choose what happened: a call, a text, an email, a visit or a note.' };
  const text = String(body ?? '').trim().slice(0, 4000);
  if (kind === 'note' && !text) return { ok: false, error: 'Write the note first.' };
  const now = new Date();
  let when = now;
  if (at) {
    when = new Date(at);
    if (Number.isNaN(+when)) return { ok: false, error: 'The time isn’t a date.' };
    if (+when > +now + 5 * 60_000) return { ok: false, error: 'The time is in the future.' };
  }
  const lead = await leadOf(me.sb, leadId);
  if (!lead) return { ok: false, error: 'No such lead, or it isn’t yours to see.' };
  const iso = when.toISOString();
  const { error } = await me.sb.from('leasing_events').insert({ lead_id: leadId, at: iso, kind, body: text || null, source: 'person', by: me.id });
  if (error) return { ok: false, error: `It wasn’t saved: ${error.message}.` };

  const patch: Record<string, unknown> = { last_activity_at: iso, updated_at: now.toISOString(), updated_by: me.id };
  if (CONTACT_KINDS.includes(kind as EventKind)) {
    patch.waiting_since = null;
    if (lead.stage === 'new') {
      patch.stage = 'contacted';
      patch.first_contact_at = stampFirstContact(lead, 'contacted', iso);
      await me.sb.from('leasing_events').insert({ lead_id: leadId, at: iso, kind: 'stage', source: 'person', by: me.id, detail: { from: 'new', to: 'contacted' } });
    }
  }
  const up = await me.sb.from('leasing_leads').update(patch).eq('id', leadId).select('id');
  if (up.error || !up.data?.length) return { ok: false, error: 'The lead wasn’t updated: you may not have Edit on Leads.' };
  touch();
  return { ok: true, message: kind === 'note' ? 'Note added.' : 'Logged.' };
}

/** Answered some way the portal doesn't see (in person, from a personal phone): clears "wrote again". */
export async function markAnswered(leadId: string): Promise<Result> {
  return logContactAs(leadId, 'answered', 'Marked answered');
}

/**
 * Contacted on Zillow (owner, Dec 17 2026): a Zillow chat lead with no phone or email, answered in Zillow's own inbox.
 * Recorded so the lead counts as contacted; what was said stays in Zillow, which doesn't pass its chats on.
 */
export async function markContactedOnZillow(leadId: string): Promise<Result> {
  return logContactAs(leadId, 'answered', 'Contacted them on Zillow');
}

/** Asks a Zillow chat lead with no phone or email for one, in their Zillow chat (lib/leasing-autoreply.ts `sendContactAsk`). */
export async function askForContact(leadId: string): Promise<Result> {
  const me = await who(LEADS);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isId(leadId)) return { ok: false, error: 'No such lead.' };
  const lead = await leadOf(me.sb, leadId);
  if (!lead) return { ok: false, error: 'No such lead, or it isn’t yours to see.' };
  const r = await sendContactAsk(me.sb, leadId, { by: me.id });
  if (r.ok === false) return { ok: false, error: r.error };
  touch();
  return { ok: true, message: r.message };
}

async function logContactAs(leadId: string, kind: EventKind, title: string): Promise<Result> {
  const me = await who(LEADS);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isId(leadId)) return { ok: false, error: 'No such lead.' };
  const lead = await leadOf(me.sb, leadId);
  if (!lead) return { ok: false, error: 'No such lead, or it isn’t yours to see.' };
  const iso = new Date().toISOString();
  await me.sb.from('leasing_events').insert({ lead_id: leadId, at: iso, kind, source: 'person', by: me.id, detail: { title } });
  const patch: Record<string, unknown> = { last_activity_at: iso, waiting_since: null, updated_at: iso, updated_by: me.id };
  if (lead.stage === 'new') { patch.stage = 'contacted'; patch.first_contact_at = stampFirstContact(lead, 'contacted', iso); }
  const up = await me.sb.from('leasing_leads').update(patch).eq('id', leadId).select('id');
  if (up.error || !up.data?.length) return { ok: false, error: 'The lead wasn’t updated.' };
  touch();
  return { ok: true, message: title === 'Marked answered' ? 'Marked as answered.' : 'Recorded.' };
}

/** Move a lead to another stage. Lost needs a reason from setup's list. */
export async function setStage(leadId: string, stage: string, lostReason?: string | null): Promise<Result> {
  const me = await who(LEADS);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isId(leadId) || !isStage(stage)) return { ok: false, error: 'Choose a stage from the list.' };
  const lead = await leadOf(me.sb, leadId);
  if (!lead) return { ok: false, error: 'No such lead, or it isn’t yours to see.' };
  if (lead.stage === stage) return { ok: true, message: 'No change.' };
  let reason: string | null = null;
  if (stage === 'lost') {
    const { data: s } = await me.sb.from('leasing_settings').select('lost_reasons').eq('id', 1).maybeSingle();
    reason = String(lostReason ?? '').trim();
    if (!reason) return { ok: false, error: 'Choose why the lead was lost.' };
    if (s?.lost_reasons?.length && !s.lost_reasons.includes(reason)) return { ok: false, error: 'Choose a reason from the list.' };
  }
  const iso = new Date().toISOString();
  const patch: Record<string, unknown> = {
    stage, lost_reason: reason, last_activity_at: iso, updated_at: iso, updated_by: me.id,
    first_contact_at: stampFirstContact(lead, stage, iso),
  };
  if (stage === 'lost' || stage === 'moved') patch.waiting_since = null;
  const up = await me.sb.from('leasing_leads').update(patch).eq('id', leadId).select('id');
  if (up.error || !up.data?.length) return { ok: false, error: `The stage wasn’t changed${up.error ? `: ${up.error.message}` : ''}.` };
  await me.sb.from('leasing_events').insert({ lead_id: leadId, at: iso, kind: 'stage', source: 'person', by: me.id,
    body: reason, detail: { from: lead.stage, to: stage } });
  touch();
  return { ok: true, message: `Now ${STAGE_LABEL[stage]}.` };
}

/** Who works the lead; empty for nobody. */
export async function assignAgent(leadId: string, agentId: string | null): Promise<Result> {
  const me = await who(LEADS);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isId(leadId) || (agentId && !isId(agentId))) return { ok: false, error: 'Choose an agent from the list.' };
  const lead = await leadOf(me.sb, leadId);
  if (!lead) return { ok: false, error: 'No such lead, or it isn’t yours to see.' };
  if ((lead.agent_id ?? null) === (agentId || null)) return { ok: true, message: 'No change.' };
  let name: string | null = null;
  if (agentId) {
    const { data: a } = await me.sb.from('leasing_agents').select('name').eq('id', agentId).maybeSingle();
    if (!a) return { ok: false, error: 'No such agent.' };
    name = a.name;
  }
  const iso = new Date().toISOString();
  const up = await me.sb.from('leasing_leads').update({ agent_id: agentId || null, updated_at: iso, updated_by: me.id }).eq('id', leadId).select('id');
  if (up.error || !up.data?.length) return { ok: false, error: 'The agent wasn’t changed.' };
  await me.sb.from('leasing_events').insert({ lead_id: leadId, at: iso, kind: 'assigned', source: 'person', by: me.id, body: name ?? 'Nobody' });
  touch();
  return { ok: true, message: name ? `${name} has it.` : 'No agent now.' };
}

/** The lead's own details: who they are, how to reach them, the property it is for. */
export async function saveLeadDetails(leadId: string, x: { name?: string; phone?: string; email?: string; property_id?: string | null }): Promise<Result> {
  const me = await who(LEADS);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isId(leadId)) return { ok: false, error: 'No such lead.' };
  const phoneTyped = String(x.phone ?? '').trim();
  const phone = normPhone(phoneTyped);
  if (phoneTyped && !phone) return { ok: false, error: 'The phone number needs ten digits.' };
  const emailTyped = String(x.email ?? '').trim();
  const email = normEmail(emailTyped);
  if (emailTyped && !email) return { ok: false, error: 'That email address doesn’t look right.' };
  if (x.property_id && !isId(x.property_id)) return { ok: false, error: 'Choose the property from the list.' };
  const iso = new Date().toISOString();
  const up = await me.sb.from('leasing_leads').update({
    name: cleanName(x.name), phone, email, property_id: x.property_id || null, updated_at: iso, updated_by: me.id,
  }).eq('id', leadId).select('id');
  if (up.error || !up.data?.length) return { ok: false, error: `The details weren’t saved${up.error ? `: ${up.error.message}` : ''}.` };
  // Their showings' calendar events name them and how to reach them: rewritten now, without emailing the agent.
  const calNote = await rewriteShowingEvents(me.sb, { lead_id: leadId });
  touch();
  return { ok: true, message: `Saved.${calNote}` };
}

/** An email from Zillow the reader couldn't read, dealt with by a person: off Today's list. */
export async function dismissUnreadable(gmailId: string): Promise<Result> {
  const me = await who([['leasing.leads.leads', 'edit']]);
  if ('error' in me) return { ok: false, error: me.error };
  if (typeof gmailId !== 'string' || !/^[0-9a-zA-Z_-]{6,64}$/.test(gmailId)) return { ok: false, error: 'No such email.' };
  const up = await me.sb.from('leasing_inbox_skipped').update({ dismissed_at: new Date().toISOString(), dismissed_by: me.id })
    .eq('gmail_id', gmailId).select('gmail_id');
  if (up.error || !up.data?.length) return { ok: false, error: 'It wasn’t set aside.' };
  touch();
  return { ok: true, message: 'Set aside.' };
}

/**
 * An email's sender is never a renter (owner, Dec 10 2026): its domain, or its address on a free mail service, joins
 * Leasing setup's list, and every email from it waiting on Today is set aside with it.
 */
export async function ignoreSender(gmailId: string): Promise<Result> {
  const me = await who([['leasing.settings.general', 'edit'], ['leasing.leads.leads', 'edit']]);
  if ('error' in me) return { ok: false, error: me.error };
  if (typeof gmailId !== 'string' || !/^[0-9a-zA-Z_-]{6,64}$/.test(gmailId)) return { ok: false, error: 'No such email.' };
  const { data: row } = await me.sb.from('leasing_inbox_skipped').select('from_addr, subject').eq('gmail_id', gmailId).maybeSingle();
  // A website-form row's from_addr is the person who wrote, so it is their address alone.
  const key = senderKey(row?.from_addr, { person: isWebsiteForm(row?.subject) });
  if (!key) return { ok: false, error: 'This email has no sender address to leave out.' };
  const { data: set } = await me.sb.from('leasing_settings').select('not_renter_senders').eq('id', 1).maybeSingle();
  const list: string[] = Array.isArray(set?.not_renter_senders) ? set.not_renter_senders : [];
  if (!list.includes(key)) {
    const up = await me.sb.from('leasing_settings').update({ not_renter_senders: [...list, key], updated_at: new Date().toISOString(), updated_by: me.id })
      .eq('id', 1).select('id');
    if (up.error || !up.data?.length) return { ok: false, error: `The sender wasn’t added${up.error ? `: ${up.error.message}` : ''}.` };
  }
  const { data: waiting } = await me.sb.from('leasing_inbox_skipped').select('gmail_id, from_addr').eq('reason', 'other').is('dismissed_at', null);
  const same = (waiting ?? []).filter((r: any) => senderIgnored(addressesIn(r.from_addr)[0], [key])).map((r: any) => r.gmail_id);
  if (same.length) await me.sb.from('leasing_inbox_skipped').update({ dismissed_at: new Date().toISOString(), dismissed_by: me.id }).in('gmail_id', same);
  touch();
  return { ok: true, message: `Emails from ${key} won’t be listed again${same.length > 1 ? `; ${same.length} set aside` : ''}.` };
}

/* ------------------------------------------------------------------ setup */

export async function saveLeasingSettings(x: {
  mailbox: string; import_label: string; first_contact_minutes: number; follow_up_days: number; lost_reasons: string[]; parking_types?: string[];
  calendar?: string; showing_minutes?: number; telebroad_link?: string; telebroad_text_link?: string; voicemail_mailbox?: string;
  text_line?: string; hidden_property_ids?: string[]; not_renter_senders?: string[]; rm_prospect_url?: string;
}): Promise<Result> {
  const me = await who([['leasing.settings.general', 'edit']]);
  if ('error' in me) return { ok: false, error: me.error };
  const mailboxTyped = String(x.mailbox ?? '').trim();
  const mailbox = mailboxTyped ? normEmail(mailboxTyped) : null;
  if (mailboxTyped && !mailbox) return { ok: false, error: 'The inbox address doesn’t look right.' };
  const label = String(x.import_label ?? '').trim().slice(0, 100);
  if (!label) return { ok: false, error: 'Name the label read emails are filed under.' };
  const mins = Math.round(Number(x.first_contact_minutes));
  if (!Number.isFinite(mins) || mins < 5 || mins > 1440) return { ok: false, error: 'The answer target is between 5 minutes and 24 hours.' };
  const days = Math.round(Number(x.follow_up_days));
  if (!Number.isFinite(days) || days < 1 || days > 30) return { ok: false, error: 'Follow up after 1 to 30 days.' };
  const reasons = [...new Set((x.lost_reasons ?? []).map((r) => String(r).replace(/\s+/g, ' ').trim()).filter(Boolean))].slice(0, 30);
  if (!reasons.length) return { ok: false, error: 'Keep at least one reason a lead is lost.' };
  const calTyped = String(x.calendar ?? '').trim();
  const calendar = calTyped ? normEmail(calTyped) : null;
  if (calTyped && !calendar) return { ok: false, error: 'The leasing calendar’s address doesn’t look right.' };
  const showing = x.showing_minutes === undefined ? null : Math.round(Number(x.showing_minutes));
  if (showing !== null && (!Number.isFinite(showing) || showing < 15 || showing > 240)) return { ok: false, error: 'A showing takes 15 minutes to 4 hours.' };
  const tbTyped = String(x.telebroad_link ?? '').trim();
  if (tbTyped && (!/^https:\/\/[^\s]+$/.test(tbTyped) || !/\{(id|phone)\}/.test(tbTyped) || tbTyped.length > 300)) {
    return { ok: false, error: 'The Telebroad link starts with https:// and has {id} or {phone} where the call’s id or the number goes.' };
  }
  const txTyped = String(x.telebroad_text_link ?? '').trim();
  if (txTyped && (!/^https:\/\/[^\s]+$/.test(txTyped) || txTyped.length > 300)) {
    return { ok: false, error: 'The link for a text conversation starts with https://, with {phone} where the renter’s number goes (and {line} for ours, if Telebroad needs it).' };
  }
  const rmTyped = String(x.rm_prospect_url ?? '').trim();
  if (rmTyped && (!/^https:\/\/[^\s]+$/.test(rmTyped) || !/\{(prospectId|displayId)\}/.test(rmTyped) || rmTyped.length > 300)) {
    return { ok: false, error: 'The Rent Manager link starts with https:// and has {prospectId} (or {displayId}) where the prospect’s number goes.' };
  }
  const vmTyped = String(x.voicemail_mailbox ?? '').trim();
  const voicemail = vmTyped ? normEmail(vmTyped) : null;
  if (vmTyped && !voicemail) return { ok: false, error: 'The voicemail mailbox’s address doesn’t look right.' };
  const lineTyped = String(x.text_line ?? '').trim();
  const textLine = lineTyped ? normPhone(lineTyped) : null;
  if (lineTyped && !textLine) return { ok: false, error: 'The text line needs ten digits.' };
  const hidden = [...new Set(x.hidden_property_ids ?? [])];
  if (hidden.some((p) => !isId(p))) return { ok: false, error: 'Choose the properties from the list.' };
  const sendersTyped = (x.not_renter_senders ?? []).map((t) => String(t).trim()).filter(Boolean);
  const senders = [...new Set(sendersTyped.map(cleanSender))];
  if (senders.includes(null)) return { ok: false, error: 'Each sender is a domain (example.com) or an email address.' };
  if (senders.length > 500) return { ok: false, error: 'Keep the list of senders under 500.' };
  const parking = [...new Set((x.parking_types ?? []).map((r) => String(r).replace(/\s+/g, ' ').trim().slice(0, 60)).filter(Boolean))].slice(0, 20);
  const up = await me.sb.from('leasing_settings').update({
    mailbox, import_label: label, first_contact_minutes: mins, follow_up_days: days, lost_reasons: reasons,
    ...(x.parking_types ? { parking_types: parking } : {}),
    ...(x.calendar !== undefined ? { calendar } : {}), ...(showing !== null ? { showing_minutes: showing } : {}),
    ...(x.telebroad_link !== undefined ? { telebroad_link: tbTyped || null } : {}),
    ...(x.telebroad_text_link !== undefined ? { telebroad_text_link: txTyped || null } : {}),
    ...(x.voicemail_mailbox !== undefined ? { voicemail_mailbox: voicemail } : {}),
    ...(x.rm_prospect_url !== undefined ? { rm_prospect_url: rmTyped || null } : {}),
    ...(x.text_line !== undefined ? { text_line: textLine } : {}),
    ...(x.hidden_property_ids !== undefined ? { hidden_property_ids: hidden } : {}),
    ...(x.not_renter_senders !== undefined ? { not_renter_senders: senders } : {}),
    updated_at: new Date().toISOString(), updated_by: me.id,
  }).eq('id', 1).select('id');
  if (up.error || !up.data?.length) return { ok: false, error: `Setup wasn’t saved${up.error ? `: ${up.error.message}` : ''}.` };
  touch();
  return { ok: true, message: 'Saved.' };
}

/** A Zillow listing tied to the portal property it is for; its untied leads follow. */
export async function tieListing(listingId: string, propertyId: string | null): Promise<Result> {
  const me = await who([['leasing.settings.listings', 'edit']]);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isId(listingId) || (propertyId && !isId(propertyId))) return { ok: false, error: 'Choose the property from the list.' };
  const up = await me.sb.from('leasing_listings').update({ property_id: propertyId || null }).eq('id', listingId).select('id');
  if (up.error || !up.data?.length) return { ok: false, error: 'The listing wasn’t changed.' };
  // Its leads with no property yet take this one, if the person may change leads.
  let moved = 0;
  if (propertyId && !(await refusalAll(me.sb, LEADS))) {
    const r = await me.sb.from('leasing_leads').update({ property_id: propertyId, updated_by: me.id, updated_at: new Date().toISOString() })
      .eq('listing_id', listingId).is('property_id', null).select('id');
    moved = r.data?.length ?? 0;
  }
  touch();
  return { ok: true, message: moved ? `Tied, with ${moved} lead${moved === 1 ? '' : 's'}.` : 'Tied.' };
}

export async function saveAgent(x: { id?: string | null; name: string; email?: string; phone?: string; title?: string; phone_ext?: string; active?: boolean; property_ids?: string[]; hours?: Hours }): Promise<Result> {
  const me = await who([['leasing.settings.agents', 'edit']]);
  if ('error' in me) return { ok: false, error: me.error };
  const name = cleanName(x.name);
  if (!name) return { ok: false, error: 'Give the agent’s name.' };
  const emailTyped = String(x.email ?? '').trim();
  const email = normEmail(emailTyped);
  if (emailTyped && !email) return { ok: false, error: 'That email address doesn’t look right.' };
  const phoneTyped = String(x.phone ?? '').trim();
  const phone = normPhone(phoneTyped);
  if (phoneTyped && !phone) return { ok: false, error: 'The phone number needs ten digits.' };
  // Their title and extension, for the signature on what they send (owner, Dec 14 2026). Left out, unchanged.
  const sig: Record<string, unknown> = {};
  if (x.title !== undefined) sig.title = String(x.title).replace(/\s+/g, ' ').trim().slice(0, 80) || null;
  if (x.phone_ext !== undefined) {
    const ext = String(x.phone_ext).replace(/\D/g, '');
    if (String(x.phone_ext).trim() && !/^\d{1,6}$/.test(ext)) return { ok: false, error: 'The extension is up to six digits.' };
    sig.phone_ext = ext || null;
  }
  const props = [...new Set(x.property_ids ?? [])];
  if (props.some((p) => !isId(p))) return { ok: false, error: 'Choose properties from the list.' };
  if (x.id && !isId(x.id)) return { ok: false, error: 'No such agent.' };
  // Working hours: each day one or more times, each a start before its end, or left out (a day off).
  const hours = x.hours === undefined ? undefined : cleanHours(x.hours);
  if (hours) {
    const given = Object.values(x.hours ?? {}).flatMap((d: any) => (Array.isArray(d) && Array.isArray(d[0]) ? d : d ? [d] : []));
    const bad = given.some((r: any) => !Array.isArray(r) || !/^\d\d:\d\d$/.test(r[0] ?? '') || !/^\d\d:\d\d$/.test(r[1] ?? '') || r[0] >= r[1]);
    if (bad) return { ok: false, error: 'Each working time needs a start before its end.' };
  }
  const withHours = hours === undefined ? {} : { hours };

  let id = x.id ?? null;
  let calNote = '';
  if (id) {
    const { data: was } = await me.sb.from('leasing_agents').select('name, email').eq('id', id).maybeSingle();
    const up = await me.sb.from('leasing_agents').update({ name, email, phone, active: x.active !== false, ...withHours, ...sig }).eq('id', id).select('id');
    if (up.error || !up.data?.length) return { ok: false, error: 'The agent wasn’t saved.' };
    // Their showings' events name them and invite their email: rewritten now; a new email is invited (and told).
    if (was && (was.name !== name || (was.email ?? null) !== (email ?? null))) {
      calNote = await rewriteShowingEvents(me.sb, { agent_id: id }, (was.email ?? null) !== (email ?? null));
    }
  } else {
    const { data: last } = await me.sb.from('leasing_agents').select('sort').order('sort', { ascending: false }).limit(1);
    const ins = await me.sb.from('leasing_agents').insert({ name, email, phone, active: x.active !== false, ...withHours, ...sig, sort: (last?.[0]?.sort ?? 0) + 1 }).select('id').single();
    if (ins.error || !ins.data) return { ok: false, error: `The agent wasn’t added${ins.error ? `: ${ins.error.message}` : ''}.` };
    id = ins.data.id;
  }
  // The properties they cover: the ones taken off are removed (checked: a refused delete says nothing), then the new ones added.
  const { data: had } = await me.sb.from('leasing_agent_properties').select('property_id').eq('agent_id', id);
  const before = new Set((had ?? []).map((r: any) => r.property_id));
  const off = [...before].filter((p) => !props.includes(p as string));
  if (off.length) {
    const del = await me.sb.from('leasing_agent_properties').delete().eq('agent_id', id).in('property_id', off).select('property_id');
    if (del.error || (del.data?.length ?? 0) !== off.length) return { ok: false, error: 'Some properties couldn’t be taken off this agent.' };
  }
  const on = props.filter((p) => !before.has(p));
  if (on.length) {
    const ins = await me.sb.from('leasing_agent_properties').insert(on.map((property_id) => ({ agent_id: id, property_id })));
    if (ins.error) return { ok: false, error: `The properties weren’t saved: ${ins.error.message}.` };
  }
  touch();
  return { ok: true, id: id!, message: x.id ? `Saved.${calNote}` : `Added ${name}.` };
}

/**
 * Take an agent off the team (owner, Dec 7 2026: "I need the option to remove or to inactivate an agent").
 * One with no leads and no showings is deleted; one with history is kept for it, marked removed and not
 * taking leads, so the leads and showings that name them still read true. Their open leads keep them
 * until someone gives those leads to another agent.
 */
export async function removeAgent(id: string): Promise<Result> {
  const me = await who([['leasing.settings.agents', 'edit']]);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isId(id)) return { ok: false, error: 'No such agent.' };
  const { data: a } = await me.sb.from('leasing_agents').select('name').eq('id', id).maybeSingle();
  if (!a) return { ok: false, error: 'No such agent.' };
  const [{ count: leads }, { count: shows }] = await Promise.all([
    me.sb.from('leasing_leads').select('id', { count: 'exact', head: true }).eq('agent_id', id),
    me.sb.from('leasing_showings').select('id', { count: 'exact', head: true }).eq('agent_id', id),
  ]);
  if (!leads && !shows) {
    // A refused delete says nothing: check it took.
    const del = await me.sb.from('leasing_agents').delete().eq('id', id).select('id');
    if (del.error || !del.data?.length) return { ok: false, error: 'The agent wasn’t removed.' };
    touch();
    return { ok: true, id, message: `Removed ${a.name}.` };
  }
  const up = await me.sb.from('leasing_agents').update({ removed_at: new Date().toISOString(), active: false }).eq('id', id).select('id');
  if (up.error || !up.data?.length) return { ok: false, error: 'The agent wasn’t removed.' };
  touch();
  return { ok: true, id, message: `Removed ${a.name}. Their ${[leads ? plural(leads, 'lead') : '', shows ? plural(shows, 'showing') : ''].filter(Boolean).join(' and ')} still show their name.` };
}

/** Pause an agent (no new leads, off the calendar) or have them take leads again. */
export async function setAgentActive(id: string, active: boolean): Promise<Result> {
  const me = await who([['leasing.settings.agents', 'edit']]);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isId(id)) return { ok: false, error: 'No such agent.' };
  const up = await me.sb.from('leasing_agents').update({ active: !!active }).eq('id', id).is('removed_at', null).select('name');
  if (up.error || !up.data?.length) return { ok: false, error: 'The agent wasn’t changed.' };
  touch();
  return { ok: true, id, message: active ? `${up.data[0].name} takes leads again.` : `${up.data[0].name} is paused: no new leads, and off the calendar.` };
}

/** Read the leasing inbox now, as the schedule does every five minutes. */
export async function readInboxNow(): Promise<Result> {
  const me = await who([['leasing.settings', 'edit'], ['leasing.read_inbox', 'allow']]);
  if ('error' in me) return { ok: false, error: me.error };
  const db = supabaseAdmin();
  if (!db) return { ok: false, error: 'The portal has no service key to save with.' };
  const r = await readLeasingInbox(db, { trigger: 'person', by: me.id });
  touch();
  if (r.ok === false) return { ok: false, error: r.error };
  const c = r.counts;
  const bits = [`${c.leads} new lead${c.leads === 1 ? '' : 's'}`, `${c.messages} message${c.messages === 1 ? '' : 's'} on leads`];
  if (c.unreadable) bits.push(`${c.unreadable} couldn’t be read`);
  if (c.other) bits.push(`${c.other} not from Zillow to look at, on Leasing today`);
  if (r.archiving) bits.push(`${c.archived} archived`);
  return { ok: true, message: `Read ${c.read} email${c.read === 1 ? '' : 's'}: ${bits.join(' · ')}.${r.archiving ? '' : ' Archiving is off, so they stay in the inbox.'}` };
}

/**
 * Every reader at once, for the leads already in the portal (owner, Dec 7 2026: "Can it be done to the ones
 * already in the portal now? I wanna see if it works"): Zillow's inbox, the leasing calendar's showings,
 * calls, emails and texts, with as many leads' earlier calls and emails looked up as about four minutes
 * allow (the five-minute reads do the rest), and Rent Manager's outcomes. Needs the action "Read everything now" (leasing.read_inbox).
 */
export async function readEverythingNow(): Promise<Result> {
  const me = await who([['leasing.settings', 'edit'], ['leasing.read_inbox', 'allow']]);
  if ('error' in me) return { ok: false, error: me.error };
  const db = supabaseAdmin();
  if (!db) return { ok: false, error: 'The portal has no service key to save with.' };
  const t0 = Date.now();
  const said: string[] = [];
  const failed: string[] = [];
  const note = (what: string, r: { ok: boolean; error?: string } | null, words: () => string) => {
    if (!r) return;
    if (r.ok) said.push(words()); else failed.push(`${what}: ${(r as any).error}`);
  };
  const inbox = await readLeasingInbox(db, { trigger: 'person', by: me.id });
  note('Zillow inbox', inbox as any, () => `${(inbox as any).counts?.leads ?? 0} new Zillow leads`);
  const cal = await readCalendar(db, { trigger: 'person' });
  note('Calendar', cal, () => `${(cal as any).counts.showings} showings from the calendar (${(cal as any).counts.leads} new leads, ${(cal as any).counts.agents} new agents)`);
  const calls = await readCalls(db, { trigger: 'person', history: { limit: 500, until: t0 + 100_000 } });
  note('Calls', calls as any, () => `${(calls as any).counts.onLeads ?? 0} new calls and ${(calls as any).counts.history?.calls ?? 0} earlier calls on ${(calls as any).counts.history?.leads ?? 0} leads`);
  const mail = await readEmails(db, { trigger: 'person', history: { limit: 500, until: t0 + 200_000 } });
  note('Emails', mail, () => `${(mail as any).counts.emails + (mail as any).counts.history.emails} emails on ${(mail as any).counts.history.leads} leads looked up, ${(mail as any).counts.voicemails} voicemails`);
  const texts = Date.now() < t0 + 240_000 ? await readTextHistory(db, { trigger: 'person', until: t0 + 245_000 }) : null;
  note('Texts', texts, () => `${(texts as any).counts.texts} texts`);
  const out = Date.now() < t0 + 250_000 ? await readOutcomes(db, { trigger: 'person' }) : null;
  note('Rent Manager', out as any, () => 'Rent Manager outcomes read');
  touch();
  const { count } = await db.from('leasing_leads').select('id', { count: 'exact', head: true }).or('history_calls_at.is.null,history_emails_at.is.null');
  const left = count ? ` ${count} leads still to look up; the five-minute reads finish them, or press again.` : ' Every lead has been looked up.';
  if (!said.length && failed.length) return { ok: false, error: failed.join(' · ') };
  return { ok: true, message: `${said.join(' · ')}.${failed.length ? ` Not read: ${failed.join(' · ')}.` : ''}${left}` };
}

/* ------------------------------------------------------------------ texting and emailing a lead from the portal */

/**
 * After a text or email goes out: it answers them, so "wrote again" clears, and a new lead is now contacted
 * (the same as a contact logged by hand, logContact).
 */
async function afterContact(sb: any, me: string, lead: { id: string; stage: Stage; first_contact_at: string | null }, iso: string) {
  const patch: Record<string, unknown> = { last_activity_at: iso, updated_at: iso, updated_by: me, waiting_since: null };
  if (lead.stage === 'new') {
    patch.stage = 'contacted';
    patch.first_contact_at = stampFirstContact(lead, 'contacted', iso);
    await sb.from('leasing_events').insert({ lead_id: lead.id, at: iso, kind: 'stage', source: 'person', by: me, detail: { from: 'new', to: 'contacted' } });
  }
  await sb.from('leasing_leads').update(patch).eq('id', lead.id);
}

/**
 * A text to the lead through Telebroad (owner, Dec 8 2026: "this should text the lead through Telebroad"),
 * from the line they last texted on, else the leasing text line in Leasing setup. It is on the timeline at
 * once, under Telebroad's own id, so the text reader keeps it once.
 */
export async function sendLeadText(leadId: string, body: string): Promise<Result> {
  const me = await who(LEADS);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isId(leadId)) return { ok: false, error: 'No such lead.' };
  const c = checkText(body);
  if (c.ok === false) return { ok: false, error: c.error };
  const lead = await leadOf(me.sb, leadId);
  if (!lead) return { ok: false, error: 'No such lead, or it isn’t yours to see.' };
  const { data: l } = await me.sb.from('leasing_leads').select('phone').eq('id', leadId).maybeSingle();
  if (!l?.phone) return { ok: false, error: 'The lead has no phone number: add one in the details.' };
  const { data: last } = await me.sb.from('leasing_events').select('detail').eq('lead_id', leadId).eq('kind', 'text').not('detail->>line', 'is', null)
    .order('at', { ascending: false }).limit(1);
  const settings = await loadLeasingSettings(me.sb);
  const line = normPhone(last?.[0]?.detail?.line) ?? settings.text_line;
  if (!line) return { ok: false, error: 'No text line is set: choose the leasing text line in Leasing setup.' };
  let sent: { id: string | null; status: string | null };
  try {
    sent = await sendSms(line, l.phone, c.text);
  } catch (e) {
    return { ok: false, error: e instanceof TelebroadError ? e.message : `Telebroad didn’t send it: ${(e as Error).message}` };
  }
  const iso = new Date().toISOString();
  // Sent: from here on nothing may say it wasn't, so a failed save is only a missing line until the text reader brings it.
  await me.sb.from('leasing_events').insert({
    lead_id: leadId, at: iso, kind: 'text', source: 'telebroad', by: me.id, body: c.text, ext_id: sent.id ? `tbsms:${sent.id}` : null,
    detail: { title: 'Texted them', direction: 'out', line, portal: true },
  });
  await afterContact(me.sb, me.id, lead, iso);
  touch();
  return { ok: true, message: sent.status && /fail|reject|error/i.test(sent.status) ? `Sent to Telebroad, which says: ${sent.status}.` : 'Text sent.' };
}

/**
 * An email to the lead from the leasing inbox (owner, Dec 8 2026). Their answer comes back to that inbox
 * and onto the timeline. Kept on the timeline under its Gmail id and Message-ID, so the email reader keeps it once.
 */
export async function sendLeadEmail(leadId: string, subject: string, body: string): Promise<Result> {
  const me = await who(LEADS);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isId(leadId)) return { ok: false, error: 'No such lead.' };
  const c = checkEmail({ subject, text: body });
  if (c.ok === false) return { ok: false, error: c.error };
  const lead = await leadOf(me.sb, leadId);
  if (!lead) return { ok: false, error: 'No such lead, or it isn’t yours to see.' };
  const { data: l } = await me.sb.from('leasing_leads').select('email').eq('id', leadId).maybeSingle();
  // Their own address only: the portal doesn't answer in Zillow chats (owner, Dec 17 2026).
  const to = normEmail(l?.email);
  if (!to || isZillowRelay(to)) return { ok: false, error: 'The lead has no email address: add one in the details.' };
  const settings = await loadLeasingSettings(me.sb);
  if (!settings.mailbox || !googleConfigured()) return { ok: false, error: 'The leasing inbox isn’t connected: set it in Leasing setup.' };
  // Signed by the person sending (owner, Dec 10 2026: the agent's name from the portal's data, never typed in code).
  const signer = await signerFor(me.sb, { userId: me.id });
  const text = signed(c.text, signatureText(settings, signer));
  let sent: { gmailId: string | null; messageId: string };
  try {
    sent = await sendFromInbox(settings.mailbox, { to, subject: c.subject, text, html: emailHtml(c.text, settings, signer, `cid:${LEASING_LOGO_CID}`) });
  } catch (e) {
    return { ok: false, error: `The email wasn’t sent: ${(e as Error).message}` };
  }
  const iso = new Date().toISOString();
  await me.sb.from('leasing_events').insert({
    lead_id: leadId, at: iso, kind: 'email', source: 'inbox', by: me.id, gmail_id: sent.gmailId, ext_id: `msg:${sent.messageId}`, body: text,
    email: { from: settings.mailbox, to, subject: c.subject, text },
    detail: { title: 'Emailed them', direction: 'out', subject: c.subject, portal: true },
  });
  await afterContact(me.sb, me.id, lead, iso);
  touch();
  return { ok: true, message: 'Email sent.' };
}

/* ------------------------------------------------------------------ approval to the keys, done outside Rent Manager */

/** A closing step proved by a person: on the timeline with what proved it, and the lead moved forward only. */
async function closingStep(sb: any, me: string, lead: { id: string; stage: Stage }, to: Stage, title: string, body: string | null, detail: Record<string, unknown> = {}) {
  const iso = new Date().toISOString();
  const ins = await sb.from('leasing_events').insert({ lead_id: lead.id, at: iso, kind: 'stage', source: 'person', by: me, body,
    detail: { from: lead.stage, to, title, ...detail } });
  if (ins.error) return { ok: false as const, error: `It wasn’t saved: ${ins.error.message}.` };
  const up = await sb.from('leasing_leads').update({ stage: to, last_activity_at: iso, updated_at: iso, updated_by: me }).eq('id', lead.id).select('id');
  if (up.error || !up.data?.length) return { ok: false as const, error: 'The lead wasn’t updated: you may not have Edit on Leads.' };
  touch();
  return { ok: true as const, message: `${STAGE_LABEL[to]}.` };
}

/** The lead's Rent Manager prospect, for the checks that read its files. */
async function prospectOfLead(sb: any, leadId: string): Promise<{ location: number; prospect: number; closing: any } | null> {
  const { data } = await sb.from('leasing_lead_rm').select('rm_location_id, rm_prospect_id, closing').eq('id', leadId).maybeSingle();
  return data?.rm_prospect_id ? { location: Number(data.rm_location_id), prospect: Number(data.rm_prospect_id), closing: data.closing ?? null } : null;
}

/**
 * The lease went out another way than Rent Manager's signing (owner, Dec 8 2026: "give a manual option too
 * for a lease sent outside RM"). Only from Approved.
 */
export async function markLeaseSent(leadId: string, how: string): Promise<Result> {
  const me = await who(LEADS);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isId(leadId)) return { ok: false, error: 'No such lead.' };
  const lead = await leadOf(me.sb, leadId);
  if (!lead) return { ok: false, error: 'No such lead, or it isn’t yours to see.' };
  if (lead.stage !== 'approved') return { ok: false, error: 'A lease is marked sent once the application is approved.' };
  const text = String(how ?? '').trim().slice(0, 500);
  if (!text) return { ok: false, error: 'Say how the lease was sent (by email, on paper in the office…).' };
  return closingStep(me.sb, me.id, lead, 'lease_sent', 'Lease sent outside Rent Manager', text);
}

/**
 * A lease signed outside Rent Manager is accepted only when a signed lease is found in the prospect's Rent
 * Manager history, put there in the last 60 days, and read as a signed lease (owner, Dec 8 2026).
 */
export async function findSignedLease(leadId: string): Promise<Result> {
  const me = await who(LEADS);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isId(leadId)) return { ok: false, error: 'No such lead.' };
  const lead = await leadOf(me.sb, leadId);
  if (!lead) return { ok: false, error: 'No such lead, or it isn’t yours to see.' };
  if (lead.stage !== 'lease_sent' && lead.stage !== 'approved') return { ok: false, error: 'A lease is signed after it is sent.' };
  const p = await prospectOfLead(me.sb, leadId);
  if (!p) return { ok: false, error: 'The lead isn’t matched to a prospect in Rent Manager yet, so there is nowhere to look for the lease.' };
  const admin = supabaseAdmin();
  if (!admin) return { ok: false, error: 'The server isn’t set up to read files (SUPABASE_SERVICE_ROLE_KEY).' };
  try {
    const found: any = await findFile(admin, { location: p.location, prospectId: p.prospect, leadId, want: 'signed_lease' });
    if (!found.file) {
      return { ok: false, error: found.looked
        ? `No signed lease among the ${plural(found.looked, 'file')} put in their Rent Manager history in the last 60 days${found.read.length ? ` (read: ${found.read.map((r) => `${r.name}, ${r.summary.toLowerCase()}`).join('; ')})` : ''}. Add the signed lease to their history in Rent Manager, then look again.`
        : 'No file was put in their Rent Manager history in the last 60 days. Add the signed lease there, then look again.' };
    }
    return closingStep(me.sb, me.id, lead, 'lease_signed', 'Lease signed outside Rent Manager',
      `Found in Rent Manager: ${found.file.name} (${found.file.date}). ${found.reading.summary}`, { rm_note_id: found.file.note_id });
  } catch (e) {
    return { ok: false, error: `Rent Manager’s files couldn’t be read: ${(e as Error).message}` };
  }
}

/**
 * The deposit (and maybe the first month) paid by an agency: its promise-to-pay letter is found in the
 * prospect's Rent Manager history and read for what it covers (owner, Dec 8 2026): both, the lead goes on;
 * the deposit only, the first month must be paid in Rent Manager first.
 */
export async function checkAgencyLetter(leadId: string): Promise<Result> {
  const me = await who(LEADS);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isId(leadId)) return { ok: false, error: 'No such lead.' };
  const lead = await leadOf(me.sb, leadId);
  if (!lead) return { ok: false, error: 'No such lead, or it isn’t yours to see.' };
  if (lead.stage !== 'lease_signed') return { ok: false, error: 'Payments are checked once the lease is signed.' };
  const p = await prospectOfLead(me.sb, leadId);
  if (!p) return { ok: false, error: 'The lead isn’t matched to a prospect in Rent Manager yet, so there is nowhere to look for the letter.' };
  const admin = supabaseAdmin();
  if (!admin) return { ok: false, error: 'The server isn’t set up to read files (SUPABASE_SERVICE_ROLE_KEY).' };
  try {
    const found: any = await findFile(admin, { location: p.location, prospectId: p.prospect, leadId, want: 'agency_letter' });
    if (!found.file) return { ok: false, error: found.looked
      ? `No promise-to-pay letter among the ${plural(found.looked, 'file')} put in their Rent Manager history in the last 60 days. Add the agency’s letter there, then look again.`
      : 'No file was put in their Rent Manager history in the last 60 days. Add the agency’s letter there, then look again.' };
    const verdict = letterVerdict(found.reading, p.closing?.pay ?? null);
    const body = `${found.file.name} (${found.file.date}): ${verdict.line}`;
    if (!verdict.ok) {
      // Kept on the timeline, so the team sees what the letter covers, and the lead stays where it is.
      await me.sb.from('leasing_events').insert({ lead_id: leadId, at: new Date().toISOString(), kind: 'note', source: 'person', by: me.id, body,
        detail: { title: 'Agency letter read', rm_note_id: found.file.note_id } });
      touch();
      return { ok: false, error: verdict.line };
    }
    return closingStep(me.sb, me.id, lead, 'paid', 'Paid: agency letter', body, { rm_note_id: found.file.note_id, agency: found.reading.agency });
  } catch (e) {
    return { ok: false, error: `Rent Manager’s files couldn’t be read: ${(e as Error).message}` };
  }
}

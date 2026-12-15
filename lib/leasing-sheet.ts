'use server';
/**
 * Leasing: bringing in the old Zillow inquiries sheet, once, a tab at a time (owner, Dec 7 2026). The
 * sheet is read as the person importing (the Workspace service account acting as them, scope
 * spreadsheets.readonly), so it reads only what they can open. Each row becomes a lead with its
 * timeline (lib/leasing-sheet-core.ts says how); its key is the sheet, tab and row, so importing a tab
 * again adds only rows that are new. A row whose renter is already a lead at the property within three
 * days (from the inbox, or typed in) is left out. Nothing is written to the sheet.
 */
import { revalidatePath } from 'next/cache';
import { supabaseServer } from '@/lib/supabase/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { signedIn } from '@/lib/supabase/who';
import { refusalAll } from '@/lib/permissions/server';
import { gapi, GoogleError, SHEETS_SCOPE } from '@/lib/google-workspace';
import { readTab, sheetId, SHEET_DETAIL } from '@/lib/leasing-sheet-core';
import { STAGE_LABEL, type Stage } from '@/lib/leasing-core';
import type { Result as Done } from '@/lib/actions';

const API = 'https://sheets.googleapis.com/v4/spreadsheets';
type Fail = { ok: false; error: string };

async function guard(): Promise<{ email: string } | Fail> {
  const sb = await supabaseServer();
  const me = await signedIn(sb);
  if (!me?.email) return { ok: false, error: 'Not signed in.' };
  const refused = await refusalAll(sb, [['leasing.settings.general', 'edit'], ['leasing.leads.leads', 'edit']]);
  return refused ? { ok: false, error: refused } : { email: me.email };
}

const why = (e: any) => (e instanceof GoogleError && /unauthorized_client|access_denied|invalid_scope/i.test(e.message)
  ? 'Google refused to read sheets: add the scope spreadsheets.readonly to the service account’s domain-wide delegation in the Google Admin console.'
  : `The sheet couldn’t be read: ${String(e?.message ?? e).slice(0, 200)}`);

/** The sheet's tabs and how many rows each has, to choose each tab's property. */
export async function sheetTabs(link: string): Promise<{ ok: true; id: string; title: string; tabs: { title: string; rows: number }[] } | Fail> {
  const g = await guard();
  if ('ok' in g) return g;
  const id = sheetId(link);
  if (!id) return { ok: false, error: 'Paste the sheet’s link from the browser’s address bar.' };
  try {
    const r = await gapi<any>(g.email, SHEETS_SCOPE, `${API}/${id}?fields=properties.title,sheets.properties(title,gridProperties.rowCount)`);
    return { ok: true, id, title: r.properties?.title ?? 'The sheet',
      tabs: (r.sheets ?? []).map((s: any) => ({ title: s.properties.title, rows: s.properties.gridProperties?.rowCount ?? 0 })) };
  } catch (e) { return { ok: false, error: why(e) }; }
}

export type TabResult = (Done & { ok: true; tab: string; read: number; added: number; already: number; matched: number; duplicate: number; noDate: number }) | Fail;

/** One tab into leads for one property (or none, for a tab whose property the portal doesn't manage). */
export async function importSheetTab(x: { id: string; tab: string; property_id: string | null }): Promise<TabResult> {
  const g = await guard();
  if ('ok' in g) return g;
  if (!/^[a-zA-Z0-9_-]{20,}$/.test(x.id) || !x.tab) return { ok: false, error: 'Choose the sheet and a tab.' };
  let rows: string[][];
  try {
    const r = await gapi<any>(g.email, SHEETS_SCOPE, `${API}/${x.id}/values/${encodeURIComponent(`'${x.tab.replace(/'/g, "''")}'!A1:J`)}?valueRenderOption=FORMATTED_VALUE`);
    rows = r.values ?? [];
  } catch (e) { return { ok: false, error: why(e) }; }
  const t = readTab(rows, new Date());
  if (!t.header) return { ok: false, error: `“${x.tab}” has no row with a Name column, so it wasn’t read.` };
  const db = supabaseAdmin();

  // Who is already a lead here (any source but this sheet), to leave the same renter out.
  const known: { email: string | null; phone: string | null; at: number }[] = [];
  for (let from = 0; ; from += 1000) {
    let q = db.from('leasing_leads').select('email, phone, received_at, lead_key').range(from, from + 999);
    q = x.property_id ? q.eq('property_id', x.property_id) : q.is('property_id', null);
    const { data, error } = await q;
    if (error) return { ok: false, error: error.message };
    for (const l of data ?? []) if (!String(l.lead_key ?? '').startsWith('sheet:')) known.push({ email: l.email, phone: l.phone, at: Date.parse(l.received_at) });
    if (!data || data.length < 1000) break;
  }
  const { data: agents } = await db.from('leasing_agents').select('id, name');
  const agentOf = (w: string | null) => (w ? (agents ?? []).find((a: any) => a.name.toLowerCase().split(/\s+/)[0] === w)?.id ?? null : null);

  const key = (row: number) => `sheet:${x.id}:${x.tab}:${row}`;
  const fresh = t.leads.filter((l) => !known.some((k) => Math.abs(k.at - Date.parse(l.received_at)) <= 3 * 86_400_000
    && ((l.email && k.email === l.email) || (l.phone && k.phone === l.phone))));
  const matched = t.leads.length - fresh.length;
  let added = 0;
  for (let i = 0; i < fresh.length; i += 500) {
    const part = fresh.slice(i, i + 500);
    const ins = await db.from('leasing_leads').upsert(part.map((l) => ({
      lead_key: key(l.row), source: 'zillow', source_detail: SHEET_DETAIL, property_id: x.property_id, listing_id: null,
      name: l.name, email: l.email, phone: l.phone, message: null, about: null, conversation_url: null,
      stage: l.stage, lost_reason: l.lost_reason, agent_id: agentOf(l.agent_word), received_at: l.received_at,
      first_contact_at: l.contacted_at, last_activity_at: l.contacted_at ?? l.received_at, waiting_since: null, created_at: l.received_at,
    })), { onConflict: 'lead_key', ignoreDuplicates: true }).select('id, lead_key');
    if (ins.error) return { ok: false, error: `Leads weren’t saved: ${ins.error.message}` };
    const ids = new Map((ins.data ?? []).map((r: any) => [r.lead_key, r.id]));
    added += ids.size;
    // Each new lead's timeline: the inquiry, what the sheet says of the contact and the showing, and each step.
    const events: any[] = [];
    for (const l of part) {
      const id = ids.get(key(l.row));
      if (!id) continue;
      const ext = key(l.row);
      events.push({ lead_id: id, at: l.received_at, kind: 'zillow', source: 'sheet', ext_id: `${ext}:in`, body: null, detail: { title: 'Zillow inquiry, from the inquiries sheet', tab: x.tab } });
      if (l.contacted) events.push({ lead_id: id, at: l.contacted_at ?? l.received_at, kind: 'note', source: 'sheet', ext_id: `${ext}:c`, body: l.contacted, detail: { title: 'Contacted (the sheet)' } });
      if (l.showed) events.push({ lead_id: id, at: l.contacted_at ?? l.received_at, kind: 'note', source: 'sheet', ext_id: `${ext}:s`, body: l.showed, detail: { title: 'Showed (the sheet)' } });
      const path: Stage[] = ['new', 'contacted', 'booked', 'showed', 'applied', 'approved', 'moved'];
      for (let s = 1; s <= path.indexOf(l.reached); s++) events.push({ lead_id: id, at: l.contacted_at ?? l.received_at, kind: 'stage', source: 'sheet',
        ext_id: `${ext}:${path[s]}`, body: null, detail: { from: path[s - 1], to: path[s], title: `From the sheet: ${STAGE_LABEL[path[s]]}` } });
      if (l.stage === 'lost') events.push({ lead_id: id, at: l.contacted_at ?? l.received_at, kind: 'stage', source: 'sheet', ext_id: `${ext}:lost`,
        body: l.lost_reason, detail: { from: l.reached, to: 'lost' } });
    }
    for (let j = 0; j < events.length; j += 1000) {
      const ev = await db.from('leasing_events').upsert(events.slice(j, j + 1000), { onConflict: 'ext_id', ignoreDuplicates: true });
      if (ev.error) return { ok: false, error: `The timelines weren’t all saved: ${ev.error.message}` };
    }
  }
  revalidatePath('/leasing', 'layout');
  return { ok: true, tab: x.tab, read: t.leads.length, added, already: fresh.length - added, matched, duplicate: t.skipped.duplicate, noDate: t.skipped.noDate };
}

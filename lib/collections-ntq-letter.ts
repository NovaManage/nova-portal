/**
 * The Notice to Quit, made by the portal exactly as Rent Manager's
 * "NTQ Letter (Nonpayment of Rent)" template makes it.
 *
 * Rent Manager fills in a letter template only inside its own desktop program;
 * its web API cannot. So the portal runs the template's own script here:
 *
 *   $date     = today, "mmmm,dd,yyyy"                       (November,05,2026)
 *   $quitDate = today + 34 days                             (12/9/2026)
 *   $owner    = the unit's "Owner Name" field                (else the property's primary owner)
 *   $address  = the unit's street, city state zip           (else the tenant's address)
 *   $tenant   = every contact 18 or older, or with no age, "First Middle Last"
 *   $marshal  = by the unit's city: Hartford, Waterbury, Bridgeport/Hamden (Setup → Letters)
 *
 * Calibri metrics (Carlito), the template's sizes and spacing, and the
 * letterhead and footer copied from the last NTQ Rent Manager printed in the
 * same location, so the page looks like the ones it replaces. A person can
 * correct any line before printing; the edits are kept with the letter.
 * If Setup has a Right to Counsel notice, it is added after the NTQ.
 */

import { PDFDocument, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import type { RmClient } from '@/lib/rm-client';
import { CARLITO_REGULAR, CARLITO_BOLD, CARLITO_ITALIC } from '@/lib/fonts/carlito';
import { todayNY } from '@/lib/dates';
import { addDays } from '@/lib/collections';

export type LetterProfile = {
  signer: string; dated_at: string;
  /** The state marshal for a city not listed in by_city. */
  marshal: string;
  /** The marshal serves by town: the city of the unit's address picks him. */
  by_city?: Record<string, string>;
};
export const DEFAULT_PROFILE: LetterProfile = {
  signer: 'Carmen Holt | Compliance Coordinator', marshal: 'Hana Lo Douglas, State Marshal', dated_at: 'Hartford',
  by_city: {
    Hartford: 'Hana Lo Douglas, State Marshal', Waterbury: 'Miles Brandt, State Marshal',
    Bridgeport: 'Aldo Brandt, State Marshal', Hamden: 'Aldo Brandt, State Marshal',
  },
};
/** The marshal for a city: an exact (case-blind) match in the list, else the default. */
export const marshalFor = (p: LetterProfile, city: string) => {
  const hit = Object.entries(p.by_city ?? {}).find(([c]) => c.trim().toLowerCase() === city.trim().toLowerCase());
  return hit?.[1] || p.marshal;
};
export const profileFor = (profiles: Record<string, Partial<LetterProfile>> | null | undefined, loc: number): LetterProfile =>
  ({ ...DEFAULT_PROFILE, ...(profiles?.default ?? {}), ...(profiles?.[String(loc)] ?? {}) });

/** What the notice says. Everything here can be corrected by a person before printing. */
export type NtqFacts = {
  owner: string; address: string; occupants: string[];
  /** The date printed after "Dated at" (the issue date). */
  issued_on: string; quit_on: string;
  marshal: string; signer: string; dated_at: string;
  property?: string | null;
};

const one = (r: any) => (Array.isArray(r?.data) ? r.data[0] : r?.data) ?? null;
const clean = (s: any) => String(s ?? '').replace(/\s+/g, ' ').trim();
const ageOn = (dob: string, day: string) => {
  const b = dob.slice(0, 10); let a = Number(day.slice(0, 4)) - Number(b.slice(0, 4));
  if (day.slice(5) < b.slice(5)) a--; return a;
};

/** Everything the notice says, read from Rent Manager the way the template reads it. */
export async function ntqFacts(rm: RmClient, loc: number, tenantId: number, issuedOn: string, quitOn: string,
  profile: LetterProfile): Promise<NtqFacts> {
  const { occupants, unit, prop, propertyId, addr, address } = await tenantPlace(rm, loc, tenantId, issuedOn);

  // $owner: the unit's "Owner Name", else the property's primary owner, else its billing name.
  const udf = ((unit?.UserDefinedValues ?? []) as any[]).find((x) => /^owner\s*name$/i.test(clean(x.Name)));
  const ownerId = Number(prop?.PrimaryOwnerID);
  const owner = clean(udf?.Value)
    || (ownerId > 0 ? clean(one(await rm.request('GET', `Owners/${ownerId}`, { locationId: loc, query: { fields: 'OwnerID,Name' } }))?.Name) : '')
    || clean(prop?.BillingName1);
  if (!owner) throw new Error(`The property (${prop?.Name ?? propertyId}) has no owner in Rent Manager, so the notice has no landlord.`);

  // $marshal: the one who serves the unit's city.
  const marshal = marshalFor(profile, clean(addr.City));

  return { owner, address, occupants, issued_on: issuedOn, quit_on: quitOn,
    marshal, signer: profile.signer, dated_at: profile.dated_at,
    property: clean(prop?.Name) || null };
}

/** The tenant's adults and the unit's address (street, then city, state and zip), as Rent Manager has them. */
export async function tenantPlace(rm: RmClient, loc: number, tenantId: number, day: string) {
  const issuedOn = day;
  const t = one(await rm.request('GET', `Tenants/${tenantId}`, { locationId: loc, query: {
    fields: 'TenantID,Name,PropertyID,Contacts,Addresses,Leases', embeds: 'Contacts,Addresses,Leases' } }));
  if (!t) throw new Error(`Tenant ${tenantId} is not in Rent Manager location ${loc}.`);

  // $tenant: every contact 18 or older, or with no age on file.
  const occupants = ((t.Contacts ?? []) as any[])
    .filter((c) => !c.DateOfBirth || String(c.DateOfBirth).startsWith('0001') || ageOn(String(c.DateOfBirth), issuedOn) >= 18)
    .map((c) => clean([c.FirstName, c.MiddleName, c.LastName].filter((x) => clean(x)).join(' ')))
    .filter(Boolean);
  if (!occupants.length) occupants.push(clean(t.Name));

  // The lease with the latest start (the template's Lease($b)).
  const lease = ((t.Leases ?? []) as any[]).sort((a, b) => String(b.MoveInDate).localeCompare(String(a.MoveInDate)))[0];
  const unitId = Number(lease?.UnitID);
  const unit = unitId > 0 ? one(await rm.request('GET', `Units/${unitId}`, { locationId: loc, query: {
    fields: 'UnitID,Name,PropertyID,Addresses,UserDefinedValues', embeds: 'Addresses,UserDefinedValues' } })) : null;
  const propertyId = Number(unit?.PropertyID ?? t.PropertyID ?? lease?.PropertyID);
  const prop = one(await rm.request('GET', `Properties/${propertyId}`, { locationId: loc, query: {
    fields: 'PropertyID,Name,ShortName,BillingName1,PrimaryOwnerID' } }));

  // $address: the unit's address, else the tenant's.
  const usable = (as: any[]) => as.filter((a) => clean(a?.Street))
    .sort((a, b) => Number(Boolean(b.IsPrimary)) - Number(Boolean(a.IsPrimary)))[0];
  const addr = usable((unit?.Addresses ?? []) as any[]) ?? usable((t.Addresses ?? []) as any[]);
  if (!addr) throw new Error('Neither the unit nor the tenant has an address in Rent Manager, so the notice cannot say where.');
  const street = clean(String(addr.Street).split(/\r?\n/)[0]);
  const csz = `${clean(addr.City)}${addr.City ? ', ' : ''}${clean(addr.State)} ${clean(addr.PostalCode)}`.trim();
  const address = [street, csz].filter(Boolean).join(', ');
  return { occupants, unit, prop, propertyId, addr, street, csz, address };
}

/* ------------------------------------------------------------- the page */

const letterheads = new Map<number, { at: number; bytes: Uint8Array | null }>();

/** The last NTQ letter Rent Manager printed in this location: its letterhead and footer are reused. */
export async function letterhead(rm: RmClient, loc: number, templateName: string): Promise<Uint8Array | null> {
  const hit = letterheads.get(loc);
  if (hit && Date.now() - hit.at < 6 * 3600_000) return hit.bytes;
  let bytes: Uint8Array | null = null;
  try {
    const since = addDays(todayNY(), -400);
    const notes = await rm.getAll('HistoryNotes', loc, { fields: 'HistoryID,HistoryDate,FileID,Note',
      filters: `EntityType,eq,Tenant;HistoryDate,ge,${since};Note,sw,${templateName}` });
    const last = notes.filter((n) => Number(n.FileID) > 0).sort((a, b) => String(b.HistoryDate).localeCompare(String(a.HistoryDate)))[0];
    if (last) {
      const n = one(await rm.request('GET', `HistoryNotes/${last.HistoryID}`, { locationId: loc, query: { embeds: 'Attachment' } }));
      const url = n?.Attachment?.DownloadURL;
      if (url) { const f = await fetch(url, { cache: 'no-store' }); if (f.ok) bytes = new Uint8Array(await f.arrayBuffer()); }
    }
  } catch { bytes = null; }
  letterheads.set(loc, { at: Date.now(), bytes });
  return bytes;
}

export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** The template's Date("mmmm,dd,yyyy"): November,05,2026. */
export const templateDay = (d: string) => `${MONTHS[Number(d.slice(5, 7)) - 1]},${d.slice(8, 10)},${d.slice(0, 4)}`;
/** The template's DateAdd: 12/9/2026. */
export const shortDay = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}/${d.slice(0, 4)}`;

/** Words wrapped to a width, as lines. */
export function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const out: string[] = [];
  let line = '';
  for (const w of text.split(' ')) {
    const t = line ? `${line} ${w}` : w;
    if (font.widthOfTextAtSize(t, size) > width && line) { out.push(line); line = w; } else line = t;
  }
  out.push(line);
  return out;
}

export const b64 = (s: string) => Uint8Array.from(Buffer.from(s, 'base64'));

/**
 * The notice as a PDF, laid out as the template lays it out (Calibri 11, title
 * 14 underlined, 108% line height, 7pt after each paragraph, signature on the
 * right, the marshal's return below).
 */
export async function ntqPdf(f: NtqFacts, opts: { letterhead?: Uint8Array | null; rightToCounsel?: Uint8Array | null } = {}) {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  doc.setTitle(`Notice to Quit — ${f.occupants[0] ?? ''}`);
  doc.setAuthor(f.owner);
  const page: PDFPage = doc.addPage([612, 792]);
  const reg = await doc.embedFont(b64(CARLITO_REGULAR), { subset: true });
  const bold = await doc.embedFont(b64(CARLITO_BOLD), { subset: true });
  const ital = await doc.embedFont(b64(CARLITO_ITALIC), { subset: true });
  const ink = rgb(0, 0, 0);

  if (opts.letterhead) {
    try {
      const src = await PDFDocument.load(opts.letterhead, { ignoreEncryption: true });
      const sp = src.getPage(0);
      const { width, height } = sp.getSize();
      const head = await doc.embedPage(sp, { left: 0, right: width, top: height, bottom: height - 124 });
      const foot = await doc.embedPage(sp, { left: 0, right: width, top: 86, bottom: 0 });
      page.drawPage(head, { x: 0, y: 792 - 124, width: 612, height: 124 });
      page.drawPage(foot, { x: 0, y: 0, width: 612, height: 86 });
    } catch { /* a plain page is still a valid notice */ }
  }

  const S = 11; const LH = 13.4; const GAP = 7;
  const L = 50; const R = 562; const W = R - L;
  // y is the baseline; the first line sits where Rent Manager's does (top of text at 139pt).
  let y = 792 - 148;
  const draw = (s: string, x: number, font = reg, size = S) => page.drawText(s, { x, y, font, size, color: ink });
  const para = (s: string, x = L, font = reg) => { for (const ln of wrap(s, font, S, R - x)) { draw(ln, x, font); y -= LH; } y -= GAP; };
  /** A bold label, then text that wraps back to the margin. */
  const labelled = (label: string, value: string) => {
    draw(label, L, bold);
    const lw = bold.widthOfTextAtSize(`${label} `, S);
    const first = wrap(value, reg, S, W - lw);
    draw(first[0], L + lw);
    const rest = first.slice(1).join(' ');
    y -= LH;
    if (rest) for (const ln of wrap(rest, reg, S, W)) { draw(ln, L); y -= LH; }
    y -= GAP;
  };
  /** "As to …" in roman, then the reason in italic, wrapping under the indent. */
  const asTo = (who: string, why: string) => {
    const x = L + 31; const head = `As to ${who} - `;
    const hw = reg.widthOfTextAtSize(head, S);
    const headLines = wrap(head.trimEnd(), reg, S, R - x);
    for (const ln of headLines.slice(0, -1)) { draw(ln, x); y -= LH; }
    const lastHead = `${headLines[headLines.length - 1]} `;
    draw(lastHead, x);
    const lw = headLines.length > 1 ? reg.widthOfTextAtSize(lastHead, S) : hw;
    const words = wrap(why, ital, S, R - x - lw);
    draw(words[0], x + lw, ital);
    y -= LH;
    const rest = words.slice(1).join(' ');
    if (rest) for (const ln of wrap(rest, ital, S, R - x)) { draw(ln, x, ital); y -= LH; }
  };

  const people = f.occupants.join(', ');
  labelled('To: Current occupant(s) of:', `${f.address}.`);
  labelled('Occupants:', `${people}, John Doe, Jane Doe.`);
  y -= LH;                                                   // the template's empty line
  const title = 'NOTICE TO QUIT POSSESSION';
  const tw = reg.widthOfTextAtSize(title, 14);
  y -= 4;
  page.drawText(title, { x: (612 - tw) / 2 + 12, y, font: reg, size: 14, color: ink });
  page.drawLine({ start: { x: (612 - tw) / 2 + 12, y: y - 2 }, end: { x: (612 - tw) / 2 + 12 + tw, y: y - 2 }, thickness: 0.7, color: ink });
  y -= 17 + GAP + LH;                                        // after the title, and the empty line below it
  para(`${f.owner} hereby gives you notice that you are to quit possession of the premises now occupied by you at ${f.address}, on or before ${shortDay(f.quit_on)}, ${f.owner} reason is as follows:`);
  asTo(people, 'Nonpayment of Rent.');
  y -= GAP;
  asTo('John Doe Jane Doe', `You never had the right or privilege to occupy ${f.address}.`);
  y -= LH;                                                   // the template's empty line
  para('Any payments tendered after the service of this Notice will be accepted for use and occupancy only and not for rent, with full reservation of rights to continue with the eviction action.', L + 1);
  para(`If you do not voluntarily vacate the premises on or before the above-termination date, it is ${f.owner} intention to commence eviction proceedings against you to recover possession of the premises. If such an eviction proceeding is commenced, you will receive notice and be given an opportunity to present a defense.`, L + 1);
  para('Included with this Notice to Quit is the Right to Counsel Notice in English & Spanish.', L + 1);
  const dated = `Dated at ${f.dated_at}, Connecticut, `;
  draw(dated, L + 12);
  const dx = L + 12 + reg.widthOfTextAtSize(dated, S);
  draw(templateDay(f.issued_on), dx, ital);
  draw('.', dx + ital.widthOfTextAtSize(templateDay(f.issued_on), S));
  y -= LH + GAP;

  const right = (s: string) => { draw(s, R - reg.widthOfTextAtSize(s, S)); y -= LH + GAP; };
  right(f.owner);
  right('__________________________');
  right(f.signer);

  // The marshal's return of service (the template's table: 10pt labels, 9pt lines).
  const sx = 28; const sLH = 11 + GAP;
  const pair = (label: string, rest: string) => {
    page.drawText(label, { x: sx, y, font: bold, size: 10, color: ink });
    page.drawText(rest, { x: sx + bold.widthOfTextAtSize(label, 10) + 2, y, font: reg, size: 9, color: ink });
    y -= sLH;
  };
  pair('SERVICE MADE AT:', '___________________________________________________________________');
  pair('ON:', ' __________________');
  for (const ln of ['Then and there I made due and legal service of the foregoing Notice to Quit Possession and Right to',
    'Counsel, by leaving a true and attested copy(s) at the usual place of abode of each of the within-named',
    'tenants(s) and or Occupants(s) ,________________________________________________________.']) {
    page.drawText(ln, { x: sx, y, font: bold, size: 9, color: ink }); y -= sLH - 1;
  }
  pair('ATTEST:', ' ______________________________');
  page.drawText(f.marshal, { x: sx, y, font: bold, size: 9, color: ink });

  if (opts.rightToCounsel) {
    try {
      const rtc = await PDFDocument.load(opts.rightToCounsel, { ignoreEncryption: true });
      for (const pg of await doc.copyPages(rtc, rtc.getPageIndices())) doc.addPage(pg);
    } catch { /* the NTQ stands on its own */ }
  }
  return doc.save();
}

type LetterSettings = { ntq_template_name: string; letter_profiles?: any; right_to_counsel_path?: string | null };

/**
 * Makes the case's NTQ and keeps it in the portal. With `edited`, the lines a
 * person corrected replace what Rent Manager says.
 */
export async function makeNtq(rm: RmClient, db: any, c: { id: string; location_id: number; tenant_id: number },
  s: LetterSettings, issuedOn: string, quitOn: string, edited?: Partial<NtqFacts> | null) {
  const loc = Number(c.location_id);
  const base = edited?.owner && edited?.address && edited?.occupants?.length
    ? null : await ntqFacts(rm, loc, Number(c.tenant_id), issuedOn, quitOn, profileFor(s.letter_profiles, loc));
  const facts: NtqFacts = { ...(base ?? {} as NtqFacts), issued_on: issuedOn, quit_on: quitOn,
    ...(base ? {} : { marshal: profileFor(s.letter_profiles, loc).marshal, signer: profileFor(s.letter_profiles, loc).signer,
      dated_at: profileFor(s.letter_profiles, loc).dated_at }),
    ...Object.fromEntries(Object.entries(edited ?? {}).filter(([, v]) => v != null && v !== '')) } as NtqFacts;
  const [head, rtc] = await Promise.all([
    letterhead(rm, loc, s.ntq_template_name),
    !s.right_to_counsel_path ? Promise.resolve(null) : db.storage.from('collections-docs').download(s.right_to_counsel_path)
      .then((r: any) => (r.data ? r.data.arrayBuffer().then((b: ArrayBuffer) => new Uint8Array(b)) : null)).catch(() => null),
  ]);
  const bytes = await ntqPdf(facts, { letterhead: head, rightToCounsel: rtc });
  const path = `letters/${c.id}/ntq-${facts.issued_on}-${Date.now()}.pdf`;
  const { error } = await db.storage.from('collections-docs').upload(path, bytes, { contentType: 'application/pdf' });
  if (error) throw new Error(`The NTQ was made but could not be saved: ${error.message}`);
  return { path, facts, letterhead: Boolean(head), right_to_counsel: Boolean(rtc) };
}

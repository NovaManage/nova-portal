/**
 * Every email collections sends, in one list — what it is, who gets it, when,
 * and how it looks today — so each can be previewed and sent as a test to the
 * person testing, never to the real recipients.
 */
import type { Db } from '@/lib/ai';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import type { MailFile } from '@/lib/mailer';
import {
  loadSettings, openCases, dueToday, esc, mailHtml, portalReaders,
  reviewEmail, reviewSubject, digestEmail, digestSubject, prequitEmail, prequitSubject,
} from '@/lib/collections-run';
import { todayNY, fmtDay, addDays, monthStart } from '@/lib/collections';

export type MailKey = 'review' | 'prequit' | 'digest' | 'marshal' | 'attorney' | 'pm_reinstatement';

export const MAILS: { key: MailKey; title: string; when: string; how: 'sent' | 'draft' }[] = [
  { key: 'review', title: 'The monthly review is ready', when: 'The morning of the review day (the 15th), sent by the portal.', how: 'sent' },
  { key: 'prequit', title: 'Last calls before the quit date', when: 'The morning the PM calls are due, or “Email the call list” on a case. Sent by the portal.', how: 'sent' },
  { key: 'digest', title: 'Collections today', when: 'Every weekday morning when something is due or late. Sent by the portal.', how: 'sent' },
  { key: 'marshal', title: 'NTQ to serve (to the marshal)', when: 'From a case once the NTQ is issued: sent by the portal with the NTQ attached, a copy to you.', how: 'draft' },
  { key: 'attorney', title: 'New eviction (to the attorney)', when: 'From a case at the attorney step: sent with the served NTQ, the NTQ and the ledger attached.', how: 'draft' },
  { key: 'pm_reinstatement', title: 'Send the reinstatement letter (to the PM)', when: 'From a case when the NTQ is not valid: sent by the portal to the unit’s PM.', how: 'draft' },
];

const SAMPLE = { name: 'Sample Tenant', property_short: 'NS', unit: '101', manager_name: 'Sample PM', owed_now: 2450, quit_on: addDays(todayNY(), 3) };

/** One email as it would go out today: who it is for, its subject and body (with real cases where there are some). */
export async function buildMail(db: Db, key: MailKey, origin: string): Promise<{ to: string; subject: string; html: string; sample: boolean }> {
  const s = await loadSettings(db);
  const today = todayNY();
  switch (key) {
    case 'review': {
      const { data: cycle } = await db.from('collections_cycles').select('id').eq('kind', 'regular').order('month', { ascending: false }).limit(1).maybeSingle();
      const { data } = cycle ? await db.from('collections_reviews').select('recommendation').eq('cycle_id', cycle.id) : { data: [] as any[] };
      const rows = data ?? [];
      const r = { count: rows.length || 24, ntq: rows.filter((x: any) => x.recommendation === 'ntq').length || 15, wait: rows.filter((x: any) => x.recommendation === 'wait').length || 9 };
      return { to: s.lead_email ?? '(no lead email in Setup)', subject: reviewSubject(r.count), html: reviewEmail(r, origin, await portalReaders(db, s.lead_email ?? '')), sample: !rows.length };
    }
    case 'prequit': {
      const open = (await openCases(db)).filter((c: any) => !c.sent_attorney_on && c.quit_on).slice(0, 6);
      const cases = open.length ? open : [SAMPLE];
      return { to: [s.supervisor_email, s.lead_email].filter(Boolean).join(', ') || '(no supervisor email in Setup)',
        subject: prequitSubject(cases.length), html: prequitEmail(cases, origin, await portalReaders(db, [s.supervisor_email, s.lead_email].filter(Boolean).join(', '))), sample: !open.length };
    }
    case 'digest': {
      const due = (await dueToday(db, today)).slice(0, 12);
      const list = due.length ? due : [{ c: SAMPLE, n: { text: 'Upload the served NTQ', due: today, late: false } }];
      return { to: s.lead_email ?? '(no lead email in Setup)', subject: digestSubject(list.length), html: digestEmail(list, origin, await portalReaders(db, s.lead_email ?? '')), sample: !due.length };
    }
    case 'marshal': {
      const who = Object.keys(s.letter_profiles?.default?.marshal_emails ?? {})[0];
      const to = (who && s.letter_profiles?.default?.marshal_emails?.[who]) || s.marshal_email || '(no marshal email in Setup)';
      return { to, subject: `NTQ to serve — ${SAMPLE.name}, ${SAMPLE.property_short} ${SAMPLE.unit}`, sample: true,
        html: mailHtml('NTQ to serve', `Hi${who ? ` ${esc(who.split(',')[0])}` : ''}, please serve the attached Notice to Quit and send the served copy back with your return.`,
          ['Tenant', 'Unit', 'Quit date'], [[SAMPLE.name, `${SAMPLE.property_short} ${SAMPLE.unit}`, fmtDay(SAMPLE.quit_on)]],
          '<p style="font-size:13px;color:#4a352b">Sent from a case, the NTQ PDF is attached.</p>') };
    }
    case 'attorney':
      return { to: s.attorney_email ?? '(no attorney email in Setup)', subject: `New eviction — ${SAMPLE.name}, ${SAMPLE.property_short} ${SAMPLE.unit}`, sample: true,
        html: mailHtml('New eviction', 'Please start the summary process for the tenant below. Attached: the served NTQ, the full ledger and the signed lease.',
          ['Tenant', 'Unit', 'Owes'], [[SAMPLE.name, `${SAMPLE.property_short} ${SAMPLE.unit}`, `$${SAMPLE.owed_now.toLocaleString('en-US')}`]],
          '<p style="font-size:13px;color:#4a352b">Sent from a case, the served NTQ, the NTQ and the ledger are attached.</p>') };
    case 'pm_reinstatement':
      return { to: '(the case’s PM, from Setup → Property managers)', subject: `Reinstatement letter to email — ${SAMPLE.name}`, sample: true,
        html: mailHtml('Reinstatement letter', `Please email the reinstatement letter in ${SAMPLE.name}'s Rent Manager history to the tenant from your email today, then let me know.`, [], []) };
  }
}

/* ---------------------------------------------- emails about one case */

export type CaseMailKey = 'marshal' | 'attorney' | 'pm_reinstatement';

/**
 * Replies from the attorney or the marshal go to the collections lead, whoever pressed send (owner,
 * Nov 2026). The PM's emails are internal and keep Nova's own address. The lead's address is a
 * setting, COLLECTIONS_LEGAL_REPLY_TO on the server, not written here: the code is public (Dec 2
 * 2026). Without it, replies go to the office mailbox, so they still reach Nova.
 */
export const legalReplyTo = () => process.env.COLLECTIONS_LEGAL_REPLY_TO?.trim() || 'office@novamanage.com';
export const replyToFor = (key: CaseMailKey) => (key === 'attorney' || key === 'marshal' ? legalReplyTo() : undefined);

/**
 * The tenant's full ledger as a PDF (every charge and payment since the tenant's first, with the
 * running balance) — for the attorney, who files on the whole history (owner, Nov 2026; it was
 * twelve months before).
 */
export const FULL_LEDGER_MONTHS = 360;
export async function ledgerPdf(c: any): Promise<Uint8Array> {
  const { tenantLedger } = await import('@/lib/collections-alloc');
  const l = await tenantLedger(c.location_id, c.tenant_id, FULL_LEDGER_MONTHS);
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const usd = (n: number | null) => n == null ? '' : '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const clean = (t: string) => String(t ?? '').replace(/[^\x20-\x7E]/g, ' ');
  let page = doc.addPage([612, 792]); let y = 740;
  const head = () => {
    page.drawText(clean('Tenant ledger - ' + c.name), { x: 40, y, size: 14, font: bold }); y -= 18;
    const first = l.rows[0]?.date ?? l.since;
    page.drawText(clean(`${c.property_name ?? c.property_short ?? ''} ${c.unit ?? ''} - Rent Manager #${c.tenant_display_id ?? c.tenant_id} - full ledger since ${fmtDay(first)} - printed ${fmtDay(todayNY())}`),
      { x: 40, y, size: 9, font, color: rgb(0.35, 0.3, 0.27) }); y -= 22;
    const cols = ['Date', 'Code', 'Description', 'Charge', 'Payment', 'Balance'];
    [40, 100, 150, 400, 460, 525].forEach((x, i) => page.drawText(cols[i], { x, y, size: 8.5, font: bold }));
    y -= 13;
  };
  head();
  page.drawText('Opening balance', { x: 150, y, size: 9, font }); page.drawText(usd(l.opening), { x: 525, y, size: 9, font }); y -= 13;
  for (const r of l.rows) {
    if (y < 50) { page = doc.addPage([612, 792]); y = 740; head(); }
    page.drawText(fmtDay(r.date), { x: 40, y, size: 9, font });
    page.drawText(clean(r.code).slice(0, 8), { x: 100, y, size: 9, font });
    page.drawText(clean(r.text).slice(0, 48), { x: 150, y, size: 9, font });
    page.drawText(usd(r.charge), { x: 400, y, size: 9, font });
    page.drawText(usd(r.payment), { x: 460, y, size: 9, font });
    page.drawText(usd(r.balance), { x: 525, y, size: 9, font });
    y -= 13;
  }
  y -= 6; page.drawText('Balance now: ' + usd(l.balance), { x: 40, y, size: 10.5, font: bold });
  return doc.save();
}

async function stored(db: Db, path: string | null | undefined, filename: string): Promise<MailFile | null> {
  if (!path) return null;
  const { data } = await (db as any).storage.from('collections-docs').download(path);
  return data ? { filename, content: new Uint8Array(await data.arrayBuffer()) } : null;
}

/** One case's email — marshal, attorney or PM — with its documents attached (when withFiles). */
export async function buildCaseMail(db: Db, c: any, key: CaseMailKey, opts: { pm?: { email?: string } | null; withFiles?: boolean; rmFiles?: { id: number; name: string }[];
  /** No lease was found for the tenant: the attorney's email says Nova has none on file (owner, Nov 2026). */
  noLease?: boolean } = {}) {
  const s = await loadSettings(db);
  const unit = `${c.property_short ?? ''} ${c.unit ?? ''}`.trim();
  const safe = String(c.name ?? 'tenant').replace(/[^A-Za-z0-9 ]/g, '').trim().replace(/\s+/g, '-');
  const files: MailFile[] = [];
  const names: string[] = [];
  /** Files that could not be read to attach: the attorney's email does not go without them. */
  const missed: string[] = [];
  const add = async (f: () => Promise<MailFile | null>, label: string, has: boolean) => {
    if (!has) return;
    names.push(label);
    if (opts.withFiles) { const x = await f().catch(() => null); if (x) files.push(x); else missed.push(label); }
  };
  if (key === 'marshal') {
    const who = c.letters?.ntq?.facts?.marshal as string | undefined;
    const to = (who && s.letter_profiles?.default?.marshal_emails?.[who]) || s.marshal_email || '';
    await add(() => stored(db, c.letters?.ntq?.path, `NTQ-${safe}.pdf`), 'The Notice to Quit', Boolean(c.letters?.ntq?.path));
    return { to, subject: `NTQ to serve — ${c.name}, ${unit}`, attachments: names, files,
      html: mailHtml('Notice to Quit to serve', `${who ? `${esc(who.split(',')[0])}, please` : 'Please'} serve the attached Notice to Quit and send back the served copy with your return.`,
        ['Tenant', 'Address', 'Quit date'], [[esc(c.name), esc(c.letters?.ntq?.facts?.address ?? unit), fmtDay(c.quit_on)]], '', { cta: null }) };
  }
  if (key === 'attorney') {
    /* The attorney gets everything to file (owner, Nov 2026): the signed, served NTQ with the
       marshal's return — uploaded in the portal, or the one found in the tenant's history in Rent
       Manager — the full ledger, and the signed lease and renewals from Rent Manager. */
    const sn = c.signed_ntq ?? {};
    // An intake's NTQ is the attorney's own: only the ledger and the lease go (owner, Nov 2026).
    const hasServed = !c.intake && Boolean(sn.path || sn.note_id || sn.file_id);
    await add(async () => {
      const f = sn.path ? await stored(db, sn.path, `Served-NTQ-${safe}.pdf`) : await rmServedNtq(c);
      return f ? { ...f, filename: `Served-NTQ-${safe}${f.filename.match(/\.\w+$/)?.[0] ?? '.pdf'}` } : null;
    }, 'The served Notice to Quit (signed, with the return)', hasServed);
    /* The full ledger always goes (owner, Nov 2026). It is made here, not fetched, so a failure
       is the portal's: it stops the email rather than letting it go without the ledger, as an
       attorney email went on Nov 24 2026 with only the NTQ and the lease (a file that failed to
       attach was dropped without a word). */
    names.push('The full tenant ledger (every charge and payment)');
    if (opts.withFiles) {
      try { files.push({ filename: `Ledger-${safe}.pdf`, content: await ledgerPdf(c) }); }
      catch (e: any) { throw new Error(`The ledger could not be made from Rent Manager (${String(e?.message ?? e).slice(0, 160)}). Nothing was sent; try again.`); }
    }
    const leaseFiles = opts.rmFiles ?? [];
    for (const f of leaseFiles) await add(() => rmFileBytes(c, f.id), `${f.name} (from Rent Manager)`, true);
    if (opts.withFiles && hasServed && !files.some((f) => f.filename.startsWith('Served-NTQ'))) {
      throw new Error('The served NTQ could not be read to attach. Open it on the case (or in Rent Manager) and try again; nothing was sent.');
    }
    if (missed.length) throw new Error(`Could not attach ${missed.join(', ')}. Nothing was sent; try again, or untick that file.`);
    const noLease = Boolean(opts.noLease) && !leaseFiles.length;
    const attached = [...(hasServed ? ['the served Notice to Quit'] : []), 'the full ledger', ...(leaseFiles.length ? ['the signed lease'] : [])];
    /* The attorney needs no quit date (owner, Nov 2026): instead the dates and figures they file on —
       where the tenant lives, when the NTQ was served, the rent and what is owed. */
    const address = c.letters?.ntq?.facts?.address ?? unit;
    const rentCell = c.rent ? `$${Number(c.rent).toLocaleString('en-US', { minimumFractionDigits: 2 })}` : '—';
    const owesCell = `$${Number(c.owed_now ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}`;
    const lease = noLease ? ' <b>We do not have a signed lease on file for this tenant.</b>' : '';
    const list = attached.join(', ').replace(/, ([^,]*)$/, ' and $1');
    if (c.intake) return { to: s.attorney_email ?? '', subject: `New intake — ${c.name}, ${unit}`, attachments: names, files,
      html: mailHtml('New intake', `Please take on the tenant below as an intake, from the Notice to Quit on. Attached: ${list}.${lease}`,
        ['Tenant', 'Unit', 'Monthly rent', 'Owes'], [[esc(c.name), esc(unit), rentCell, owesCell]], '', { cta: null }) };
    return { to: s.attorney_email ?? '', subject: `New eviction — ${c.name}, ${unit}`, attachments: names, files,
      html: mailHtml('New eviction', `Please start the summary process for the tenant below. Attached: ${list}.${lease}`,
        ['Tenant', 'Address', 'NTQ served', 'Monthly rent', 'Owes'],
        [[esc(c.name), esc(address), c.served_on ? fmtDay(c.served_on) : '—', rentCell, owesCell]], '', { cta: null }) };
  }
  // The letter the portal made (Rent Manager's Recission Notice, with the PM's signature).
  await add(() => stored(db, c.letters?.reinstatement?.path, `Recission Notice - ${safe}.pdf`), 'The reinstatement letter (Recission Notice)',
    Boolean(c.letters?.reinstatement?.source === 'portal' && c.letters?.reinstatement?.path));
  for (const f of opts.rmFiles ?? []) await add(() => rmFileBytes(c, f.id), `${f.name} (from Rent Manager)`, true);
  return { to: opts.pm?.email ?? '', subject: `Reinstatement letter to email — ${c.name}`, attachments: names, files,
    html: mailHtml('Please send the reinstatement letter',
      `Please email the attached reinstatement letter to ${esc(c.name)} (${esc(unit)}) from your own email today, then reply to let us know it went out.`, [], [], '', { cta: null }) };
}

/* ------------------------------------------ files from the tenant's history in Rent Manager */

export type RmFile = { id: number; date: string; note: string; name: string; match: boolean };

/** Files on the tenant's history notes; `pattern` marks the likely ones (a lease, the recission notice). */
export async function rmHistoryFiles(c: any, pattern: RegExp, since?: string | null): Promise<RmFile[]> {
  const { withRm } = await import('@/lib/rm-client');
  return withRm(async (rm) => {
    const notes = await rm.getAll('HistoryNotes', c.location_id, {
      filters: `ParentID,eq,${c.tenant_id};EntityType,eq,Tenant`, fields: 'HistoryID,HistoryDate,Note,FileID,Attachment', embeds: 'Attachment' });
    return notes.filter((n: any) => Number(n.FileID) > 0 && (!since || String(n.HistoryDate).slice(0, 10) >= since))
      .map((n: any) => {
        const name = String(n.Attachment?.Name ?? n.Attachment?.FileName ?? `File ${n.FileID}`);
        const note = String(n.Note ?? '').replace(/\s+/g, ' ').trim().slice(0, 160);
        return { id: Number(n.HistoryID), date: String(n.HistoryDate).slice(0, 10), note, name, match: pattern.test(`${name} ${note}`) };
      })
      .sort((a: RmFile, b: RmFile) => Number(b.match) - Number(a.match) || b.date.localeCompare(a.date));
  });
}

/** The served NTQ found in the tenant's history in Rent Manager: by its note, or by its file. */
async function rmServedNtq(c: any): Promise<MailFile | null> {
  const sn = c.signed_ntq ?? {};
  if (sn.note_id) return rmFileBytes(c, Number(sn.note_id));
  if (!sn.file_id) return null;
  const { withRm } = await import('@/lib/rm-client');
  const notes = await withRm((rm) => rm.getAll('HistoryNotes', c.location_id, {
    filters: `ParentID,eq,${c.tenant_id};EntityType,eq,Tenant;FileID,eq,${Number(sn.file_id)}`, fields: 'HistoryID,FileID' }));
  return notes[0] ? rmFileBytes(c, Number(notes[0].HistoryID)) : null;
}

export { leaseFilesFor } from '@/lib/collections-stages';

/** One history-note file, read fresh from Rent Manager (its links expire). */
export async function rmFileBytes(c: any, noteId: number): Promise<MailFile | null> {
  const { withRm } = await import('@/lib/rm-client');
  return withRm(async (rm) => {
    const r = await rm.request('GET', `HistoryNotes/${noteId}`, { locationId: c.location_id, query: { embeds: 'Attachment' } });
    const n = Array.isArray(r.data) ? r.data[0] : r.data;
    if (!n || Number(n.ParentID) !== Number(c.tenant_id)) return null;
    const url = n.Attachment?.DownloadURL;
    if (!url) return null;
    const f = await fetch(url, { cache: 'no-store' });
    if (!f.ok) return null;
    // Rent Manager keeps the file's type apart from its name; its own printed letters (.rmd) are RTF.
    const bytes = new Uint8Array(await f.arrayBuffer());
    const ext0 = String(n.Attachment?.Extension ?? '').toLowerCase();
    const isPdf = bytes[0] === 0x25 && bytes[1] === 0x50;
    const isRtf = bytes[0] === 0x7b && bytes[1] === 0x5c;
    const ext = isPdf ? '.pdf' : isRtf ? '.rtf' : ext0 && ext0 !== '.rmd' ? ext0 : '';
    const base = String(n.Attachment?.Name ?? `document-${noteId}`).replace(/\.(pdf|rmd|rtf|docx?)$/i, '');
    return { filename: `${base}${ext}`, content: bytes, contentType: isPdf ? 'application/pdf' : isRtf ? 'application/rtf' : 'application/octet-stream' };
  });
}

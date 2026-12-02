/**
 * The reinstatement letter — Rent Manager's "Recission Notice" — made by the
 * portal, word for word as Rent Manager prints it (read from the notices it
 * printed in Nova South, SBM and Carriage):
 *
 *   <date>
 *   <tenant>
 *   <street>
 *   <city, state zip>
 *   The notice to quit that was served upon you by State Marshal has been
 *   canceled. Your tenancy has been reinstated effective today, <date>. All
 *   terms and conditions of your prior lease remain in effect.
 *   If you have any questions or concerns, please reach out to us at
 *   (860) 256 8000, or email me at <PM email>
 *   Sincerely,
 *   <PM>
 *   Nova Management
 *
 * The letterhead and footer are the location's own (from its last NTQ). The
 * letter is kept on the case and saved to the tenant's history in Rent Manager.
 */
import { PDFDocument, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import type { RmClient } from '@/lib/rm-client';
import { CARLITO_REGULAR } from '@/lib/fonts/carlito';
import { tenantPlace, letterhead, wrap, b64, MONTHS } from '@/lib/collections-ntq-letter';

export const OFFICE_PHONE = '(860) 256 8000';

export type ReinstatementFacts = {
  on: string; names: string[]; street: string; csz: string;
  pm: string | null; pm_email: string | null; phone: string;
};

const longDay = (d: string) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}, ${d.slice(0, 4)}`;

export async function reinstatementFacts(rm: RmClient, loc: number, tenantId: number, on: string,
  pm: { name?: string | null; email?: string | null } | null): Promise<ReinstatementFacts> {
  const p = await tenantPlace(rm, loc, tenantId, on);
  return { on, names: p.occupants, street: p.street, csz: p.csz, pm: pm?.name ?? null, pm_email: pm?.email ?? null, phone: OFFICE_PHONE };
}

/** The letter as a PDF: Calibri 14 as Rent Manager prints it, on the location's letterhead. */
export async function reinstatementPdf(f: ReinstatementFacts, head?: Uint8Array | null) {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  doc.setTitle(`Recission Notice — ${f.names[0] ?? ''}`);
  doc.setAuthor('Nova Management');
  const page = doc.addPage([612, 792]);
  const reg = await doc.embedFont(b64(CARLITO_REGULAR), { subset: true });
  const ink = rgb(0, 0, 0);
  if (head) {
    try {
      const src = await PDFDocument.load(head, { ignoreEncryption: true });
      const sp = src.getPage(0);
      const { width, height } = sp.getSize();
      page.drawPage(await doc.embedPage(sp, { left: 0, right: width, top: height, bottom: height - 124 }), { x: 0, y: 792 - 124, width: 612, height: 124 });
      page.drawPage(await doc.embedPage(sp, { left: 0, right: width, top: 86, bottom: 0 }), { x: 0, y: 0, width: 612, height: 86 });
    } catch { /* a plain page still says it */ }
  }
  const S = 14; const LH = 17.2; const GAP = 10; const L = 72; const R = 540;
  let y = 792 - 170;
  const line = (s: string) => { page.drawText(s, { x: L, y, font: reg, size: S, color: ink }); y -= LH; };
  const para = (s: string) => { for (const ln of wrap(s, reg, S, R - L)) line(ln); y -= GAP; };
  line(longDay(f.on)); y -= GAP;
  for (const n of f.names.length ? f.names : ['Resident']) line(n);
  line(f.street); line(f.csz); y -= GAP * 2;
  para(`The notice to quit that was served upon you by State Marshal has been canceled. Your tenancy has been reinstated effective today, ${longDay(f.on)}. All terms and conditions of your prior lease remain in effect.`);
  para(`If you have any questions or concerns, please reach out to us at ${f.phone}${f.pm_email ? `, or email me at ${f.pm_email}` : '.'}`);
  y -= GAP;
  line('Sincerely,'); y -= GAP;
  if (f.pm) line(f.pm);
  line('Nova Management');
  return doc.save();
}

/** Makes the letter, keeps it on the case and returns where; the caller saves it to Rent Manager. */
export async function makeReinstatement(rm: RmClient, db: any, c: { id: string; location_id: number; tenant_id: number; name?: string },
  s: { ntq_template_name: string }, on: string, pm: { name?: string | null; email?: string | null } | null) {
  const loc = Number(c.location_id);
  const [facts, head] = await Promise.all([reinstatementFacts(rm, loc, Number(c.tenant_id), on, pm), letterhead(rm, loc, s.ntq_template_name)]);
  const bytes = await reinstatementPdf(facts, head);
  const path = `letters/${c.id}/reinstatement-${on}-${Date.now()}.pdf`;
  const { error } = await db.storage.from('collections-docs').upload(path, bytes, { contentType: 'application/pdf' });
  if (error) throw new Error(`The letter was made but could not be saved: ${error.message}`);
  return { path, facts, bytes, letterhead: Boolean(head) };
}

/**
 * The ledger PDF the attorney gets (lib/collections-emails ledgerPdf), laid out as Rent Manager prints a
 * tenant's Transactions. Only the layout: the ledger is read and checked in lib/collections-ledger.
 */
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { rmDate, rmAmount, type RmLedger } from '@/lib/collections-ledger';

/** The ledger PDF from a ledger already read (rmLedger): the layout alone, so it can be looked at without Rent Manager. */
export async function ledgerPdfOf(c: any, l: RmLedger, now = new Date()): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  // The fonts built into a PDF write plain Latin text only; anything else becomes a space.
  const clean = (t: string) => String(t ?? '').replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/[^\x20-\x7E]/g, ' ');
  const blue = rgb(0.09, 0.42, 0.72), ink = rgb(0.13, 0.13, 0.13), soft = rgb(0.42, 0.42, 0.42);
  const W = 612, H = 792, L = 40, R = 572, SIZE = 8.5, LINE = 10.5;
  const width = (t: string, f = font, size = SIZE) => f.widthOfTextAtSize(clean(t), size);
  /** Text cut into lines that fit a column; a word too long for one is broken where it must be. */
  const wrap = (t: string, w: number) => {
    const out: string[] = [];
    let cur = '';
    for (const word of clean(t).split(' ').filter(Boolean)) {
      let wd = word;
      while (width(wd) > w) { let k = wd.length; while (k > 1 && width(wd.slice(0, k)) > w) k--; if (cur) { out.push(cur); cur = ''; } out.push(wd.slice(0, k)); wd = wd.slice(k); }
      const next = cur ? `${cur} ${wd}` : wd;
      if (cur && width(next) > w) { out.push(cur); cur = wd; } else cur = next;
    }
    if (cur) out.push(cur);
    return out.length ? out : [''];
  };
  const right = (pg: any, t: string, x: number, y: number, f = font, size = SIZE, color = ink) => pg.drawText(t, { x: x - width(t, f, size), y, size, font: f, color });
  // Date, Reference #, Description, Comment, then Amount and Balance set to the right edge.
  const col = { date: L + 4, ref: 112, desc: 214, comment: 318, amount: 492, balance: R - 4 };
  const printed = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: '2-digit', day: '2-digit', year: '2-digit', hour: 'numeric', minute: '2-digit', hour12: true }).format(now).replace(',', '');
  const pages: any[] = [];
  let page: any; let y = 0;
  const top = (first: boolean) => {
    page = doc.addPage([W, H]); pages.push(page); y = H - 52;
    page.drawText('Transactions', { x: L, y, size: 20, font, color: blue }); y -= 8;
    page.drawLine({ start: { x: L, y }, end: { x: R, y }, thickness: 1.5, color: blue }); y -= 22;
    if (first) {
      page.drawRectangle({ x: L, y: y - 4, width: 118, height: 15, color: rgb(0.91, 0.94, 0.98) });
      page.drawText('Tenant Information', { x: L + 4, y, size: 9.5, font, color: blue }); y -= 8;
      page.drawLine({ start: { x: L, y }, end: { x: R, y }, thickness: 0.6, color: blue }); y -= 16;
      const mid = (L + R) / 2;
      const pair = (a: string, av: string, b: string, bv: string) => {
        page.drawText(a, { x: L, y, size: 9, font, color: ink }); right(page, clean(av), mid - 12, y, font, 9);
        page.drawText(b, { x: mid + 12, y, size: 9, font, color: ink }); right(page, clean(bv), R, y, font, 9); y -= 14;
      };
      const y0 = y + 12;
      pair('Tenant:', c.name ?? '', 'Account:', String(c.tenant_display_id ?? c.tenant_id ?? ''));
      pair('Property:', c.property_name ?? c.property_short ?? '', 'Unit:', c.unit ?? '');
      pair('Printed:', printed, 'Balance:', rmAmount(l.rmBalance ?? l.balance));
      page.drawLine({ start: { x: mid, y: y0 }, end: { x: mid, y: y + 8 }, thickness: 0.6, color: blue });
      y -= 18;
    }
    page.drawText('Date', { x: col.date, y, size: 9, font, color: ink });
    page.drawText('Reference #', { x: col.ref, y, size: 9, font, color: ink });
    page.drawText('Description', { x: col.desc, y, size: 9, font, color: ink });
    page.drawText('Comment', { x: col.comment, y, size: 9, font, color: ink });
    right(page, 'Amount', col.amount, y, font, 9); right(page, 'Balance', col.balance, y, font, 9);
    y -= 5; page.drawLine({ start: { x: L, y }, end: { x: R, y }, thickness: 0.6, color: ink }); y -= 14;
  };
  top(true);
  const lines = [...l.lines].reverse();
  lines.forEach((r, i) => {
    const ref = wrap(r.reference, col.desc - col.ref - 8), desc = wrap(r.description, col.comment - col.desc - 8), com = wrap(r.comment, 410 - col.comment);
    const rows = Math.max(ref.length, desc.length, com.length);
    if (y - (rows - 1) * LINE < 56) top(false);
    // Every other row shaded, as Rent Manager prints it, so a long history reads across.
    if (i % 2 === 0) page.drawRectangle({ x: L, y: y - (rows - 1) * LINE - 3.5, width: R - L, height: rows * LINE + 2, color: rgb(0.92, 0.92, 0.92) });
    page.drawText(rmDate(r.date), { x: col.date, y, size: SIZE, font, color: ink });
    ref.forEach((t, k) => page.drawText(t, { x: col.ref, y: y - k * LINE, size: SIZE, font, color: ink }));
    desc.forEach((t, k) => page.drawText(t, { x: col.desc, y: y - k * LINE, size: SIZE, font, color: ink }));
    com.forEach((t, k) => page.drawText(t, { x: col.comment, y: y - k * LINE, size: SIZE, font, color: ink }));
    right(page, rmAmount(r.amount), col.amount, y); right(page, rmAmount(r.balance), col.balance, y);
    y -= rows * LINE + 2;
  });
  if (!lines.length) { page.drawText('No transactions on this account in Rent Manager.', { x: col.date, y, size: SIZE, font, color: soft }); y -= 16; }
  // Shown, never made to tie: a history that doesn't reach Rent Manager's balance says so.
  if (!l.ties) {
    if (y < 80) top(false);
    y -= 8;
    page.drawText(clean(`Rent Manager's balance is ${rmAmount(l.rmBalance ?? 0)}; the lines above add to ${rmAmount(l.balance)}. Check the account in Rent Manager.`),
      { x: L, y, size: 9, font: bold, color: rgb(0.6, 0.15, 0.1) });
  }
  pages.forEach((pg, i) => {
    pg.drawLine({ start: { x: L, y: 40 }, end: { x: R, y: 40 }, thickness: 1, color: blue });
    pg.drawText(clean(`Nova Management - from Rent Manager   ${printed}`), { x: L, y: 28, size: 8, font, color: soft });
    const tag = `${i + 1} of ${pages.length}`;
    pg.drawRectangle({ x: R - width(tag, font, 8) - 16, y: 25, width: width(tag, font, 8) + 16, height: 12, color: rgb(0.91, 0.94, 0.98) });
    right(pg, tag, R - 8, 28, font, 8, soft);
  });
  return doc.save();
}

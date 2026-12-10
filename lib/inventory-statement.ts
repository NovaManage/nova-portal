/**
 * Inventory: the week's statement attached to each location bill in Rent Manager (docs/inventory-plan.md
 * 3.5), so the property's bill says what it paid for: each unit's line, and under it every entry behind it
 * (who took or brought back what, and when). Only the layout; the figures are the run's own lines.
 */
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

export type StatementEntry = { at: string; who: string; what: string; note: string | null };
export type StatementLine = { unit: string; item: string; qty: number; unitCents: number; markupCents: number; entries: StatementEntry[] };
export type StatementInput = { title: string; location: string; invoiceRef: string | null; totalCents: number; lines: StatementLine[] };

const when = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true });
const money = (c: number) => `${c < 0 ? '-' : ''}$${(Math.abs(c) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** The rows as printed: in unit order, each priced (quantity × unit cost and markup), and whether they add to the bill. */
export function statementRows(s: StatementInput) {
  const rows = [...s.lines]
    .sort((a, b) => a.unit.localeCompare(b.unit, undefined, { numeric: true }) || a.item.localeCompare(b.item))
    .map((l) => ({
      unit: l.unit, item: l.item, qty: l.qty, eachCents: l.unitCents + l.markupCents, amountCents: l.qty * (l.unitCents + l.markupCents),
      entries: [...l.entries].sort((a, b) => a.at.localeCompare(b.at)).map((e) => ({ when: when.format(new Date(e.at)), who: e.who, what: e.what, note: e.note })),
    }));
  const totalCents = rows.reduce((t, r) => t + r.amountCents, 0);
  return { rows, totalCents, ties: totalCents === s.totalCents };
}

/** The statement PDF. Refused when its lines don't add to the bill: a statement must never disagree with its bill. */
export async function statementPdf(s: StatementInput): Promise<Uint8Array> {
  const { rows, totalCents, ties } = statementRows(s);
  if (!ties) throw new Error(`The statement doesn’t add up to its bill (${money(totalCents)}, the bill ${money(s.totalCents)}).`);
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  // The built-in fonts write plain Latin text only: accents are kept by their base letter, anything else is a space.
  const clean = (t: string) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"').replace(/[·•]/g, '-').replace(/[×]/g, 'x').replace(/[^\x20-\x7E]/g, ' ');
  const ink = rgb(0.13, 0.13, 0.13), soft = rgb(0.42, 0.42, 0.42);
  const W = 612, H = 792, L = 44, R = 568, SIZE = 9;
  const col = { unit: L, item: 250, qty: 380, each: 460, amount: R };
  const right = (pg: any, t: string, x: number, y: number, f = font, size = SIZE) => pg.drawText(clean(t), { x: x - f.widthOfTextAtSize(clean(t), size), y, size, font: f, color: ink });
  // Cut to its column, ending in ".." when cut (the built-in fonts have no ellipsis).
  const fit = (t: string, w: number, f = font, size = SIZE) => {
    let x = clean(t);
    if (f.widthOfTextAtSize(x, size) <= w) return x;
    while (x.length > 2 && f.widthOfTextAtSize(`${x}..`, size) > w) x = x.slice(0, -1);
    return `${x.trimEnd()}..`;
  };

  let page: any; let y = 0; let n = 0;
  const head = () => {
    page = doc.addPage([W, H]); n++; y = H - 56;
    page.drawText(clean(n === 1 ? s.title : `${s.title} (continued)`), { x: L, y, size: 14, font: bold, color: ink }); y -= 18;
    page.drawText(clean(`${s.location}${s.invoiceRef ? ` - Nova invoice ${s.invoiceRef}` : ''}`), { x: L, y, size: SIZE, font, color: soft }); y -= 24;
    page.drawText('Unit', { x: col.unit, y, size: SIZE, font: bold, color: ink });
    page.drawText('Item', { x: col.item, y, size: SIZE, font: bold, color: ink });
    right(page, 'Qty', col.qty, y, bold); right(page, 'Each', col.each, y, bold); right(page, 'Amount', col.amount, y, bold);
    y -= 6; page.drawLine({ start: { x: L, y }, end: { x: R, y }, thickness: 0.8, color: ink }); y -= 14;
  };
  head();
  for (const r of rows) {
    const need = 14 + r.entries.length * 11 + 6;
    if (y - need < 70) head();
    page.drawText(fit(r.unit, col.item - col.unit - 8), { x: col.unit, y, size: SIZE, font, color: ink });
    page.drawText(fit(r.item, col.qty - col.item - 40), { x: col.item, y, size: SIZE, font, color: ink });
    right(page, String(r.qty), col.qty, y); right(page, money(r.eachCents), col.each, y); right(page, money(r.amountCents), col.amount, y);
    y -= 12;
    for (const e of r.entries) {
      if (y < 70) head();
      page.drawText(fit(`${e.when} - ${e.who} - ${e.what}${e.note ? ` - ${e.note}` : ''}`, R - col.unit - 24, font, 7.5), { x: col.unit + 12, y, size: 7.5, font, color: soft });
      y -= 11;
    }
    y -= 4;
  }
  if (y < 90) head();
  page.drawLine({ start: { x: col.each - 60, y: y + 6 }, end: { x: R, y: y + 6 }, thickness: 0.8, color: ink }); y -= 8;
  page.drawText('Total', { x: col.each - 60, y, size: 10, font: bold, color: ink }); right(page, money(totalCents), col.amount, y, bold, 10);
  const pages = doc.getPages();
  pages.forEach((p, i) => p.drawText(`Page ${i + 1} of ${pages.length}`, { x: L, y: 36, size: 7.5, font, color: soft }));
  return doc.save();
}

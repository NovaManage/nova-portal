/**
 * A list as a download, PDF or Excel, made from exactly the rows a page shows: the same
 * filters, the same sort, the same choices (the Performance page's "Take out subsidy").
 *
 * Built in the browser from what the page already holds, on purpose: the page's rows have
 * already been cut to what this person may see (their properties, the figures they hold), so
 * a download can never show more than the screen did, and there is no new route to guard.
 *
 * Amounts arrive in dollars as the page has them; totals are added in whole cents so they tie
 * to the penny with the table's own totals.
 */

import { writeXlsx } from '@/lib/xlsx-write';

export type ExportCol = {
  label: string;
  /** Dollars: right-aligned, two places, totalled. */
  money?: boolean;
  /** Its share of the PDF's width, against the other columns' (a tenant's name needs more than a unit). */
  width: number;
};

export type ExportTable = {
  /** "Who still owes": the title of the PDF and the workbook's first line. */
  title: string;
  /** Lines under the title: as of when, what the list counts, which filters were on. */
  about: string[];
  columns: ExportCol[];
  rows: (string | number | null | undefined)[][];
  /** "Total, 212 tenants": the totals row's first cell; no totals row without it. */
  totalsLabel?: string;
  /** Said under the table, as the page says it. */
  footnote?: string;
  /** The PDF's group headings: each a bold band across the table, above row `at` (in order). */
  bands?: { at: number; label: string }[];
};

const cents = (v: unknown) => Math.round(Number(v || 0) * 100);

/** The totals row: each money column summed in cents, the label in the first column. */
export function tableTotals(t: ExportTable): (string | number)[] | null {
  if (!t.totalsLabel || !t.rows.length) return null;
  return t.columns.map((c, i) => (i === 0 ? t.totalsLabel! : c.money ? t.rows.reduce((s, r) => s + cents(r[i]), 0) / 100 : ''));
}

/** A file name from a title and a day: "Who still owes 2026-11-29.xlsx". Nothing a file system refuses. */
export function exportName(title: string, day: string, ext: 'pdf' | 'xlsx') {
  return `${`${title} ${day}`.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim()}.${ext}`;
}

/* ---------------------------------------------------------------- Excel */

/** One sheet: the title and the lines about it, a blank line, the header, the rows, the totals. */
export function tableXlsx(t: ExportTable): Uint8Array {
  const head = [[t.title], ...t.about.map((a) => [a]), []];
  const header = head.length;
  const totals = tableTotals(t);
  const rows = [...head, t.columns.map((c) => c.label), ...t.rows.map((r) => r.map((v, i) => (t.columns[i]?.money ? cents(v) / 100 : v))),
    ...(totals ? [totals] : []), ...(t.footnote ? [[], [t.footnote]] : [])];
  return writeXlsx([{
    name: t.title, rows,
    money: t.columns.flatMap((c, i) => (c.money ? [i] : [])),
    bold: [header, ...(totals ? [header + 1 + t.rows.length] : [])],
    // Roughly as wide as the PDF gives each column, a money column at least wide enough for $123,456.78.
    widths: t.columns.map((c) => Math.max(c.money ? 13 : 8, Math.round(c.width / 5))),
  }]);
}

/* ------------------------------------------------------------------ PDF */

const money = (v: unknown) => {
  const n = cents(v) / 100;
  const s = Math.abs(n).toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return n < 0 ? `(${s})` : s;
};

/** Landscape letter pages: the title on the first, the header on every one, page numbers at the foot. */
export async function tablePdf(t: ExportTable): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
  const doc = await PDFDocument.create();
  doc.setTitle(t.title);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.11, 0.11, 0.13), muted = rgb(0.42, 0.42, 0.46), rule = rgb(0.8, 0.8, 0.82), band = rgb(0.955, 0.955, 0.96), group = rgb(0.88, 0.88, 0.9);

  const W = 792, H = 612, M = 36, SIZE = 7.5, ROW = 12, PAD = 3;
  const inner = W - 2 * M;
  const share = t.columns.reduce((s, c) => s + c.width, 0);
  const widths = t.columns.map((c) => (c.width / share) * inner);
  const xs = widths.map((_, i) => M + widths.slice(0, i).reduce((s, w) => s + w, 0));

  // The standard fonts cover Western European letters only; anything else (a name typed in
  // another script) prints as "?" rather than stopping the whole download.
  const ok = new Map<string, boolean>();
  const safe = (s: string) => [...s.replace(/[\u2028\u2029\r\n\t]+/g, ' ')].map((ch) => {
    if (!ok.has(ch)) { try { font.encodeText(ch); bold.encodeText(ch); ok.set(ch, true); } catch { ok.set(ch, false); } }
    return ok.get(ch) ? ch : '?';
  }).join('');
  /** The text cut with "…" to fit its column. */
  const fit = (s: string, w: number, f = font, size = SIZE) => {
    let x = safe(s);
    if (f.widthOfTextAtSize(x, size) <= w) return x;
    while (x.length > 1 && f.widthOfTextAtSize(`${x}…`, size) > w) x = x.slice(0, -1);
    return `${x.trimEnd()}…`;
  };
  /** Words wrapped to a width, for the lines above and below the table. */
  const wrap = (s: string, w: number, size: number, f = font) => {
    const out: string[] = [];
    let line = '';
    for (const word of safe(s).split(' ')) {
      const next = line ? `${line} ${word}` : word;
      if (line && f.widthOfTextAtSize(next, size) > w) { out.push(line); line = word; } else line = next;
    }
    if (line) out.push(line);
    return out;
  };
  /** A cell's text on at most two lines, the second cut with "…" if it still doesn't fit. */
  const twoLines = (s: string, w: number, f = font) => {
    const ls = wrap(s, w, SIZE, f);
    if (ls.length <= 2) return ls.map((l) => fit(l, w, f));
    return [fit(ls[0], w, f), fit(ls.slice(1).join(' '), w, f)];
  };
  const LINE = 9;
  const height = (n: number) => Math.max(ROW, 3 + n * LINE);

  let page = doc.addPage([W, H]);
  let y = H - M;
  /** A row's cells laid out: text wrapped to its column, money one line, right-aligned. */
  const layout = (row: (string | number | null | undefined)[], f: typeof font) => row.map((v, i) => {
    const c = t.columns[i];
    if (!c || v === null || v === undefined || v === '') return [] as string[];
    return c.money && typeof v === 'number' ? [money(v)] : twoLines(String(v), widths[i] - 2 * PAD, f);
  });
  const draw = (cellLines: string[][], f: typeof font) => cellLines.forEach((ls, i) => ls.forEach((l, k) => {
    const x = t.columns[i].money ? xs[i] + widths[i] - PAD - f.widthOfTextAtSize(l, SIZE) : xs[i] + PAD;
    page.drawText(l, { x, y: y - 9 - k * LINE, size: SIZE, font: f, color: ink });
  }));
  const lineCount = (cellLines: string[][]) => Math.max(1, ...cellLines.map((l) => l.length));
  const headLines = t.columns.map((c, i) => twoLines(c.label, widths[i] - 2 * PAD, bold));
  const header = () => {
    draw(headLines, bold);
    y -= height(lineCount(headLines)) + 2;
    page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.75, color: ink });
  };
  const newPage = () => { page = doc.addPage([W, H]); y = H - M; header(); };

  page.drawText(fit(t.title, inner, bold, 14), { x: M, y: y - 14, size: 14, font: bold, color: ink });
  y -= 22;
  for (const a of t.about) for (const l of wrap(a, inner, 8.5)) { page.drawText(l, { x: M, y: y - 9, size: 8.5, font, color: muted }); y -= 12; }
  y -= 6;
  header();

  const bottom = M + 18; // room for the page number
  t.rows.forEach((r, n) => {
    const cl = layout(r, font);
    const h = height(lineCount(cl));
    const heads = (t.bands ?? []).filter((b) => b.at === n);
    // A heading stays with its first row.
    if (y - h - heads.length * (ROW + 2) < bottom) newPage();
    for (const b of heads) {
      page.drawRectangle({ x: M, y: y - ROW - 2, width: inner, height: ROW + 2, color: group });
      page.drawText(fit(b.label, inner - 2 * PAD, bold), { x: M + PAD, y: y - 10, size: SIZE, font: bold, color: ink });
      y -= ROW + 2;
    }
    if (n % 2) page.drawRectangle({ x: M, y: y - h, width: inner, height: h, color: band });
    draw(cl, font);
    y -= h;
  });
  if (!t.rows.length) { page.drawText('Nothing to list.', { x: M + PAD, y: y - 9, size: SIZE, font, color: muted }); y -= ROW; }

  const totals = tableTotals(t);
  if (totals) {
    const cl = layout(totals, bold);
    if (y - height(lineCount(cl)) - 2 < bottom) newPage();
    page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.75, color: ink });
    y -= 2;
    draw(cl, bold);
    y -= height(lineCount(cl));
  }
  if (t.footnote) {
    const lines = wrap(t.footnote, inner, 7.5);
    if (y - 8 - lines.length * 10 < bottom) { page = doc.addPage([W, H]); y = H - M; }
    y -= 8;
    for (const l of lines) { page.drawText(l, { x: M, y: y - 8, size: 7.5, font, color: muted }); y -= 10; }
  }

  const pages = doc.getPages();
  pages.forEach((p, i) => {
    const s = `Page ${i + 1} of ${pages.length}`;
    p.drawLine({ start: { x: M, y: M + 10 }, end: { x: W - M, y: M + 10 }, thickness: 0.5, color: rule });
    p.drawText(fit(t.title, inner / 2), { x: M, y: M, size: 7, font, color: muted });
    p.drawText(s, { x: W - M - font.widthOfTextAtSize(s, 7), y: M, size: 7, font, color: muted });
  });
  return doc.save();
}

/* ------------------------------------------------------------- download */

/** Hands the file to the browser to save. */
export function saveFile(bytes: Uint8Array, name: string) {
  const type = name.endsWith('.pdf') ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

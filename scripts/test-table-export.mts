/**
 * A list downloaded as PDF or Excel (lib/table-export.ts, the Performance page's Who still owes):
 * totals tie to the penny, money stays a number in Excel, the header and totals are bold, every
 * row reaches the PDF over as many pages as it takes, and a name the PDF font can't draw doesn't
 * stop the download.
 */
import { exportName, tablePdf, tableTotals, tableXlsx, type ExportTable } from '../lib/table-export.ts';
import { writeXlsx } from '../lib/xlsx-write.ts';
import { PDFDocument } from 'pdf-lib';

let failed = 0;
const ok = (name: string, cond: boolean, extra?: unknown) => {
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}`);
  if (!cond) { failed++; if (extra !== undefined) console.log('     ', extra); }
};

const t = (rows: ExportTable['rows'], more: Partial<ExportTable> = {}): ExportTable => ({
  title: 'Who still owes', about: ['Collections performance, as of Nov 29, 2026. 3 tenants with a balance.'],
  columns: [{ label: 'Tenant', width: 22 }, { label: 'Unit', width: 10 }, { label: 'Unapplied', money: true, width: 11 }, { label: 'Balance owed', money: true, width: 12 }],
  rows, totalsLabel: `Total, ${rows.length} tenants`, footnote: 'A footnote.', ...more,
});

// Totals in cents: 0.1 + 0.2 is 0.30, not 0.30000000000000004; a negative unapplied counts.
const tot = tableTotals(t([['A', '1', 0.1, 0.1], ['B', '2', 0.2, 0.2], ['C', '3', -12.5, 1000.005]]));
ok('totals row: label first, text columns blank', tot?.[0] === 'Total, 3 tenants' && tot?.[1] === '', tot);
ok('totals tie to the penny', tot?.[2] === -12.2 && tot?.[3] === 1000.31, tot);
ok('no totals row without a label', tableTotals(t([['A', '1', 1, 1]], { totalsLabel: undefined })) === null);
ok('no totals row for an empty list', tableTotals(t([])) === null);

ok('file name: title and day', exportName('Who still owes', '2026-11-29', 'pdf') === 'Who still owes 2026-11-29.pdf');
ok('file name: nothing a file system refuses', exportName('Who still owes: a/b', '2026-11-29', 'xlsx') === 'Who still owes a b 2026-11-29.xlsx',
  exportName('Who still owes: a/b', '2026-11-29', 'xlsx'));

// The workbook is stored uncompressed, so its XML can be read straight from the bytes.
const text = (b: Uint8Array) => Buffer.from(b).toString('latin1');
const x = text(tableXlsx(t([['Ana & Co <x>', '1A', -5, 1234.5]])));
ok('xlsx: a money format', x.includes('formatCode="#,##0.00;(#,##0.00)"'));
// Rows: 1 title, 2 about, 3 blank, 4 header, 5 the tenant, 6 totals, 7 blank, 8 footnote.
ok('xlsx: header row bold', /<c r="A4" t="inlineStr" s="1">/.test(x), x.match(/<row r="4">.*?<\/row>/)?.[0]);
ok('xlsx: money a number with the money style', x.includes('<c r="D5" s="2"><v>1234.5</v></c>') && x.includes('<c r="C5" s="2"><v>-5</v></c>'));
ok('xlsx: totals row bold, money bold', /<c r="A6" t="inlineStr" s="1">/.test(x) && x.includes('<c r="D6" s="3"><v>1234.5</v></c>'));
ok('xlsx: text escaped', x.includes('Ana &amp; Co &lt;x&gt;'));
ok('xlsx: column widths', x.includes('<cols><col min="1" max="1"'));
ok('xlsx: footnote last', x.includes('<row r="8"><c r="A8" t="inlineStr"><is><t xml:space="preserve">A footnote.</t>'));

// Workbooks made without the new options are as before: header bold, nothing else styled.
const plain = text(writeXlsx([{ name: 'S', rows: [['h'], [1.5]] }]));
ok('xlsx: old callers unchanged', plain.includes('<c r="A1" t="inlineStr" s="1">') && plain.includes('<c r="A2"><v>1.5</v></c>') && !plain.includes('<cols>'));

// The PDF: 250 tenants run to several pages; a name in another script prints as "?".
const many = Array.from({ length: 250 }, (_, i) => [`Tenant ${i + 1}${i === 7 ? ' 王小明' : ''}`, `${i + 1}`, 0, 100 + i]);
const pdf = await PDFDocument.load(await tablePdf(t(many)));
ok('pdf: landscape letter', pdf.getPage(0).getWidth() === 792 && pdf.getPage(0).getHeight() === 612);
ok('pdf: 250 rows over several pages', pdf.getPageCount() >= 5 && pdf.getPageCount() <= 8, pdf.getPageCount());
ok('pdf: titled', pdf.getTitle() === 'Who still owes');
const empty = await PDFDocument.load(await tablePdf(t([])));
ok('pdf: an empty list is one page', empty.getPageCount() === 1);

// Group headings: each keeps with its first row, and adds its own height.
const banded = await PDFDocument.load(await tablePdf(t(many, { bands: Array.from({ length: 125 }, (_, i) => ({ at: i * 2, label: `Group ${i + 1}: 2` })) })));
ok('pdf: group headings take their own lines', banded.getPageCount() > pdf.getPageCount(), banded.getPageCount());

if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log('\nall passed');

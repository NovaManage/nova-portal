import { inflateRawSync } from 'node:zlib';

/**
 * Reads a spreadsheet the way it actually arrives.
 *
 * Fingercheck hands out .xlsx from some screens and .csv from others, and
 * nobody should have to convert one into the other before a payroll run. This
 * takes the raw bytes and works out which it is: a zip container is an .xlsx,
 * anything else is text.
 *
 * The .xlsx path is deliberately hand-rolled against Node's own inflate rather
 * than pulling in a spreadsheet library. All that is needed is the first
 * worksheet as strings, and a dependency that parses formulas, styles and
 * charts to do that is a large amount of code to trust with payroll.
 */

/* ------------------------------------------------------------------- zip */

type Entry = { name: string; offset: number; compressed: number; method: number };

function readZip(buf: Buffer): Map<string, Buffer> {
  // The end-of-central-directory record is last, after a comment of unknown
  // length, so it is found by scanning back for its signature.
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0 && i > buf.length - 66000; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('That file is not a readable .xlsx.');

  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const entries: Entry[] = [];
  for (let i = 0; i < count; i += 1) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10);
    const compressed = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const offset = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    entries.push({ name, offset, compressed, method });
    p += 46 + nameLen + extraLen + commentLen;
  }

  const out = new Map<string, Buffer>();
  for (const e of entries) {
    if (buf.readUInt32LE(e.offset) !== 0x04034b50) continue;
    const nameLen = buf.readUInt16LE(e.offset + 26);
    const extraLen = buf.readUInt16LE(e.offset + 28);
    const start = e.offset + 30 + nameLen + extraLen;
    const raw = buf.subarray(start, start + e.compressed);
    out.set(e.name, e.method === 0 ? raw : inflateRawSync(raw));
  }
  return out;
}

/* -------------------------------------------------------------------- xml */

const unescape = (s: string) => s
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
  .replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&amp;/g, '&');

/** Every <si> in sharedStrings, flattened — a string may be split across runs. */
function sharedStrings(xml: string): string[] {
  const out: string[] = [];
  const si = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
  let m: RegExpExecArray | null;
  while ((m = si.exec(xml))) {
    let text = '';
    const t = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
    let n: RegExpExecArray | null;
    while ((n = t.exec(m[1]))) text += unescape(n[1]);
    out.push(text);
  }
  return out;
}

const colOf = (ref: string) => {
  let n = 0;
  for (const ch of ref) {
    const c = ch.charCodeAt(0);
    if (c < 65 || c > 90) break;
    n = n * 26 + (c - 64);
  }
  return n - 1;
};

/** Excel keeps dates as a day count; the exports we read use text, but not always. */
function serialToDate(n: number): string {
  // 1899-12-30 is the epoch Excel behaves as if it had.
  const ms = Math.round((n - 25569) * 86400000);
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

function firstSheet(files: Map<string, Buffer>): string[][] {
  const wbXml = files.get('xl/workbook.xml')?.toString('utf8') ?? '';
  const relsXml = files.get('xl/_rels/workbook.xml.rels')?.toString('utf8') ?? '';
  const firstId = wbXml.match(/<sheet\b[^>]*r:id="([^"]+)"/)?.[1];
  let target = firstId
    ? relsXml.match(new RegExp(`Id="${firstId}"[^>]*Target="([^"]+)"`))?.[1]
    : undefined;
  if (target && !target.startsWith('xl/')) target = `xl/${target.replace(/^\/?/, '')}`;

  const sheetXml = (files.get(target ?? '') ?? files.get('xl/worksheets/sheet1.xml'))
    ?.toString('utf8');
  if (!sheetXml) throw new Error('That .xlsx has no readable worksheet.');

  const strings = sharedStrings(files.get('xl/sharedStrings.xml')?.toString('utf8') ?? '');
  const rows: string[][] = [];
  const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
  let r: RegExpExecArray | null;
  while ((r = rowRe.exec(sheetXml))) {
    const cells: string[] = [];
    const cellRe = /<c\b([^>]*)\/>|<c\b([^>]*)>([\s\S]*?)<\/c>/g;
    let c: RegExpExecArray | null;
    while ((c = cellRe.exec(r[1]))) {
      const attrs = c[1] ?? c[2] ?? '';
      const body = c[3] ?? '';
      const at = colOf(attrs.match(/r="([A-Z]+)/)?.[1] ?? '');
      const type = attrs.match(/t="([^"]+)"/)?.[1];
      let value = '';
      if (type === 'inlineStr') {
        const t = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
        let n: RegExpExecArray | null;
        while ((n = t.exec(body))) value += unescape(n[1]);
      } else {
        const v = body.match(/<v\b[^>]*>([\s\S]*?)<\/v>/)?.[1];
        if (v !== undefined) {
          if (type === 's') value = strings[Number(v)] ?? '';
          else if (type === 'str' || type === 'e') value = unescape(v);
          else value = String(Number(v));
        }
      }
      if (at >= 0) { while (cells.length < at) cells.push(''); cells[at] = value; }
      else cells.push(value);
    }
    if (cells.some((x) => x.trim() !== '')) rows.push(cells);
  }
  return rows;
}

/* ------------------------------------------------------------------ text */

/** Fingercheck writes Windows-1252; only fall back to it when UTF-8 fails. */
export function decodeText(buf: Buffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    return new TextDecoder('windows-1252').decode(buf);
  }
}

/** The one entry point: bytes in, a grid of strings out. */
export function readSheetBytes(bytes: Buffer): { rows: string[][]; kind: 'xlsx' | 'text' } {
  if (bytes.length > 3 && bytes[0] === 0x50 && bytes[1] === 0x4b) {
    return { rows: firstSheet(readZip(bytes)), kind: 'xlsx' };
  }
  return { rows: textGrid(decodeText(bytes)), kind: 'text' };
}

/** Comma- or tab-separated, with quoted fields that may hold either. */
export function textGrid(text: string): string[][] {
  const clean = text.replace(/^﻿/, '');
  const nl = clean.indexOf('\n');
  const first = nl === -1 ? clean : clean.slice(0, nl);
  const sep = first.split('\t').length > first.split(',').length ? '\t' : ',';

  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    if (quoted) {
      if (ch === '"') {
        if (clean[i + 1] === '"') { field += '"'; i += 1; } else quoted = false;
      } else field += ch;
      continue;
    }
    if (ch === '"') { quoted = true; continue; }
    if (ch === sep) { row.push(field); field = ''; continue; }
    if (ch === '\r') continue;
    if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; continue; }
    field += ch;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter((x) => x.some((y) => y.trim() !== ''));
}

export { serialToDate };

/**
 * Reads the first sheet of a legacy Excel .xls (BIFF8) as rows of cells.
 *
 * Fingercheck's Check Register downloads in the old binary format. Like the
 * .xlsx reader beside it, this is hand-rolled rather than a spreadsheet
 * library: a compound-file walk to find the workbook stream, then the few
 * BIFF records that carry cell values — shared strings, labels, numbers, RK
 * numbers and formula results. Styles, formats and everything else are
 * skipped. Values come back as strings and numbers; dates stay numbers.
 */

const ENDOFCHAIN = 0xfffffffe;
const FREESECT = 0xffffffff;

/* ------------------------------------------------------- compound file */

function compoundStream(buf: Buffer, wanted: string[]): Buffer {
  if (buf.length < 512 || buf.readUInt32LE(0) !== 0xe011cfd0 || buf.readUInt32LE(4) !== 0xe11ab1a1) {
    throw new Error('That file is not a legacy .xls workbook.');
  }
  const sectorSize = 1 << buf.readUInt16LE(0x1e);
  const miniSize = 1 << buf.readUInt16LE(0x20);
  const firstDir = buf.readUInt32LE(0x30);
  const miniCutoff = buf.readUInt32LE(0x38);
  const firstMiniFat = buf.readUInt32LE(0x3c);
  const firstDifat = buf.readUInt32LE(0x44);
  const sectorAt = (n: number) => 512 + n * sectorSize;

  // The FAT's own sectors: 109 listed in the header, the rest in DIFAT sectors.
  const fatSectors: number[] = [];
  for (let i = 0; i < 109; i++) {
    const s = buf.readUInt32LE(0x4c + i * 4);
    if (s !== FREESECT && s !== ENDOFCHAIN) fatSectors.push(s);
  }
  for (let d = firstDifat, guard = 0; d !== ENDOFCHAIN && d !== FREESECT && guard < 10000; guard++) {
    const at = sectorAt(d);
    const per = sectorSize / 4 - 1;
    for (let i = 0; i < per; i++) {
      const s = buf.readUInt32LE(at + i * 4);
      if (s !== FREESECT && s !== ENDOFCHAIN) fatSectors.push(s);
    }
    d = buf.readUInt32LE(at + per * 4);
  }
  const fat: number[] = [];
  for (const s of fatSectors) {
    const at = sectorAt(s);
    for (let i = 0; i < sectorSize / 4; i++) fat.push(buf.readUInt32LE(at + i * 4));
  }
  const chain = (start: number, table: number[]) => {
    const out: number[] = [];
    for (let s = start, guard = 0; s !== ENDOFCHAIN && s !== FREESECT && s < table.length && guard < 1e6; guard++) {
      out.push(s); s = table[s];
    }
    return out;
  };
  const readChain = (start: number) =>
    Buffer.concat(chain(start, fat).map((s) => buf.subarray(sectorAt(s), sectorAt(s) + sectorSize)));

  const dir = readChain(firstDir);
  const entries: { name: string; type: number; start: number; size: number }[] = [];
  for (let p = 0; p + 128 <= dir.length; p += 128) {
    const len = dir.readUInt16LE(p + 0x40);
    const name = len > 2 ? dir.subarray(p, p + len - 2).toString('utf16le') : '';
    entries.push({ name, type: dir[p + 0x42], start: dir.readUInt32LE(p + 0x74), size: dir.readUInt32LE(p + 0x78) });
  }
  const root = entries.find((e) => e.type === 5);
  const hit = entries.find((e) => e.type === 2 && wanted.includes(e.name));
  if (!hit) throw new Error('That .xls has no workbook in it.');

  if (hit.size >= miniCutoff || !root) return readChain(hit.start).subarray(0, hit.size);
  // A small stream lives in the mini stream, cut into 64-byte mini sectors.
  const miniFatBytes = readChain(firstMiniFat);
  const miniFat: number[] = [];
  for (let i = 0; i + 4 <= miniFatBytes.length; i += 4) miniFat.push(miniFatBytes.readUInt32LE(i));
  const miniStream = readChain(root.start);
  return Buffer.concat(chain(hit.start, miniFat)
    .map((s) => miniStream.subarray(s * miniSize, (s + 1) * miniSize))).subarray(0, hit.size);
}

/* ---------------------------------------------------------------- BIFF */

function rk(v: number): number {
  let n: number;
  if (v & 0x02) n = v >> 2;
  else {
    const b = Buffer.alloc(8);
    b.writeUInt32LE(0, 0);
    b.writeUInt32LE((v & 0xfffffffc) >>> 0, 4);
    n = b.readDoubleLE(0);
  }
  return v & 0x01 ? n / 100 : n;
}

/** Reads strings across an SST record and its CONTINUE records. */
class Pieces {
  private i = 0;
  private p = 0;
  private parts: Buffer[];
  constructor(parts: Buffer[]) { this.parts = parts; }
  private ensure() {
    while (this.i < this.parts.length && this.p >= this.parts[this.i].length) { this.i++; this.p = 0; }
  }
  done() { this.ensure(); return this.i >= this.parts.length; }
  u8() { this.ensure(); return this.parts[this.i][this.p++]; }
  u16() { return this.u8() | (this.u8() << 8); }
  u32() { return (this.u16() | (this.u16() << 16)) >>> 0; }
  skip(n: number) { for (let k = 0; k < n; k++) this.u8(); }
  /** cch characters; at a record boundary the next record starts with a fresh flags byte. */
  chars(cch: number, wide: boolean) {
    let out = '';
    let left = cch;
    while (left > 0) {
      this.ensure();
      if (this.i >= this.parts.length) break;
      const part = this.parts[this.i];
      const room = Math.floor((part.length - this.p) / (wide ? 2 : 1));
      const take = Math.min(left, room);
      if (take > 0) {
        const bytes = part.subarray(this.p, this.p + take * (wide ? 2 : 1));
        out += wide ? bytes.toString('utf16le') : bytes.toString('latin1');
        this.p += take * (wide ? 2 : 1);
        left -= take;
      }
      if (left > 0) { this.i++; this.p = 0; wide = (this.u8() & 0x01) === 1; }
    }
    return out;
  }
}

function unicodeString(b: Buffer, at: number, lenBytes: 1 | 2) {
  const cch = lenBytes === 2 ? b.readUInt16LE(at) : b[at];
  const flags = b[at + lenBytes];
  const wide = (flags & 0x01) === 1;
  const start = at + lenBytes + 1;
  return wide ? b.subarray(start, start + cch * 2).toString('utf16le') : b.subarray(start, start + cch).toString('latin1');
}

export function readXlsRows(buf: Buffer): (string | number | null)[][] {
  const wb = compoundStream(buf, ['Workbook', 'Book']);
  const recs: { type: number; data: Buffer; pos: number }[] = [];
  for (let p = 0; p + 4 <= wb.length;) {
    const type = wb.readUInt16LE(p), len = wb.readUInt16LE(p + 2);
    recs.push({ type, data: wb.subarray(p + 4, p + 4 + len), pos: p });
    p += 4 + len;
  }

  // Shared strings, and where the first sheet starts.
  const sst: string[] = [];
  let firstSheetPos: number | null = null;
  for (let i = 0; i < recs.length; i++) {
    const r = recs[i];
    if (r.type === 0x0085 && firstSheetPos === null) firstSheetPos = r.data.readUInt32LE(0);
    if (r.type !== 0x00fc) continue;
    const parts = [r.data];
    for (let j = i + 1; j < recs.length && recs[j].type === 0x003c; j++) parts.push(recs[j].data);
    const pc = new Pieces(parts);
    pc.u32();
    const unique = pc.u32();
    for (let k = 0; k < unique && !pc.done(); k++) {
      const cch = pc.u16();
      const flags = pc.u8();
      const runs = flags & 0x08 ? pc.u16() : 0;
      const ext = flags & 0x04 ? pc.u32() : 0;
      sst.push(pc.chars(cch, (flags & 0x01) === 1));
      pc.skip(runs * 4 + ext);
    }
  }

  const rows: (string | number | null)[][] = [];
  const put = (r: number, c: number, v: string | number) => {
    while (rows.length <= r) rows.push([]);
    while (rows[r].length < c) rows[r].push(null);
    rows[r][c] = v;
  };
  let started = firstSheetPos === null;
  let pendingFormula: { r: number; c: number } | null = null;
  for (const rec of recs) {
    if (!started) { if (rec.pos === firstSheetPos) started = true; else continue; }
    const d = rec.data;
    switch (rec.type) {
      case 0x00fd: put(d.readUInt16LE(0), d.readUInt16LE(2), sst[d.readUInt32LE(6)] ?? ''); break;       // LABELSST
      case 0x0204: put(d.readUInt16LE(0), d.readUInt16LE(2), unicodeString(d, 6, 2)); break;              // LABEL
      case 0x0203: put(d.readUInt16LE(0), d.readUInt16LE(2), d.readDoubleLE(6)); break;                    // NUMBER
      case 0x027e: put(d.readUInt16LE(0), d.readUInt16LE(2), rk(d.readUInt32LE(6))); break;                // RK
      case 0x00bd: {                                                                                       // MULRK
        const r = d.readUInt16LE(0), first = d.readUInt16LE(2);
        const n = (d.length - 6) / 6;
        for (let k = 0; k < n; k++) put(r, first + k, rk(d.readUInt32LE(4 + k * 6 + 2)));
        break;
      }
      case 0x0006: {                                                                                       // FORMULA
        const r = d.readUInt16LE(0), c = d.readUInt16LE(2);
        if (d.readUInt16LE(12) === 0xffff) { if (d[6] === 0) pendingFormula = { r, c }; }                 // string result follows
        else put(r, c, d.readDoubleLE(6));
        break;
      }
      case 0x0207: if (pendingFormula) { put(pendingFormula.r, pendingFormula.c, unicodeString(d, 0, 2)); pendingFormula = null; } break;
      case 0x000a: return rows;                                                                            // EOF of the sheet
    }
  }
  return rows;
}

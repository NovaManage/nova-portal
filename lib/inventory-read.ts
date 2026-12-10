/**
 * Inventory: reading a vendor's document and an appliance's sticker (docs/inventory-plan.md 3.1, 3.2).
 *
 * Both go through lib/ai.ts ask(): the monthly cap, the ledger and an answer held to a schema. Neither
 * reading is trusted as money: the document's figures come back as the printed text ("1,234.56") and are
 * turned into cents by toCents, and nothing is saved until a person has looked at the review screen, where
 * costDocument refuses a document whose lines and extras don't come to its total.
 *
 * A PDF with a text layer is sent as text (cheaper, and exact on digits); a scan or a phone photo of a
 * receipt is sent as the picture itself.
 */
import { ask, aiSettings, type Db } from '@/lib/ai';
import { cleanSerial } from '@/lib/inventory-serial';

export const MAX_BYTES = 20_000_000;

export type ReadLine = {
  description: string; model: string | null; sku: string | null; qty: string | null;
  amount: string | null;      // the line's total as printed
  unit_price: string | null;
  serials: string[];
};
export type ReadExtra = { kind: 'tax' | 'shipping' | 'delivery' | 'fee' | 'discount' | 'other'; label: string; amount: string };
export type DocumentReading = {
  vendor: string | null;
  doc_kind: 'sales_order' | 'bill' | 'invoice' | 'receipt' | 'estimate' | null;
  doc_number: string | null;
  doc_date: string | null;    // YYYY-MM-DD
  total: string | null;
  paid_with: string | null;   // "Visa ending 1234", "Check 5521", "On account"
  deliver_to: string | null;  // a street address on the document, when it's a unit's
  lines: ReadLine[];
  extras: ReadExtra[];
  doubts: string[];           // anything the reader was unsure of, in plain words
};

const str = { type: ['string', 'null'] };
const DOC_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['vendor', 'doc_kind', 'doc_number', 'doc_date', 'total', 'paid_with', 'deliver_to', 'lines', 'extras', 'doubts'],
  properties: {
    vendor: str,
    doc_kind: { type: ['string', 'null'], enum: ['sales_order', 'bill', 'invoice', 'receipt', 'estimate', null] },
    doc_number: str, doc_date: str, total: str, paid_with: str, deliver_to: str,
    lines: { type: 'array', items: { type: 'object', additionalProperties: false,
      required: ['description', 'model', 'sku', 'qty', 'amount', 'unit_price', 'serials'],
      properties: { description: { type: 'string' }, model: str, sku: str, qty: str, amount: str, unit_price: str,
        serials: { type: 'array', items: { type: 'string' } } } } },
    extras: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['kind', 'label', 'amount'],
      properties: { kind: { type: 'string', enum: ['tax', 'shipping', 'delivery', 'fee', 'discount', 'other'] },
        label: { type: 'string' }, amount: { type: 'string' } } } },
    doubts: { type: 'array', items: { type: 'string' } },
  },
};

const DOC_SYSTEM = `You read a vendor's sales order, bill, invoice or receipt for a property management company that buys
flooring, appliances, smoke detectors and door locks. Copy what the document says; never work out or invent a figure.

- Amounts: copy them exactly as printed, digits and decimal point, without the currency sign ("1,234.56"). A
  discount or credit is written with a minus ("-25.00").
- lines: each product or service line, in the document's order. qty as printed. amount is the line's extended
  total; unit_price the price for one. model and sku when the line shows them. serials: any serial numbers the
  document prints for that line (not model numbers).
- extras: every charge that is not a product line: sales tax, shipping, freight, delivery, fuel or other fees,
  and discounts. A delivery or haul-away that the document lists as its own product line stays in lines.
- total: the document's grand total (what was or is to be paid), not a subtotal or a balance carried forward.
- doc_date as YYYY-MM-DD. doc_number: the order, invoice or receipt number.
- paid_with: how it was paid if the document says (card and last four digits, check number, on account).
- deliver_to: the delivery or ship-to address, if the document has one different from the buyer's billing address.
- doubts: short plain sentences about anything unclear (a cut-off page, a figure you couldn't read, lines that
  don't add up). Empty when there are none.`;

const STICKER_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['readable', 'brand', 'model', 'serial'],
  properties: { readable: { type: 'boolean' }, brand: str, model: str, serial: str },
};
export type StickerReading = { readable: boolean; brand: string | null; model: string | null; serial: string | null };

const STICKER_SYSTEM = `You read the rating sticker (or the box label) of a household appliance from a phone photo.
Give the brand, the model number and the serial number exactly as printed, character by character. The serial is
usually marked "S/N", "Serial" or "Serial No."; do not give the model number as the serial. If the serial can't be
read with confidence, set readable to false and serial to null.`;

/** The text of a PDF, or '' when it has none (a scan). */
async function pdfText(bytes: ArrayBuffer): Promise<string> {
  try {
    const { extractText, getDocumentProxy } = await import('unpdf');
    // unpdf detaches the buffer it is given, so it gets its own copy.
    const pdf = await getDocumentProxy(new Uint8Array(bytes.slice(0)));
    const { text } = await extractText(pdf, { mergePages: true });
    return String(text).replace(/\u0000/g, ' ');
  } catch {
    return '';
  }
}

const IMAGE = /^image\/(jpeg|png|webp|gif)$/;

export async function readDocument(db: Db, o: { bytes: ArrayBuffer; mime: string; fileName: string; docId: string }): Promise<DocumentReading> {
  if (o.bytes.byteLength > MAX_BYTES) throw new Error('That file is over 20 MB.');
  const settings = await aiSettings(db);
  const content: any[] = [];
  if (o.mime === 'application/pdf') {
    const text = await pdfText(o.bytes);
    if (text.replace(/\s/g, '').length >= 120) {
      content.push({ type: 'text', text: `The document "${o.fileName}", as text:\n\n${text.slice(0, 120_000)}` });
    } else {
      content.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: Buffer.from(new Uint8Array(o.bytes)).toString('base64') } });
      content.push({ type: 'text', text: `The document "${o.fileName}" (a scan).` });
    }
  } else if (IMAGE.test(o.mime)) {
    content.push({ type: 'image', source: { type: 'base64', media_type: o.mime, data: Buffer.from(new Uint8Array(o.bytes)).toString('base64') } });
    content.push({ type: 'text', text: `A photo of the document "${o.fileName}".` });
  } else {
    throw new Error('Upload a PDF or a photo (JPEG or PNG).');
  }
  const { data } = await ask<DocumentReading>({
    purpose: 'inventory_document', system: DOC_SYSTEM, schema: DOC_SCHEMA, content,
    model: settings.model_read, maxTokens: 6000, effort: 'low',
    ref: { table: 'inventory_documents', id: o.docId }, db,
  });
  return data;
}

export async function readSticker(db: Db, o: { bytes: ArrayBuffer; mime: string }): Promise<StickerReading> {
  if (!IMAGE.test(o.mime)) throw new Error('Take a photo of the sticker.');
  const settings = await aiSettings(db);
  const { data } = await ask<StickerReading>({
    purpose: 'inventory_sticker', system: STICKER_SYSTEM, schema: STICKER_SCHEMA,
    content: [
      { type: 'image', source: { type: 'base64', media_type: o.mime, data: Buffer.from(new Uint8Array(o.bytes)).toString('base64') } },
      { type: 'text', text: 'Read this sticker.' },
    ] as any,
    model: settings.model_light, maxTokens: 300, effort: 'low', db,
  });
  const serial = cleanSerial(data.serial);
  return { readable: Boolean(data.readable && serial.length >= 5), brand: data.brand?.slice(0, 60) ?? null,
    model: data.model?.slice(0, 60) ?? null, serial: serial || null };
}

/** What a stored file is, from its path's extension (the server chose the path, so it is one of these). */
export function mimeOf(path: string): string {
  const ext = path.split('.').pop()?.toLowerCase();
  return ext === 'pdf' ? 'application/pdf' : ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
}

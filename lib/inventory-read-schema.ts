/**
 * The shapes the AI must answer in when it reads a vendor's document or an appliance's sticker
 * (lib/inventory-read.ts). Kept apart so scripts/test-inventory-read.mts can check them without the server.
 */
const str = { type: ['string', 'null'] };
export const DOC_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['vendor', 'doc_kind', 'doc_number', 'doc_date', 'total', 'paid_with', 'deliver_to', 'lines', 'extras', 'doubts'],
  properties: {
    vendor: str,
    // One of these words or nothing. Written as anyOf: the AI service refuses an enum holding null under a
    // type list ("Enum value ... does not match declared type", Dec 10 2026, on a real estimate).
    doc_kind: { anyOf: [{ type: 'string', enum: ['sales_order', 'bill', 'invoice', 'receipt', 'estimate'] }, { type: 'null' }] },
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

export const STICKER_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['readable', 'brand', 'model', 'serial'],
  properties: { readable: { type: 'boolean' }, brand: str, model: str, serial: str },
};

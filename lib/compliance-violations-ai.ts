/**
 * Compliance › Violations and Section 8: reading an uploaded letter (a scan, nearly always) with Claude,
 * through lib/ai.ts ask() only (the monthly cap, the ledger, the schema).
 *
 * The prompt was written from Nova's own mail (Dec 2026): Hartford's housing code notices, citations and
 * fines-and-lien letters, a fire marshal's abatement order, two blight offices' forms, the state boiler
 * inspector, public works citations, and the fail, re-inspection and abatement letters of the housing
 * authorities and the firms that inspect for them. Most arrive as image-only scans, several letters to a
 * file, pages turned upside down or with blank backs, some written by hand. The reader returns every
 * document in the file; a person checks each before it becomes a case (nothing is filed unseen).
 */
import { ask, type Db } from '@/lib/ai';
import { cleanDocument, type LetterDoc } from '@/lib/compliance-violations-core';

const SYSTEM = `You read letters a property manager in Connecticut receives about its rental units, so each can be tracked until
the work is done: city and state violation notices, and Section 8 (Housing Choice Voucher) inspection results.

A file may hold several documents (a scanned stack of mail, a notice with its field sheet, a citation with the notice it re-attaches).
Return one entry in "documents" for each separate letter or notice, in page order, with the pages it covers ("1-3"). The field sheet,
item list or inspection report that goes with a letter belongs to that letter's entry, not its own. Skip blank pages, envelope
images and pages turned upside down that repeat another page. Read handwriting carefully.

doc_type, one of:
- notice_of_violation: a city or state order to correct conditions (housing code notice of violation, fire marshal abatement order,
  blight notice or order, building or health order, state boiler/elevator inspection report with deficiencies to correct).
- citation: a city's citation or second notice on an existing case, listing items still not corrected (often re-attaches the original
  notice with the open items marked). Same case number as the notice.
- fine_notice: a letter assessing a fine actually owed (a total in dollars, "fines in the amount of", "you are hereby fined").
- lien_notice: notice that a fine or cost became or will become a lien on the property, with the amount.
- citation_invoice: a small citation that is itself the bill (public works / sanitation: "$99", with a payment coupon).
- reinspection_notice: a letter that only sets or changes a re-inspection date.
- compliance_letter: the city says the violations are corrected or the case is closed.
- s8_fail: a housing authority's (or its inspection firm's) result that a unit FAILED an inspection: annual, initial, complaint, special,
  quality control. Only the failure matters.
- s8_reinspect_fail: a unit failed its RE-inspection (still not fixed), often with abatement of the housing assistance payment.
- s8_pass: the unit passed (an inspection or re-inspection), or a pass/fail notice saying "Pass".
- s8_abatement: a letter about abatement (stopping the housing assistance payment) or ending the HAP contract, without a new list.
- rental_license: anything about a rental license, certificate of occupancy for renting, or license renewal, fee or checklist
  (it is an application, tracked elsewhere), even if it mentions inspections or late fees.
- not_a_case: anything else: court papers (summons, complaint), lender or insurance questionnaires, insurance loss-control
  recommendations, tax bills, a tenant's letter, advertising.

kind: "city" for city or state notices (including the state boiler inspector and public works), "section8" for housing authorities
and their inspection firms, null for rental_license and not_a_case.

category for city: housing (housing code / code enforcement / licenses and inspections), fire (fire marshal), blight (anti-blight,
blight task force), building (building department), boiler (state boiler or elevator inspector), sanitation (public works, trash,
snow, sidewalk), other. For section8: annual, initial (new lease / move-in), reinspection, complaint, quality_control, special.

issuer_name: the city or town ("Hartford") or state agency for city letters; the housing authority for Section 8 ("Hartford Housing
Authority"), never the inspection firm. issuer_department: the department ("Housing Code Enforcement", "Fire Marshal").
inspection_firm: for Section 8, the company that inspects for the authority when the letter names one; else null.

ref_no: the case, complaint, notice or inspection number exactly as printed (e.g. "HCE-UC-2026-000123", a 10-digit blight case number,
an Energov number, an inspection ID). For a citation or fine, the case number it is about. A Section 8 letter's inspection ID if any.

address: the property address the letter is about, as printed (the "RE:" or "Location" line, the unit's address), not the owner's
mailing address and not the city's own address. unit: the apartment or unit as printed ("#1A", "2nd floor"), null for a whole building.
tenant_name: the Section 8 tenant (head of household) as printed; null on city letters unless the letter itself names an occupant.

contact_name: for a city letter, the inspector to contact (the person who inspected, named on the field sheet or in "contact
Inspector … at …"), not the director or deputy who signs. For Section 8, the tenant's caseworker / housing specialist if named (a
caseworker is not the inspector). contact_phone / contact_email: that person's, if printed. inspector_name: the inspector who
inspected (city or Section 8), as printed.

Dates as YYYY-MM-DD. letter_date: the date of the letter. inspection_date: the date the unit was inspected (for a re-inspection
letter, the re-inspection's date). original_inspection_date: on a re-inspection or abatement letter, the date of the first failed
inspection it follows, if printed. reinspect_on: a scheduled re-inspection date, if given; reinspect_window: its time ("9:00 AM -
12:00 PM") if given.

The time to comply. due_from: what the letter counts from: "receipt" ("within 21 days of receipt of this notice"), "letter" ("from
the date of this letter/notice"), "inspection" ("from the date of inspection"), else null. default_comply_text: the letter's own
general time ("21 days", "30 days") as written, null if none. For each item, comply_text is the item's own time when the letter gives one
beside it ("COMPLY WITHIN 1 DAYS", "24 HRS", "(24Hr Violation)", "30 days"): an item's own time overrides the general one, so copy it
exactly. comply_days / comply_hours: the same as a number (hours stay hours: "24 HRS" is 24 hours, not 1 day), else null.
due_on: only when the letter prints an actual date for the item or for all items ("Comply By Date 01/15/2027", "must be corrected by
12/31/2026"), else null.

items: every deficiency the letter orders corrected, one entry each, in the letter's order. A field sheet's line with its code and
description is one item. code: the code section or item number if printed. description: what is wrong, as written (fix obvious
scanning errors, keep the wording). action: what must be done, if the letter says it separately. location: where in the unit or
building ("Bedroom 2", "Kitchen", "Rear porch", "Exterior"). responsible: "tenant" when the letter says the tenant is responsible
("(tenant)", "Tenant Responsibility", "T" in a responsible column), "owner" when the owner is, "both" when both, else "owner".
paperwork: true when the item is sending a document rather than a repair (a certificate, a registration, a permit to file).
Do NOT list items the letter says passed, items under "Passed Items with Comments", or general instructions. On a citation, list only
the items it says are still not corrected. On a pass, a compliance letter or a fine with no item list, items is empty.

Money (city letters only): fine_amount: the fine actually assessed, in dollars, on a fine_notice, lien_notice or citation_invoice
(the total owed; "$1,400.00"), else null. fine_threat: the words of a fine that MAY be imposed ("up to $100 per day ... not to exceed
$7,500"), copied briefly, else null. A threat is never an amount owed.

Section 8 only: abated_from: the day the housing assistance payment stops (abatement begins), if stated; contract_ends: the day the
HAP contract will end or terminate if the unit does not pass, if stated.

summary: one plain sentence a property manager would want: what the letter is, for which unit, and what it needs.
unsure: anything you could not read or are unsure of (a date, a unit, an amount, the case number), one short line each. Never guess a
number or date you cannot read: use null and say so in unsure.`;

const nul = (t: string) => ({ type: [t, 'null'] });
const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['documents'],
  properties: {
    documents: { type: 'array', items: {
      type: 'object', additionalProperties: false,
      required: ['pages', 'doc_type', 'kind', 'category', 'issuer_name', 'issuer_department', 'inspection_firm', 'ref_no', 'address', 'unit',
        'tenant_name', 'contact_name', 'contact_phone', 'contact_email', 'inspector_name', 'letter_date', 'inspection_date',
        'original_inspection_date', 'reinspect_on', 'reinspect_window', 'due_from', 'default_comply_text', 'fine_amount', 'fine_threat',
        'abated_from', 'contract_ends', 'items', 'summary', 'unsure'],
      properties: {
        pages: { type: 'string' },
        doc_type: { type: 'string', enum: ['notice_of_violation', 'citation', 'fine_notice', 'lien_notice', 'citation_invoice', 'reinspection_notice',
          'compliance_letter', 's8_fail', 's8_reinspect_fail', 's8_pass', 's8_abatement', 'rental_license', 'not_a_case'] },
        kind: { anyOf: [{ type: 'string', enum: ['city', 'section8'] }, { type: 'null' }] },
        category: nul('string'), issuer_name: nul('string'), issuer_department: nul('string'), inspection_firm: nul('string'),
        ref_no: nul('string'), address: nul('string'), unit: nul('string'), tenant_name: nul('string'),
        contact_name: nul('string'), contact_phone: nul('string'), contact_email: nul('string'), inspector_name: nul('string'),
        letter_date: nul('string'), inspection_date: nul('string'), original_inspection_date: nul('string'),
        reinspect_on: nul('string'), reinspect_window: nul('string'),
        due_from: { anyOf: [{ type: 'string', enum: ['receipt', 'letter', 'inspection'] }, { type: 'null' }] },
        default_comply_text: nul('string'), fine_amount: nul('number'), fine_threat: nul('string'),
        abated_from: nul('string'), contract_ends: nul('string'),
        items: { type: 'array', items: { type: 'object', additionalProperties: false,
          required: ['code', 'description', 'action', 'location', 'responsible', 'paperwork', 'comply_text', 'comply_days', 'comply_hours', 'due_on'],
          properties: {
            code: nul('string'), description: { type: 'string' }, action: nul('string'), location: nul('string'),
            responsible: { type: 'string', enum: ['owner', 'tenant', 'both'] }, paperwork: { type: 'boolean' },
            comply_text: nul('string'), comply_days: nul('integer'), comply_hours: nul('integer'), due_on: nul('string'),
          } } },
        summary: { type: 'string' }, unsure: { type: 'array', items: { type: 'string' } },
      },
    } },
  },
};

export type LetterMime = 'application/pdf' | 'image/jpeg' | 'image/png' | 'image/webp';

/** What a file is from its first bytes, never its name or the type the browser said. */
export function sniff(bytes: Uint8Array): LetterMime | null {
  if (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) return 'application/pdf';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes[8] === 0x57 && bytes[9] === 0x45) return 'image/webp';
  return null;
}

/**
 * Read one uploaded file. Long scans take a high reading effort: a missed item is a missed repair. The
 * answer is cleaned in code (lib/compliance-violations-core.ts cleanDocument) before anyone sees it.
 */
export async function readLetterFile(db: Db, bytes: Uint8Array, mime: LetterMime, docId: string, pages: number | null): Promise<LetterDoc[]> {
  const data = Buffer.from(bytes).toString('base64');
  const file = mime === 'application/pdf'
    ? { type: 'document' as const, source: { type: 'base64' as const, media_type: 'application/pdf' as const, data } }
    : { type: 'image' as const, source: { type: 'base64' as const, media_type: mime, data } };
  const big = (pages ?? 1) > 6;
  const res = await ask<{ documents: any[] }>({
    purpose: 'compliance_violation_letter', system: SYSTEM, schema: SCHEMA,
    maxTokens: big ? 16000 : 8000, effort: big ? 'high' : 'medium',
    content: [file, { type: 'text', text: 'Read every document in this file.' }],
    ref: { table: 'compliance_vio_docs', id: docId }, db,
  });
  return (res.data?.documents ?? []).map(cleanDocument);
}

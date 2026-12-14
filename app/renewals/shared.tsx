'use client';

import { docTooBig } from '@/lib/doc-limit';
import { Badge, Button, Confirm, Drawer, Mark, TextButton, fmtMoney, fmtDate } from '@/components/ui';
/**
 * The pieces the renewal pages share: the quote dialog (upload, read, check,
 * save, compare), the broker email, a timeline note, and the readings shown
 * back. Both the list of renewals and a single renewal's guided flow use them.
 */

import { todayNY } from '@/lib/dates';
import { useState } from 'react';
import { useRun } from '@/lib/useRun';
import { useToast } from '@/components/Toast';
import { useCan, useSession } from '@/components/Session';
import { template, EMAIL_LABEL, OFFICE_MAILBOX, type EmailKind } from '@/lib/broker-emails';
import { signatureSummary } from '@/lib/signature';
import { deriveCoverage, SEVERITY_LABEL } from '@/lib/renewal';
import { followUpDue, replyTo } from '@/lib/renewal-flow';
import { isPackage, MAX_PARTS, MAX_COMBINE, PROPERTY_CODES, LIABILITY_CODES, combinedKinds, combineOf } from '@/lib/renewal-package';
import {
  saveQuote, deleteQuote, recordQuoteDocument, sendBrokerEmail, addRenewalEvent,
  updateRenewalEvent, deleteRenewalEvent,
} from '@/lib/actions';
import { supabaseBrowser } from '@/lib/supabase/client';

export const STANCE_CHIP: Record<string, string> = {
  never: 'stop', prefer_not: 'warn', acceptable: 'ok',
};
export const STANCE_LABEL: Record<string, string> = {
  never: 'Never', prefer_not: 'Prefer not', acceptable: 'Acceptable',
};

/* ------------------------------------------------------------ the upload */

/**
 * Puts a file in storage from the browser and returns its path.
 *
 * Sent to the reader inside the request, a file over 4.5 MB never reached it:
 * Vercel answered "Request Entity Too Large" in plain text and the page failed
 * to read that as JSON. Stored first, it can be any size the bucket allows.
 */
export async function storeFile(file: File, folder: string): Promise<string> {
  const big = docTooBig(file);
  if (big) throw new Error(big);
  const safe = file.name.replace(/[^\w.\-]+/g, '_');
  const path = `${folder}/${Date.now()}_${Math.random().toString(36).slice(2, 8)}_${safe}`;
  const up = await supabaseBrowser().storage.from('policy-documents')
    .upload(path, file, { upsert: false, contentType: file.type || 'application/pdf' });
  if (up.error) throw new Error(`The file could not be uploaded: ${up.error.message}`);
  return path;
}

/** An answer read as JSON, or a sentence saying what came back instead. */
export async function jsonOf(res: Response): Promise<any> {
  const raw = await res.text();
  try {
    return JSON.parse(raw);
  } catch {
    if (res.status === 413 || /entity too large/i.test(raw)) {
      return { error: 'That file is too large to send this way.' };
    }
    if (res.status === 504 || /timed? ?out/i.test(raw)) {
      return { error: 'The reader took too long to answer. Try again in a minute.' };
    }
    return { error: `The server answered ${res.status}: ${raw.slice(0, 120)}` };
  }
}

/** Runs Claude's comparison of one quote. Never throws. */
export async function compareQuote(quoteId: string, force = false) {
  try {
    const res = await fetch('/api/quote-compare', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ quote_id: quoteId, force }),
    });
    const data = await jsonOf(res);
    return res.ok ? { ok: true as const, ...data } : { ok: false as const, error: data.error };
  } catch (e: any) {
    return { ok: false as const, error: e?.message ?? 'The comparison failed.' };
  }
}

/** Every quote received, side by side with today's policy — one Claude reading for the renewal. */
export async function compareRenewal(cycleId: string, force = false) {
  try {
    const res = await fetch('/api/renewal-compare', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ cycle_id: cycleId, force }),
    });
    const data = await jsonOf(res);
    return res.ok ? { ok: true as const, ...data } : { ok: false as const, error: data.error };
  } catch (e: any) {
    return { ok: false as const, error: e?.message ?? 'The side-by-side failed.' };
  }
}

/* ----------------------------------------------------------- the reading */

/**
 * What the document said, as the office would want it set out.
 *
 * Everything here is a candidate: it fills the form below, and the form is
 * what gets saved. The most useful part is usually the last — what the
 * document does not say, which is the list to put to the broker.
 */
export function Reading({ r, scanned }: { r: any; scanned?: boolean }) {
  const row = (label: string, value: any, note?: string | null) => (
    value == null || value === '' ? null : (
      <div key={label} className="n-pair">
        <span className="n-sub">{label}</span>
        <span>
          {typeof value === 'number' ? fmtMoney(value) : String(value)}
          {note && <span className="n-sub">&nbsp;· {note}</span>}
        </span>
      </div>
    ));

  return (
    <div>
      {scanned && (
        <div className="n-alert warn">
          <strong>This file is a scan.</strong> There was no text to pull out of it, so the
          pages themselves were read. Check the figures against the document.
        </div>
      )}
      {r.summary && <p className="n-small">{r.summary}</p>}

      <div className="n-label">The offer</div>
      {row('Carrier', r.carrier ?? 'the document never names it',
        r.carrier ? (r.admitted === true ? 'admitted' : r.admitted === false ? 'surplus lines' : null)
          : r.carrier_basis)}
      {row('Named insured', r.named_insured)}
      {row('Term', r.term?.effective ? `${r.term.effective} to ${r.term.expiration ?? '—'}` : null)}
      {row('Premium', r.premium?.total,
        r.premium?.includes_taxes_and_fees === true ? 'taxes and fees included'
          : r.premium?.includes_taxes_and_fees === false ? 'before taxes and fees'
          : r.premium?.basis)}
      {row('Minimum earned', r.premium?.minimum_earned_pct == null
        ? null : `${r.premium.minimum_earned_pct}%`)}

      <details>
        <summary className="n-summary n-footnote">
          Limits, deductibles and endorsements</summary>
        {(r.locations ?? []).map((l: any, i: number) => (
          <div key={i}>
            <div className="n-label">{l.address ?? `Location ${i + 1}`}</div>
            {row('Building', l.building_limit, l.valuation)}
            {row('Cause of loss', l.cause_of_loss)}
            {row('Deductible', l.deductible,
              l.wind_hail_deductible ? `wind and hail: ${l.wind_hail_deductible}` : null)}
            {row('Business income', l.business_income)}
          </div>
        ))}
        {r.liability && (
          <div>
            <div className="n-label">Liability</div>
            {row('Each occurrence', r.liability.each_occurrence, r.liability.basis)}
            {row('General aggregate', r.liability.general_aggregate)}
            {row('Products aggregate', r.liability.products_aggregate)}
            {row('Fire damage', r.liability.fire_damage)}
            {row('Medical expense', r.liability.medical_expense)}
          </div>
        )}
        <div>
          {row('Ordinance or law A', r.ordinance_or_law?.coverage_a)}
          {row('Ordinance or law B and C', r.ordinance_or_law?.coverage_b_c)}
          {row('Water backup', r.water_backup)}
          {row('Equipment breakdown', r.equipment_breakdown)}
        </div>
        {(r.endorsements ?? []).map((e: any, i: number) => (
          <div className="n-small" key={i}>
            {e.name}{e.charge != null && <span className="n-tabular" >
              {'\u00a0'}· {fmtMoney(e.charge)}</span>}
            {e.what_it_adds && <div className="n-sub">{e.what_it_adds}</div>}
          </div>
        ))}
      </details>

      {(r.requirements_to_bind ?? []).length > 0 && (
        <div>
          <div className="n-label">Needed before it binds</div>
          <ul className="n-bullets">
            {r.requirements_to_bind.map((q: string, i: number) => <li key={i}>{q}</li>)}
          </ul>
        </div>
      )}
      {(r.not_stated ?? []).length > 0 && (
        <div>
          <div className="n-label">What it does not say — worth asking</div>
          <ul className="n-bullets">
            {r.not_stated.map((q: string, i: number) => <li key={i}>{q}</li>)}
          </ul>
        </div>
      )}
    </div>
  );
}

/** A one-to-one embed comes back as an object; be ready for either. */
export const briefOf = (c: any) =>
  Array.isArray(c.renewal_briefs) ? c.renewal_briefs[0] : c.renewal_briefs;

/** Where the renewal stands, in words — written each morning from the facts on the page. */
export function Brief({ b }: { b: any }) {
  const f = b.findings ?? {};
  const when = b.written_at ? new Date(b.written_at).toLocaleDateString('en-US',
    { month: 'short', day: 'numeric' }) : null;
  const section = (title: string, items: string[]) => ((items ?? []).length === 0 ? null : (
    <div>
      <div className="n-label">{title}</div>
      <ul className="n-bullets">
        {items.map((x: string, i: number) => <li key={i}>{x}</li>)}
      </ul>
    </div>
  ));
  return (
    <div className="n-small">
      <p>{f.position}</p>
      {section('Holding it up', f.outstanding)}
      {f.decision_point && (
        <div>
          <div className="n-label">The decision</div>
          <p>{f.decision_point}</p>
        </div>
      )}
      {section('Easy to miss', f.watch_outs)}
      {when && <div className="n-hint">Written by Claude on {when}, from what
        the portal records. It is rewritten each weekday morning when something has changed.</div>}
    </div>
  );
}

/* ------------------------------------------------------- the quote dialog */

/** One policy of a separate offer, as typed in the quote dialog. */
type PartDraft = { key: number; type: string; carrier: string; premium: string; props: string[] };

/** One other policy of a combined offer, as typed: the whole of it, or some of its properties. */
type WithDraft = { key: number; policy: string; scope: 'all' | 'some'; props: string[] };

const nextKey = (ps: PartDraft[]) => ps.reduce((m, p) => Math.max(m, p.key), 0) + 1;

/**
 * A saved split's parts; or, for a package, property and liability at the quote's carrier; or, for a policy
 * with two or more properties, the policy divided by property: its own kind on each, the last property apart.
 */
function startParts(row: any, types: any[], own: { code: string | null; propertyIds: string[] }): PartDraft[] {
  const saved: any[] = row?.structure === 'separate' ? row.structure_parts ?? [] : [];
  const all = own.propertyIds;
  if (saved.length >= 2) {
    return saved.map((p, i) => ({ key: i + 1, type: p.type_code ?? '', carrier: p.carrier_id ?? row?.carrier_id ?? '',
      premium: p.premium == null ? '' : String(p.premium), props: p.property_ids ?? all }));
  }
  const code = (codes: string[]) => types.find((t: any) => codes.includes(String(t.code).toUpperCase()))?.code
    ?? codes[0];
  if (!isPackage(own.code) && all.length >= 2) {
    return [
      { key: 1, type: own.code ?? '', carrier: row?.carrier_id ?? '', premium: '', props: all.slice(0, -1) },
      { key: 2, type: own.code ?? '', carrier: row?.carrier_id ?? '', premium: '', props: all.slice(-1) },
    ];
  }
  return [
    { key: 1, type: code(PROPERTY_CODES), carrier: row?.carrier_id ?? '', premium: '', props: all },
    { key: 2, type: code(LIABILITY_CODES), carrier: row?.carrier_id ?? '', premium: '', props: all },
  ];
}

/** A saved combined offer's other policies, or the likeliest one, whole, to start. */
function startWith(row: any, partners: any[]): WithDraft[] {
  const saved = combineOf(row ?? {});
  if (saved.length) {
    return saved.map((e, i) => ({ key: i + 1, policy: e.policy_id, scope: e.property_ids == null ? 'all' : 'some',
      props: e.property_ids ?? [] }));
  }
  return [{ key: 1, policy: partners[0]?.id ?? '', scope: 'all', props: [] }];
}

/** The kinds a separate policy can be: any policy type but a package when it replaces a package; any at all
    when a policy is divided by its properties (two GL policies in place of one). */
function partKinds(types: any[], current: string, ownIsPackage = true) {
  const list = ownIsPackage ? types.filter((t: any) => !isPackage(t.code)) : types;
  // A saved kind that is no longer offered still shows, so the form does not drop it.
  return current && !list.some((t: any) => t.code === current) ? [...list, { code: current, name: current }] : list;
}

/**
 * One quote: drop the PDF, Claude reads it and fills in the figures, check the
 * few that matter, save. Everything else — cover, standards, exclusions — is
 * filled in from the reading and folded away under "Check the details".
 */
export function QuoteDialog({
  cycle, row, policyTypeId, exclusions, sublimits, standards, brokerages, contacts, carriers,
  defaultIncumbent = false, defaultBrokerageId, modes, types = [], onClose, onSaved,
}: {
  cycle: any; row?: any; policyTypeId: string | null;
  exclusions: any[]; sublimits: any[]; standards: any[];
  brokerages: any[]; contacts: any[]; carriers: any[];
  defaultIncumbent?: boolean;
  /** A further quote from a broker already on the renewal (the current broker on another carrier). */
  defaultBrokerageId?: string;
  /** The other ways this policy can be quoted (owner, Dec 14 2026): combined with other policies into one
      (partners: any in force when it ends, each with its lines), divided into separate policies, or added to
      a policy already in force (onto). own is this policy's kind and properties. Absent: only as it is. */
  modes?: { partners: any[]; separate: boolean; onto?: any[];
    own?: { code: string | null; propertyIds: string[]; names: Record<string, string> } };
  /** Policy types, for the kind of each separate policy. */
  types?: any[];
  onClose: () => void;
  onSaved?: (quoteId: string, withDocument: boolean) => void;
}) {
  void policyTypeId;
  const { run, busy } = useRun();
  const toast = useToast();
  const [readOut, setReadOut] = useState<any | null>(null);
  const [askRemove, setAskRemove] = useState(false);
  const [reading, setReading] = useState(false);
  const [stored, setStored] = useState<{ path: string; name: string } | null>(null);
  const [brokerageId, setBrokerageId] = useState<string>(row?.brokerage_id ?? defaultBrokerageId ?? '');
  const [dragging, setDragging] = useState(false);
  const [pasting, setPasting] = useState(false);
  const [structure, setStructure] = useState<string>(row?.structure ?? 'same');
  /* A separate offer's policies, each with its own kind, carrier and premium (owner, Dec 10 2026: the
     property can be with one carrier and the liability with another). Property and liability to start. */
  const own = modes?.own ?? { code: null, propertyIds: [], names: {} };
  const [parts, setParts] = useState<PartDraft[]>(() => startParts(row, types, own));
  const setPart = (i: number, patch: Partial<PartDraft>) => setParts((ps) => ps.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  /* A combined offer's other policies (owner, Dec 14 2026: Berkley's two GL policies as one), each whole or
     only some of its properties, and the kind of the one policy. */
  const partners: any[] = modes?.partners ?? [];
  const [withs, setWiths] = useState<WithDraft[]>(() => startWith(row, partners));
  const setWith = (key: number, patch: Partial<WithDraft>) => setWiths((ws) => ws.map((w) => (w.key === key ? { ...w, ...patch } : w)));
  const partnerById = (id: string) => partners.find((p: any) => p.id === id) ?? null;
  const { kinds: oneKinds, preferred: oneKind } = combinedKinds(types.map((t: any) => ({ ...t, id: t.code })),
    [own.code, ...withs.map((w) => partnerById(w.policy)?.code ?? null)]);
  const byProperty = own.propertyIds.length >= 2;
  const ontoTargets: any[] = modes?.onto ?? [];
  const offersOther = !!modes && (partners.length > 0 || modes.separate || ontoTargets.length > 0);
  const cents = (v: string) => Math.round(parseFloat(String(v).replace(/[$,\s]/g, '')) * 100);
  const partsTotal = structure === 'separate' && parts.every((p) => p.premium !== '' && !Number.isNaN(cents(p.premium)))
    ? (parts.reduce((t, p) => t + cents(p.premium), 0) / 100).toFixed(2) : null;
  const visibleContacts = contacts.filter((c: any) => !brokerageId || c.brokerage_id === brokerageId);
  const stdGot = (id: string) => (row?.quote_standards ?? []).find((x: any) => x.standard_id === id);
  const brokerName = brokerages.find((b: any) => b.id === brokerageId)?.name;

  /** Fills the form from a reading. Blanks only — never overwrites typing. */
  function applyExtraction(data: any) {
    const form = document.getElementById('quoteform') as HTMLFormElement | null;
    if (!form) return;
    const set = (name: string, value: string) => {
      const el = form.querySelector<HTMLInputElement | HTMLSelectElement>(`[name="${name}"]`);
      if (el && !el.value) el.value = value;
    };
    const ai = data.ai;
    if (ai) {
      if (ai.premium?.total != null) set('premium', String(ai.premium.total));
      if (ai.premium?.includes_taxes_and_fees === true) set('taxes_and_fees', '0');
      if (ai.carrier) {
        const a = String(ai.carrier).toLowerCase();
        const hit = carriers.find((c: any) => c.name.toLowerCase() === a
          || c.name.toLowerCase().includes(a) || a.includes(c.name.toLowerCase().split(' (')[0]));
        if (hit) set('carrier_id', hit.id);
      }
      if (ai.additional_insured === true) set('additional_insured', 'on');
      for (const x of ai.exclusions ?? []) {
        if (!x.id) continue;
        const box = form.querySelector<HTMLInputElement>(`input[name="exclusion_ids"][value="${x.id}"]`);
        if (box) box.checked = true;
      }
      for (const sl of ai.sublimits ?? []) if (sl.amount != null) set(`sublimit_${sl.id}`, String(sl.amount));
      for (const st of ai.standards ?? []) set(`standard_${st.id}`, st.status);
    } else {
      if (data.premium?.length === 1) set('premium', String(data.premium[0].value));
      if (data.carrier) {
        const opt = carriers.find((c: any) => c.name === data.carrier);
        if (opt) set('carrier_id', opt.id);
      }
    }
    set('quoted_at', todayNY());
  }

  async function readPasted(text: string) {
    setReading(true); setReadOut(null);
    try {
      const res = await fetch('/api/quote-read', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text, cycle_id: cycle.id, ...(row?.id ? { quote_id: row.id } : {}) }),
      });
      const data = await jsonOf(res);
      if (!res.ok || data.error) throw new Error(data.error ?? 'Could not read it.');
      setReadOut(data);
      applyExtraction(data);
    } catch (err: any) {
      setReadOut({ error: err.message });
    } finally { setReading(false); }
  }

  async function take(f: File) {
    if (f.size > 20_000_000) { setReadOut({ error: 'That file is over 20 MB.' }); return; }
    setReading(true); setReadOut(null);
    try {
      const path = await storeFile(f, `quotes/${row?.id ?? `cycle-${cycle.id}`}`);
      setStored({ path, name: f.name });
      const res = await fetch('/api/quote-read', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ storage_path: path, file_name: f.name, cycle_id: cycle.id,
          ...(row?.id ? { quote_id: row.id } : {}) }),
      });
      const data = await jsonOf(res);
      if (!res.ok || data.error) throw new Error(data.error ?? 'Could not read it.');
      setReadOut(data);
      applyExtraction(data);
    } catch (err: any) {
      setReadOut({ error: err.message });
    } finally { setReading(false); }
  }

  const ai = readOut?.ai;
  const title = row ? `${brokerName ?? 'The'} quote` : 'Add a quote';

  return (
    <Drawer title={title} onClose={onClose}>
      <label className={`n-drop${dragging ? ' over' : ''}`} aria-busy={reading || undefined}
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => { e.preventDefault(); setDragging(false);
          const f = e.dataTransfer.files?.[0]; if (f) take(f); }}>
        <input type="file" accept="application/pdf" disabled={reading} hidden
          onChange={(e) => { const f = e.target.files?.[0]; if (f) take(f); }} />
        {reading ? (
          <><strong className="n-drop-title">Claude is reading the quote…</strong>
            <span className="n-hint">This takes up to a minute.</span></>
        ) : stored ? (
          <><strong className="n-drop-title">{stored.name}</strong><span className="n-hint">Drop another file to replace it</span></>
        ) : (
          <><strong className="n-drop-title">Drop the quote PDF here</strong>
            <span className="n-hint">or click to choose it: Claude fills in the figures for you</span></>
        )}
      </label>

      {!pasting ? (
        <TextButton className="n-small"
          onClick={() => setPasting(true)}>No PDF? Paste the quote or the broker’s email instead</TextButton>
      ) : (
        <div>
          <textarea id="pastequote" className="n-textarea" rows={4} aria-label="The quote or the broker’s email, pasted"
            placeholder="Paste the premium, the limits, the exclusions: whatever you have." />
          <Button size="sm" disabled={reading}
            onClick={() => {
              const el = document.getElementById('pastequote') as HTMLTextAreaElement;
              if (el?.value.trim()) readPasted(el.value);
            }}>Read it</Button>
        </div>
      )}

      {readOut?.error && <div className="n-alert stop">{readOut.error}</div>}
      {readOut && !readOut.error && !ai && (
        <div className="n-alert warn">{readOut.aiUnavailable
          ? `Claude could not read it (${readOut.aiUnavailable}). Type the figures below.`
          : 'Nothing readable was found in this PDF — type the figures below.'}</div>
      )}
      {ai && (
        <div className="n-boxed n-stack tight">
          {ai.summary && <p>{ai.summary}</p>}
          {/* Every quote is read for its exclusions; none stated, or some that may be missing, is
              confirmed with the broker before the quote is relied on (owner, Nov 25 2026). */}
          {(ai.exclusions ?? []).length > 0 ? (
            <div className="n-alert warn">
              <strong>Exclusions Claude found:</strong>
              <ul>{ai.exclusions.map((x: any, i: number) => <li key={i}>{x.name}{x.how_it_appears ? ` — ${x.how_it_appears}` : ''}</li>)}</ul>
              <div>Check them below. Once saved, confirm with the broker that these are all of them.</div>
            </div>
          ) : (
            <div className="n-alert warn">
              <strong>The quote does not state any exclusions.</strong> That rarely means there are none:
              once saved, ask the broker to list them, or confirm in writing that there are none.
            </div>
          )}
          {(ai.not_stated ?? []).length > 0 && (
            <details>
              <summary>{ai.not_stated.length} thing{ai.not_stated.length === 1 ? '' : 's'} the quote
                does not say — worth asking</summary>
              <ul>{ai.not_stated.map((q: string, i: number) => <li key={i}>{q}</li>)}</ul>
            </details>
          )}
        </div>
      )}

      <form id="quoteform" onSubmit={async (e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        // A quote with a price on it has arrived; one without is still awaited —
        // unless the broker's answer was set by hand to declined or no market.
        if (['requested', 'received', 'revised'].includes(String(fd.get('status') ?? 'requested'))) {
          const price = String(fd.get('premium') ?? '').replace(/[$,\s]/g, '');
          fd.set('status', !price ? 'requested'
            : row?.premium != null && Number(row.premium) !== Number(price) ? 'revised'
            : row?.status === 'revised' ? 'revised' : 'received');
        }
        const r: any = await run(() => saveQuote(cycle.id, row?.id ?? null, fd));
        if (!r.ok) return;
        const qid = r.id ?? row?.id;
        if (stored && qid) {
          const d = await recordQuoteDocument(qid, stored.name, stored.path, 'quote',
            readOut?.readingId ?? null);
          if (!d.ok) toast(`Saved, but the file did not attach: ${(d as any).error}`, false);
        }
        onClose();
        if (qid) onSaved?.(qid, !!stored);
      }}>
        <input type="hidden" name="standards_on_form" value="1" />
        {!row && (
          <div className="n-form-grid">
            <div className="n-field">
              <label htmlFor="rnw-brokerage-id">Broker</label>
              <select id="rnw-brokerage-id" className="n-select" name="brokerage_id" value={brokerageId} required
                onChange={(e) => setBrokerageId(e.target.value)}>
                <option value="">Choose…</option>
                {brokerages.map((b: any) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </div>
            <div className="n-field">
              <label htmlFor="rnw-broker-contact-id">Contact</label>
              <select id="rnw-broker-contact-id" className="n-select" name="broker_contact_id" defaultValue="">
                <option value="">—</option>
                {visibleContacts.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
          </div>
        )}
        <div className="n-form-grid">
          <div className="n-field">
            <label htmlFor="rnw-premium">Premium</label>
            {/* A split's total is always its parts added up, never typed (keyed apart so no typed figure stays behind). */}
            {structure === 'separate'
              ? <input key="sum" id="rnw-premium" className="n-input money" name="premium" value={partsTotal ?? ''} readOnly
                  placeholder="from the policies below" aria-describedby="rnw-premium-sum" />
              : <input key="typed" id="rnw-premium" className="n-input money" name="premium" defaultValue={row?.premium ?? ''}
                  placeholder="total, with taxes and fees" />}
            {structure === 'separate' && <div id="rnw-premium-sum" className="n-hint">{partsTotal != null
              ? `The ${parts.length === 2 ? 'two' : parts.length} policies together.` : 'Added up once each policy below has its premium.'}</div>}
          </div>
          {structure === 'separate' ? (
            <div className="n-field">
              <span className="n-label">Carrier</span>
              <span className="n-hint">Given for each policy below.</span>
            </div>
          ) : (
            <div className="n-field">
              <label htmlFor="rnw-carrier-id">Carrier</label>
              <select id="rnw-carrier-id" className="n-select" name="carrier_id" defaultValue={row?.carrier_id ?? ''}>
                <option value="">—</option>
                {carriers.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
          )}
        </div>

        {offersOther && (
          <div className="n-stack tight">
            <div className="n-field">
              <label htmlFor="rnw-structure">How it is offered</label>
              <select id="rnw-structure" className="n-select" name="structure" value={structure}
                onChange={(e) => setStructure(e.target.value)}>
                <option value="same">As the policy is today</option>
                {partners.length > 0 && <option value="package">Combined with other policies into one</option>}
                {modes!.separate && <option value="separate">{byProperty
                  ? 'Divided into separate policies (by kind or by property)' : 'As separate policies (property and liability)'}</option>}
                {(ontoTargets.length > 0 || row?.structure === 'onto') && <option value="onto">Added to a policy already in force, instead of renewing</option>}
              </select>
              <div className="n-hint">A quote offered differently from today is still compared fairly: combined, against what the
                policies or properties it takes in cost today; separate policies by their total; added to a policy in force, by the
                yearly premium it adds.</div>
            </div>
            {structure === 'package' && (
              <div className="n-stack tight">
                {withs.map((w, i) => {
                  const p = partnerById(w.policy);
                  const lines: any[] = [...new Map((p?.lines ?? []).filter((l: any) => l.property_id)
                    .map((l: any) => [l.property_id, l])).values()];
                  return (
                    <fieldset key={w.key} className="n-fieldset n-stack tight">
                      <legend className="n-strong">{i === 0 ? 'It also takes in' : 'And'}</legend>
                      <div className="n-field">
                        <label htmlFor={`rnw-with-${i}`}>Policy</label>
                        <select id={`rnw-with-${i}`} className="n-select" name={`combine_${i}_policy`} value={w.policy} required
                          onChange={(e) => setWith(w.key, { policy: e.target.value, scope: 'all', props: [] })}>
                          <option value="">Choose…</option>
                          {partners.map((x: any) => <option key={x.id} value={x.id}>{[x.policy_number, x.type ?? x.code, x.carrier,
                            x.propertyIds?.length === 1 ? (x.lines ?? []).find((l: any) => l.name)?.name : `${x.propertyIds?.length ?? 0} properties`,
                            x.premium != null ? `${fmtMoney(x.premium)} today` : null].filter(Boolean).join(' · ')}</option>)}
                        </select>
                      </div>
                      {p && lines.length >= 2 && (
                        <div className="n-stack tight">
                          <div className="n-choices" role="radiogroup" aria-label={`How much of ${p.policy_number}`}>
                            <label className="n-choice"><span><input type="radio" name={`combine_${i}_scope`} value="all"
                              checked={w.scope === 'all'} onChange={() => setWith(w.key, { scope: 'all' })} />All of it</span>
                              <small>That policy ends at renewal; its renewal closes once this is entered.</small></label>
                            <label className="n-choice"><span><input type="radio" name={`combine_${i}_scope`} value="some"
                              checked={w.scope === 'some'} onChange={() => setWith(w.key, { scope: 'some' })} />Some of its properties</span>
                              <small>They come onto this one; the rest stay and renew on their own.</small></label>
                          </div>
                          {w.scope === 'some' && (
                            <div className="n-checkcols">
                              {lines.map((l: any) => (
                                <label key={l.property_id} className="n-check">
                                  <input type="checkbox" name={`combine_${i}_props`} value={l.property_id} checked={w.props.includes(l.property_id)}
                                    onChange={() => setWith(w.key, { props: w.props.includes(l.property_id)
                                      ? w.props.filter((x) => x !== l.property_id) : [...w.props, l.property_id] })} />
                                  <span>{l.name ?? 'A property'}{l.premium != null && <span className="n-sub"> · {fmtMoney(l.premium)} today</span>}</span>
                                </label>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                      {withs.length > 1 && <TextButton className="n-small" onClick={() => setWiths((ws) => ws.filter((x) => x.key !== w.key))}>
                        Leave {p?.policy_number ?? 'this one'} out</TextButton>}
                    </fieldset>
                  );
                })}
                {withs.length < MAX_COMBINE && (
                  <TextButton className="n-small" onClick={() => setWiths((ws) => [...ws,
                    { key: ws.reduce((m, x) => Math.max(m, x.key), 0) + 1, policy: '', scope: 'all', props: [] }])}>
                    Add another policy to the offer</TextButton>
                )}
                <div className="n-field">
                  <label htmlFor="rnw-combined-type">Kind of the one policy</label>
                  <select className="n-select" id="rnw-combined-type" key={withs.map((w) => w.policy).join()} name="combined_type"
                    defaultValue={row?.combined_type_code ?? oneKind ?? ''}>
                    {oneKinds.map((t: any) => <option key={t.code} value={t.code}>{t.name}</option>)}
                  </select>
                </div>
                <div className="n-hint">Its premium above is for everything it covers. When this quote is chosen, the renewals of the
                  policies it takes in are told; when it is entered, each policy taken in whole closes as renewed in it.</div>
              </div>
            )}
            {structure === 'separate' && (
              <div className="n-stack tight">
                {byProperty && <input type="hidden" name="parts_by_property" value="1" />}
                {parts.map((p, i) => (
                  <fieldset key={p.key} className="n-fieldset n-stack tight">
                    <legend className="n-strong">Policy {i + 1}</legend>
                    <div className="n-form-grid">
                      <div className="n-field"><label htmlFor={`rnw-part-${i}-type`}>Kind</label>
                        <select id={`rnw-part-${i}-type`} className="n-select" name={`part_${i}_type`} value={p.type} required
                          onChange={(e) => setPart(i, { type: e.target.value })}>
                          <option value="">Choose…</option>
                          {partKinds(types, p.type, isPackage(own.code)).map((t: any) => <option key={t.code} value={t.code}>{t.name}</option>)}
                        </select></div>
                      <div className="n-field"><label htmlFor={`rnw-part-${i}-carrier`}>Carrier</label>
                        <select id={`rnw-part-${i}-carrier`} className="n-select" name={`part_${i}_carrier`} value={p.carrier}
                          onChange={(e) => setPart(i, { carrier: e.target.value })}>
                          <option value="">—</option>
                          {carriers.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
                        </select></div>
                      <div className="n-field"><label htmlFor={`rnw-part-${i}-premium`}>Premium</label>
                        <input id={`rnw-part-${i}-premium`} className="n-input money" name={`part_${i}_premium`} value={p.premium}
                          onChange={(e) => setPart(i, { premium: e.target.value })} /></div>
                    </div>
                    {byProperty && (
                      <fieldset className="n-fieldset n-stack tight">
                        <legend className="n-label">Properties it covers</legend>
                        <div className="n-checkcols">
                          {own.propertyIds.map((id) => (
                            <label key={id} className="n-check">
                              <input type="checkbox" name={`part_${i}_props`} value={id} checked={p.props.includes(id)}
                                onChange={() => setPart(i, { props: p.props.includes(id) ? p.props.filter((x) => x !== id) : [...p.props, id] })} />
                              {own.names[id] ?? 'A property'}
                            </label>
                          ))}
                        </div>
                      </fieldset>
                    )}
                    {parts.length > 2 && (
                      <TextButton className="n-small" onClick={() => setParts((ps) => ps.filter((_, j) => j !== i))}>
                        Remove policy {i + 1}</TextButton>
                    )}
                  </fieldset>
                ))}
                {parts.length < MAX_PARTS && (
                  <TextButton className="n-small" onClick={() => setParts((ps) => [...ps,
                    { key: nextKey(ps), type: isPackage(own.code) ? '' : own.code ?? '', carrier: ps[ps.length - 1]?.carrier ?? '',
                      premium: '', props: isPackage(own.code) ? own.propertyIds : [] }])}>
                    Add another policy to the offer</TextButton>
                )}
                <div className="n-hint">Each policy can be with a different carrier.{byProperty ? ' Every property goes on one of them; two of the same kind can’t share a property.' : ''} The
                  new policies are entered this way when the quote is chosen.</div>
              </div>
            )}
            {structure === 'onto' && (
              <div className="n-field">
                <label htmlFor="rnw-onto">The policy it is added to</label>
                <select id="rnw-onto" className="n-select" name="onto_policy_id" required defaultValue={row?.onto_policy_id ?? ontoTargets[0]?.id ?? ''}>
                  {!ontoTargets.some((t: any) => t.id === row?.onto_policy_id) && row?.onto_policy_id && <option value={row.onto_policy_id}>The policy saved on the quote</option>}
                  {ontoTargets.map((t: any) => <option key={t.id} value={t.id}>{[t.policy_number, t.type, t.carrier,
                    `to ${fmtDate(t.expiration_date)}`].filter(Boolean).join(' · ')}</option>)}
                </select>
                <div className="n-hint">Give the premium above as a year’s added premium, even when the broker quotes it pro-rated, so it
                  is compared with a renewal. When it is chosen, Bind and finish adds the properties to that policy.</div>
              </div>
            )}
          </div>
        )}

        <details className="quiet">
          <summary>Check the details</summary>
          {row && (
            <div className="n-form-grid">
              <div className="n-field">
                <label htmlFor="rnw-brokerage-id-2">Broker</label>
                <select id="rnw-brokerage-id-2" className="n-select" name="brokerage_id" value={brokerageId} onChange={(e) => setBrokerageId(e.target.value)}>
                  <option value="">—</option>
                  {brokerages.map((b: any) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
              </div>
              <div className="n-field">
                <label htmlFor="rnw-broker-contact-id-2">Contact</label>
                <select id="rnw-broker-contact-id-2" className="n-select" name="broker_contact_id" defaultValue={row.broker_contact_id ?? ''}>
                  <option value="">—</option>
                  {visibleContacts.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </div>
            </div>
          )}
          <div className="n-form-grid">
            <div className="n-field"><label htmlFor="rnw-status">Where it stands</label>
              <select id="rnw-status" className="n-select" name="status" defaultValue={row?.status ?? 'requested'}>
                <option value="requested">Asked, waiting for the quote</option>
                <option value="received">Quote received</option>
                <option value="revised">Revised quote received</option>
                <option value="declined">Declined to quote</option>
                <option value="no_market">No market found</option>
                <option value="withdrawn">Withdrawn</option>
              </select></div>
            <div className="n-field"><label htmlFor="rnw-taxes-and-fees">Of which taxes &amp; fees</label>
              <input id="rnw-taxes-and-fees" className="n-input money" name="taxes_and_fees" defaultValue={row?.taxes_and_fees ?? ''} /></div>
          </div>
          <div className="n-form-grid">
            <div className="n-field"><label htmlFor="rnw-quoted-at">Quoted on</label>
              <input id="rnw-quoted-at" type="date" name="quoted_at" defaultValue={row?.quoted_at ?? ''} /></div>
            <div className="n-field"><label htmlFor="rnw-valid-until">Valid until</label>
              <input id="rnw-valid-until" type="date" name="valid_until" defaultValue={row?.valid_until ?? ''} /></div>
          </div>
          <div className="n-form-grid">
            <div className="n-field"><label htmlFor="rnw-coverage">Cover against today’s policy</label>
              <select id="rnw-coverage" className="n-select" name="coverage" defaultValue={row?.coverage ?? 'unknown'}>
                <option value="unknown">Not compared yet</option>
                <option value="broader">Broader</option>
                <option value="equivalent">The same</option>
                <option value="narrower">Narrower</option>
              </select></div>
            <div className="n-field"><label htmlFor="rnw-additional-insured">Nova as additional insured</label>
              <select id="rnw-additional-insured" className="n-select" name="additional_insured" defaultValue={row?.additional_insured === true ? 'on'
                : row?.additional_insured === false ? 'no' : ''}>
                <option value="">Not confirmed</option>
                <option value="on">Yes</option>
                <option value="no">No</option>
              </select></div>
          </div>
          {standards.length > 0 && (
            <div className="n-field">
              <label>Our standards</label>
              <div className="n-stack tight">
                {standards.map((st: any) => (
                  <div key={st.id} className="n-row between nowrap">
                    <span>{st.name}{st.severity === 'must' && <> <Badge tone="stop">Required</Badge></>}</span>
                    <input type="hidden" name={`standard_note_${st.id}`} defaultValue={stdGot(st.id)?.note ?? ''} />
                    <select className="n-select" name={`standard_${st.id}`} defaultValue={stdGot(st.id)?.status ?? ''}>
                      <option value="">—</option>
                      <option value="met">Meets it</option>
                      <option value="not_met">Does not</option>
                      <option value="not_stated">Not stated</option>
                    </select>
                  </div>
                ))}
              </div>
            </div>
          )}
          {exclusions.length > 0 && (
            <div className="n-field">
              <label>Exclusions on this quote</label>
              <div className="n-picklist n-scroll">
                {exclusions.map((e: any) => (
                  <label key={e.id} className="n-check">
                    <input type="checkbox" name="exclusion_ids" value={e.id}
                      defaultChecked={(row?.quote_exclusions ?? []).some((x: any) => x.exclusion_id === e.id)} />
                    <span>{e.name}</span>
                    {e.stance === 'never' && <Badge tone="stop" className="n-push">Never accepted</Badge>}
                  </label>
                ))}
              </div>
            </div>
          )}
          {sublimits.length > 0 && (
            <div className="n-field">
              <label htmlFor="rnw-sub-limits">Sub-limits</label>
              <div className="n-stack tight">
                {sublimits.map((sl: any) => (
                  <div key={sl.id} className="n-label-field n-small">
                    <span>{sl.name}{sl.minimum_amount && <span className="n-hint">&nbsp;· we ask {fmtMoney(sl.minimum_amount)}</span>}</span>
                    <input id="rnw-sub-limits" className="n-input money" name={`sublimit_${sl.id}`} placeholder="—"
                      defaultValue={(row?.quote_sublimits ?? []).find((x: any) => x.sublimit_id === sl.id)?.amount ?? ''} />
                  </div>
                ))}
              </div>
            </div>
          )}
          <div className="n-field"><label htmlFor="rnw-notes">Notes</label>
            <textarea id="rnw-notes" name="notes" rows={2} defaultValue={row?.notes ?? ''} /></div>
          {row && (
            <div className="n-field"><label htmlFor="rnw-revision-note">Why the price moved</label>
              <input id="rnw-revision-note" name="revision_note" placeholder="e.g. sharpened after we showed them the best quote" />
              <div className="n-hint">Kept in the price history, only if the premium changed.</div></div>
          )}
          <label className="n-check">
            <input type="checkbox" name="is_incumbent"
              defaultChecked={row?.is_incumbent ?? defaultIncumbent} />
            <span>This is the current broker</span>
          </label>
        </details>

        <div className="n-row">
          {row && <Button variant="quiet-danger" disabled={busy} onClick={() => setAskRemove(true)}>Remove</Button>}
          <span className="n-grow" />
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" disabled={busy || reading}>Save</Button>
        </div>
        {askRemove && row && (
          <Confirm danger title="Remove this broker from the renewal?" confirmLabel="Remove the broker and quote" busy={busy}
            onClose={() => setAskRemove(false)}
            onConfirm={async () => { const r = await run(() => deleteQuote(row.id)); setAskRemove(false); if (r.ok) onClose(); }}>
            Their quote comes off the comparison too.
          </Confirm>
        )}
      </form>
    </Drawer>
  );
}

/* ------------------------------------------------------- the broker email */

/**
 * A date to ask for an answer by. A milestone already behind us would ask the
 * broker for something by a day that has passed, so a late request asks for it
 * within three working days instead.
 */
function ahead(iso: string): string {
  const today = todayNY();
  if (iso > today) return iso;
  const d = new Date(`${today}T00:00:00Z`);
  for (let n = 0; n < 3;) {
    d.setUTCDate(d.getUTCDate() + 1);
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) n++;
  }
  return d.toISOString().slice(0, 10);
}

/** The email a broker gets, filled in for this renewal. */
export function emailFor(kind: EmailKind, q: any, cycle: any, policy: any, milestones: any,
  settings: any) {
  const quotes: any[] = cycle.renewal_quotes ?? [];
  const best = quotes.filter((x) => !x.is_incumbent && x.premium != null)
    .sort((a, b) => Number(a.premium) - Number(b.premium))[0];
  return template(kind, {
    brokerName: q?.broker_contacts?.name ?? null,
    brokerageName: q?.brokerages?.name ?? null,
    policyNumber: policy.policy_number ?? '',
    policyType: policy.policy_types?.code ?? '',
    properties: policy.properties ?? [],
    entity: null,
    expirationDate: fmtDate(cycle.expiration_date),
    incumbentDue: fmtDate(ahead(milestones?.incumbentDue ?? cycle.expiration_date)),
    othersDue: fmtDate(ahead(milestones?.othersDue ?? cycle.expiration_date)),
    // Read through the twin views: null for someone without Money and accruals, and then left out
    // of the email rather than said as $0.00 (security review H2).
    currentPremium: (cycle.incumbent_premium ?? policy.total_premium) == null ? null
      : fmtMoney(cycle.incumbent_premium ?? policy.total_premium),
    isIncumbent: q?.is_incumbent ?? true,
    bestPremium: best ? fmtMoney(best.premium) : null,
    replyTo: OFFICE_MAILBOX,
  });
}

/** Preview and send one email to one broker. */
export function EmailDialog({ cycle, quote: first, kind: firstKind, policy, milestones, settings, title,
  custom, onClose }: {
  cycle: any; quote: any; kind: EmailKind; policy: any; milestones: any;
  settings: any; title?: string;
  /** A message written for this occasion (the questions for a broker) in place of the template. */
  custom?: { subject: string; body: string };
  onClose: () => void;
}) {
  const { run, busy } = useRun();
  const toast = useToast();
  const quotes: any[] = cycle.renewal_quotes ?? [];
  const [quote, setQuote] = useState<any>(first ?? quotes[0] ?? null);
  const [kind, setKind] = useState<EmailKind>(firstKind);
  const unchanged = quote === first && kind === firstKind;
  const t0 = emailFor(kind, quote, cycle, policy, milestones, settings);
  // Without Email brokers the portal does not send: the text is copied and the email recorded.
  const canEmail = useCan('insurance.email_brokers', 'allow');
  const t1 = custom && unchanged ? { ...t0, ...custom, sendable: false } : t0;
  const t = canEmail ? t1 : { ...t1, sendable: false };
  const replyTo = OFFICE_MAILBOX;
  /* Every email can also go from someone's own mailbox (the office's included): copied, or opened
     in their email program, then recorded here as sent outside the portal (owner, Nov 25 2026). */
  const [outside, setOutside] = useState(!t.sendable);
  const [sentOn, setSentOn] = useState(todayNY());
  const form = () => document.getElementById('brokermail') as HTMLFormElement | null;
  const field = (name: string) => (form()?.elements.namedItem(name) as HTMLInputElement | null)?.value ?? '';
  const copy = (what: string, text: string) => navigator.clipboard.writeText(text)
    .then(() => toast(`${what} copied.`), () => toast('Could not copy — select the text and copy it.', false));
  const openInMail = () => {
    const href = `mailto:${encodeURIComponent(field('to'))}?subject=${encodeURIComponent(field('subject'))}`
      + `&body=${encodeURIComponent(field('body'))}`;
    window.location.href = href;
    setOutside(true);
  };

  return (
    <Drawer title={(quote === first && kind === firstKind && title) || 'Email a broker'}
      onClose={onClose}>
      <div className="n-form-grid">
        <div className="n-field">
          <label htmlFor="rnw-to">To</label>
          <select id="rnw-to" className="n-select" value={quote?.id ?? ''} onChange={(e) => setQuote(quotes.find((x) => x.id === e.target.value))}>
            {quotes.map((x) => (
              <option key={x.id} value={x.id}>{x.brokerages?.name ?? 'unnamed'}
                {x.is_incumbent ? ' (current broker)' : ''}</option>
            ))}
          </select>
        </div>
        <div className="n-field">
          <label htmlFor="rnw-about">About</label>
          <select id="rnw-about" className="n-select" value={kind} onChange={(e) => setKind(e.target.value as EmailKind)}>
            {Object.entries(EMAIL_LABEL).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </select>
        </div>
      </div>
      {!t.sendable && (
        <div className="n-alert warn">{canEmail
          ? 'Send this as a reply in your existing email thread with the broker: copy the text, reply there, then record it below.'
          : 'Send this from your own email: copy the text or open it in your email, then record it below.'}</div>
      )}
      <form id="brokermail" className="n-stack" onSubmit={async (e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        fd.set('send', t.sendable && !outside ? 'yes' : 'no');
        if (outside || !t.sendable) fd.set('sent_on', sentOn);
        const r = await run(() => sendBrokerEmail(cycle.id, quote?.id ?? null, fd));
        if (r.ok) onClose();
      }}>
        {/* Words written for an occasion are "other", except the asks that are followed up until answered: the
            questions on a quote and a correction to a binder are always written for the occasion, and were saved as
            "other", so neither was ever followed up (found trying it end to end, Dec 2 2026). */}
        <input type="hidden" name="kind" value={custom && unchanged && !['quote_questions', 'bind_correction'].includes(kind) ? 'other' : kind} />
        <div className="n-field">
          <label htmlFor="rnw-to-2">Email address</label>
          <div className="n-row nowrap">
            <input id="rnw-to-2" className="n-input n-grow" name="to" key={`to-${quote?.id}`} defaultValue={quote?.broker_contacts?.email ?? ''}
              placeholder="broker@example.com" />
            <TextButton onClick={() => copy('The address', field('to'))}>Copy</TextButton>
          </div>
        </div>
        <div className="n-field">
          <label htmlFor="rnw-subject">Subject</label>
          <div className="n-row nowrap">
            <input id="rnw-subject" className="n-input n-grow" name="subject" key={`s-${kind}-${quote?.id}-${unchanged}`} defaultValue={t.subject} />
            <TextButton onClick={() => copy('The subject', field('subject'))}>Copy</TextButton>
          </div>
        </div>
        <div className="n-field">
          <label htmlFor="rnw-body">Message</label>
          <textarea id="rnw-body" name="body" rows={12} key={`b-${kind}-${quote?.id}-${unchanged}`} defaultValue={t.body}
            className="n-textarea" />
          {t.sendable && !outside && <div className="n-hint">Replies go to {replyTo}, and a copy of the email lands
            there too. Your signature is added.</div>}
        </div>
        <div className="n-row">
          <Button onClick={() => copy('The message', field('body'))}>Copy the message</Button>
          <Button onClick={openInMail}>Open in my email</Button>
        </div>
        {(outside || !t.sendable) && (
          <div className="n-boxed n-stack tight">
            <div className="n-strong">Sent outside the portal</div>
            <p className="n-sub">It goes on this renewal’s sent emails and history, so the office can see what was sent,
              when and to whom, and follow it up.</p>
            <div className="n-field">
              <label htmlFor="rnw-sent-on">Sent on</label>
              <input id="rnw-sent-on" type="date" className="n-input short" value={sentOn} max={todayNY()}
                onChange={(e) => setSentOn(e.target.value)} />
            </div>
          </div>
        )}
        <div className="n-row">
          {t.sendable && (
            <TextButton onClick={() => setOutside(!outside)}>
              {outside ? 'Send it from the portal instead' : 'I’ll send it myself'}</TextButton>
          )}
          <span className="n-grow" />
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" disabled={busy}>
            {t.sendable && !outside ? 'Send' : 'Record it as sent'}</Button>
        </div>
      </form>
    </Drawer>
  );
}

/**
 * Every email to a broker on a renewal: what, when, to whom, who, and whether it went from the
 * portal or someone's own mailbox. A request still unanswered after three working days says so,
 * with a follow-up written for it (owner, Nov 25 2026: the office could not see what was sent).
 */
export function SentEmails({ emails, quotes, people, editable, onFollowUp, where, events = [], cycles = [] }: {
  emails: any[]; quotes: any[]; people: Record<string, string>; editable: boolean;
  /** The renewals the emails belong to: nothing is chased on a finished one (lib/renewal-flow followUpDue). */
  cycles?: any[];
  onFollowUp?: (q: any, e: any) => void;
  /** The renewal's history: a reply recorded there answers the email. */
  events?: any[];
  /** On the renewals list: the renewal each email belongs to, as a link to it. */
  where?: (e: any) => React.ReactNode;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const { run, busy } = useRun();
  if (!emails.length) return <p className="n-sub">No emails yet. Every email sent from the portal, or recorded as sent
    from your own mailbox, is listed here.</p>;
  const rows = [...emails].sort((a, b) => String(b.sent_at ?? b.created_at).localeCompare(String(a.sent_at ?? a.created_at)));
  return (
    <ul className="n-linklist">
      {rows.map((e) => {
        const q = quotes.find((x) => x.id === e.quote_id) ?? null;
        const due = followUpDue(e, q, emails, undefined, events, cycles.find((c: any) => c.id === e.cycle_id) ?? null);
        const reply = replyTo(e, events);
        return (
          <li key={e.id}>
            <div className="n-queue-row">
              <Mark state={due ? 'attention' : 'done'} label={due ? 'Waiting for an answer' : reply ? 'Answered' : 'Sent'} />
              <div className="n-grow">
                <div className="n-queue-title">{e.subject}</div>
                {where && <div className="n-queue-line">{where(e)}</div>}
                <div className="n-queue-line">
                  {fmtDate(String(e.sent_at ?? e.created_at).slice(0, 10))}
                  {' · to '}{(e.to_addresses ?? []).join(', ') || q?.brokerages?.name || 'no address recorded'}
                  {e.sent_by && people[e.sent_by] ? ` · ${people[e.sent_by]}` : ''}
                  {' · '}{e.delivered ? `sent by the portal${(e.copied_to ?? []).length ? `, copy to ${e.copied_to.join(', ')}` : ''}`
                    : 'sent outside the portal'}
                </div>
                {due && <div className="n-queue-line"><Badge tone="warn">No answer for {due} working days</Badge></div>}
                {reply && <div className="n-queue-line"><Badge tone="ok">Answered {fmtDate(String(reply.occurred_at).slice(0, 10))}</Badge>
                  {reply.body ? <span className="n-sub">&nbsp;· {reply.body}</span> : null}</div>}
                {open === e.id && <p className="n-small n-prewrap">{e.body}</p>}
              </div>
              <div className="n-queue-end">
                <TextButton onClick={() => setOpen(open === e.id ? null : e.id)}>{open === e.id ? 'Hide' : 'Read it'}</TextButton>
                {editable && q && !reply && e.cycle_id && <TextButton disabled={busy} onClick={() => {
                  // The portal can't see the office mailbox: whoever reads the reply says so here.
                  const fd = new FormData();
                  fd.set('kind', 'email_in'); fd.set('quote_id', q.id); fd.set('occurred_at', todayNY());
                  fd.set('body', `${q.brokerages?.name ?? 'The broker'} replied to “${e.subject}”`);
                  run(() => addRenewalEvent(e.cycle_id, fd));
                }}>Got a reply</TextButton>}
                {editable && q && onFollowUp && <Button size="sm" variant={due ? 'primary' : undefined}
                  onClick={() => onFollowUp(q, e)}>Follow up</Button>}
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/* ----------------------------------------------------------- a timeline note */

/**
 * One entry on a renewal's history — a new one, or one being corrected. Given a
 * broker and "email_out", it records an email sent from your own mailbox, which
 * is what marks that broker as written to.
 */
export function EventDialog({ cycle, row, preset, onClose }: {
  cycle: any; row?: any; preset?: { kind?: string; quoteId?: string; body?: string };
  onClose: () => void;
}) {
  const [askRemove, setAskRemove] = useState(false);
  const { run, busy } = useRun();
  const today = todayNY();
  const outside = !row && preset?.kind === 'email_out';
  return (
    <Drawer title={row ? 'Edit this entry' : outside ? 'Record an email you sent' : 'Add to the history'}
      onClose={onClose}>
      <p className="n-sub">
        {outside
          ? 'For an email sent from your own mailbox rather than the portal. It goes on the history and marks the broker as written to.'
          : 'A call, an email, a number given over the phone before anything official. It stays with the policy.'}
      </p>
      <form className="n-stack" onSubmit={async (e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        const r = await run(() => row ? updateRenewalEvent(row.id, fd) : addRenewalEvent(cycle.id, fd));
        if (r.ok) onClose();
      }}>
        <div className="n-form-grid">
          <div className="n-field">
            <label htmlFor="rnw-kind">What was it</label>
            <select id="rnw-kind" className="n-select" name="kind" defaultValue={row?.kind ?? preset?.kind ?? 'note'}>
              <option value="note">Note</option>
              <option value="call">Call</option>
              <option value="email_out">Email sent</option>
              <option value="email_in">Email received</option>
              <option value="indication">Indication given</option>
              <option value="quote_received">Quote received</option>
              <option value="quote_revised">Price revised</option>
              <option value="declined">Declined / no market</option>
              <option value="decision">Decision</option>
            </select>
          </div>
          <div className="n-field">
            <label htmlFor="rnw-occurred-at">When</label>
            <input id="rnw-occurred-at" type="date" name="occurred_at"
              defaultValue={row?.occurred_at ? String(row.occurred_at).slice(0, 10) : today} />
          </div>
        </div>
        <div className="n-form-grid">
          <div className="n-field">
            <label htmlFor="rnw-quote-id">Which broker</label>
            <select id="rnw-quote-id" className="n-select" name="quote_id" defaultValue={row?.quote_id ?? preset?.quoteId ?? ''}>
              <option value="">Not specific to one</option>
              {(cycle.renewal_quotes ?? []).map((q: any) => (
                <option key={q.id} value={q.id}>{q.brokerages?.name ?? 'unnamed'}
                  {q.is_incumbent ? ' (current broker)' : ''}</option>
              ))}
            </select>
          </div>
          <div className="n-field">
            <label htmlFor="rnw-indicated-premium">Premium indicated</label>
            <input id="rnw-indicated-premium" className="n-input money short" name="indicated_premium" placeholder="optional"
              defaultValue={row?.indicated_premium ?? ''} />
          </div>
        </div>
        <div className="n-field">
          <label htmlFor="rnw-body-2">What was said</label>
          <textarea id="rnw-body-2" name="body" rows={4} defaultValue={row?.body ?? preset?.body ?? ''}
            placeholder="e.g. The broker called — carrier will hold last year's rate if we take the higher water deductible." />
        </div>
        <div className="n-row">
          {row && <Button variant="quiet-danger" disabled={busy} onClick={() => setAskRemove(true)}>Remove</Button>}
          <span className="n-grow" />
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" disabled={busy}>{row ? 'Save' : 'Record it'}</Button>
        </div>
        {askRemove && row && (
          <Confirm danger title="Remove this entry from the history?" confirmLabel="Remove the entry" busy={busy}
            onClose={() => setAskRemove(false)}
            onConfirm={async () => { const r = await run(() => deleteRenewalEvent(row.id)); setAskRemove(false); if (r.ok) onClose(); }}>
            It comes off the renewal's history for good.
          </Confirm>
        )}
      </form>
    </Drawer>
  );
}

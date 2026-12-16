'use client';

import { docTooBig } from '@/lib/doc-limit';
import {
  Alert, Badge, Button, Card, DataTable, Drawer, Empty, Figures, Icon, PageHead, PropertyFilter, Seg, Toolbar, fmtDate, usePropertyPick, useSticky, type Column, type Tone, TextButton} from '@/components/ui';
import { matchesPick, NO_PICK, type Foundation } from '@/lib/property-foundation';

/* The chips the recommendation rules return (lib-side words) as system badge tones. */
const toneOf = (c: string | undefined): Tone => (c === 'mute' || !c ? 'neutral' : c === 'umber' ? 'slate' : c as Tone);
import { todayNY } from '@/lib/dates';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { useCan } from '@/components/Session';
import { useToast } from '@/components/Toast';
import type { ConfirmSpec } from "@/components/ui";
import { Confirm as SysConfirm } from "@/components/ui";
import { useRun } from '@/lib/useRun';
import { supabaseBrowser } from '@/lib/supabase/client';
import {
  saveRec, updateRec, deleteRec, recordRecDocument, removeRecDocument,
  raiseNoticeFromRec, signedDocumentUrl,
  saveRecLetter, signOffRecLetter, deleteRecLetter,
  resolveRec, reopenRec, assignRec, chaseRec,
  saveRecEvent, deleteRecEvent, saveRecSubmission,
  releaseRenewalBlock, bookReinspection, recordSignedLetter,
} from '@/lib/actions';
import { businessDaysBetween, daysUntil } from '@/lib/notices';

/**
 * Carmen's tracker, in the portal.
 *
 * Laid out the way the sheet is — the property, then its numbered items —
 * because that is how the carrier's letter reads and how the work is actually
 * done: one property at a time, with a camera. Status, photographs and the
 * carrier's sign-off are one click each, since they are ticked in batches
 * while someone reads them back off a phone.
 */

export const STATUS: Record<string, string> = {
  not_started:    'Not started',
  in_progress:    'In progress',
  info_requested: 'Carrier asked a question',
  completed:      'Completed',
};
/** The status select in a row: the same states, the long one shortened to fit its column. */
const STATUS_SHORT: Record<string, string> = { info_requested: 'Carrier question' };
const STATUS_CHIP: Record<string, string> = {
  not_started: 'mute', in_progress: 'warn', info_requested: 'stop', completed: 'ok',
};

export const RESOLUTION: Record<string, string> = {
  work_done:      'The work was done',
  explained:      'Answered with an explanation',
  not_applicable: 'Did not apply',
  transferred:    'Property transferred out',
  void:           'Not ours — letter misdirected',
};

/** Closed without anyone doing the work: out of every count, still on the record. */
export const closedWithoutWork = (r: any) =>
  r.resolution_kind === 'transferred' || r.resolution_kind === 'void';

/** Still asking for something. */
export const isOutstanding = (r: any) =>
  !closedWithoutWork(r) && r.status !== 'completed';

/** Photographs went, the carrier has not answered. Aged in working days. */
export const WAIT_FLAG = 10;   // two working weeks
export const WAIT_LOUD = 20;   // a working month

export function waitingDays(r: any): number | null {
  if (closedWithoutWork(r) || !r.photos_sent || r.carrier_approved) return null;
  if (!r.photos_sent_on) return null;
  return businessDaysBetween(r.photos_sent_on, todayNY());
}

/**
 * What a letter itself is waiting on: a reinspection to book, a signed copy to
 * come back. Only one is shown at a time — the nearest date — because a letter
 * line with three chips on it is a letter line nobody reads.
 */
export type LetterChase = {
  kind: 'reinspection' | 'signature';
  due: string;
  label: string;
  chip: string;
};

export function letterChases(l: any): LetterChase[] {
  if (!l) return [];
  const out: LetterChase[] = [];
  const tone = (d: string) => {
    const n = daysUntil(d);
    return n < 0 ? 'stop' : n <= 14 ? 'warn' : 'info';
  };
  const when = (d: string) => {
    const n = daysUntil(d);
    return n < 0 ? `${Math.abs(n)} day${Math.abs(n) === 1 ? '' : 's'} overdue`
      : n === 0 ? 'today'
      : n <= 14 ? `${n} day${n === 1 ? '' : 's'} left`
      : `by ${fmtDate(d)}`;
  };
  if (l.reinspection_book_by && !l.reinspection_on) {
    out.push({ kind: 'reinspection', due: l.reinspection_book_by,
               label: `book the reinspection\u00a0· ${when(l.reinspection_book_by)}`,
               chip: tone(l.reinspection_book_by) });
  }
  if (l.signature_required && !l.signed_returned_on && l.signature_due_by) {
    out.push({ kind: 'signature', due: l.signature_due_by,
               label: `signature outstanding\u00a0· ${when(l.signature_due_by)}`,
               chip: tone(l.signature_due_by) });
  }
  return out.sort((a, b) => a.due.localeCompare(b.due));
}

/** The one to show: the nearest date. */
export const nearestChase = (l: any): LetterChase | null => letterChases(l)[0] ?? null;

/**
 * How the due date reads on the line.
 *
 * An estimated date behaves like any other — the countdown, the colour and the
 * sorting all come off it — and says that it is an estimate, because chasing a
 * carrier against a date the office invented needs care.
 */
function due(rec: any, letter: any): { phrase: string; chip: string } | null {
  const est = rec.due_date_estimated ? ' (estimated)' : '';
  if (!rec.due_date) {
    return letter?.asap && isOutstanding(rec)
      ? { phrase: 'ASAP — no date given', chip: 'warn' } : null;
  }
  if (!isOutstanding(rec)) {
    return { phrase: `${fmtDate(rec.due_date)}${est}`, chip: 'mute' };
  }
  const d = daysUntil(rec.due_date);
  if (d < 0) return { phrase: `${Math.abs(d)} day${Math.abs(d) === 1 ? '' : 's'} overdue${est}`,
                      chip: 'stop' };
  if (d === 0) return { phrase: `due today${est}`, chip: 'stop' };
  if (d <= 14) return { phrase: `${d} day${d === 1 ? '' : 's'} left${est}`, chip: 'warn' };
  return { phrase: rec.original_due_date
    ? `Extended to ${fmtDate(rec.due_date)}${est}`
    : `due ${fmtDate(rec.due_date)}${est}`, chip: 'info' };
}

/** What each kind of history entry is called on the page. */
export const EVENT_LABEL: Record<string, string> = {
  assigned:           'Handed over',
  chased:             'Chased',
  follow_up_received: 'Broker chased us',
  info_requested:     'Carrier asked a question',
  response_sent:      'We answered',
  extension_granted:  'Extension granted',
  photos_sent:        'Evidence sent',
  carrier_signed_off: 'Carrier signed off',
  transferred:        'Transferred out',
  voided:             'Voided',
  note:               'Note',
};

export default function RecsView({
  recs, properties, carriers, policies, documents, letters, brokerages, contacts, foundation,
  events = [], submissions = [], settings = null,
}: {
  recs: any[]; properties: any[]; carriers: any[]; policies: any[]; documents: any[]; foundation: Foundation;
  letters: any[]; brokerages: any[]; contacts: any[];
  events?: any[]; submissions?: any[]; settings?: any;
}) {
  const params = useSearchParams();
  const canEdit = useCan('insurance.recommendations', 'edit');
  const canDelete = useCan('insurance.delete_recommendation', 'allow');
  const toast = useToast();
  const { run, busy } = useRun();

  // The property filter every module shares (location, portfolio, group, property; a part counts under its
  // property). A link that names a property (from a policy) picks it.
  const [place, setPlace, property] = usePropertyPick('ins.recs');
  useEffect(() => {
    const asked = params.get('property');
    if (asked) setPlace({ ...NO_PICK, properties: [asked] });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);
  // Remembered for the session, so opening a policy and coming back keeps the view.
  const [mode, setMode] = useSticky<'property' | 'letter'>('ins.recs.mode', 'property');
  const [assignee, setAssignee] = useSticky<string>('ins.recs.assignee', '');
  const [show, setShow] = useSticky<string>('ins.recs.show', 'open');
  const [q, setQ] = useSticky('ins.recs.q', '');
  const [editing, setEditing] = useState<any | null>(null);
  const [letterForm, setLetterForm] = useState<any | null>(null);
  const [signingOff, setSigningOff] = useState<any | null>(null);
  const [resolving, setResolving] = useState<any | null>(null);
  const [noticeFor, setNoticeFor] = useState<any | null>(null);
  const [confirmSpec, setConfirmSpec] = useState<ConfirmSpec | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [uploadFor, setUploadFor] = useState<string | null>(null);
  const [logging, setLogging] = useState<any | null>(null);
  const [sending, setSending] = useState<any | null>(null);
  const [releasing, setReleasing] = useState<any | null>(null);
  const [booking, setBooking] = useState<any | null>(null);
  const [signing, setSigning] = useState<any | null>(null);

  // Letters with something of their own outstanding, soonest first.
  const waitingLetters = (letters as any[])
    .filter((l: any) => letterChases(l).length > 0)
    .sort((a, b) => (nearestChase(a)!.due).localeCompare(nearestChase(b)!.due));
  const lateLetters = waitingLetters.filter((l) => daysUntil(nearestChase(l)!.due) < 0);
  const fileRef = useRef<HTMLInputElement>(null);

  /* An item's history is its own entries plus the letter-level ones, because a
     broker chasing the whole letter is chasing every item on it. */
  const eventsFor = (recId: string, letterId: string | null) => events.filter((e) =>
    e.recommendation_id === recId
    || (letterId && e.letter_id === letterId && !e.recommendation_id));
  const sendsFor = (recId: string) =>
    submissions.filter((sub) => (sub.recIds ?? []).includes(recId));

  const letterOf = (r: any) => letters.find((l: any) => l.id === r.letter_id) ?? null;

  const outstanding = recs.filter(isOutstanding);
  const overdue = outstanding.filter((r) => r.due_date && daysUntil(r.due_date) < 0);
  const soon = outstanding.filter((r) =>
    r.due_date && daysUntil(r.due_date) >= 0 && daysUntil(r.due_date) <= 14);
  const asap = outstanding.filter((r) => !r.due_date && letterOf(r)?.asap);
  const waiting = recs.map(waitingDays).filter((d): d is number => d != null);
  const waitingLate = recs.filter((r) => (waitingDays(r) ?? 0) >= WAIT_FLAG);

  // Every filter but the property filter, which counts its own choices from what these leave.
  const others = useMemo(() => recs.filter((r) => {
    if (show === 'open' && !isOutstanding(r)) return false;
    if (show === 'overdue'
        && !(isOutstanding(r) && r.due_date && daysUntil(r.due_date) < 0)) return false;
    if (show === 'waiting' && (waitingDays(r) ?? -1) < WAIT_FLAG) return false;
    if (show === 'closed' && !closedWithoutWork(r)) return false;
    if (assignee && (r.assigned_to ?? '') !== assignee) return false;
    if (q) {
      const hay = [r.rec_text, r.notes, r.assigned_to, r.properties?.name,
                   r.policies?.policy_number].filter(Boolean).join(' ').toLowerCase();
      if (!hay.includes(q.toLowerCase())) return false;
    }
    return true;
  }), [recs, show, assignee, q, letters]);
  const placeRows = useMemo(() => others.map((r) => r.property_id), [others]);
  const shown = useMemo(() => (property ? others.filter((r) => matchesPick(foundation, r.property_id, place)) : others),
    [others, property, place, foundation]);

  /* Grouped the way the sheet groups them — a property, then its list — or by
     the letter the broker is chasing, which is the other way the same items
     get talked about. */
  const groups = useMemo(() => {
    const m = new Map<string, any[]>();
    for (const r of shown) {
      const key = mode === 'property'
        ? (r.properties?.name ?? 'Unassigned')
        : (r.letter_id ?? 'none');
      if (!m.has(key)) m.set(key, []);
      m.get(key)!.push(r);
    }
    const out = [...m.entries()].map(([key, rows]) => {
      const letter = mode === 'letter' && key !== 'none'
        ? letters.find((l: any) => l.id === key) ?? null : null;
      return {
        key,
        letter,
        name: mode === 'property'
          ? key
          : letter
            ? `Letter of ${fmtDate(letter.received_date)}`
            : 'No letter recorded',
        sortOn: mode === 'property'
          ? key
          : letter ? `0${letter.received_date}` : 'zzzz',
        rows: rows.sort((a, b) => (a.rec_number ?? 999) - (b.rec_number ?? 999)),
      };
    });
    // Newest letter first; properties alphabetically, as the sheet has them.
    return mode === 'property'
      ? out.sort((a, b) => a.sortOn.localeCompare(b.sortOn))
      : out.sort((a, b) => b.sortOn.localeCompare(a.sortOn));
  }, [shown, mode, letters]);

  /** What a row needs to draw itself: its letter, when it is due, how long it has waited. */
  const factsOf = (r: any) => {
    const letter = letterOf(r);
    return { letter, d: due(r, letter), wait: waitingDays(r), closed: closedWithoutWork(r) };
  };
  const groupOf = (r: any) => mode === 'property' ? (r.properties?.name ?? 'Unassigned') : (r.letter_id ?? 'none');
  const groupFor = (key: string) => groups.find((x) => x.key === key)!;
  const groupRows = groups.flatMap((x) => x.rows);
  const recCols: Column<any>[] = [
    { key: 'rec_number', label: '#', className: 'n-mono n-nowrap', render: (r: any) => (<>
                            {r.rec_number ?? '—'}
</>) },
    { key: 'rec_text', label: 'What the carrier asked for', className: 'n-small', render: (r: any) => { const { letter } = factsOf(r); const isOpen = expanded === r.id; return (<>
                            {/* The whole requirement: nothing is cut with an ellipsis (DESIGN.md). */}
                            {r.rec_text}
                            <div className="n-sub">
                              {letter && (
                                <>letter {fmtDate(letter.received_date)}
                                  {letter.threatens_cancellation && (
                                    <Badge tone="stop">cancellation threatened</Badge>
                                  )}
                                  {letter.blocks_renewal && !letter.renewal_released_at && (
                                    <Badge tone="stop">renewal on hold</Badge>
                                  )}
                                  {'\u00a0· '}</>
                              )}
                              {r.documents?.length > 0 && `${r.documents.length} file${r.documents.length === 1 ? '' : 's'}\u00a0· `}
                              {r.original_due_date && `was ${fmtDate(r.original_due_date)}\u00a0· `}
                              {r.notes ? 'has notes' : ''}
                            </div>
</>); } },
    { key: 'due', label: 'Due', sortValue: (r: any) => r.due_date ?? null, render: (r: any) => { const { d, closed } = factsOf(r); return (<>
                            {closed ? (
                              <Badge>{r.resolution_kind === 'transferred' ? 'transferred' : 'void'}</Badge>
                            ) : d ? <Badge tone={toneOf(d.chip)}>{d.phrase}</Badge>
                               : <span className="n-sub">
                                   no date</span>}
</>); } },
    { key: 'assigned_to', label: 'With', className: 'n-small', render: (r: any) => (<>
                            {r.assigned_to ?? <span className="n-sub">—</span>}
                            {r.last_chased_on && (
                              <div className="n-sub">
                                chased {fmtDate(r.last_chased_on)}
                              </div>
                            )}
</>) },
    { key: 'status', label: 'Status', render: (r: any) => { const { wait, closed } = factsOf(r); return (<>
                            {canEdit && !closed ? (
                              <select className="n-select sm auto" value={r.status} disabled={busy} aria-label={r.rec_number ? `Status of item ${r.rec_number}` : "Status"}
                                onChange={(e) =>
                                  run(() => updateRec(r.id, { status: e.target.value }))}>
                                {/* Sized to its words, with a shorter name for the longest one: at 1440 the
                                    column cut "Carrier asked a question" to "Carrier ask". */}
                                {Object.entries(STATUS).map(([k, label]) => (
                                  <option key={k} value={k}>{STATUS_SHORT[k] ?? label}</option>
                                ))}
                              </select>
                            ) : (
                              <Badge tone={toneOf(STATUS_CHIP[r.status])}>{STATUS[r.status]}</Badge>
                            )}
                            {wait != null && (
                              <div className="n-sub">
                                waiting {wait} working day{wait === 1 ? '' : 's'}
                              </div>
                            )}
</>); } },
    { key: 'photos_sent', label: 'Photos sent', render: (r: any) => { const { closed } = factsOf(r); return (<>
                            {/* A real label and a 44px target, so it can be ticked on a phone. */}
                            <label className="n-check n-tap">
                              <input type="checkbox" checked={r.photos_sent}
                                disabled={!canEdit || busy || closed}
                                onChange={(e) =>
                                  run(() => updateRec(r.id, { photos_sent: e.target.checked }))} />
                              <span className="n-sr">Photographs sent to the carrier{r.rec_number ? `, item ${r.rec_number}` : ''}</span>
                            </label>
</>); } },
    { key: 'carrier_approved', label: 'Approved', render: (r: any) => { const { closed } = factsOf(r); return (<>
                            <label className="n-check n-tap">
                              <input type="checkbox" checked={r.carrier_approved}
                                disabled={!canEdit || busy || closed}
                                onChange={(e) =>
                                  run(() => updateRec(r.id, { carrier_approved: e.target.checked }))} />
                              <span className="n-sr">The carrier has signed it off{r.rec_number ? `, item ${r.rec_number}` : ''}</span>
                            </label>
</>); } },
  ];
  const recOpen = (r: any) => {
    if (expanded !== r.id) return null;
    const { letter, closed } = factsOf(r);
    return (
                              <div className="n-stack tight">
                                {r.notes && (
                                  <div className="n-small">
                                    <span className="n-label">Notes</span>
                                    <div>{r.notes}</div>
                                  </div>
                                )}
                                {r.resolution_kind && (
                                  <div className="n-small">
                                    <span className="n-label">
                                      {RESOLUTION[r.resolution_kind]}
                                      {r.resolved_on ? `\u00a0· ${fmtDate(r.resolved_on)}` : ''}
                                    </span>
                                    <div>{r.resolution_note}</div>
                                  </div>
                                )}
                                {r.original_due_date && (
                                  <div className="n-sub">
                                    Originally due {fmtDate(r.original_due_date)},{' '}
                                    {r.due_date
                                      ? <>extended to {fmtDate(r.due_date)}</>
                                      : <>extended with no new date given</>}
                                    {r.extension_granted_by && ` by ${r.extension_granted_by}`}
                                    {r.extension_note && ` — ${r.extension_note}`}
                                  </div>
                                )}
                                <div className="n-sub">
                                  {r.policies?.policy_number && (
                                    <>From{' '}
                                      <Link href={`/policies/${r.policies.id}`}>
                                        {r.policies.policy_number}
                                      </Link>
                                      {r.policies.policy_types?.code
                                        ? ` (${r.policies.policy_types.code})` : ''}
                                      {'\u00a0· '}</>
                                  )}
                                  {(r.carriers?.name ?? r.policies?.carriers?.name) ?? 'carrier not set'}
                                  {r.received_date && `\u00a0· received ${fmtDate(r.received_date)}`}
                                  {r.photos_sent_on && `\u00a0· photographs sent ${fmtDate(r.photos_sent_on)}`}
                                  {r.completed_at && `\u00a0· done ${fmtDate(r.completed_at)}`}
                                </div>

                                {letter && (
                                  <div className="n-sub">
                                    Letter of {fmtDate(letter.received_date)}
                                    {letter.brokerages?.name && ` from ${letter.brokerages.name}`}
                                    {letter.broker_contacts?.name && ` (${letter.broker_contacts.name})`}
                                    {letter.carrier_signed_off_at
                                      ? `\u00a0· signed off ${fmtDate(letter.carrier_signed_off_at)}`
                                      : letter.due_date ? `\u00a0· letter due ${fmtDate(letter.due_date)}`
                                      : letter.asap ? '\u00a0· marked ASAP' : ''}
                                    {canEdit && (
                                      <>
                                        {'\u00a0· '}
                                        <TextButton 
                                          onClick={() => setLetterForm(letter)}>edit the letter</TextButton>
                                      </>
                                    )}
                                  </div>
                                )}

                                {r.documents?.length > 0 && (
                                  <div className="n-row">
                                    {r.documents.map((d: any) => (
                                      <span key={d.id} className="n-row">
                                        <TextButton
                                          onClick={() => openFile(d.storage_path)}>
                                          {d.file_name}
                                        </TextButton>
                                        {canEdit && (
                                          <TextButton 
                                            aria-label={`Remove ${d.file_name}`}
                                            onClick={() => run(() => removeRecDocument(d.id))}>
                                            Remove
                                          </TextButton>
                                        )}
                                      </span>
                                    ))}
                                  </div>
                                )}

                                {(() => {
                                  const hist = eventsFor(r.id, r.letter_id);
                                  const sends = sendsFor(r.id);
                                  if (!hist.length && !sends.length) return null;
                                  return (
                                    <div>
                                      <span className="n-label">What has happened</span>
                                      <ol className="n-timeline">
                                        {hist.map((e: any) => (
                                          <li key={e.id}>
                                            <span className="n-timeline-when">{fmtDate(e.occurred_on, { year: false })}</span>
                                            <span>
                                              <strong className="n-small">
                                                {EVENT_LABEL[e.kind] ?? e.kind}
                                                {e.with_whom ? `\u00a0· ${e.with_whom}` : ''}
                                              </strong>
                                              <span className="n-timeline-who n-block">
                                                {e.channel ? `${e.channel}` : ''}
                                                {!e.recommendation_id && '\u00a0· on the letter'}
                                                {e.profiles?.full_name && `\u00a0· ${e.profiles.full_name}`}
                                              </span>
                                              <span className="n-block">{e.summary}</span>
                                              {canDelete && (
                                                <TextButton disabled={busy}
                                                  onClick={() => run(() => deleteRecEvent(e.id))}>Remove</TextButton>
                                              )}
                                            </span>
                                          </li>
                                        ))}
                                      </ol>
                                      {sends.length > 0 && (
                                        <div className="n-sub">
                                          Sent to the broker:{' '}
                                          {sends.map((sub: any, i: number) => (
                                            <span key={sub.id}>
                                              {i > 0 && '\u00a0· '}
                                              {fmtDate(sub.sent_on)}
                                              {sub.sent_to ? ` to ${sub.sent_to}` : ''}
                                              {` (${(sub.recIds ?? []).length} item${(sub.recIds ?? []).length === 1 ? '' : 's'})`}
                                            </span>
                                          ))}
                                        </div>
                                      )}
                                    </div>
                                  );
                                })()}

                                {canEdit && (
                                  <div className="n-row">
                                    <Button size="sm"
                                      onClick={() => setEditing(r)}>Edit</Button>
                                    <Button size="sm"
                                      onClick={() => setLogging({ rec: r })}>
                                      Log what happened
                                    </Button>
                                    <Button size="sm"
                                      onClick={() => setSending({ letter,
                                        property: r.properties?.name, preselect: r.id })}>
                                      Record a send
                                    </Button>
                                    <Button size="sm"
                                      onClick={() => { setUploadFor(r.id); fileRef.current?.click(); }}>
                                      Add a photograph
                                    </Button>
                                    {!closed && (
                                      <>
                                        <Button size="sm" disabled={busy}
                                          title="Records today as the day you chased it"
                                          onClick={() => run(() => chaseRec(r.id))}>
                                          Chased today
                                        </Button>
                                        <Button size="sm"
                                          onClick={() => setResolving(r)}>Close it out</Button>
                                        <Button size="sm"
                                          title="The carrier is threatening the policy over this"
                                          onClick={() => setNoticeFor(r)}>
                                          Raise a notice
                                        </Button>
                                      </>
                                    )}
                                    {r.resolution_kind && (
                                      <Button size="sm" disabled={busy}
                                        onClick={() => run(() => reopenRec(r.id))}>Reopen</Button>
                                    )}
                                    {canDelete && (
                                      <Button size="sm" variant="quiet-danger"
                                        onClick={() => setConfirmSpec({
                                          title: 'Remove this recommendation',
                                          danger: true,
                                          body: (<p>
                                            Only for something entered twice or by mistake.
                                            A letter that was never ours should be closed as
                                            void, and work never done should be left
                                            outstanding — neither should be deleted.
                                          </p>),
                                          confirmLabel: 'Remove it',
                                          onConfirm: async () => {
                                            await run(() => deleteRec(r.id));
                                            setConfirmSpec(null);
                                          },
                                        })}>Remove</Button>
                                    )}
                                  </div>
                                )}
                              </div>
    );
  };

  const assignees = [...new Set(recs.map((r: any) => r.assigned_to).filter(Boolean))]
    .sort() as string[];

  async function upload(file: File, recId: string) {
    const big = docTooBig(file);
    if (big) { toast(big, false); return; }
    const safe = file.name.replace(/[^\w.\-]+/g, '_');
    const path = `recs/${recId}/${Date.now()}_${safe}`;
    const { error } = await supabaseBrowser().storage
      .from('policy-documents').upload(path, file, { upsert: false });
    if (error) { toast(error.message, false); return; }
    const fd = new FormData();
    fd.append('file_name', file.name);
    fd.append('storage_path', path);
    fd.append('mime_type', file.type || 'application/octet-stream');
    fd.append('byte_size', String(file.size));
    await run(() => recordRecDocument(recId, fd));
    if (fileRef.current) fileRef.current.value = '';
  }

  async function openFile(path: string) {
    const url = await signedDocumentUrl(path);
    if (url) window.open(url, '_blank');
    else toast('Could not open that file.', false);
  }

  const letterCols: Column<any>[] = [
    { key: 'received_date', label: 'Letter', render: (l) => (
      <><span className="n-strong">{fmtDate(l.received_date)}</span>
        <div className="n-sub">{l.brokerages?.name ?? 'no broker recorded'}{l.broker_contacts?.name ? `\u00a0· ${l.broker_contacts.name}` : ''}{l.reference ? `\u00a0· ${l.reference}` : ''}</div></>
    ) },
    { key: 'properties', label: 'Properties', sortValue: (l) => [...new Set(recs.filter((r: any) => r.letter_id === l.id).map((r: any) => r.properties?.name).filter(Boolean))].join(', ') || null,
      render: (l) => [...new Set(recs.filter((r: any) => r.letter_id === l.id).map((r: any) => r.properties?.name).filter(Boolean))].join(', ') || '—' },
    { key: 'waiting', label: 'Waiting on', sortValue: (l) => nearestChase(l)?.label ?? null, render: (l) => {
      const chase = nearestChase(l)!;
      return <><Badge tone={toneOf(chase.chip)}>{chase.label}</Badge>
        {letterChases(l).length > 1 && <div className="n-sub">and {letterChases(l).length - 1} more on this letter</div>}</>;
    } },
    { key: 'items', label: 'Items', sortValue: (l) => recs.filter((r: any) => r.letter_id === l.id).filter(isOutstanding).length, render: (l) => {
      const mine = recs.filter((r: any) => r.letter_id === l.id);
      return `${mine.filter(isOutstanding).length} outstanding of ${mine.length}`;
    } },
    { key: 'act', label: '', noSort: true, render: (l) => canEdit ? (
      <span className="n-row">
        {nearestChase(l)!.kind === 'reinspection'
          ? <Button size="sm" onClick={() => setBooking(l)}>Booked it</Button>
          : <Button size="sm" onClick={() => setSigning(l)}>Signed and returned</Button>}
        <Button size="sm" onClick={() => setLetterForm(l)}>Open</Button>
      </span>
    ) : null },
  ];

  return (
    <>
      <input ref={fileRef} type="file" accept="image/*,.pdf" className="n-sr" tabIndex={-1} aria-hidden="true"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f && uploadFor) upload(f, uploadFor);
        }} />

      {/* The page's one main action is in its head (so the module menu's New policy steps aside). */}
      <PageHead title="Recommendations"
        lede="What the carriers’ inspections asked for, who is doing it, and whether the photographs went back. A threat to cancel is raised as a notice on the policy."
        actions={canEdit ? <>
          <Button onClick={() => setLetterForm({})}>Record a letter</Button>
          <Button variant="primary" onClick={() => setEditing({})}>Add a recommendation</Button>
        </> : undefined} />

      <Figures label="Recommendations in figures" items={[
        { label: 'Outstanding', value: String(outstanding.length), sub: `of ${recs.length} recorded${asap.length > 0 ? `\u00a0· ${asap.length} ASAP, undated` : ''}`,
          onClick: () => setShow('open'), pressed: show === 'open' },
        { label: 'Overdue', value: String(overdue.length), tone: overdue.length ? 'stop' : undefined, sub: 'past the date the carrier gave',
          onClick: () => setShow('overdue'), pressed: show === 'overdue' },
        { label: 'Due within a fortnight', value: String(soon.length), tone: soon.length ? 'warn' : undefined, sub: 'start these now' },
        { label: 'Waiting on the carrier', value: String(waiting.length), tone: waitingLate.length ? 'warn' : undefined,
          sub: waitingLate.length ? `${waitingLate.length} waiting over ${WAIT_FLAG} working days` : 'photographs sent, not signed off',
          onClick: () => setShow('waiting'), pressed: show === 'waiting' },
      ]} />

      {overdue.length > 0 && (
        <Alert tone="stop" title={`${overdue.length} recommendation${overdue.length === 1 ? ' is' : 's are'} past the date the carrier asked for.`}
          action={{ label: 'Show just those', onClick: () => setShow('overdue') }}>
          An inspection item left undone is how a policy gets cancelled mid-term.
        </Alert>
      )}
      {waitingLetters.length > 0 && (
        <Alert tone={lateLetters.length ? 'stop' : 'warn'}
          title={`${waitingLetters.length} letter${waitingLetters.length === 1 ? ' is' : 's are'} waiting on something of their own${lateLetters.length > 0 ? `, ${lateLetters.length} past the date` : ''}.`}
          action={{ label: 'Show those letters', onClick: () => setShow('letters') }}>
          A reinspection to book, or a signed copy to send back.
        </Alert>
      )}
      {waitingLate.length > 0 && (
        <Alert tone="warn" title={`${waitingLate.length} item${waitingLate.length === 1 ? '' : 's'} sent to the carrier over ${WAIT_FLAG} working days ago with no answer.`}
          action={{ label: 'Show the waiting list', onClick: () => setShow('waiting') }}>
          Photographs go in and nothing comes back until someone asks.
        </Alert>
      )}

      <Card clip>
        {/* Only the default person here: beside two buttons that would not shrink, a phone
            squeezed this line to a letter or two a line. The buttons are the page head's. */}
        <Toolbar end={canEdit ? (
          // The default person is set on Insurance › Setup with every other setting (owner, Nov 26 2026).
          <Link className="n-link" href="/manage#recommendations"
            title="Who new recommendations are assigned to unless someone else is picked: set on Insurance › Setup">
            {settings?.default_assignee ? `New items go to ${settings.default_assignee}` : 'No default person'}
          </Link>
        ) : undefined}>
          <div className="n-search"><Icon name="search" />
            <input className="n-input sm" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Wording, or who has it" aria-label="Find a recommendation" />
          </div>
          <select className="n-select sm" value={show} onChange={(e) => setShow(e.target.value)} aria-label="Which recommendations">
            <option value="open">Outstanding</option>
            <option value="overdue">Overdue only</option>
            <option value="waiting">Waiting on the carrier</option>
            <option value="letters">Letters awaiting something</option>
            <option value="closed">Closed without work</option>
            <option value="all">Everything</option>
          </select>
          <PropertyFilter size="sm" foundation={foundation} rows={placeRows} value={place} onChange={setPlace} />
          {assignees.length > 0 && (
            <select className="n-select sm" value={assignee} onChange={(e) => setAssignee(e.target.value)} aria-label="Who has it">
              <option value="">Anyone</option>
              {assignees.map((a) => <option key={a} value={a}>{a}</option>)}
            </select>
          )}
          {show !== 'letters' && <Seg label="Group by" value={mode} onChange={setMode} items={[{ key: 'property', label: 'By property' }, { key: 'letter', label: 'By letter' }]} />}
        </Toolbar>

        <div>
          {show === 'letters' ? (
            <DataTable columns={letterCols} rows={waitingLetters} rowKey={(l) => l.id} stickyKey="ins.recs.letters" caption="Letters waiting on something"
              empty={<Empty ok title="No letter is waiting">No letter is waiting on a reinspection or a signature.</Empty>} />
          ) : groups.length === 0 ? (
            <Empty title={recs.length === 0 ? 'Nothing recorded yet' : 'Nothing matches that'}>
              {recs.length === 0 ? 'Record the letter that arrived, then add its items: they appear here grouped by property.' : 'Clear the filters to see more.'}
            </Empty>
          ) : (
            <DataTable columns={recCols} rows={groupRows} rowKey={(r) => r.id} pageSize={100}
              caption={`Recommendations, grouped ${mode === 'letter' ? 'by letter' : 'by property'}`}
              stickyKey={`ins.recs.${mode}`} groupBy={groupOf}
              groupBand={(key) => { const g = groupFor(key); return (
                        <span className="n-row">
                        <span className="n-strong">{g.name}</span>
                        <span className="n-sub">
                          {g.rows.filter(isOutstanding).length} outstanding{' of '}{g.rows.length}
                          {g.letter && (<>
                            {g.letter.brokerages?.name ? `\u00a0· ${g.letter.brokerages.name}` : ''}
                            {g.letter.broker_contacts?.name ? ` (${g.letter.broker_contacts.name})` : ''}
                            {g.letter.asap ? '\u00a0· ASAP' : g.letter.due_date ? `\u00a0· due ${fmtDate(g.letter.due_date)}` : ''}
                            {'\u00a0· '}{[...new Set(g.rows.map((r: any) => r.properties?.name).filter(Boolean))].join(', ')}
                          </>)}
                        </span>
                        {g.letter?.threatens_cancellation && <Badge tone="stop">cancellation threatened</Badge>}
                        {g.letter?.blocks_renewal && !g.letter?.renewal_released_at && <Badge tone="stop">renewal on hold</Badge>}
                        {g.letter && nearestChase(g.letter) && <Badge tone={toneOf(nearestChase(g.letter)!.chip)}>{nearestChase(g.letter)!.label}</Badge>}
                        {g.letter?.reinspection_on && <Badge tone="info">reinspection {fmtDate(g.letter.reinspection_on)}</Badge>}
                        {g.letter?.carrier_signed_off_at && <Badge tone="ok">signed off {fmtDate(g.letter.carrier_signed_off_at)}</Badge>}
                        {g.letter && canEdit && (
                          <span className="n-row">
                            <TextButton onClick={() => setLetterForm(g.letter)}>Edit</TextButton>
                            <TextButton onClick={() => setLogging({ letter: g.letter })}>Log a chase</TextButton>
                            <TextButton onClick={() => setSending({ letter: g.letter })}>Record a send</TextButton>
                            {!g.letter.carrier_signed_off_at && <TextButton onClick={() => setSigningOff(g.letter)}>Sign off</TextButton>}
                            {g.letter.blocks_renewal && !g.letter.renewal_released_at && (
                              <TextButton onClick={() => setReleasing(g.letter)}>Renewal released</TextButton>
                            )}
                          </span>
                        )}
                        </span>
              ); }}
              rowClass={(r) => (closedWithoutWork(r) ? 'dim' : undefined)}
              onRowClick={(r) => setExpanded(expanded === r.id ? null : r.id)}
              expanded={recOpen} />
          )}
        </div>
      </Card>

      {editing && (
        <RecForm rec={editing} properties={properties} carriers={carriers}
          policies={policies} documents={documents} letters={letters}
          defaultAssignee={settings?.default_assignee ?? ''}
          onClose={() => setEditing(null)} />
      )}

      {letterForm && (
        <LetterForm letter={letterForm} policies={policies} carriers={carriers}
          brokerages={brokerages} contacts={contacts} documents={documents}
          recs={recs} onSignOff={(l) => { setLetterForm(null); setSigningOff(l); }}
          onClose={() => setLetterForm(null)} />
      )}

      {signingOff && (
        <SignOffForm letter={signingOff}
          items={recs.filter((r) => r.letter_id === signingOff.id && !closedWithoutWork(r))}
          onClose={() => setSigningOff(null)} />
      )}

      {resolving && (
        <Drawer title="Close this item out" onClose={() => setResolving(null)}>
          <p className="n-sub">
            {resolving.rec_text}
          </p>
          <form className="n-stack" onSubmit={async (e) => {
            e.preventDefault();
            const r = await run(() =>
              resolveRec(resolving.id, new FormData(e.currentTarget)));
            if (r.ok) setResolving(null);
          }}>
            <div className="n-field">
              <label htmlFor="recs-resolution-kind">How did it end</label>
              <select id="recs-resolution-kind" className="n-select" name="resolution_kind" defaultValue="work_done">
                {Object.entries(RESOLUTION).map(([k, label]) => (
                  <option key={k} value={k}>{label}</option>
                ))}
              </select>
              <div className="n-hint">
                Transferred and not-ours close it without claiming the work was done, and
                take it out of the outstanding and overdue counts.
              </div>
            </div>
            <div className="n-field">
              <label htmlFor="recs-resolution-note">What happened</label>
              <textarea id="recs-resolution-note" name="resolution_note" rows={3} autoFocus
                placeholder="No leak — a window had been left open. Explained to the carrier on 14 Oct." />
            </div>
            <div className="n-field">
              <label htmlFor="recs2-resolved-on">On</label>
              <input id="recs2-resolved-on" type="date" name="resolved_on"
                defaultValue={todayNY()} />
            </div>
            <div className="n-row end">
              <Button
                onClick={() => setResolving(null)}>Cancel</Button>
              <Button variant="primary" type="submit" disabled={busy}>Close it out</Button>
            </div>
          </form>
        </Drawer>
      )}

      {noticeFor && (
        <Drawer title="Raise a notice on the policy" onClose={() => setNoticeFor(null)}>
          <p className="n-sub">
            For a carrier threatening to cancel or non-renew over this recommendation. The
            notice goes on the policy, shows on the Overview until it is answered, and
            stays linked to this item — the work itself stays here.
          </p>
          <form className="n-stack" onSubmit={async (e) => {
            e.preventDefault();
            const r = await run(() =>
              raiseNoticeFromRec(noticeFor.id, new FormData(e.currentTarget)));
            if (r.ok) setNoticeFor(null);
          }}>
            <div className="n-field">
              <label htmlFor="recs-policy-id">Which policy</label>
              <select id="recs-policy-id" className="n-select" name="policy_id" defaultValue={noticeFor.policy_id ?? ''}>
                <option value="">Choose the policy</option>
                {policies
                  .filter((p: any) => (p.policy_allocations ?? [])
                    .some((a: any) => a.property_id === noticeFor.property_id)
                    || p.id === noticeFor.policy_id)
                  .map((p: any) => (
                    <option key={p.id} value={p.id}>
                      {p.policy_number} — {p.policy_types?.code}
                      {p.carriers?.name ? `\u00a0· ${p.carriers.name}` : ''}
                    </option>
                  ))}
              </select>
            </div>
            <div className="n-grid c2">
              <div className="n-field">
                <label htmlFor="recs-kind">What arrived</label>
                <select id="recs-kind" className="n-select" name="kind" defaultValue="cancellation">
                  <option value="cancellation">Cancellation</option>
                  <option value="non_renewal">Non-renewal</option>
                  <option value="reservation_of_rights">Reservation of rights</option>
                </select>
              </div>
              <div className="n-field">
                <label htmlFor="recs-deadline-date">Answer by</label>
                <input id="recs-deadline-date" type="date" name="deadline_date" />
              </div>
            </div>
            <div className="n-field">
              <label htmlFor="recs-summary">What it says</label>
              <textarea id="recs-summary" name="summary" rows={3}
                defaultValue={`Recommendation ${noticeFor.rec_number ?? ''} outstanding: ${noticeFor.rec_text}`} />
            </div>
            <div className="n-row end">
              <Button
                onClick={() => setNoticeFor(null)}>Close</Button>
              <Button variant="primary" type="submit" disabled={busy}>Raise the notice</Button>
            </div>
          </form>
        </Drawer>
      )}

      {logging && (
        <Drawer title="Log what happened" onClose={() => setLogging(null)}>
          <p className="n-sub">
            {logging.rec
              ? logging.rec.rec_text
              : 'Against the letter as a whole — a broker chasing the same list again.'}
          </p>
          <form className="n-stack" onSubmit={async (e) => {
            e.preventDefault();
            const r = await run(() => saveRecEvent({
              recId: logging.rec?.id ?? null,
              letterId: logging.letter?.id ?? logging.rec?.letter_id ?? null,
            }, new FormData(e.currentTarget)));
            if (r.ok) setLogging(null);
          }}>
            <div className="n-grid c3">
              <div className="n-field">
                <label htmlFor="recs-occurred-on">When</label>
                <input id="recs-occurred-on" type="date" name="occurred_on"
                  defaultValue={todayNY()} />
              </div>
              <div className="n-field">
                <label htmlFor="recs-kind-2">What happened</label>
                <select id="recs-kind-2" className="n-select" name="kind" defaultValue="chased">
                  {Object.entries(EVENT_LABEL).map(([k, label]) => (
                    <option key={k} value={k}>{label}</option>
                  ))}
                </select>
              </div>
              <div className="n-field">
                <label htmlFor="recs-channel">How</label>
                <select id="recs-channel" className="n-select" name="channel" defaultValue="call">
                  <option value="call">Call</option>
                  <option value="email">Email</option>
                  <option value="letter">Letter</option>
                  <option value="site visit">Site visit</option>
                  <option value="text">Text</option>
                </select>
              </div>
            </div>
            <div className="n-field">
              <label htmlFor="recs-with-whom">With whom</label>
              <input id="recs-with-whom" name="with_whom" placeholder="Tristan Lowe, Eileen Pratt" />
            </div>
            <div className="n-field">
              <label htmlFor="recs-summary-2">What was said</label>
              <textarea id="recs-summary-2" name="summary" rows={3} autoFocus
                placeholder="Carrier asked whether the emergency lighting was replaced and works." />
            </div>
            <label className="n-check">
              <input type="checkbox" name="set_status" defaultChecked />
              <span>
                If this is a carrier question, put the item back to
                &ldquo;carrier asked a question&rdquo;
              </span>
            </label>
            <div className="n-row end">
              <Button
                onClick={() => setLogging(null)}>Close</Button>
              <Button variant="primary" type="submit" disabled={busy}>Add it</Button>
            </div>
          </form>
        </Drawer>
      )}

      {sending && (
        <SendForm letter={sending.letter}
          items={recs.filter((r: any) =>
            !closedWithoutWork(r)
            && (sending.letter ? r.letter_id === sending.letter.id
                               : r.properties?.name === sending.property))}
          preselect={sending.preselect}
          onClose={() => setSending(null)} />
      )}

      {releasing && (
        <Drawer title="The carrier has released the renewal" onClose={() => setReleasing(null)}>
          <p className="n-sub">
            Only once the carrier has actually said so. Finishing the work is not the same
            as the carrier agreeing to quote, and the gap between the two is where a
            renewal gets lost.
          </p>
          <form className="n-stack" onSubmit={async (e) => {
            e.preventDefault();
            const r = await run(() =>
              releaseRenewalBlock(releasing.id, new FormData(e.currentTarget)));
            if (r.ok) setReleasing(null);
          }}>
            <div className="n-grid c2">
              <div className="n-field">
                <label htmlFor="recs-renewal-released-at">On</label>
                <input id="recs-renewal-released-at" type="date" name="renewal_released_at"
                  defaultValue={todayNY()} />
              </div>
              <div className="n-field">
                <label htmlFor="recs-renewal-released-note">What they said</label>
                <input id="recs-renewal-released-note" name="renewal_released_note"
                  placeholder="Underwriting confirmed they will quote." />
              </div>
            </div>
            <div className="n-row end">
              <Button
                onClick={() => setReleasing(null)}>Cancel</Button>
              <Button variant="primary" type="submit" disabled={busy}>Record it</Button>
            </div>
          </form>
        </Drawer>
      )}

      {booking && (
        <Drawer title="The reinspection is booked" onClose={() => setBooking(null)}>
          <form className="n-stack" onSubmit={async (e) => {
            e.preventDefault();
            const r = await run(() =>
              bookReinspection(booking.id, new FormData(e.currentTarget)));
            if (r.ok) setBooking(null);
          }}>
            <div className="n-grid c2">
              <div className="n-field">
                <label htmlFor="recs-reinspection-on">Reinspection on</label>
                <input id="recs-reinspection-on" type="date" name="reinspection_on" autoFocus
                  defaultValue={booking.reinspection_on ?? ''} />
              </div>
              <div className="n-field">
                <label htmlFor="recs-with-whom-2">Arranged with</label>
                <input id="recs-with-whom-2" name="with_whom" placeholder="loss control, the site manager" />
              </div>
            </div>
            <div className="n-field">
              <label htmlFor="recs-reinspection-note">Anything to remember</label>
              <input id="recs-reinspection-note" name="reinspection_note"
                defaultValue={booking.reinspection_note ?? ''}
                placeholder="They want access to the boiler room and the roof." />
            </div>
            <div className="n-row end">
              <Button
                onClick={() => setBooking(null)}>Cancel</Button>
              <Button variant="primary" type="submit" disabled={busy}>Record it</Button>
            </div>
          </form>
        </Drawer>
      )}

      {signing && (
        <Drawer title="The signed letter came back" onClose={() => setSigning(null)}>
          <form className="n-stack" onSubmit={async (e) => {
            e.preventDefault();
            const r = await run(() =>
              recordSignedLetter(signing.id, new FormData(e.currentTarget)));
            if (r.ok) setSigning(null);
          }}>
            <div className="n-grid c2">
              <div className="n-field">
                <label htmlFor="recs-signed-returned-on">Returned on</label>
                <input id="recs-signed-returned-on" type="date" name="signed_returned_on" autoFocus
                  defaultValue={todayNY()} />
              </div>
              <div className="n-field">
                <label htmlFor="recs-signed-document-id">The signed copy</label>
                <select id="recs-signed-document-id" className="n-select" name="signed_document_id"
                  defaultValue={signing.signed_document_id ?? ''}>
                  <option value="">Attach it later</option>
                  {documents.slice(0, 80).map((d: any) => (
                    <option key={d.id} value={d.id}>{d.file_name}</option>
                  ))}
                </select>
                <div className="n-hint">
                  Uploaded on the policy&rsquo;s Documents tab first.
                </div>
              </div>
            </div>
            <div className="n-row end">
              <Button
                onClick={() => setSigning(null)}>Cancel</Button>
              <Button variant="primary" type="submit" disabled={busy}>Record it</Button>
            </div>
          </form>
        </Drawer>
      )}

      {confirmSpec && (
        <SysConfirm title={confirmSpec.title} confirmLabel={confirmSpec.confirmLabel} danger={confirmSpec.danger}
          typeToConfirm={confirmSpec.typeToConfirm} busy={busy} onConfirm={() => confirmSpec.onConfirm()}
          onClose={() => setConfirmSpec(null)}>{confirmSpec.body}</SysConfirm>
      )}
    </>
  );
}

/* --------------------------------------------------------------- the send */

/**
 * Evidence goes to the broker in batches covering several items, weeks apart.
 * Recording the batch is what lets "which send had the shower photographs?" be
 * answered later, and it dates the wait on the carrier.
 */
function SendForm({ letter, items, preselect, onClose }: {
  letter: any | null; items: any[]; preselect?: string; onClose: () => void;
}) {
  const { run, busy } = useRun();
  const [picked, setPicked] = useState<string[]>(preselect ? [preselect] : []);
  const toggle = (id: string) => setPicked((p) =>
    p.includes(id) ? p.filter((x) => x !== id) : [...p, id]);

  return (
    <Drawer title="Record what went to the broker" onClose={onClose}>
      <form className="n-stack" onSubmit={async (e) => {
        e.preventDefault();
        const r = await run(() => saveRecSubmission(new FormData(e.currentTarget)));
        if (r.ok) onClose();
      }}>
        <input type="hidden" name="letter_id" value={letter?.id ?? ''} />
        {picked.map((id) => (
          <input key={id} type="hidden" name="rec_ids" value={id} />
        ))}

        <div className="n-grid c3">
          <div className="n-field">
            <label htmlFor="recs-sent-on">Sent</label>
            <input id="recs-sent-on" type="date" name="sent_on"
              defaultValue={todayNY()} />
          </div>
          <div className="n-field">
            <label htmlFor="recs-sent-to">To</label>
            <input id="recs-sent-to" name="sent_to" placeholder="Eileen Pratt"
              defaultValue={letter?.broker_contacts?.name ?? ''} />
          </div>
          <div className="n-field">
            <label htmlFor="recs-channel-2">How</label>
            <select id="recs-channel-2" className="n-select" name="channel" defaultValue="email">
              <option value="email">Email</option>
              <option value="portal">Carrier portal</option>
              <option value="post">Post</option>
            </select>
          </div>
        </div>

        <div className="n-field">
          <label>Which items it covered</label>
          <div className="n-picklist n-scroll">
            {items.length === 0 ? (
              <div className="n-sub">
                Nothing outstanding to send.
              </div>
            ) : items.map((r: any) => (
              <label key={r.id} className="n-check">
                <input type="checkbox" checked={picked.includes(r.id)}
                  onChange={() => toggle(r.id)} />
                <span className="n-small">
                  {r.rec_number ? `${r.rec_number}. ` : ''}
                  {r.rec_text}
                  <small className="n-sub n-block">
                    {r.properties?.name}
                  </small>
                </span>
              </label>
            ))}
          </div>
          <div className="n-hint">
            Those items are marked as sent and dated, so the wait on the carrier is aged
            from the day it actually went.
          </div>
        </div>

        <div className="n-field">
          <label htmlFor="recs-note">What was in it</label>
          <textarea id="recs-note" name="note" rows={2}
            placeholder="Photographs of the handrail and the emergency lighting, plus the electrician's invoice." />
        </div>

        <div className="n-row end">
          <Button onClick={onClose}>Close</Button>
          <Button variant="primary" type="submit" disabled={busy || picked.length === 0}>
            Record the send
          </Button>
        </div>
      </form>
    </Drawer>
  );
}

/* --------------------------------------------------------------- the item */

function RecForm({ rec, properties, carriers, policies, documents, letters,
                   defaultAssignee = '', onClose }: {
  rec: any; properties: any[]; carriers: any[]; policies: any[]; documents: any[];
  letters: any[]; defaultAssignee?: string; onClose: () => void;
}) {
  const { run, busy } = useRun();
  const [policyId, setPolicyId] = useState<string>(rec.policy_id ?? '');
  const [dueDate, setDueDate] = useState<string>(rec.due_date ?? '');
  const [estimated, setEstimated] = useState<boolean>(Boolean(rec.due_date_estimated));
  const [letterId, setLetterId] = useState<string>(rec.letter_id ?? '');
  /* A new item under a letter starts on the letter's date — it is the date the
     carrier gave, and typing it again for every item on the letter is how they
     end up inconsistent. Only when the field is empty, and always editable. */
  const [dateFromLetter, setDateFromLetter] = useState(false);
  const movedDate = Boolean(rec.id && rec.due_date && dueDate && dueDate !== rec.due_date);
  // An item that has a date must keep one: a date is what makes it come back.
  const clearedDate = Boolean(rec.id && rec.due_date && !dueDate);

  return (
    <Drawer title={rec.id ? 'Edit the recommendation' : 'Add a recommendation'}
      onClose={onClose} wide>
      <form className="n-stack" onSubmit={async (e) => {
        e.preventDefault();
        const r = await run(() => saveRec(rec.id ?? null, new FormData(e.currentTarget)));
        if (r.ok) onClose();
      }}>
        <div className="n-grid c3">
          <div className="n-field">
            <label htmlFor="recs-property-id">Property</label>
            <select id="recs-property-id" className="n-select" name="property_id" defaultValue={rec.property_id ?? ''}>
              <option value="">Choose one</option>
              {properties.map((p: any) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </div>
          <div className="n-field">
            <label htmlFor="recs-rec-number">Number</label>
            <input id="recs-rec-number" name="rec_number" inputMode="numeric"
              defaultValue={rec.rec_number ?? ''} placeholder="as in the letter" />
          </div>
          <div className="n-field">
            <label htmlFor="recs-due-date">Due</label>
            <input id="recs-due-date" type="date" name="due_date" value={dueDate}
              onChange={(e) => { setDueDate(e.target.value); setDateFromLetter(false); }} />
            {dateFromLetter && (
              <div className="n-hint">
                Taken from the letter. Change it if this item has its own date.
              </div>
            )}
            {dueDate && (
              <label className="n-check">
                <input type="checkbox" name="due_date_estimated" checked={estimated}
                  onChange={(e) => setEstimated(e.target.checked)} />
                <span className="n-small">Estimated date</span>
              </label>
            )}
          </div>
        </div>

        {clearedDate && (
          <div className="n-alert stop">
            <strong>An extension still needs a date.</strong> Without one nothing brings
            this back up. If the carrier said &ldquo;when the weather allows&rdquo;, put
            the date you expect and tick <em>estimated</em>.
          </div>
        )}

        {movedDate && (
          <div className="n-alert warn">
            <strong>This is an extension.</strong> {fmtDate(rec.due_date)} is kept as the
            date first given, and the item reads &ldquo;was {fmtDate(rec.due_date)}&rdquo;.
            {estimated && <> The new date is marked an estimate, and still drives the
              chasing — due soon, overdue and the ordering all work from it.</>}
            <div className="n-grid c2">
              <div className="n-field">
                <label htmlFor="recs-extension-granted-by">Granted by</label>
                <input id="recs-extension-granted-by" name="extension_granted_by"
                  placeholder="who at the carrier or broker agreed" />
              </div>
              <div className="n-field">
                <label htmlFor="recs-extension-note">Why</label>
                <input id="recs-extension-note" name="extension_note" placeholder="parking lot needs warm weather" />
              </div>
            </div>
          </div>
        )}

        <div className="n-field">
          <label htmlFor="recs-rec-text">What the carrier asked for</label>
          <textarea id="recs-rec-text" name="rec_text" rows={3} defaultValue={rec.rec_text ?? ''}
            placeholder="Repair the handrail on the rear staircase, third floor." />
        </div>

        <div className="n-grid c2">
          <div className="n-field">
            <label htmlFor="recs-letter-id">Which letter</label>
            <select id="recs-letter-id" className="n-select" name="letter_id" value={letterId}
              onChange={(e) => {
                setLetterId(e.target.value);
                const l = letters.find((x: any) => x.id === e.target.value);
                if (!rec.id && !dueDate && l?.due_date) {
                  setDueDate(l.due_date);
                  setDateFromLetter(true);
                }
              }}>
              <option value="">No letter recorded</option>
              {letters.map((l: any) => (
                <option key={l.id} value={l.id}>
                  {fmtDate(l.received_date)}
                  {l.brokerages?.name ? `\u00a0· ${l.brokerages.name}` : ''}
                  {l.reference ? `\u00a0· ${l.reference}` : ''}
                  {l.asap ? '\u00a0· ASAP' : l.due_date ? `\u00a0· due ${fmtDate(l.due_date)}` : ''}
                </option>
              ))}
            </select>
          </div>
          <div className="n-field">
            <label htmlFor="recs-assigned-to">With whom</label>
            <input id="recs-assigned-to" name="assigned_to"
              defaultValue={rec.assigned_to ?? (rec.id ? '' : defaultAssignee)}
              placeholder="Tristan Lowe" />
            <div className="n-hint">
              The maintenance lead it sits with.
              {!rec.id && defaultAssignee && ` Defaults to ${defaultAssignee}.`}
            </div>
          </div>
        </div>

        <div className="n-grid c3">
          <div className="n-field">
            <label htmlFor="recs-policy-id-2">From which policy</label>
            <select id="recs-policy-id-2" className="n-select" name="policy_id" value={policyId}
              onChange={(e) => setPolicyId(e.target.value)}>
              <option value="">Not tied to a policy</option>
              {policies.map((p: any) => (
                <option key={p.id} value={p.id}>
                  {p.policy_number} — {p.policy_types?.code}
                </option>
              ))}
            </select>
          </div>
          <div className="n-field">
            <label htmlFor="recs-carrier-id">Carrier</label>
            <select id="recs-carrier-id" className="n-select" name="carrier_id" defaultValue={rec.carrier_id ?? ''}>
              <option value="">The policy&rsquo;s carrier</option>
              {carriers.map((c: any) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </div>
          <div className="n-field">
            <label htmlFor="recs-received-date">Letter received</label>
            <input id="recs-received-date" type="date" name="received_date" defaultValue={rec.received_date ?? ''} />
          </div>
        </div>

        <div className="n-grid c3">
          <div className="n-field">
            <label htmlFor="recs-status">Status</label>
            <select id="recs-status" className="n-select" name="status" defaultValue={rec.status ?? 'not_started'}>
              {Object.entries(STATUS).map(([k, label]) => (
                <option key={k} value={k}>{label}</option>
              ))}
            </select>
          </div>
          <div className="n-field">
            <label htmlFor="recs-photos-sent">Photographs sent</label>
            <select id="recs-photos-sent" className="n-select" name="photos_sent" defaultValue={rec.photos_sent ? 'true' : 'false'}>
              <option value="false">Not yet</option>
              <option value="true">Sent</option>
            </select>
          </div>
          <div className="n-field">
            <label htmlFor="recs-carrier-approved">Carrier approved</label>
            <select id="recs-carrier-approved" className="n-select" name="carrier_approved"
              defaultValue={rec.carrier_approved ? 'true' : 'false'}>
              <option value="false">Not yet</option>
              <option value="true">Approved</option>
            </select>
          </div>
        </div>

        <div className="n-field">
          <label htmlFor="recs-source-document-id">The inspection letter document</label>
          <select id="recs-source-document-id" className="n-select" name="source_document_id" defaultValue={rec.source_document_id ?? ''}>
            <option value="">Not attached</option>
            {documents
              .filter((d: any) => !policyId || d.policy_id === policyId)
              .slice(0, 60)
              .map((d: any) => (
                <option key={d.id} value={d.id}>{d.file_name}</option>
              ))}
          </select>
          <div className="n-hint">
            Uploaded on the policy&rsquo;s Documents tab. One letter, many recommendations.
          </div>
        </div>

        <div className="n-field">
          <label htmlFor="recs-notes">Notes</label>
          <textarea id="recs-notes" name="notes" rows={2} defaultValue={rec.notes ?? ''}
            placeholder="Contractor booked for the 14th." />
        </div>

        <div className="n-row end">
          <Button onClick={onClose}>Close</Button>
          <Button variant="primary" type="submit" disabled={busy || clearedDate}>
            {rec.id ? 'Save it' : 'Add it'}
          </Button>
        </div>
      </form>
    </Drawer>
  );
}

/* ------------------------------------------------------------- the letter */

function LetterForm({ letter, policies, carriers, brokerages, contacts, documents,
                      recs, onSignOff, onClose }: {
  letter: any; policies: any[]; carriers: any[]; brokerages: any[]; contacts: any[];
  documents: any[]; recs: any[];
  onSignOff: (l: any) => void; onClose: () => void;
}) {
  const { run, busy } = useRun();
  const canDelete = useCan('insurance.delete_recommendation', 'allow');
  const [brokerage, setBrokerage] = useState<string>(letter.brokerage_id ?? '');
  const [asap, setAsap] = useState<boolean>(Boolean(letter.asap));
  const items = recs.filter((r: any) => r.letter_id === letter.id);

  return (
    <Drawer title={letter.id ? 'The letter' : 'Record a letter'} onClose={onClose} wide>
      <form className="n-stack" onSubmit={async (e) => {
        e.preventDefault();
        const r = await run(() =>
          saveRecLetter(letter.id ?? null, new FormData(e.currentTarget)));
        if (r.ok) onClose();
      }}>
        <div className="n-grid c3">
          <div className="n-field">
            <label htmlFor="recs-received-date-2">Arrived</label>
            <input id="recs-received-date-2" type="date" name="received_date"
              defaultValue={letter.received_date ?? todayNY()} />
          </div>
          <div className="n-field">
            <label htmlFor="recs-due-date-2">Everything due by</label>
            <input id="recs-due-date-2" type="date" name="due_date" defaultValue={letter.due_date ?? ''}
              disabled={asap} />
          </div>
          <div className="n-field">
            <label htmlFor="recs-reference">Their reference</label>
            <input id="recs-reference" name="reference" defaultValue={letter.reference ?? ''} />
          </div>
        </div>

        <label className="n-check">
          <input type="checkbox" name="asap" checked={asap}
            onChange={(e) => setAsap(e.target.checked)} />
          <span>
            No date given — &ldquo;ASAP&rdquo;
            <small className="n-sub n-block">
              Its items sort to the top of their property and are counted separately, so an
              undated letter cannot quietly disappear.
            </small>
          </span>
        </label>

        <div className="n-grid c3">
          <div className="n-field">
            <label htmlFor="recs-brokerage-id">Broker</label>
            <select id="recs-brokerage-id" className="n-select" name="brokerage_id" value={brokerage}
              onChange={(e) => setBrokerage(e.target.value)}>
              <option value="">Not recorded</option>
              {brokerages.map((b: any) => (
                <option key={b.id} value={b.id}>{b.name}</option>
              ))}
            </select>
          </div>
          <div className="n-field">
            <label htmlFor="recs-broker-contact-id">Who sent it</label>
            <select id="recs-broker-contact-id" className="n-select" name="broker_contact_id" defaultValue={letter.broker_contact_id ?? ''}>
              <option value="">Not recorded</option>
              {contacts
                .filter((c: any) => !brokerage || c.brokerage_id === brokerage)
                .map((c: any) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
            </select>
          </div>
          <div className="n-field">
            <label htmlFor="recs-carrier-id-2">Carrier</label>
            <select id="recs-carrier-id-2" className="n-select" name="carrier_id" defaultValue={letter.carrier_id ?? ''}>
              <option value="">Not recorded</option>
              {carriers.map((c: any) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </div>
        </div>

        <div className="n-grid c2">
          <div className="n-field">
            <label htmlFor="recs-policy-id-3">About which policy</label>
            <select id="recs-policy-id-3" className="n-select" name="policy_id" defaultValue={letter.policy_id ?? ''}>
              <option value="">Not tied to one policy</option>
              {policies.map((p: any) => (
                <option key={p.id} value={p.id}>
                  {p.policy_number} — {p.policy_types?.code}
                </option>
              ))}
            </select>
          </div>
          <div className="n-field">
            <label htmlFor="recs-document-id">The letter itself</label>
            <select id="recs-document-id" className="n-select" name="document_id" defaultValue={letter.document_id ?? ''}>
              <option value="">Not attached</option>
              {documents.slice(0, 80).map((d: any) => (
                <option key={d.id} value={d.id}>{d.file_name}</option>
              ))}
            </select>
          </div>
        </div>

        <label className="n-check">
          <input type="checkbox" name="threatens_cancellation"
            defaultChecked={Boolean(letter.threatens_cancellation)} />
          <span>
            It warns the policy will be cancelled or not renewed
            <small className="n-sub n-block">
              Marks every item on the letter. Raising the actual notice is a separate step,
              on the item.
            </small>
          </span>
        </label>

        <label className="n-check">
          <input type="checkbox" name="blocks_renewal"
            defaultChecked={Boolean(letter.blocks_renewal)} />
          <span>
            The carrier will not quote the renewal until these are done
            <small className="n-sub n-block">
              The one thing from this page that shows on the Overview, because it is the
              renewal side that has to work around it. Needs the policy above.
            </small>
          </span>
        </label>

        <div className="n-field">
          <label htmlFor="recs-blocks-renewal-note">What the carrier said about the renewal</label>
          <input id="recs-blocks-renewal-note" name="blocks_renewal_note" defaultValue={letter.blocks_renewal_note ?? ''}
            placeholder="No renewal terms until the recommendations are complied with." />
        </div>

        <div className="n-grid c3">
          <div className="n-field">
            <label htmlFor="recs-reinspection-offered-on">Reinspection offered</label>
            <input id="recs-reinspection-offered-on" type="date" name="reinspection_offered_on"
              defaultValue={letter.reinspection_offered_on ?? ''} />
            <div className="n-hint">The day they offered one.</div>
          </div>
          <div className="n-field">
            <label htmlFor="recs-reinspection-book-by">Book it by</label>
            <input id="recs-reinspection-book-by" type="date" name="reinspection_book_by"
              defaultValue={letter.reinspection_book_by ?? ''} />
            <div className="n-hint">What gets chased.</div>
          </div>
          <div className="n-field">
            <label htmlFor="recs-reinspection-on-2">Reinspection on</label>
            <input id="recs-reinspection-on-2" type="date" name="reinspection_on"
              defaultValue={letter.reinspection_on ?? ''} />
            <div className="n-hint">Once booked, the chasing stops.</div>
          </div>
        </div>

        <div className="n-field">
          <label htmlFor="recs-reinspection-note-2">About the reinspection</label>
          <input id="recs-reinspection-note-2" name="reinspection_note" defaultValue={letter.reinspection_note ?? ''}
            placeholder="Loss control will call the site to arrange it." />
        </div>

        <label className="n-check">
          <input type="checkbox" name="signature_required"
            defaultChecked={Boolean(letter.signature_required)} />
          <span>
            The insured has to sign it and send it back
            <small className="n-sub n-block">
              Chases on this page until the signed copy is recorded.
            </small>
          </span>
        </label>

        <div className="n-grid c3">
          <div className="n-field">
            <label htmlFor="recs-signature-due-by">Signed copy due back</label>
            <input id="recs-signature-due-by" type="date" name="signature_due_by"
              defaultValue={letter.signature_due_by ?? ''} />
          </div>
          <div className="n-field">
            <label htmlFor="recs-signed-returned-on-2">Signed and returned</label>
            <input id="recs-signed-returned-on-2" type="date" name="signed_returned_on"
              defaultValue={letter.signed_returned_on ?? ''} />
          </div>
          <div className="n-field">
            <label htmlFor="recs-signed-document-id-2">The signed copy</label>
            <select id="recs-signed-document-id-2" className="n-select" name="signed_document_id" defaultValue={letter.signed_document_id ?? ''}>
              <option value="">Not attached</option>
              {documents.slice(0, 80).map((d: any) => (
                <option key={d.id} value={d.id}>{d.file_name}</option>
              ))}
            </select>
          </div>
        </div>

        <div className="n-field">
          <label htmlFor="recs-notes-2">Notes</label>
          <textarea id="recs-notes-2" name="notes" rows={2} defaultValue={letter.notes ?? ''} />
        </div>

        {letter.id && (
          <div className="n-sub">
            {items.length} item{items.length === 1 ? '' : 's'} on this letter.{' '}
            {letter.carrier_signed_off_at
              ? <>Signed off by the carrier on {fmtDate(letter.carrier_signed_off_at)}.</>
              : <TextButton
                  onClick={() => onSignOff(letter)}>Record the carrier sign-off</TextButton>}
          </div>
        )}

        <div className="n-row end">
          {letter.id && canDelete && (
            <Button variant="quiet-danger" className="n-pull"
              disabled={busy}
              onClick={async () => {
                const r = await run(() => deleteRecLetter(letter.id));
                if (r.ok) onClose();
              }}>Remove the letter</Button>
          )}
          <Button onClick={onClose}>Close</Button>
          <Button variant="primary" type="submit" disabled={busy}>
            {letter.id ? 'Save the letter' : 'Record it'}
          </Button>
        </div>
      </form>
    </Drawer>
  );
}

function SignOffForm({ letter, items, onClose }: {
  letter: any; items: any[]; onClose: () => void;
}) {
  const { run, busy } = useRun();
  const [approve, setApprove] = useState(true);

  return (
    <Drawer title="The carrier has signed the letter off" onClose={onClose}>
      <form className="n-stack" onSubmit={async (e) => {
        e.preventDefault();
        const r = await run(() =>
          signOffRecLetter(letter.id, new FormData(e.currentTarget)));
        if (r.ok) onClose();
      }}>
        <div className="n-grid c2">
          <div className="n-field">
            <label htmlFor="recs-signed-off-at">On</label>
            <input id="recs-signed-off-at" type="date" name="signed_off_at"
              defaultValue={todayNY()} />
          </div>
          <div className="n-field">
            <label htmlFor="recs-signed-off-note">What they said</label>
            <input id="recs-signed-off-note" name="signed_off_note" placeholder="The insured is compliant." />
          </div>
        </div>

        <label className="n-check">
          <input type="checkbox" name="approve_items" checked={approve}
            onChange={(e) => setApprove(e.target.checked)} />
          <span>
            Mark every item on the letter complete and approved
            <small className="n-sub n-block">
              The carrier closing the letter closes the work with it. Leave it unticked to
              finish the items one by one instead.
            </small>
          </span>
        </label>

        {approve && (
          <div className="n-alert warn">
            <strong>
              This will close {items.length} item{items.length === 1 ? '' : 's'} as complete
              and carrier-approved:
            </strong>
            <ul className="n-list">
              {items.slice(0, 12).map((r: any) => (
                <li key={r.id}>
                  {r.rec_number ? `${r.rec_number}. ` : ''}
                  {r.rec_text}
                </li>
              ))}
              {items.length > 12 && <li>and {items.length - 12} more</li>}
            </ul>
          </div>
        )}

        <div className="n-row end">
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" disabled={busy}>Record the sign-off</Button>
        </div>
      </form>
    </Drawer>
  );
}

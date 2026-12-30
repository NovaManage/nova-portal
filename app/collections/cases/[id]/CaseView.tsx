'use client';

import Link from 'next/link';
import { useEffect, useId, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useRun, type Res } from '@/lib/useRun';
import { useReason } from '@/components/collections/useReason';
import { useRmRead, lastRead } from '@/components/collections/useRmRead';
import Calls from '@/components/collections/Calls';
import LetterPreview from '@/components/collections/LetterPreview';
import CourtFlow, { docketDue, useCourtTools } from '@/components/collections/CourtFlow';
import IdentityReveal from '@/components/collections/IdentityReveal';
import { identityOpen } from '@/lib/collections-identity';
import { StipTracker, StipHistory } from '@/components/collections/Stipulation';
import { CaseEmailButton, CaseJourney, LedgerDrawer, type HandOff } from '@/components/collections/CaseExtras';
import { usePoll } from '@/lib/usePoll';
import type { Bench } from '@/lib/collections-journey';
import { Hidden } from '@/components/Hidden';
import { supabaseBrowser } from '@/lib/supabase/client';
import { caseAction, sendPrequitNow, addCourtDoc, courtDocUrl, addServedNtq, caseFileUrl, testClock, finishTest } from '@/lib/collections-actions';
import {
  STAGES, stageOf, nextStep, isLate, fmtStamp, rmTenantLink, courtCaseLink, CT_PARTY_SEARCH, expiresOn, ntqExpires, reissueOn, checkState, fileReady, courtStatus, followUp,
  addDays, daysBetween, stipState, ATTORNEY_FILE, LEDGER_CHANGES, RESTORE, COURT_FIELDS, INTAKE_FILE, intakeReady,
  OUTCOMES, PREQUIT_SCRIPT, servedNtqMissing, closeReason, paidUpPlan, paidUpChoices, lowBalance, fileChecks, type CollectionsSettings, type StageKey, type Check,
} from '@/lib/collections';
import {
  Alert, Attention, Badge, Button, Card, CardBody, CardFoot, CardHead, Confirm, DataTable, Detail, Dialog, Disclosure, DL, DropZone, Empty, Field,
  Figures, Footnote, LinkButton, Mark, Menu, PageHead, Tabs, TextButton, Timeline, fmtDate, fmtMoney, fmtTime, type Column, type MenuItem, type Tone,
} from '@/components/ui';
import CaseRegList, { useNtqNext, type Register } from './CaseRegList';


type Act = (a: any, note?: string) => Promise<boolean>;
/** The steps that hand an NTQ case to the attorney, after which it is on Legal cases. */
const TO_LEGAL = new Set(['sent_attorney', 'attorney_filed']);
type RmAsk = { title: string; lines: string[]; cta: string; go: () => void };

/** A balance this person isn't given (NTQ and legal cases › Balances and ledger): Hidden, never $0.00. */
const owedOf = (c: any, v: any) => (c?.__hidden?.balances ? <Hidden /> : fmtMoney(v));

export default function CaseView({ c, settings: s, today, canEdit, events, pm, history, docs, writes, dnqNote, postingOn, calls, bench, register, manyLocations = true }: {
  c: any; settings: CollectionsSettings; today: string; canEdit: boolean; bench: Bench; manyLocations?: boolean;
  events: any[]; pm: { email?: string; phone?: string } | null; history: any[];
  docs: any[]; writes: any[]; dnqNote: string | null; postingOn: boolean; calls: any[]; register: Register;
}) {
  // useRun says how it went and refreshes; these steps go on only when it worked, so `run` answers yes or no.
  const { run: runIt, busy } = useRun();
  const run = (fn: () => Promise<Res>, refresh = true) => runIt(fn, refresh).then((r) => r.ok);
  const { ask, dialog } = useReason();
  const failed = useSearchParams().get('failed');
  const [confirm, setConfirm] = useState<RmAsk | null>(null);
  const [closing, setClosing] = useState(false);
  const [dating, setDating] = useState(false);
  const [ledger, setLedger] = useState(false);
  const st = stageOf(c, s, today);
  const n = nextStep(c, s, today);
  /** Late is the case's one definition (lib isLate), the same the Today page counts. */
  const late = isLate(n, today);
  /* Sent on to the attorney from the NTQ list: on to the next tenant in that list, filters as they are,
     not to the case's new Legal page (owner, Dec 16 2026: sending several in a row meant setting the
     filters again each time). Not refreshed first: the refresh would move the page to Legal cases. */
  const router = useRouter();
  const nextNtq = useNtqNext(register, c.id);
  const act: Act = async (a, note) => {
    const leaves = Boolean(nextNtq) && !c.sent_attorney_on && TO_LEGAL.has(a?.a);
    /* Not refreshed after: every case step re-renders the page in its own answer (done() in the action), so
       refreshing again rendered the case twice for each press (owner's collections lead, Dec 30 2026: slow). */
    const ok = await run(() => caseAction(c.id, a, note), false);
    if (ok && leaves) router.push(nextNtq!);
    return ok;
  };
  /** After the one-press hand-off: on to the next case in the NTQ list at once, or this case refreshed to show its progress. */
  const handedOff = () => { if (nextNtq) router.push(nextNtq); else router.refresh(); };
  const handOff = handOffPlan(c, s, st, postingOn, handedOff);
  /** Closing: the normal end of the case asks no reason (a note is optional); anything else says why. */
  const closeAs = async (outcome: string) => {
    const need = closeReason(c, outcome);
    const r = await ask(`Close: ${OUTCOMES[outcome]}`, (outcome === 'low_balance'
      ? 'The case closes in the portal. The eviction stays open in Rent Manager so the PMs keep calling, and the portal closes it there on the month’s last weekday, before the next rent posts.'
      : `The case closes and the Rent Manager eviction is closed with this outcome, with a note dated today.${c.sent_attorney_on ? ' Rent and late fees are put back.' : ''}`) + (need ? ` ${need}: say why.` : ''),
      { cta: 'Close the case', optional: !need });
    if (!r) return false;
    return act({ a: 'close', outcome }, r.note);
  };
  /** An override: asks why first, and only then sends. */
  const ov = async (title: string, what: string, a: any, date?: { init: string; label: string }) => {
    const r = await ask(title, what, date ? { date: date.init, dateLabel: date.label } : {});
    if (!r) return false;
    return act(typeof a === 'function' ? a(r.date) : a, r.note);
  };
  /** A write to Rent Manager: a confirmation that lists exactly what will change there. */
  const rm = (title: string, lines: string[], cta: string, a: any) =>
    setConfirm({ title, lines, cta, go: () => { setConfirm(null); act(a); } });
  const exp = ntqExpires(c, s);
  const p = { c, s, st, today, act, ov, rm, busy, run, pm, dnqNote, postingOn, closeAs, handOff };
  /** The latest step that only changed the portal: it can be undone (an accidental click). */
  const lastUndo = events.find((e) => e.undo && !e.undone_at);
  /* Through its own request, not a server action: the browser sends server actions one at a time, so this
     read held back every press on the case, and the move to the next one, until Rent Manager answered
     (owner's collections lead, Dec 30 2026). */
  const reader = useRmRead(() => fetch(`/api/collections/cases/${c.id}/read`, { method: 'POST' })
    .then((r) => r.json()).catch(() => ({ ok: false, error: 'The portal did not answer.' })));
  /* Opening a case reads it from Rent Manager again when its figures are over 15 minutes old, so the
     balance is as good as live while someone works it (owner, Nov 2026: Kira Jansen, 176-304,
     showed paid from the morning's read after a legal bill was posted in the afternoon). */
  useEffect(() => {
    const age = c.refreshed_at ? Date.now() - Date.parse(c.refreshed_at) : Infinity;
    if (canEdit && c.status === 'open' && age > 15 * 60_000) reader.read(true);
    // Once per case opened, not on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c.id]);
  /** With the attorney, the case is led by its court steps. */
  const court = Boolean(c.sent_attorney_on) && ['in_court', 'stipulation', 'closed'].includes(st);
  const courtNow = court && st !== 'closed';
  const legal = Boolean(c.sent_attorney_on);
  const tools = useCourtTools(c);
  const status = courtStatus(c.sent_attorney_on, c.court ?? {}, c.closed_on);
  const stageLabel = STAGES.find((x) => x.key === st)?.label ?? st;
  const fu = followUp(c.sent_attorney_on, c.court ?? {}, c.closed_on, c.hold_until);
  const rmLink = rmTenantLink(s.rm_tenant_url, c.location_id, c.tenant_id, c.tenant_display_id);
  const docket = courtCaseLink(c.docket_no);
  /** Portal-only steps undo at once; a step that changed Rent Manager first says what happens there. */
  const undoLast = () => {
    if (!lastUndo) return;
    if (!lastUndo.undo_rm) { act({ a: 'undo', event: lastUndo.id }); return; }
    ov('Undo this step', `The portal puts the case back as it was before “${lastUndo.text.slice(0, 120)}”. This step also changed Rent Manager: ${lastUndo.undo_rm} After the undo, the portal says what it changed there and anything left for you to do by hand.`,
      { a: 'undo', event: lastUndo.id });
  };
  const missingId = st !== 'closed' && (c.auto?.ssn === false || c.auto?.dob === false);
  const stip = st === 'stipulation' ? stipState(c.stip ?? {}, today) : null;
  const missed = stip?.payments.filter((x) => !x.paid && x.late) ?? [];

  // What needs attention on this case now, most pressing first.
  const attention: Array<{ title: React.ReactNode; line?: React.ReactNode; tone?: 'stop' | 'warn' }> = [];
  // How late, not the step again: the step card says what it is and when it was due.
  if (late && n.text) attention.push({ title: n.due ? `The next step is ${daysBetween(n.due, today)} day${daysBetween(n.due, today) === 1 ? '' : 's'} late` : 'The next step is late',
    line: 'Do it from the step card, or hold the case with a reason.' });
  if (missed.length) attention.push({ title: `${missed.length} stipulation payment${missed.length === 1 ? '' : 's'} missed`, line: 'Tell the attorney (non-compliance).' });
  if (missingId) attention.push({ title: [c.auto?.ssn === false && 'No SSN', c.auto?.dob === false && 'No date of birth'].filter(Boolean).join(' and ') + ' in Rent Manager',
    line: 'The attorney needs both to file. Add them to the tenant in Rent Manager; this clears on the next read.' });
  if (exp && !legal && st !== 'closed' && exp <= addDays(today, 14)) attention.push({ title: `The NTQ runs out ${fmtDate(exp)}`, line: 'Send it to the attorney before then, or let it go.', tone: 'warn' });
  // Cases brought in from Rent Manager after the NTQ went out may have no signed NTQ (Nov 2026).
  // Said once: with its upload on the step card for someone who can upload, here for anyone else.
  if (servedNtqMissing(c, st) && !canEdit) attention.push({ title: 'No signed NTQ on file', tone: 'stop',
    line: 'The attorney needs the signed, served NTQ. Upload it on the step card, or add it to the tenant’s history in Rent Manager, before the file goes to the attorney.' });
  if (st === 'approved' && dnqNote && !c.dnq_override) attention.push({ title: 'The PM noted “Do NOT issue NTQ”', line: dnqNote, tone: 'warn' });

  /* Every action on the case behind one Actions button in the head, grouped as the card grouped
     them (owner, Nov 2026: as on the policy record). The card pushed the record down a side column. */
  const groups: { heading: string; items: MenuItem[] }[] = [
    { heading: 'Rent Manager', items: [
      ...(canEdit ? [{ label: reader.reading ? 'Reading Rent Manager…' : 'Read Rent Manager now', disabled: reader.reading, onSelect: reader.read }] : []),
      { label: 'See the ledger', onSelect: () => setLedger(true) },
    ] },
    { heading: 'Change course', items: !canEdit || st === 'closed' ? [] : [
      /* Dates that happened before the case was in the portal, and a NTQ that is really the
         attorney's (owner, Nov 2026: Lorna Jessup, 50-N412). */
      ...(!c.sent_attorney_on ? [{ label: 'Change the NTQ dates', disabled: busy, onSelect: () => setDating(true) }] : []),
      ...(!c.sent_attorney_on && !c.intake ? [{ label: 'This is an attorney intake', disabled: busy, onSelect: () => { ov('Make this case an attorney intake',
        'The attorney does the NTQ and the case from here: the case waits for the intake to go, with only the lease and the ledger to send. The NTQ fee the portal posted is taken off in Rent Manager (the attorney bills the NTQ). Say why.', { a: 'make_intake' }); } }] : []),
      /* An intake's attorney ahead of the portal (owner, Dec 2026: Lorna Jessup, 50-N412): the summons
         is already filed, so the case goes on to Legal now instead of waiting on the NTQ's quit date. */
      ...(!c.sent_attorney_on && c.intake ? [{ label: 'The attorney already filed the summons', disabled: busy, onSelect: () => { ov('The attorney already filed the summons',
        'The case goes on to Legal cases now, at the return date, instead of waiting on the NTQ’s quit date. Enter the date the summons was filed (or served, if that is what the attorney gave you), and say where the date came from.',
        (d: string) => ({ a: 'attorney_filed', on: d }), { init: today, label: 'Summons filed' }); } }] : []),
      ...(st !== 'on_hold' ? [{ label: 'Hold until a date', disabled: busy, onSelect: () => { ov('Hold the case', 'The case waits and comes back on the date.',
        (d: string) => ({ a: 'hold', until: d }), { init: addDays(today, 7), label: 'Hold until' }); } }] : []),
      ...(!c.invalid_on && c.issued_on ? [{ label: 'NTQ not valid', disabled: busy, onSelect: () => { ov('NTQ not valid',
        'Starts the reinstatement: the reinstatement letter, emailed by the PM, and a new NTQ after the wait.', { a: 'invalid' }); } }] : []),
    ] },
    { heading: 'Court', items: !canEdit || !courtNow ? [] : [
      ...(tools.canExtend ? [{ label: 'Extend the follow-up', disabled: tools.busy, onSelect: tools.extend }] : []),
      ...(tools.canMotion ? [{ label: 'The tenant filed a motion', onSelect: tools.startMotion }] : []),
      { label: c.docket_no ? 'Change the docket number' : 'Add the docket number', onSelect: tools.docket },
      ...(!c.docket_no ? [{ label: 'Find the case on the court site ↗', onSelect: () => { window.open(CT_PARTY_SEARCH, '_blank', 'noreferrer'); } }] : []),
    ] },
    // An open case offers its undo at the foot of the step card and on its activity; a closed one has no step card.
    { heading: '', items: canEdit && lastUndo && st === 'closed' ? [{ label: 'Undo the last step', disabled: busy, onSelect: undoLast }] : [] },
    { heading: '', items: canEdit && st !== 'closed' ? [{ label: 'Close the case', danger: true, disabled: busy, onSelect: () => setClosing(true) }] : [] },
  ];
  const menuItems: MenuItem[] = groups.filter((g) => g.items.length)
    .flatMap((g, i) => [...(i ? ['divider' as const] : []), ...(g.heading ? [{ heading: g.heading }] : []), ...g.items]);

  return (
    <>
      {dialog}
      {confirm && (
        <Confirm title={confirm.title} confirmLabel={confirm.cta} busy={busy} onClose={() => setConfirm(null)} onConfirm={confirm.go}>
          <p>This changes Rent Manager for <b>{c.name}</b> ({c.location_name}):</p>
          <ul>{confirm.lines.map((l) => <li key={l}>{l}</li>)}</ul>
          <p className="n-sub">Each step checks Rent Manager first and skips what is already done. Everything sent is logged on this case.</p>
        </Confirm>
      )}
      {closing && <CloseDialog onClose={() => setClosing(false)} onGo={(outcome) => { setClosing(false); closeAs(outcome); }} />}
      {dating && <DatesDialog c={c} today={today} busy={busy} onClose={() => setDating(false)}
        onGo={async (d, note) => { const ok = await act({ a: 'dates', issued_on: d.issued_on || null, served_on: d.served_on || null }, note); if (ok) setDating(false); }} />}
      {ledger && <LedgerDrawer c={c} onClose={() => setLedger(false)} />}

      <div className="n-beside strip">
        <CaseRegList register={register} currentId={c.id} today={today} />

        <div className="n-stack loose">
          <PageHead
            crumbs={[{ label: 'Collections', href: '/collections' }, legal ? { label: 'Legal cases', href: '/collections/court' } : { label: 'NTQ cases', href: '/collections/cases' }, { label: c.name }]}
            title={c.name}
            badge={<>{st === 'closed' ? <Badge>Closed</Badge> : <Badge tone={late ? 'stop' : 'info'}>{legal ? status : stageLabel}</Badge>}{c.is_test && <Badge tone="warn">Test</Badge>}</>}
            lede={<>{c.property_short} {c.unit}{manyLocations && <>&nbsp;· {c.location_name}</>}&nbsp;· PM {c.manager_name ?? 'not set'}&nbsp;· RM #{c.tenant_display_id ?? c.tenant_id}
              {rmLink && <>&nbsp;· <a className="n-nowrap" target="_blank" rel="noreferrer" href={rmLink}>Open in Rent Manager ↗</a></>}
              {c.docket_no && <>&nbsp;· <span className="n-nowrap">Docket {docket ? <a target="_blank" rel="noreferrer" href={docket} title="Open the case on the court site">{c.docket_no} ↗</a> : c.docket_no}</span></>}
              {/* From the return date on, the docket is added where it will show (owner, Dec 2026). */}
              {canEdit && courtNow && docketDue(c) && <>&nbsp;· <TextButton onClick={tools.docket} disabled={tools.busy}>Add docket</TextButton></>}</>}
            actions={<Menu text="Actions" label={`Actions for ${c.name}`} items={menuItems} />}
            value={owedOf(c, c.owed_now ?? c.balance_at_ntq)}
            term={<>owed now{!c.__hidden?.balances && Number(c.auto?.paid_since_ntq ?? 0) > 0 ? `\u00a0· ${fmtMoney(c.auto.paid_since_ntq)} paid since the NTQ` : ''}</>} />

          {c.is_test && <TestBar c={c} today={today} busy={busy} run={run} />}
          {reader.alert}
          {/* A file or letter that could not be opened comes back here with why (lib/download-refused fileRefused). */}
          {failed && <Alert tone="stop" title="The file could not be opened.">{failed}</Alert>}
          {/* The SSN and date of birth the attorney asks for, at the return date (owner, Dec 10 2026): only for
              someone with Tenant identity, hidden until asked, never stored (lib/collections-identity.ts). */}
          {!c.__hidden?.identity && identityOpen(c) && <IdentityReveal caseId={c.id} name={c.name} />}

          {/* Only what the head and the step card don't already say: the status is the head's badge and
              the step, with its date, is the card below (it was said in four places; the visual sweep). */}
          <Figures label="Where the case stands" items={court ? [
            { label: 'Days with the attorney', value: daysBetween(c.sent_attorney_on, c.closed_on ?? today), sub: `Since ${fmtDate(c.sent_attorney_on)}` },
            { label: 'Read from Rent Manager', value: c.refreshed_at ? fmtStamp(c.refreshed_at) : 'Not yet', word: true, sub: c.auto?.rm_stage ? `RM: ${c.auto.rm_stage}` : undefined },
          ] : [
            { label: 'Quit date', value: c.quit_on ? fmtDate(c.quit_on, { year: false }) : 'Not set', word: !c.quit_on, sub: exp ? `NTQ good until ${fmtDate(exp)}` : undefined,
              tone: exp && exp <= addDays(today, 14) && st !== 'closed' ? 'warn' : undefined },
            { label: 'Read from Rent Manager', value: c.refreshed_at ? fmtStamp(c.refreshed_at) : 'Not yet', word: true, sub: c.auto?.rm_stage ? `RM: ${c.auto.rm_stage}` : undefined },
          ]} />

          <Detail sideFirst
            main={<div className="n-fit"><div className="n-fit-cols">
              {courtNow ? (
                <Card className="n-span">
                  <CardHead title={st === 'stipulation' ? 'The stipulation' : 'The next legal step'} />
                  <CardBody>
                    <div className="n-stack loose">
                      {st === 'stipulation' && <StipTracker c={c} today={today} canEdit={canEdit} />}
                      <CourtFlow c={c} canEdit={canEdit} />
                      {tools.ui}
                    </div>
                  </CardBody>
                  {canEdit && lastUndo && <UndoFoot e={lastUndo} busy={busy} onUndo={undoLast} />}
                </Card>
              ) : st !== 'closed' ? (
                <Card className="n-span">
                  <CardHead title={n.text || 'Nothing to do'}
                    actions={n.due ? <Badge tone={late ? 'stop' : 'neutral'}>{late ? 'Late\u00a0· ' : 'Due '}{fmtDate(n.due)}</Badge> : undefined} />
                  <CardBody>{canEdit ? <div className="n-stack">
                    {/* One line, its upload in it (owner, Nov 2026: the flag and its button took half the card). */}
                    {servedNtqMissing(c, st) && <Alert slim tone="stop" title="No signed NTQ on file."
                      tools={<ServedUpload caseId={c.id} busy={busy} size="sm" />}>
                      The attorney needs the signed, served NTQ. Upload it (or drag the PDF onto the button) before the file goes to the attorney; the served date stays as it is.</Alert>}
                    <Now {...p} />
                  </div> : <p className="n-sub">You can see this case but not change it.</p>}</CardBody>
                  {canEdit && lastUndo && <UndoFoot e={lastUndo} busy={busy} onUndo={undoLast} />}
                </Card>
              ) : (
                <Card className="n-span">
                  <CardHead title={`Closed ${fmtDate(c.closed_on)}: ${OUTCOMES[c.outcome] ?? c.outcome}`} />
                  <CardBody>
                    <div className="n-stack">
                      {c.sent_attorney_on && <>
                        <h3 className="n-h3">The ledger put back after the case</h3>
                        <Checks c={c} list={RESTORE} act={act} ov={ov} canEdit={canEdit} busy={busy} />
                        {canEdit && !c.rm_sync?.restored && <div><Button disabled={busy || !postingOn}
                          onClick={() => rm('Put the ledger back', ['Recurring U&O charge back to rent', 'Late fees switched back on', 'A note on the tenant'], 'Put back in Rent Manager', { a: 'rm_restore' })}>Put back in Rent Manager</Button>
                          <NoPosting on={postingOn} /></div>}
                      </>}
                      {canEdit && <div><Button variant="ghost" disabled={busy}
                        onClick={() => ov('Reopen the case', 'The case goes back to where its dates put it.', { a: 'reopen' })}>Reopen the case…</Button></div>}
                    </div>
                  </CardBody>
                </Card>
              )}

              {/* The journey is the first of the case's tabs (owner, Nov 2026: as the policy record is laid out),
                  so the step card and the tabs are all the record shows. */}
              <div className="n-span"><CaseTabs {...{ c, s, st, today, act, ov, busy, run, canEdit, events, calls, docs, writes, history, postingOn, court, exp, lastUndo, undoLast, reader }}
                journey={<CaseJourney c={c} bench={bench} today={today} now={{ text: n.text, due: n.due, late }} closed={st === 'closed'} calendar={calendar(c, s, today, n)} />}
                journeySub={legal ? 'The NTQ and the legal case, as one road.' : 'From the NTQ to the attorney and the court.'} /></div>
            </div></div>}
            side={<Attention items={attention} />} />
        </div>
      </div>
    </>
  );
}

/** The last step that can be undone, at the foot of the step card. */
function UndoFoot({ e, busy, onUndo }: { e: any; busy: boolean; onUndo: () => void }) {
  return (
    <CardFoot>
      <span className="n-sub">Last step: {e.text.length > 90 ? e.text.slice(0, 90) + '…' : e.text}</span>
      <Button size="sm" variant="ghost" disabled={busy} onClick={onUndo}>Undo</Button>
    </CardFoot>
  );
}

/** How did it end? Asked first; the reason comes next. */
/** The NTQ's dates by hand, today or earlier, with the reason (owner, Nov 2026: a NTQ started and served before it was in the portal). */
function DatesDialog({ c, today, busy, onClose, onGo }: { c: any; today: string; busy: boolean; onClose: () => void;
  onGo: (d: { issued_on: string; served_on: string }, note: string) => void }) {
  const id = useId();
  const [d, setD] = useState({ issued_on: c.issued_on ?? '', served_on: c.served_on ?? '' });
  const [note, setNote] = useState('');
  const bad = (d.issued_on && d.issued_on > today) || (d.served_on && d.served_on > today) || (d.issued_on && d.served_on && d.served_on < d.issued_on);
  return (
    <Dialog title="Change the NTQ dates" onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" busy={busy} disabled={!d.issued_on || Boolean(bad) || note.trim().length < 3}
        onClick={() => onGo(d, note.trim())}>Save the dates</Button></>}>
      <div className="n-stack">
        <p className="n-sub">For a NTQ started or served before the case was in the portal. The quit date follows{c.quit_overridden ? ', unless it was set by hand (it was)' : ''}.</p>
        <div className="n-form-grid">
          <Field label={c.intake ? 'Started' : 'NTQ issued'} htmlFor={`${id}-i`}><input id={`${id}-i`} className="n-input" type="date" max={today} value={d.issued_on} onChange={(e) => setD({ ...d, issued_on: e.target.value })} /></Field>
          <Field label="Served" optional htmlFor={`${id}-s`}><input id={`${id}-s`} className="n-input" type="date" max={today} value={d.served_on} onChange={(e) => setD({ ...d, served_on: e.target.value })} /></Field>
        </div>
        {bad && <p className="n-error" role="alert">Dates can be today or earlier, and the NTQ is served on or after it is issued.</p>}
        <Field label="Why" htmlFor={`${id}-w`} hint="Required. Kept on the case.">
          <textarea id={`${id}-w`} className="n-textarea" rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      </div>
    </Dialog>
  );
}

function CloseDialog({ onClose, onGo }: { onClose: () => void; onGo: (outcome: string) => void }) {
  const [outcome, setOutcome] = useState('');
  const OUT_HELP: Record<string, string> = {
    paid: 'The tenant paid the balance in full.', stipulation_done: 'The stipulation was kept to the end.',
    moved_out: 'The tenant left the unit.', evicted: 'The marshal carried out the eviction.',
    withdrawn: 'We decided not to go on.', expired: 'The NTQ ran out before it went to the attorney.', other: 'Anything else: say what in the reason.',
    low_balance: 'Under $1,000 or under a month’s rent: not going to the attorney. The eviction stays open in Rent Manager for the PMs’ calls and is closed there at the end of the month.',
  };
  return (
    <Dialog title="Close the case" onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!outcome} onClick={() => onGo(outcome)}>Continue</Button></>}>
      <fieldset className="n-choices">
        <legend>How did it end?</legend>
        {Object.entries(OUTCOMES).filter(([k]) => k !== 'reissued').map(([k, label]) => (
          <label key={k} className="n-choice">
            <span><input type="radio" name="outcome" checked={outcome === k} onChange={() => setOutcome(k)} /><b>{label}</b></span>
            <small>{OUT_HELP[k] ?? ''}</small>
          </label>))}
      </fieldset>
    </Dialog>
  );
}

/** A test case: its own clock (to reach the next step without waiting) and the cleanup. */
function TestBar({ c, today, busy, run }: { c: any; today: string; busy: boolean; run: any }) {
  const router = useRouter();
  const [ending, setEnding] = useState(false);
  return (
    <Alert tone="info" title={<>A test case on the test tenant, living on {fmtDate(today)}{c.test_days ? ` (${c.test_days} day${c.test_days === 1 ? '' : 's'} ahead)` : ''}.</>}>
      <div className="n-stack tight">
        <span>Its emails go only to you. Move its clock to reach the next step without waiting.</span>
        <div className="n-btn-group">
          <Button size="sm" disabled={busy} onClick={() => run(() => testClock(c.id, 1))}>+1 day</Button>
          <Button size="sm" disabled={busy} onClick={() => run(() => testClock(c.id, 7))}>+7 days</Button>
          <Button size="sm" disabled={busy} onClick={() => run(() => testClock(c.id, 'next'))}>To the next due date</Button>
          <Button size="sm" variant="quiet-danger" disabled={busy} onClick={() => setEnding(true)}>Finish and clean up…</Button>
        </div>
      </div>
      {ending && <Confirm title="Finish the test" confirmLabel="Clean up the test" danger busy={busy} onClose={() => setEnding(false)}
        onConfirm={async () => { const ok = await run(() => finishTest(c.id)); setEnding(false); if (ok) router.push('/collections/setup#testing'); }}>
        <p>In Rent Manager, on the test tenant: the NTQ fee is removed, rent changed to U&amp;O goes back to rent, the recurring rent and late fees are put back, and the eviction is closed (the API cannot delete an eviction or a note).</p>
        <p className="n-sub">In the portal the test case, its history and its files are deleted.</p>
      </Confirm>}
    </Alert>
  );
}

/** Dates ahead on the case that are not steps (the journey shows the steps). */
function calendar(c: any, s: CollectionsSettings, today: string, n: any) {
  const out: { date: string; label: string }[] = [];
  const add = (date: string | null | undefined, label: string) => { if (date && date >= today && date !== n?.due) out.push({ date, label }); };
  if (!c.sent_attorney_on) {
    if (c.quit_on) add(addDays(c.quit_on, -s.prequit_days), 'PM calls before the quit date');
    add(ntqExpires(c, s), 'NTQ good until');
  } else {
    const ct = c.court ?? {};
    for (const [k, l] of [['return_on', 'Return date'], ['motion_on', 'Motion hearing'], ['eviction_on', 'Eviction date']] as const) add(ct[k], l);
  }
  add(c.hold_until, 'Hold ends');
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/* ------------------------------------------------------------- the tabs */

function CaseTabs({ c, s, st, today, act, ov, busy, run, canEdit, events, calls, docs, writes, history, postingOn, court, exp, lastUndo, undoLast, reader, journey, journeySub }: any) {
  type K = 'journey' | 'activity' | 'notes' | 'calls' | 'file' | 'court' | 'stips' | 'docs' | 'dates' | 'rm';
  const stipEnded = stipEndedText(c, st);
  const stips = (c.stip && ((c.stip.payments ?? []).length || c.stip.doc_id) ? 1 : 0) + (c.stip?.earlier ?? []).length;
  const tabs: Array<{ key: K; label: string; count?: number | null } | false> = [
    { key: 'journey', label: 'Journey' },
    { key: 'activity', label: 'Activity', count: events.length },
    { key: 'notes', label: 'Notes', count: Array.isArray(c.auto?.history_notes) ? c.auto.history_notes.length : null },
    { key: 'calls', label: 'Phone calls', count: calls.length },
    (['attorney_prep', 'in_court', 'stipulation'].includes(st) || (st === 'closed' && c.sent_attorney_on)) && { key: 'file', label: court ? 'Attorney file' : `Attorney file\u00a0· ${fileReady(c) ? 'ready' : 'not ready'}` },
    (c.sent_attorney_on || st === 'in_court' || st === 'stipulation') && { key: 'court', label: 'Legal record' },
    stips > 0 && (st !== 'stipulation' || (c.stip?.earlier ?? []).length > 0) && { key: 'stips', label: stips === 1 ? 'Stipulation' : 'Stipulations', count: stips > 1 ? stips : null },
    // Every case has its documents in one place: the NTQ, the served NTQ, the lease, the court's papers (owner, Nov 2026).
    { key: 'docs', label: 'Documents', count: docs.length + caseFiles(c).length },
    { key: 'dates', label: 'Dates & balance' },
    { key: 'rm', label: 'Rent Manager' },
  ];
  const list = tabs.filter(Boolean) as Array<{ key: K; label: string; count?: number | null }>;
  const [on, setOn] = useState<K>('journey');
  const cur = list.some((t) => t.key === on) ? on : 'journey';
  return (
    <Card>
      <div className="n-card-body"><Tabs label="About this case" idPrefix="case" value={cur} onChange={setOn} items={list} /></div>
      <div className="n-card-body" role="tabpanel" id={`case-panel-${cur}`} aria-labelledby={`case-${cur}`}>
        {cur === 'journey' && <div className="n-stack"><p className="n-sub">{journeySub}</p>{journey}</div>}
        {cur === 'notes' && <HistoryNotes c={c} />}
        {cur === 'activity' && <Activity events={events} canEdit={canEdit} busy={busy} act={act} lastUndo={lastUndo} undoLast={undoLast} />}
        {cur === 'calls' && <Calls calls={calls} kind="case" rowId={c.id} canEdit={canEdit} syncedAt={c.calls_synced_at} c={c} today={today} />}
        {cur === 'file' && <div className="n-stack">
          <Checks c={c} list={fileChecks(c)} act={act} ov={ov} canEdit={canEdit} busy={busy} />
          <h3 className="n-h3">The ledger, before it goes</h3>
          <Checks c={c} list={LEDGER_CHANGES} act={act} ov={ov} canEdit={canEdit} busy={busy} />
          <Footnote>“Read from Rent Manager” ticks follow Rent Manager. Changing one by hand asks why.</Footnote></div>}
        {cur === 'court' && <CourtRecord c={c} act={act} canEdit={canEdit} busy={busy} />}
        {cur === 'stips' && <StipHistory c={c} today={today} current={stipEnded} />}
        {cur === 'docs' && <Docs c={c} docs={docs} act={act} canEdit={canEdit} busy={busy} />}
        {cur === 'dates' && <div className="n-stack loose">
          <div className="n-stack">
            <h3 className="n-h3">Dates</h3>
            <DL items={([
              ['Approved', c.approved_on], ['Issued', c.issued_on], ['Signed and to the marshal', c.sent_marshal_on],
              ['Served', c.served_on], [`Quit date${c.quit_overridden ? ' (by hand)' : ''}`, c.quit_on],
              ['PM calls from', c.quit_on ? addDays(c.quit_on, -s.prequit_days) : null],
              ['NTQ good until', exp], ['To the attorney', c.sent_attorney_on],
            ] as [string, string | null][]).filter(([, v]) => v).sort((a, b) => String(a[1]).localeCompare(String(b[1])))
              .map(([k, v]) => ({ label: k, value: fmtDate(v) }))} />
            {canEdit && c.issued_on && <div><Button variant="ghost" disabled={busy}
              onClick={() => ov('Change the quit date', `The NTQ prints the quit date from the day it was issued (${fmtDate(c.quit_on)}).`,
                (d: string) => ({ a: 'quit', on: d }), { init: c.quit_on ?? today, label: 'Quit date' })}>Change the quit date…</Button></div>}
          </div>
          <div className="n-stack">
            <h3 className="n-h3">Balance</h3>
            <DL items={[
              { label: 'At the NTQ', value: c.__hidden?.balances ? <Hidden /> : c.balance_at_ntq == null ? 'Not recorded' : fmtMoney(c.balance_at_ntq), mono: c.balance_at_ntq != null }, { label: 'Now', value: owedOf(c, c.owed_now), mono: true },
              { label: 'Paid since the NTQ', value: owedOf(c, c.auto?.paid_since_ntq ?? 0), mono: true }, { label: 'Monthly rent', value: owedOf(c, c.rent), mono: true },
            ]} />
            <Footnote>Without Section 8. {lastRead(c.refreshed_at, 'Read from Rent Manager')}.</Footnote>
          </div>
        </div>}
        {cur === 'rm' && <div className="n-stack">
          <div className="n-row between">
            <span className="n-sub">{reader.reading ? 'Reading Rent Manager now…' : lastRead(reader.readAt ?? c.refreshed_at, 'Read from Rent Manager')}</span>
            {canEdit && <Button size="sm" busy={reader.reading} onClick={reader.read}>Read now</Button>}
          </div>
          {reader.alert}
          {!c.refreshed_at && !c.auto?.rm_stage ? <Empty title="Not read from Rent Manager yet." /> :
            <DL items={[
              { label: 'Eviction stage', value: c.auto?.rm_stage ?? 'None' },
              // Tenant identity (SSN, date of birth): only for people who file (owner, Nov 2026).
              ...(c.__hidden?.identity ? [] : [
                { label: 'SSN on file', value: c.auto?.ssn === undefined ? 'Not read' : c.auto.ssn ? 'Yes' : <Badge tone="stop">Empty</Badge> },
                { label: 'Date of birth', value: c.auto?.dob === undefined ? 'Not read' : c.auto.dob ? 'Yes' : <Badge tone="stop">Empty</Badge> },
              ]),
              { label: 'Recurring charge', value: recurringText(c.auto) },
              { label: 'Late fees', value: c.auto?.late_off === undefined ? 'Not read' : c.auto.late_off ? 'Off' : 'On' },
            ]} />}
          {history.length > 0 && <div className="n-stack tight"><h3 className="n-h3">Earlier NTQs for this tenant</h3>
            {history.map((h: any) => <div key={h.id}><Link href={`/collections/cases/${h.id}`}>{fmtDate(h.approved_on)}</Link> <span className="n-sub">{OUTCOMES[h.outcome] ?? (h.outcome ?? 'open')}</span></div>)}</div>}
          {writes.length > 0 && <Disclosure summary={`What the portal sent to Rent Manager (${writes.length})`}>
            <Timeline items={writes.map((w: any) => ({ when: fmtStamp(w.at), what: <span className="n-row"><Mark state={w.ok ? 'done' : 'blocked'} />{w.step.replace(/_/g, ' ')}{w.error ? `: ${w.error}` : ''}</span> }))} />
          </Disclosure>}
          {!postingOn && <Footnote>Writing to Rent Manager is switched off for this portal (RM_ENABLE_POSTING).</Footnote>}
        </div>}
      </div>
    </Card>
  );
}

/** Why the case's stipulation is no longer in place, in words; null while it is (it is on the step card then). */
function stipEndedText(c: any, st: StageKey): string | null {
  if (st === 'stipulation') return null;
  const ct = c.court ?? {};
  if (st === 'closed') return `Closed ${fmtDate(c.closed_on)}: ${OUTCOMES[c.outcome] ?? c.outcome ?? 'closed'}`;
  if (ct.paid_hold) return `Paid in full ${fmtDate(ct.paid_hold.paid_on)}; the judgment is kept`;
  if (ct.noncompliance_on) return `Broken: non-compliance filed ${fmtDate(ct.noncompliance_on)}`;
  if (ct.execution_on || ct.execution_filed_on) return 'Ended: on to the execution';
  return 'No longer in place';
}

/** The monthly charge in Rent Manager: rent, or changed to U&O for the attorney. */
function recurringText(a: any): React.ReactNode {
  const list: { code: string; amount: number; from?: string | null }[] = a?.recurring ?? [];
  if (list.length) return <span className="n-stack tight">{list.map((r, i) => <span key={i}>
    {r.code === 'U&O' ? <Badge tone="slate">U&amp;O (use and occupancy)</Badge> : 'Rent'} <span className="n-tabular">{fmtMoney(r.amount)}</span>{r.from ? <span className="n-sub"> since {fmtDate(r.from)}</span> : null}</span>)}</span>;
  if (a?.recurring_uo) return <Badge tone="slate">U&amp;O (use and occupancy)</Badge>;
  if (a?.recurring_back) return 'Rent';
  return 'Not read';
}

function Activity({ events, canEdit, busy, act, lastUndo, undoLast }: any) {
  const id = useId();
  const [t, setT] = useState('');
  return (
    <div className="n-stack">
      {canEdit && <form className="n-inline-form" onSubmit={(e) => { e.preventDefault(); if (t.trim()) act({ a: 'note', text: t }).then((ok: boolean) => ok && setT('')); }}>
        <label htmlFor={id} className="n-sr">Add a note</label>
        <input id={id} className="n-input" value={t} onChange={(e) => setT(e.target.value)} placeholder="Add a note to the case" />
        <Button type="submit" disabled={busy || !t.trim()}>Add the note</Button>
      </form>}
      {events.length === 0 ? <Empty title="Nothing recorded yet." /> : <Timeline items={events.map((e: any) => ({
        when: fmtStamp(e.at),
        what: <span className="n-row">{e.kind === 'override' && <Badge tone="warn">Override</Badge>}
          <span className={e.undone_at ? 'n-muted' : undefined}>{e.text}</span>{e.undone_at && <Badge>Undone</Badge>}
          {canEdit && e.id === lastUndo?.id && <Button size="sm" variant="ghost" disabled={busy} onClick={undoLast}>Undo</Button>}</span>,
        who: e.who,
      }))} />}
    </div>
  );
}

/* --------------------------------------------------------- the step in hand */

/**
 * A dated step: pick the day, then record it. With `confirm`, the record waits
 * for a dialog that says what will be recorded and on which date.
 */
function DateAct({ label, onGo, busy, init, primary, confirm }: { label: string; onGo: (d: string) => void; busy: boolean; init: string; primary?: boolean;
  confirm?: (d: string) => { title: string; body: React.ReactNode; cta: string } | null }) {
  const id = useId();
  const [d, setD] = useState(init);
  const [asking, setAsking] = useState<{ title: string; body: React.ReactNode; cta: string } | null>(null);
  const go = () => { const q = confirm?.(d); if (q) setAsking(q); else onGo(d); };
  return (
    <div className="n-row">
      <label htmlFor={id} className="n-sr">{label}: the date</label>
      <input id={id} type="date" className="n-input auto" value={d} onChange={(e) => setD(e.target.value)} />
      <Button variant={primary ? 'primary' : 'secondary'} disabled={!d} busy={busy} onClick={go}>{label}{confirm ? '…' : ''}</Button>
      {asking && <Confirm busy={busy} onClose={() => setAsking(null)} title={asking.title} confirmLabel={asking.cta}
        onConfirm={() => { setAsking(null); onGo(d); }}>{asking.body}</Confirm>}
    </div>
  );
}

/** Why a Rent Manager write is greyed out, said next to the button (the same condition that disables it). */
function NoPosting({ on }: { on: boolean }) {
  return on ? null : <p className="n-sub">Writing to Rent Manager is turned off for this portal (RM_ENABLE_POSTING). Ask an admin to switch it on.</p>;
}

function Now({ c, s, st, today, act, ov, rm, busy, run, pm, dnqNote, postingOn, closeAs, handOff }: any) {
  const router = useRouter();
  switch (st as StageKey) {
    case 'approved': {
      const blocked = dnqNote && !c.dnq_override;
      return <div className="n-stack">
        {blocked && <Alert tone="warn" title="The PM noted “Do NOT issue NTQ”." action={{ label: 'Override with a reason…', onClick: () =>
          ov('Override the “Do NOT issue NTQ” note', 'The PM asked for no NTQ. Going ahead needs your reason, saved on the case and in Rent Manager.', { a: 'dnq_override' }) }}>{dnqNote}</Alert>}
        {c.dnq_override && <p className="n-sub"><Badge tone="warn">Override</Badge> The do-not-NTQ note was overridden: {c.dnq_override}</p>}
        {c.rm_sync?.issue_error && !blocked && <Alert tone="stop" title="Not issued yet.">{c.rm_sync.issue_error}</Alert>}
        <p className="n-sub">Once you confirm, the eviction starts in Rent Manager at Notice To Quit, the {fmtMoney(s.ntq_fee)} fee and the note are posted, and the NTQ letter is made here, ready to print.</p>
        <div className="n-row">
          <Button variant="primary" disabled={busy || Boolean(blocked) || !postingOn}
            onClick={() => rm('Issue the NTQ', ['Start the eviction in Rent Manager at Notice To Quit', `Post the NTQ fee (${fmtMoney(s.ntq_fee)})`,
              'Write the eviction note', 'Make the NTQ letter, ready to print'], `Issue the NTQ and post ${fmtMoney(s.ntq_fee)}`, { a: 'rm_issue' })}>Issue the NTQ</Button>
          <Button variant="ghost" disabled={busy} onClick={() => ov('Record as already issued',
            'Use this only if the NTQ was already issued in Rent Manager by hand.', (d: string) => ({ a: 'issued', on: d }),
            { init: today, label: 'Issued on' })}>Issued by hand already?</Button>
          <Button variant="ghost" disabled={busy || !postingOn} onClick={() => ov('Send to the attorney as an intake',
            'For a case more involved than Nova handles: the attorney does the whole process, starting from the NTQ. The eviction is started in Rent Manager; no NTQ letter or fee from Nova. You then fill out the intake. Say why.',
            { a: 'to_intake' })}>Attorney intake instead…</Button>
        </div>
        <NoPosting on={postingOn} />
      </div>;
    }
    case 'intake': {
      // The attorney does the NTQ and the court. Nova fills out the intake and records that it went.
      const started = Boolean(c.rm_sync?.intake);
      const ready = intakeReady(c);
      return <ol className="n-numbered" aria-label="Hand the intake to the attorney">
        <li>
          <Mark state={started ? 'done' : 'now'}>{started ? undefined : 1}</Mark>
          <div className="n-stack tight n-grow"><b>Eviction started in Rent Manager</b>
            {started ? <p className="n-sub">Started {fmtDate(c.rm_sync.intake)}, with a note that the attorney does the NTQ.</p> : <>
              {c.rm_sync?.issue_error && <Alert tone="stop" title="Not started yet.">{c.rm_sync.issue_error}</Alert>}
              {dnqNote && !c.dnq_override && <Alert tone="warn" title="The PM noted “Do NOT issue NTQ”." action={{ label: 'Override with a reason…', onClick: () =>
                ov('Override the “Do NOT issue NTQ” note', 'The PM asked for no NTQ. Going ahead needs your reason, saved on the case and in Rent Manager.', { a: 'dnq_override' }) }}>{dnqNote}</Alert>}
              <p className="n-sub">The eviction is started at Notice To Quit, Non Payment of Rent. No NTQ fee and no letter: the attorney serves the NTQ.</p></>}
          </div>
        </li>
        <li>
          <Mark state={started && !ready ? 'now' : ready ? 'done' : 'todo'}>{ready ? undefined : 2}</Mark>
          <div className="n-stack tight n-grow"><b>Fill out the intake</b>
            <Checks c={c} list={INTAKE_FILE} act={act} ov={ov} canEdit busy={busy} />
            <span className="n-sub">Monthly rent {owedOf(c, c.rent)}&nbsp;· owed {owedOf(c, c.owed_now ?? c.balance_at_ntq)} (without Section 8).</span></div>
        </li>
        <li>
          <Mark state={ready ? 'now' : 'todo'}>3</Mark>
          <div className="n-stack tight n-grow"><b>Send it to the attorney</b>
            <p className="n-sub">{ready ? 'The intake is complete.' : 'Not everything above is ticked yet; recording it asks why.'}</p>
            {/* Only the lease and the up-to-date ledger go: the NTQ is the attorney's (owner, Nov 2026). */}
            {(s.attorney_email || c.is_test) && <div><CaseEmailButton caseId={c.id} mailKey="attorney" label="Email the attorney (ledger and lease attached)" /></div>}
            {c.checks?.intake_sent ? <p className="n-sub">Sent {fmtDate(c.checks.intake_sent.on)}.</p>
              : <DateAct label="Intake sent to the attorney" init={today} busy={busy} primary={ready}
              onGo={(d) => ready ? act({ a: 'intake_sent', on: d })
                : ov('Send an incomplete intake', 'Not everything on the intake is ticked.', { a: 'intake_sent', on: d })}
              confirm={(d) => ready ? { title: 'Intake sent to the attorney', cta: `Record ${fmtDate(d)}`,
                body: <p>Records that <b>{c.name}</b>’s intake went to the attorney on <b>{fmtDate(d)}</b>. The attorney issues and serves the NTQ; the case then goes through the NTQ stages like any other.</p> } : null} />}
          </div>
        </li>
        {/* The attorney issues the NTQ; the case follows the NTQ stages from its date (owner, Nov 2026). */}
        <li>
          <Mark state={c.checks?.intake_sent ? 'now' : 'todo'}>4</Mark>
          <div className="n-stack tight n-grow"><b>The attorney’s NTQ goes out</b>
            <p className="n-sub">When the attorney says the NTQ went out, enter its date. The served date, the PM calls and the quit-day review follow as for any NTQ.</p>
            {c.checks?.intake_sent && <DateAct label="NTQ went out" init={today} busy={busy} primary onGo={(d) => act({ a: 'dates', issued_on: d })}
              confirm={(d) => ({ title: 'The attorney’s NTQ went out', cta: `Record ${fmtDate(d)}`,
                body: <p>Records that the attorney’s NTQ for <b>{c.name}</b> went out on <b>{fmtDate(d)}</b>. The case waits for its served date.</p> })} />}
          </div>
        </li>
      </ol>;
    }
    case 'issued': {
      // The marshal printed on this NTQ, and his own email.
      const who = c.letters?.ntq?.facts?.marshal as string | undefined;
      const mail = (who && s.letter_profiles?.default?.marshal_emails?.[who]) || s.marshal_email;
      return <div className="n-stack">
        <NtqLetter c={c} act={act} busy={busy} />
        {(mail || c.is_test) && <div className="n-row"><CaseEmailButton caseId={c.id} mailKey="marshal" label={`Email the NTQ to ${who ? who.split(',')[0] : 'the marshal'}`} />
          <span className="n-sub">{mail}&nbsp;· the NTQ is attached</span></div>}
        <p className="n-sub">Opening the NTQ to print records it as printed, signed and sent to the marshal today. Printed somewhere else? Record the day here.</p>
        <DateAct label="Printed, signed and sent to the marshal" init={today} busy={busy} onGo={(d) => act({ a: 'marshal', on: d })}
          confirm={(d) => ({ title: 'Printed, signed and sent to the marshal', cta: `Record ${fmtDate(d)}`,
            body: <p>Records on <b>{c.name}</b>’s case that the NTQ was printed, signed and sent to the marshal on <b>{fmtDate(d)}</b>. The case then waits for the served copy. Nothing is written to Rent Manager, and the step can be undone from the case.</p> })} />
      </div>;
    }
    case 'at_marshal': {
      const sn = c.signed_ntq;
      // An intake: the attorney's marshal serves it; nothing to upload, only the date (owner, Nov 2026).
      if (c.intake) return <div className="n-stack">
        <p className="n-sub">The attorney’s NTQ went out {fmtDate(c.issued_on)}. When the attorney says it was served, enter the date; the quit date follows from it.</p>
        <DateAct label="Served" init={today} busy={busy} primary onGo={(d) => act({ a: 'dates', served_on: d })}
          confirm={(d) => ({ title: 'The attorney’s NTQ was served', cta: `Record ${fmtDate(d)}`,
            body: <p>Records that <b>{c.name}</b>’s NTQ was served on <b>{fmtDate(d)}</b>. The quit date is worked out from it, and the PM calls and the quit-day review follow as for any NTQ.</p> })} />
      </div>;
      return <div className="n-stack">
        {sn ? <SignedCheck sn={sn} caseId={c.id} />
          : <p className="n-sub">When the marshal returns it, upload the served copy here. The portal checks it and reads the served date.</p>}
        <div className="n-row">
          <ServedUpload caseId={c.id} busy={busy} again={Boolean(sn?.ok && sn.served_on)} />
          {sn?.ok && sn.served_on && <Button variant="primary" disabled={busy} onClick={() => act({ a: 'served', on: sn.served_on })}>Use the served date, {fmtDate(sn.served_on)}</Button>}
          <Button variant="ghost" disabled={busy} onClick={() => ov('Enter the served date by hand',
            'The served date normally comes from the marshal’s return on the served copy.', (d: string) => ({ a: 'served', on: d }),
            { init: today, label: 'Served on' })}>Enter the served date by hand…</Button>
        </div>
      </div>;
    }
    case 'served':
      return <div className="n-stack">
        {c.signed_ntq && <SignedCheck sn={c.signed_ntq} />}
        <p className="n-sub">Quit date {fmtDate(c.quit_on)}. The call list goes to the supervisor by itself on {fmtDate(addDays(c.quit_on, -s.prequit_days))}.</p>
      </div>;
    case 'pre_quit':
      return <div className="n-stack">
        {c.prequit_sent_on ? <p className="n-sub">Call list sent {fmtDate(c.prequit_sent_on)}. Calls are audited from the notes on {fmtDate(c.quit_on)}.</p>
          : <div className="n-row">
              <Button variant="primary" disabled={busy} onClick={() => run(() => sendPrequitNow([c.id]))}>Email the call list</Button>
              <Button disabled={busy} onClick={() => act({ a: 'prequit_done', on: today })}>Gave it by hand</Button>
            </div>}
        <Disclosure summary="What the PM says"><ol className="n-sub">{PREQUIT_SCRIPT.map((l: string) => <li key={l}>{l}</li>)}</ol></Disclosure>
      </div>;
    case 'quit_review': return <QuitReview c={c} s={s} act={act} ov={ov} busy={busy} today={today} noSigned={servedNtqMissing(c, st)} closeAs={closeAs} exp={ntqExpires(c, s)} handOff={handOff} />;
    case 'attorney_prep': {
      // The hand-off in its order: the ledger in RM, the email, then the record that it went.
      const prepped = Boolean(c.rm_sync?.prep);
      const ready = fileReady(c);
      const h = c.checks?.handoff;
      const running = handOffRunning(h);
      const steps = <ol className="n-numbered" aria-label="Hand the case to the attorney">
        <li>
          <Mark state={prepped ? 'done' : 'now'}>{prepped ? undefined : 1}</Mark>
          <div className="n-stack tight n-grow"><b>Prepare the ledger in Rent Manager</b>
            <p className="n-sub">Removes unpaid late fees since the NTQ, changes rent since the NTQ and the recurring charge to U&amp;O, and switches late fees off.</p>
            <div><Button variant={prepped ? 'secondary' : 'primary'} disabled={busy || !postingOn || prepped}
              onClick={() => rm('Prepare the ledger for the attorney', ['Remove late fees charged since the NTQ (unpaid ones)',
                'Change rent charged since the NTQ to U&O', 'Change the recurring rent charge to U&O', 'Switch late fees off', 'Write a note'],
                'Prepare the ledger in Rent Manager', { a: 'rm_prep' })}>{prepped ? `Prepared in Rent Manager ${fmtDate(c.rm_sync.prep)}` : 'Prepare in Rent Manager'}</Button></div>
            {!prepped && <NoPosting on={postingOn} />}</div>
        </li>
        <li>
          <Mark state={prepped ? 'now' : 'todo'}>2</Mark>
          <div className="n-stack tight n-grow"><b>Email the attorney</b>
            <p className="n-sub">The signed NTQ, the full ledger and the signed lease go attached.</p>
            {/* Read ahead as the case opens; once it went with the ledger and the lease and nothing else is missing, it is
                recorded as sent today on its own, and the NTQ list goes on to the next tenant (owner's collections lead, Dec 22 2026). */}
            {(s.attorney_email || c.is_test) ? <div><CaseEmailButton caseId={c.id} mailKey="attorney" label="Email the attorney (files attached)" prefetch
                onSent={(r) => { if (r.ready) act({ a: 'sent_attorney', on: today }); else router.refresh(); }} /></div>
              : <p className="n-sub">No attorney email is set in Setup: send the file from your own email.</p>}</div>
        </li>
        <li>
          <Mark state="todo">3</Mark>
          <div className="n-stack tight n-grow"><b>Mark it as sent</b>
            <p className="n-sub">{ready ? 'The attorney file is complete.' : servedNtqMissing(c, st) ? 'There is no signed NTQ on file: recording it asks why.'
              : 'Emailing the attorney ticks the ledger and the lease and records this by itself; anything still missing asks why.'}</p>
            <DateAct label="Sent to the attorney" init={today} busy={busy} primary={prepped}
              onGo={(d) => ready ? act({ a: 'sent_attorney', on: d })
                : ov('Send an incomplete file', servedNtqMissing(c, st)
                  ? 'There is no signed NTQ on file. Send without it only if the attorney already has it.'
                  : 'Not everything on the attorney file is ticked.', { a: 'sent_attorney', on: d })}
              confirm={(d) => ready ? { title: 'Sent to the attorney', cta: `Record ${fmtDate(d)}`,
                body: <p>Records that <b>{c.name}</b>’s file went to the attorney on <b>{fmtDate(d)}</b>. The eviction in Rent Manager moves on to the attorney, and the case moves to Legal cases with its first follow-up worked out from this date.</p> } : null} />
          </div>
        </li>
      </ol>;
      /* The one press does the three steps on the server (handOffToAttorney); the steps stay, folded, for a
         case that needs them one by one (posting off, or finishing a hand-off that stopped). */
      return <div className="n-stack">
        {running && <HandOffProgress since={h.at} />}
        {h?.state === 'failed' && <Alert tone="stop" title={`Sending to the attorney stopped while ${h.step}.`}>
          {h.error} What was done before it is kept: send it again, or finish it with the steps below.</Alert>}
        {!running && handOff && <div><CaseEmailButton caseId={c.id} mailKey="attorney" primary prefetch disabled={busy} handOff={handOff}
          label={h?.state === 'failed' ? 'Send to the attorney again' : 'Send to the attorney'} /></div>}
        {running ? null : handOff ? <Disclosure summary="Or do it step by step">{steps}</Disclosure> : steps}
      </div>;
    }
    case 'reinstating': return <Reinstate c={c} s={s} today={today} act={act} ov={ov} busy={busy} pm={pm} />;
    case 'on_hold':
      return <div><Button disabled={busy} onClick={() => ov('Take off hold early', `On hold until ${fmtDate(c.hold_until)}.`, { a: 'unhold' })}>Take off hold now…</Button></div>;
    default: return null;
  }
}

function SignedCheck({ sn, caseId }: { sn: any; caseId?: string }) {
  const b = (v: any, l: string) => <Badge tone={v ? 'ok' : 'stop'}>{v ? '' : 'No '}{l}</Badge>;
  return <div className="n-stack tight">
    <div className="n-sub">Served NTQ {sn.source === 'portal' ? 'uploaded' : 'found in Rent Manager'} {fmtDate(sn.uploaded_on)}
      {sn.source === 'portal' && caseId && <>&nbsp;· <Button size="sm" variant="ghost" onClick={async () => { const r = await caseFileUrl(caseId, 'served'); if (r.url) window.open(r.url, '_blank'); }}>Open it</Button></>}</div>
    {sn.read_at ? <div className="n-row">{b(sn.signed, 'Signed')}{b(sn.marshal_return, 'Marshal’s return')}
      {sn.served_on && <Badge tone="info">Served {fmtDate(sn.served_on)}</Badge>}</div> : null}
    {sn.problems && !sn.ok && <Alert tone="stop" title="The served copy has a problem.">{sn.problems}</Alert>}
  </div>;
}

/** The NTQ letter the portal made: open it to see, print or correct it. */
function NtqLetter({ c, act, busy }: { c: any; act: Act; busy: boolean }) {
  const l = c.letters?.ntq;
  const [open, setOpen] = useState(false);
  if (!l) return <Alert tone="warn" title="The NTQ letter is not made yet." action={{ label: 'Make the NTQ letter', onClick: () => { if (!busy) act({ a: 'make_letter' }); } }} />;
  return <>
    <div className="n-row between">
      <span className="n-stack tight"><b>Notice to Quit</b>
        <span className="n-sub">{l.owner ? `${l.owner}\u00a0· ` : ''}quit {fmtDate(l.quit_on)}{l.edited ? '\u00a0· corrected' : ''}{l.source !== 'portal' ? '\u00a0· from Rent Manager' : ''}</span></span>
      <Button onClick={() => setOpen(true)}>View, print or correct</Button>
    </div>
    {open && <LetterPreview caseId={c.id} name={c.name} letter={l} canEdit onClose={() => setOpen(false)} />}
  </>;
}

/** Uploads the served copy back from the marshal (PDF); the portal checks it is this tenant's, then reads it. */
function ServedUpload({ caseId, busy, again, size }: { caseId: string; busy: boolean; again?: boolean; size?: 'sm' }) {
  const { run: runIt } = useRun();
  const run = (fn: () => Promise<Res>) => runIt(fn).then((r) => r.ok);
  const { ask, dialog } = useReason();
  const input = useRef<HTMLInputElement>(null);
  const [up, setUp] = useState(false);
  const [held, setHeld] = useState<{ file: File; why: string } | null>(null);
  const send = async (file: File, anyway?: string) => {
    const path = `${caseId}/served-${Date.now()}.pdf`;
    const { error } = await supabaseBrowser().storage.from('collections-docs').upload(path, file, { contentType: 'application/pdf' });
    if (error) throw new Error(error.message);
    let mismatch: string | undefined;
    await run(async () => { const r = await addServedNtq(caseId, path, file.name, anyway); mismatch = (r as any).mismatch; return r; });
    setHeld(mismatch ? { file, why: mismatch } : null);
  };
  const go = async (file: File) => {
    setUp(true);
    try { await send(file); } finally { setUp(false); if (input.current) input.current.value = ''; }
  };
  const anyway = async () => {
    if (!held) return;
    const r = await ask('Attach it anyway', `The portal read that this NTQ ${held.why}. Attach it to this case and post it to Rent Manager only if you are sure it is this tenant’s.`);
    if (!r) return;
    setUp(true);
    try { await send(held.file, r.note); } finally { setUp(false); }
  };
  return <>
    {dialog}
    <input ref={input} type="file" accept="application/pdf" hidden onChange={(e) => e.target.files?.[0] && go(e.target.files[0])} />
    <DropZone what="the served NTQ" disabled={busy || up} onFile={go}>
      <Button size={size} variant={again ? 'secondary' : 'primary'} disabled={busy} busy={up} onClick={() => input.current?.click()}>{up ? 'Checking and reading…' : again ? 'Upload another copy' : 'Upload the served NTQ'}</Button>
    </DropZone>
    {held && <Alert tone="stop" title={`This NTQ ${held.why}.`} action={{ label: 'It is this tenant’s: attach anyway…', onClick: anyway }}>Nothing was attached or sent to Rent Manager.</Alert>}
  </>;
}

/**
 * The tenant's history notes in Rent Manager from two months before the NTQ, newest first, as the
 * morning read keeps them (owner, Nov 2026: deciding on the attorney needs the whole collections
 * story, not only the notes since the call list).
 */
function HistoryNotes({ c, disclosure }: { c: any; disclosure?: boolean }) {
  const notes: Array<{ at: string; category: string; text: string; file?: string }> = Array.isArray(c.auto?.history_notes) ? c.auto.history_notes : [];
  const from = c.issued_on ?? c.approved_on;
  if (!Array.isArray(c.auto?.history_notes)) {
    const empty = <p className="n-sub">The tenant’s history notes come in on the next read of Rent Manager (Read Rent Manager now, under Actions).</p>;
    return disclosure ? null : empty;
  }
  const list = notes.length === 0 ? <p className="n-sub">No history notes in Rent Manager since two months before the NTQ.</p>
    : <Timeline items={notes.map((x) => ({ when: fmtStamp(x.at), what: <>{x.category && <Badge>{x.category}</Badge>} {x.text}{x.file && x.text !== `File: ${x.file}` ? <span className="n-sub"> (file: {x.file})</span> : null}</> }))} />;
  return disclosure
    ? <Disclosure summary={`Every history note since two months before the NTQ (${notes.length})`}>{list}</Disclosure>
    : <div className="n-stack"><p className="n-sub">From Rent Manager, newest first, since {fmtDate(addDays(from, -60))} (two months before the NTQ). {lastRead(c.refreshed_at, 'Read')}.</p>{list}</div>;
}

function QuitReview({ c, s, act, ov, busy, today, noSigned, closeAs, handOff }: any) {
  const a = c.audit;
  // The notes the audit read; an audit saved with only their count (the test seed) shows none rather than failing.
  const auditNotes: any[] = Array.isArray(a?.notes) ? a.notes : [];
  const spaced = Number(a?.spacedCalls ?? a?.calls ?? 0) || 0;
  const noCallsNeeded = Boolean(a?.notNeeded) || (Number(c.owed_now ?? 1) <= 0 && !c.__hidden?.balances);
  // The PM's outreach is shown but does not hold the case back (owner's collections lead, Dec 22 2026).
  const clean = Number(c.owed_now ?? 1) > 0 && !noSigned;
  const paidUp = Number(c.owed_now ?? 1) <= 0 && !c.__hidden?.balances;
  /* Owes a little (under $1,000 or a month's rent, lowBalance): it can wait for the 11th too, not only a
     balance paid to zero (owner's collections lead, Dec 22 2026). Only to the 11th, never to a close as paid. */
  const small = !paidUp && !c.__hidden?.balances && Number(c.owed_now ?? 0) > 0 && lowBalance(c);
  /* Paid after the NTQ: wait for the 11th and look again; or, when the NTQ runs out before then,
     close as paid a week after the payment, once it can no longer come back (owner, Nov 2026). */
  const plan = paidUpPlan(c, s, today);
  const closeNow = plan.kind === 'close_after' && plan.until <= today;
  const back = c.checks?.paid_close ?? c.checks?.paid_recheck;
  const choices = paidUpChoices(c, s, today);
  const smallWait = small && choices.wait?.kind === 'recheck' ? choices.wait : null;
  return <div className="n-stack">
    {back && <Alert slim tone="info" title={c.checks?.paid_close ? `A week after the payment (${fmtDate(back.until)}).` : `Back from the ${fmtDate(back.until)} recheck.`}>
      {paidUp ? (c.checks?.paid_close ? 'The payment did not come back: close the case as paid.' : 'Still nothing owed: close it as paid, or wait for the next 11th.')
        : small ? `Owes ${fmtMoney(Number(c.owed_now))}, under $1,000 or a month's rent: wait for the next 11th, send the case to the attorney, or close it as too low.`
        : 'The tenant owes again: send the case to the attorney.'}</Alert>}
    {paidUp && !back && <Alert slim tone="ok" title="Nothing owed now: the tenant paid after the NTQ.">
      {plan.kind === 'recheck'
        ? `Not to the attorney: the case waits, not late, until ${fmtDate(plan.until)} (the 11th of next month); then the balance is checked again and it goes to the attorney only if the tenant owes.`
        : `The NTQ runs out ${fmtDate(plan.expires)}, before the 11th, so there is nothing to come back for. Close the case as paid ${closeNow ? 'now: the payment was made over a week ago' : `on ${fmtDate(plan.until)}, a week after the payment`}, once it can no longer come back and open the balance again.`}
    </Alert>}
    {a ? (
      <div className="n-stack tight">
        {/* Nothing owed: the PM has no call to make, so no missing calls are flagged (owner, Nov 2026). */}
        {noCallsNeeded ? <div className="n-row"><Badge tone="ok">No calls needed</Badge><span className="n-sub">The tenant owes nothing, so the PM had no call to make.</span></div> : <>
        <div className="n-row"><Badge tone={a.ok ? 'ok' : 'stop'}>{a.ok ? 'PM outreach done' : 'PM outreach not complete'}</Badge>
          <span className="n-sub">{a.reached ? 'The tenant was reached' : `${spaced} call attempt${spaced === 1 ? '' : 's'}`}
            {a.voicemail ? '\u00a0· voicemail' : ''}{a.text ? '\u00a0· text' : ''}{a.email ? '\u00a0· email' : ''}</span></div>
        {!a.ok && <p className="n-sub">Missing: {(a.missing ?? []).join('\u00a0· ')}</p>}</>}
        <Disclosure summary={`Notes since the call list (${auditNotes.length})`}>
          <Timeline items={auditNotes.map((x: any) => ({ when: fmtStamp(x.at), what: x.text }))} />
        </Disclosure>
        <HistoryNotes c={c} disclosure />
      </div>
    ) : <p className="n-sub">The audit runs on the next read of Rent Manager.</p>}
    {a?.phone && <p className="n-sub">Telebroad since the call list: <b>{a.phone.office_calls}</b> office call{a.phone.office_calls === 1 ? '' : 's'} ({a.phone.answered} answered), {a.phone.tenant_calls} from the tenant
      {a.phone.unlogged > 0 && <b>&nbsp;· {a.phone.unlogged} not logged in the notes</b>}.</p>}
    <p className="n-sub">Owes <b className="n-tabular">{owedOf(c, c.owed_now)}</b>{c.auto?.paid_since_ntq ? `\u00a0· paid ${fmtMoney(c.auto.paid_since_ntq)} since the NTQ` : ''}.</p>
    <div className="n-row">
      {/* Paid up: the suggested step comes first, as a button (it was a link in the banner, and was missed). */}
      {paidUp && choices.closeFirst && <Button variant="primary" disabled={busy} onClick={() => closeAs('paid')}>Close as paid…</Button>}
      {/* Back from the 11th and still paid: it can wait for the next 11th again (owner, Dec 14 2026). */}
      {paidUp && choices.wait && <Button variant={choices.closeFirst ? 'secondary' : 'primary'} disabled={busy} onClick={() => act({ a: 'paid_recheck' })}>
        {choices.wait.kind === 'recheck' ? `${back ? 'Wait for the next 11th' : 'Don’t send'}: back on ${fmtDate(choices.wait.until, { year: false })}`
          : `Close as paid on ${fmtDate(choices.wait.until, { year: false })}`}</Button>}
      {smallWait && <Button disabled={busy} onClick={() => act({ a: 'paid_recheck' })}>
        {back ? 'Wait for the next 11th' : 'Recheck on the 11th'}: back on {fmtDate(smallWait.until, { year: false })}</Button>}
      {/* One press sends it (owner's collections lead, Dec 30 2026): the email and lease are checked in the panel, and
          the ledger prep, the email and the record run on the server while the next case opens. */}
      {handOff && !paidUp ? <CaseEmailButton caseId={c.id} mailKey="attorney" label="Send to the attorney" primary prefetch={!small} disabled={busy} handOff={handOff} />
        : <Button variant={paidUp ? 'secondary' : 'primary'} disabled={busy} onClick={() => clean ? act({ a: 'attorney_go' })
          : ov('Send to the attorney anyway', noSigned ? 'There is no signed NTQ on file; the attorney needs it to file. Upload it first.'
            : 'The balance shows as paid.', { a: 'attorney_go' })}>Send to the attorney</Button>}
      <Button disabled={busy} onClick={() => ov('Hold the case', 'Look again on the date. The tenant made a case to wait.',
        (d: string) => ({ a: 'hold', until: d }), { init: addDays(today, 7), label: 'Recheck on' })}>Hold until…</Button>
      {!(paidUp && (closeNow || back)) && <Button disabled={busy} onClick={() => closeAs('paid')}>Paid: close…</Button>}
      {/* Owes, but too little for the attorney (owner, Nov 2026): closed here, kept open in Rent Manager to month end. */}
      {!paidUp && !c.__hidden?.balances && lowBalance(c) && <Button disabled={busy} onClick={() => closeAs('low_balance')}>Too low for the attorney: close…</Button>}
    </div>
  </div>;
}

function Reinstate({ c, s, today, act, ov, busy, pm }: any) {
  const l = c.letters?.reinstatement?.source === 'portal' ? c.letters.reinstatement : null;
  if (!c.reinstatement_sent_on) return <div className="n-stack">
    <p className="n-sub">Reason: {String(c.invalid_reason ?? '').replace(/[.\s]+$/, '')}. The portal makes the reinstatement letter (Rent Manager’s “{s.reinstatement_template_name}”, signed by the PM) and saves it to the tenant’s history; the PM emails it to the tenant from their own email.</p>
    {l ? <div className="n-row between">
        <span className="n-stack tight"><b>Recission Notice</b>
          <span className="n-sub">{fmtDate(l.at?.slice(0, 10))}{l.facts?.pm ? `\u00a0· signed ${l.facts.pm}` : ''}{c.rm_sync?.reinstatement_letter ? '\u00a0· in Rent Manager' : '\u00a0· not in Rent Manager yet'}</span></span>
        <Button onClick={async () => { const r = await caseFileUrl(c.id, 'reinstatement'); if (r.url) window.open(r.url, '_blank'); }}>Open the letter</Button>
      </div>
      : <Alert tone="warn" title="The reinstatement letter is not made yet." />}
    <div className="n-row">
      {(pm?.email || c.is_test) && l && <CaseEmailButton caseId={c.id} mailKey="pm_reinstatement" primary label={`Send it to ${c.manager_name ?? 'the PM'}`} />}
      <Button variant={l ? 'ghost' : 'primary'} disabled={busy} onClick={() => act({ a: 'rm_reinstatement' })}>{l ? 'Make it again' : 'Make the letter'}</Button>
    </div>
    <DateAct label="The PM emailed it" init={today} busy={busy} onGo={(d) => act({ a: 'reinstatement_sent', on: d })} />
  </div>;
  const r = reissueOn(c.reinstatement_sent_on, s)!;
  return today >= r
    ? <div><Button variant="primary" disabled={busy} onClick={() => act({ a: 'reissue' })}>Reissue a new NTQ</Button></div>
    : <div className="n-stack tight"><p className="n-sub">Letter sent {fmtDate(c.reinstatement_sent_on)}. A new NTQ can go out from {fmtDate(r)}.</p>
      <div><Button variant="ghost" onClick={() => ov('Reissue early', `The wait ends ${fmtDate(r)}.`, { a: 'reissue' })}>Reissue early…</Button></div></div>;
}

/* ------------------------------------------------------------- pieces */

function Checks({ c, list, act, ov, canEdit, busy }: { c: any; list: Check[]; act: Act; ov: any; canEdit: boolean; busy: boolean }) {
  return <div className="n-stack tight">{list.map((k) => {
    const v = checkState(c, k.key);
    const flip = () => k.auto
      ? ov(`${k.label}: ${v.done ? 'not done' : 'done'} by hand`, `Rent Manager shows this as ${checkState({ checks: {}, auto: c.auto }, k.key).done ? 'done' : 'not done'}.`, { a: 'check', key: k.key, done: !v.done })
      : act({ a: 'check', key: k.key, done: !v.done });
    return (
      <div key={k.key} className="n-row between">
        <label className="n-check"><input type="checkbox" checked={v.done} disabled={!canEdit || busy} onChange={flip} /> {k.label}</label>
        <span className="n-row">
          {v.by === 'rm' ? <Badge tone="info">Read from Rent Manager</Badge> : v.by === 'person' ? <Badge>By hand</Badge> : k.auto ? <Badge>Rent Manager: not yet</Badge> : null}
          {v.by === 'person' && k.auto && canEdit && <Button size="sm" variant="ghost"
            onClick={() => ov('Hand back to Rent Manager', 'The tick will follow Rent Manager again.', { a: 'check', key: k.key, done: null })}>Reset</Button>}
        </span>
      </div>
    );
  })}</div>;
}

/** Everything recorded for the court, read-only: filling in happens in the step above; correcting asks why. */
function CourtRecord({ c, act, canEdit, busy }: { c: any; act: Act; canEdit: boolean; busy: boolean }) {
  const { ask, dialog } = useReason();
  const ct = c.court ?? {};
  const fu = followUp(c.sent_attorney_on, ct, c.closed_on);
  const show = (x: any, v: any) => v == null || v === '' ? 'Not yet' : x.kind === 'date' ? fmtDate(v) : x.kind === 'yn' ? (String(v).toLowerCase() === 'yes' ? 'Yes' : 'No') : String(v);
  const edit = async (x: any) => {
    const had = ct[x.key] != null && ct[x.key] !== '';
    const r = await ask(had ? `Change: ${x.label}` : x.label,
      had ? `Already recorded as ${show(x, ct[x.key])}. Correct it only if it is wrong: the follow-up, the status and Rent Manager change with it.`
        : 'Add it here. The steps above fill in the dates as the case moves.',
      { date: had ? String(ct[x.key]) : '', dateLabel: x.label, kind: x.kind === 'days' ? 'number' : x.kind, optional: !had, cta: had ? 'Change it' : 'Save' });
    if (!r) return;
    act({ a: 'court', fields: { [x.key]: r.date || null }, say: `${x.label}: ${r.date ? show(x, r.date) : 'cleared'}${had ? ` (was ${show(x, ct[x.key])})` : ''}` }, r.note);
  };
  const rounds: any[] = ct.rounds ?? [];
  type Row = { key: string; label: string; value: string; field?: any };
  const rows: Row[] = [
    { key: 'docket', label: 'Docket', value: c.docket_no ?? 'Not yet' },
    { key: 'sent', label: 'Sent to the attorney', value: fmtDate(c.sent_attorney_on) },
    ...COURT_FIELDS.map((x) => ({ key: x.key, field: x, value: show(x, ct[x.key]),
      label: x.key === 'court_on' && String(ct.appeared ?? '').toLowerCase() === 'no' ? 'Date filed default judgment' : x.key === 'court_on' ? 'Court date' : x.label })),
    ...(ct.motion_kind ? [{ key: 'motion', label: 'Motion', value: `${ct.motion_kind}${ct.motion_result ? `: ${ct.motion_result}` : ''}` }] : []),
    ...(c.closed_on ? [{ key: 'closed', label: 'Case closed', value: fmtDate(c.closed_on) }] : []),
  ];
  const cols: Column<Row>[] = [
    { key: 'label', label: 'What', render: (r) => <span className="n-strong">{r.label}</span> },
    { key: 'value', label: 'Recorded', render: (r) => <span className={r.key === 'docket' ? 'n-mono' : undefined}>{r.value}</span> },
    { key: 'act', label: '', noSort: true, render: (r) => canEdit && r.field ? <Button size="sm" variant="ghost" disabled={busy} onClick={() => edit(r.field)}>{ct[r.field.key] ? 'Change…' : 'Add…'}</Button> : null },
  ];
  return (
    <div className="n-stack">
      {dialog}
      <p className="n-sub">Every legal date on this case in one place: the columns the Eviction Status sheet kept. The step above fills them in as the case advances; correct one here only if it is wrong (it asks why, and the follow-up, status and Rent Manager change with it).</p>
      <DataTable columns={cols} rows={rows} rowKey={(r) => r.key} stickyKey="coll.case.court" compact caption="The legal record" />
      {rounds.length > 0 && <Disclosure summary={`Earlier in this case (${rounds.length})`}>
        <Timeline items={rounds.map((r) => ({ when: r.ended, what: [r.court_on && `court ${fmtDate(r.court_on)}`, r.judgment_on && `judgment ${fmtDate(r.judgment_on)}`, r.execution_on && `execution ${fmtDate(r.execution_on)}`, r.motion_on && `motion ${fmtDate(r.motion_on)}`].filter(Boolean).join('\u00a0· ') }))} />
      </Disclosure>}
      <p className="n-sub">Next date to follow up: <b>{fu.date ? fmtDate(fu.date) : fu.text}</b></p>
    </div>
  );
}

/** The case's own files: the NTQ letter the portal made, the served NTQ (uploaded, or found in Rent Manager), the reinstatement letter. */
function caseFiles(c: any): Array<{ key: 'ntq' | 'served' | 'reinstatement'; title: string; on: string | null; where: 'portal' | 'rm' }> {
  const out: Array<{ key: 'ntq' | 'served' | 'reinstatement'; title: string; on: string | null; where: 'portal' | 'rm' }> = [];
  if (c.letters?.ntq?.path) out.push({ key: 'ntq', title: 'The Notice to Quit (as printed)', on: c.issued_on ?? null, where: 'portal' });
  const sn = c.signed_ntq ?? {};
  if (sn.path) out.push({ key: 'served', title: 'The served NTQ (signed, the marshal\u2019s return)', on: sn.served_on ?? sn.uploaded_on ?? null, where: 'portal' });
  else if (sn.note_id || sn.file_id) out.push({ key: 'served', title: 'The served NTQ', on: sn.served_on ?? sn.uploaded_on ?? null, where: 'rm' });
  if (c.letters?.reinstatement?.path) out.push({ key: 'reinstatement', title: 'The reinstatement letter (Recission Notice)', on: c.reinstatement_sent_on ?? null, where: 'portal' });
  return out;
}

function Docs({ c, docs, act, canEdit, busy }: any) {
  const files = caseFiles(c);
  const [up, setUp] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [offer, setOffer] = useState<any>(null);
  const input = useRef<HTMLInputElement>(null);
  const add = async (file: File) => {
    setUp(true); setMsg(null); setOffer(null);
    try {
      if (file.type !== 'application/pdf') throw new Error('Only PDFs can be added.');
      const path = `${c.id}/${crypto.randomUUID()}.pdf`;
      const { error } = await supabaseBrowser().storage.from('collections-docs').upload(path, file, { contentType: 'application/pdf' });
      if (error) throw new Error(error.message);
      const r: any = await addCourtDoc(c.id, path, file.name);
      if (!r.ok) throw new Error(r.error);
      const m = r.reading?.milestone;
      if (m?.key && m.date && (c.court?.[m.key] ?? '') !== m.date) setOffer({ ...r.reading });
      setMsg({ ok: true, text: r.reading?.summary ?? 'Added.' });
    } catch (e: any) { setMsg({ ok: false, text: String(e?.message ?? e) }); }
    finally { setUp(false); if (input.current) input.current.value = ''; }
  };
  const label = (k: string) => COURT_FIELDS.find((x) => x.key === k)?.label ?? k;
  const cols: Column<any>[] = [
    { key: 'title', label: 'Document', render: (d) => <Button size="sm" variant="ghost" onClick={async () => { const r = await courtDocUrl(d.id); if (r.url) window.open(r.url, '_blank'); }}>{d.title}</Button> },
    { key: 'filed_on', label: 'Filed', render: (d) => fmtDate(d.filed_on) },
    { key: 'summary', label: 'What it says', sortValue: (d) => d.summary?.summary ?? '', render: (d) => <span className="n-sub">{d.summary?.summary ?? ''}</span> },
  ];
  return (
    <div className="n-stack">
      {files.length > 0 && <div className="n-stack tight">
        <h3 className="n-h3">The NTQ</h3>
        {files.map((f) => <div key={f.key} className="n-row between">
          <span>{f.title}{f.on ? <span className="n-sub">&nbsp;· {fmtDate(f.on)}</span> : null}</span>
          {f.where === 'portal'
            ? <Button size="sm" variant="ghost" onClick={async () => { const r = await caseFileUrl(c.id, f.key); if (r.url) window.open(r.url, '_blank'); }}>Open</Button>
            : <span className="n-sub">In the tenant’s history in Rent Manager</span>}
        </div>)}
      </div>}
      <h3 className="n-h3">The lease, court papers and anything else</h3>
      {docs.length === 0 ? <Empty title="No other documents yet.">Add the lease, the court’s papers or anything else for this case; the portal reads each one and offers any court date it gives.</Empty>
        : <DataTable columns={cols} rows={docs} rowKey={(d) => d.id} stickyKey="coll.case.docs" compact caption="Documents" />}
      {canEdit && <div>
        <input ref={input} type="file" accept="application/pdf" hidden onChange={(e) => e.target.files?.[0] && add(e.target.files[0])} />
        <DropZone what="the document" disabled={up} onFile={add}>
          <Button busy={up} onClick={() => input.current?.click()}>{up ? 'Reading…' : '+ Add a document'}</Button>
          <span className="n-sub">or drag the PDF here</span>
        </DropZone>
      </div>}
      {msg && <Alert tone={msg.ok ? 'ok' : 'stop'} title={msg.ok ? 'Added and read.' : 'The document was not added.'}>{msg.text}</Alert>}
      {offer && <Alert tone="warn" title={<>It shows {label(offer.milestone.key)}: {fmtDate(offer.milestone.date)}</>}>
        <div className="n-stack tight">
          <span>{offer.appeared ? `Appearance: ${offer.appeared}. ` : ''}{offer.stipulation ? `Stipulation: ${offer.stipulation}.` : ''}</span>
          <div className="n-btn-group">
            <Button size="sm" variant="primary" disabled={busy} onClick={() => {
              const fields: Record<string, string | null> = { ...Object.fromEntries(COURT_FIELDS.map((x) => [x.key, c.court?.[x.key] ?? null])), [offer.milestone.key]: offer.milestone.date };
              if (offer.appeared) fields.appeared = offer.appeared; if (offer.stipulation) fields.stipulation = offer.stipulation;
              act({ a: 'court', fields }).then(() => setOffer(null));
              if (offer.docket_no && !c.docket_no) act({ a: 'docket', value: offer.docket_no });
            }}>Fill it in</Button>
            <Button size="sm" onClick={() => setOffer(null)}>Not now</Button>
          </div>
        </div>
      </Alert>}
    </div>
  );
}

/** A hand-off still marked running after ten minutes stopped without saying so (lib HAND_OFF_STALE_MS): it can be sent again. */
function handOffRunning(h: any) {
  return h?.state === 'running' && Date.now() - Date.parse(h.at) < 10 * 60_000;
}

/**
 * The one-press hand-off to the attorney for this case, or null when it can't be offered here: the case is
 * already with the attorney, the balance is hidden from this person, no attorney email is set, or posting
 * to Rent Manager is off with the ledger not prepared yet (then the steps are done one by one, as before).
 */
function handOffPlan(c: any, s: CollectionsSettings, st: string, postingOn: boolean, onDone: () => void): HandOff | null {
  if (c.sent_attorney_on || c.__hidden?.balances || !(s.attorney_email || c.is_test)) return null;
  const prepped = Boolean(c.rm_sync?.prep);
  if (!prepped && !postingOn) return null;
  const noSigned = servedNtqMissing(c, st as StageKey);
  const paid = Number(c.owed_now ?? 1) <= 0;
  return {
    steps: [
      prepped ? { text: `The ledger was prepared in Rent Manager on ${fmtDate(c.rm_sync.prep)}; it is not changed again.`, done: true }
        : { text: 'Prepares the ledger in Rent Manager: removes unpaid late fees since the NTQ, changes rent since the NTQ and the recurring charge to U&O, switches late fees off, and writes a note.' },
      { text: 'Emails the attorney the file below from Nova’s address, with a copy to you.' },
      { text: 'Records the file as sent today: the case moves to Legal cases, and the eviction in Rent Manager moves on to the attorney.' },
    ],
    missing: [noSigned && 'the signed, served NTQ', c.auto?.ssn === false && 'SSN', c.auto?.dob === false && 'date of birth'].filter(Boolean) as string[],
    reason: noSigned ? 'There is no signed NTQ on file, and the attorney needs it to file. Send without it only if the attorney already has it.'
      : paid ? 'The balance shows as paid.' : null,
    onDone,
  };
}

/** While the hand-off runs on the server: says so, and refreshes the case until it is done or stopped. */
function HandOffProgress({ since }: { since: string }) {
  const router = useRouter();
  usePoll(async () => { router.refresh(); }, 8000);
  return <Alert tone="info" role="status" title={`Being sent to the attorney (started ${fmtTime(since)}).`}>
    The ledger in Rent Manager, then the email with its files, then the record. You can go on to other cases; this page updates by itself.</Alert>;
}

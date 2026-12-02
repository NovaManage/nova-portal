'use client';

/**
 * The run sign-off: every employee paid this period, with their defaults — whether they are set
 * to get gas, their usual position and department, and the SBM properties their department covers.
 * The reviewer confirms each still holds (Correct), or asks for a change with a note. It does not
 * look for exceptions: what is odd on this fortnight's time cards is the review's rules, above it
 * (owner, Nov 23 2026). No money anywhere.
 *
 * A "Needs change" names which default is wrong — gas, position, department, properties — and keeps
 * the note (owner, Nov 23 2026). The office fixes it from here (the portal's gas and "always bill as"
 * settings, Payroll setup, or Fingercheck through its link) and marks the change done, which she
 * sees. Nothing that changes anything happens on one click: taking an answer off, changing a
 * setting and marking a change done each say what they will do and wait for a yes.
 */

import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useRun } from '@/lib/useRun';
import { answerReviewRows, fixSignOffSetting, markSignOffFixed } from '@/lib/payroll-review-actions';
import { FINGERCHECK_URL, SIGN_OFF_ASK, SIGN_OFF_FIELDS, SIGN_OFF_LABEL, SIGN_OFF_SETUP, SIGN_OFF_WHERE, fieldList, type SignOffField } from '@/lib/payroll-signoff';
import { Hidden, WithHidden } from '@/components/Hidden';
import { Confirm, TextButton, Badge, Button, Card, CardBody, CardHead, DataTable, Drawer, Empty, Field, Seg, fmtDate, fmtDateTime, useSticky, type Column } from '@/components/ui';

const firstName = (n: string | null | undefined) => (n ?? '').split(/[\s,]+/)[0] || 'someone';

export default function ConfirmRows({ runId, rows, mode, closed = false, opensOn = null, under, positionList = [] }: {
  runId: string; rows: any[]; mode: 'admin' | 'reviewer' | 'preview'; closed?: boolean;
  /** Before the sign-off opens: the day it opens (the Friday before payroll Monday). */
  opensOn?: string | null;
  /** Said right under the card's head: on the reviewer's page, her own list's count while the sign-off comes first. */
  under?: React.ReactNode;
  /** Fingercheck's positions (code and name), for the office's "always bill as". */
  positionList?: { code: string; label: string }[];
}) {
  if (opensOn) {
    return (
      <Card id="confirm">
        <CardHead title="The run sign-off" sub="Each employee’s defaults: gas, position, department and properties" actions={<Badge>Opens {fmtDate(opensOn, { year: false, weekday: true })}</Badge>} />
        <CardBody><p className="n-m0">
          Opens on {fmtDate(opensOn, { weekday: true })}, the Friday before payroll: it confirms each employee’s
          defaults still hold, so it is asked once everyone paid this fortnight is known.
        </p></CardBody>
      </Card>
    );
  }
  return <Rows runId={runId} rows={rows} mode={mode} closed={closed} under={under} positionList={positionList} />;
}

type Mine = { answer: 'correct' | 'needs_change' | null; note: string | null; fields: string[]; at: number };

function Rows({ runId, rows: rowsIn, mode, closed, under, positionList }: { runId: string; rows: any[]; mode: 'admin' | 'reviewer' | 'preview';
  closed: boolean; under?: React.ReactNode; positionList: { code: string; label: string }[] }) {
  const { run: act, busy } = useRun();
  /* An answer shows the moment it is given; the server's row takes over once it agrees. */
  const [mine, setMine] = useState<Record<string, Mine>>({});
  useEffect(() => {
    setMine((m) => Object.fromEntries(Object.entries(m).filter(([emp, v]) =>
      rowsIn.find((r) => r.emp === emp)?.answer !== v.answer && Date.now() - v.at < 15000)));
  }, [rowsIn]);
  /* The office's fix shows the moment it is made, the same way (owner, Nov 23 2026: "it should
     disappear the second I mark it as fixed"); the server's row takes over once it agrees. */
  const [fixedHere, setFixedHere] = useState<Record<string, { done: boolean; note: string | null; at: number }>>({});
  useEffect(() => {
    setFixedHere((m) => Object.fromEntries(Object.entries(m).filter(([emp, v]) =>
      Boolean(rowsIn.find((r) => r.emp === emp)?.fixedAt) !== v.done && Date.now() - v.at < 30000)));
  }, [rowsIn]);
  const rows = rowsIn.map((r) => mine[r.emp] ? { ...r, answer: mine[r.emp].answer, note: mine[r.emp].note, fields: mine[r.emp].fields,
    fixedAt: null, fixedBy: null, fixNote: null,
    answeredBy: r.answeredBy ?? 'you', answeredAt: r.answeredAt ?? new Date(mine[r.emp].at).toISOString() }
    : fixedHere[r.emp] ? { ...r, ...(fixedHere[r.emp].done
      ? { fixedAt: new Date(fixedHere[r.emp].at).toISOString(), fixedBy: 'you', fixNote: fixedHere[r.emp].note }
      : { fixedAt: null, fixedBy: null, fixNote: null }) }
    : r);
  const answer = (emps: string[], a: 'correct' | 'needs_change' | null, note: string | null, reason?: string, fields: string[] = []) =>
    act(() => answerReviewRows(runId, emps, a, note, reason, fields as SignOffField[]), true, { optimistic: () => {
      const at = Date.now();
      setMine((m) => ({ ...m, ...Object.fromEntries(emps.map((e) => [e, { answer: a, note, fields, at }])) }));
      return () => setMine((m) => Object.fromEntries(Object.entries(m).filter(([e]) => !emps.includes(e))));
    } });
  const live = mode !== 'preview' && !closed;
  const [noteFor, setNoteFor] = useState<any>(null);
  const [note, setNote] = useState('');
  const [fields, setFields] = useState<string[]>([]);
  const [undoFor, setUndoFor] = useState<any>(null);
  const [fixFor, setFixFor] = useState<string | null>(null);
  const [onlyKept, setOnly] = useSticky<'all' | 'todo' | 'change'>(`payroll.confirm.${mode}`, 'all');
  /* A link from the run names what to show: ?signoff=todo (not answered) or change (needs change). */
  const params = useSearchParams();
  useEffect(() => {
    const want = params?.get('signoff');
    if (want === 'todo' || want === 'change' || want === 'all') setOnly(want);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);
  const [bulk, setBulk] = useState(false);
  const [bulkReason, setBulkReason] = useState('');
  const answered = rows.filter((r) => r.answer).length;
  /* A change the office has marked done is off the list the moment it is (owner, Nov 23 2026): the
     filter is what is still waiting to be fixed. */
  const changes = rows.filter((r) => r.answer === 'needs_change' && !r.fixedAt).length;
  const toFix = rows.filter((r) => r.answer === 'needs_change' && !r.fixedAt).length;
  const hasProps = rows.some((r) => (r.deptProperties ?? []).length);
  /* The defaults she can name: the four, less properties when nobody's department covers an SBM property. */
  const askable = SIGN_OFF_FIELDS.filter((f) => f !== 'properties' || hasProps);
  const clean = rows.filter((r) => !r.answer);
  /* A filter is offered only when it has someone in it (owner, Nov 23 2026); one that empties
     while it is chosen falls back to everyone. */
  const counts = { all: rows.length, todo: rows.length - answered, change: changes };
  const only = counts[onlyKept] ? onlyKept : 'all';
  const shown = rows.filter((r) => only === 'all' || (only === 'todo' ? !r.answer : r.answer === 'needs_change' && !r.fixedAt));
  const filters = [
    { key: 'all' as const, label: `All ${rows.length}` },
    ...(counts.todo && answered ? [{ key: 'todo' as const, label: `Not answered ${counts.todo}` }] : []),
    ...(counts.change ? [{ key: 'change' as const, label: `To fix ${counts.change}` }] : []),
  ];

  const columns: Column<any>[] = [
    { key: 'name', label: 'Employee', render: (r) => <strong className="n-strong">{r.name}</strong> },
    { key: 'gas', label: 'Gets gas', sortValue: (r) => r.gas ?? '', render: (r) => (r.gas == null ? <Hidden />
      : r.gas === '1099' ? 'No (1099)' : r.gas === 'yes' ? 'Yes' : r.gas === 'no' ? 'No' : <span className="n-muted">Not set</span>) },
    { key: 'position', label: 'Position', sortValue: (r) => r.positions.usual, render: (r) => r.positions.usual || <span className="n-muted">None set</span> },
    { key: 'department', label: 'Department', sortValue: (r) => r.departments.usual, render: (r) => r.departments.usual || <span className="n-muted">None set</span> },
    /* Only when someone's department covers an SBM property: a column of blanks on every row says
       nothing (owner, Nov 19 2026). */
    ...(rows.some((r) => (r.deptProperties ?? []).length) ? [{ key: 'properties', label: 'SBM properties', sortValue: (r: any) => (r.deptProperties ?? []).length, render: (r: any) => (
      <div className="n-stack tight">
        {(r.deptProperties ?? []).map((d: any) => <span key={d.dept}>{d.properties.join(', ')}</span>)}
      </div>
    ) } as Column<any>] : []),
    { key: 'answer', label: 'Answer', sortValue: (r) => r.answer ?? '', render: (r) => (
      <div className="n-stack tight">
        {r.answer ? (
          <>
            <span><Badge tone={r.answer === 'correct' || r.fixedAt ? 'ok' : 'warn'}>
              {r.answer === 'correct' ? 'Correct' : `Needs change${(r.fields ?? []).length ? `: ${fieldList(r.fields)}` : ''}`}</Badge></span>
            {r.note && <span className="n-sub"><WithHidden text={r.note} /></span>}
            <span className="n-sub">{firstName(r.answeredBy)}, {fmtDateTime(r.answeredAt)}</span>
            {r.answer === 'needs_change' && (r.fixedAt
              ? <span className="n-sub"><strong className="n-strong">Done by {firstName(r.fixedBy)}</strong>, {fmtDateTime(r.fixedAt)}
                  {r.fixNote ? <>: <WithHidden text={r.fixNote} /></> : null}</span>
              : <span className="n-sub">With the office to fix</span>)}
            {live && (
              <span className="n-row">
                {mode === 'admin' && r.answer === 'needs_change' && (
                  <Button size="sm" variant={r.fixedAt ? undefined : 'primary'} disabled={busy} onClick={() => setFixFor(r.emp)}>
                    {r.fixedAt ? 'See the fix' : 'Fix…'}</Button>
                )}
                {/* Taking an answer off says what it does first (owner, Nov 23 2026). */}
                <TextButton disabled={busy} onClick={() => setUndoFor(r)}>Change answer…</TextButton>
              </span>
            )}
          </>
        ) : mode === 'preview' ? (
          // What she will be able to click, switched off here.
          <div className="n-row"><Button size="sm" disabled>Correct</Button><Button size="sm" disabled>Needs change…</Button></div>
        ) : live ? (
          <div className="n-row">
            <Button size="sm" disabled={busy} onClick={() => answer([r.emp], 'correct', null)}>Correct</Button>
            <Button size="sm" disabled={busy} onClick={() => { setNoteFor(r); setNote(''); setFields([]); }}>Needs change…</Button>
          </div>
        ) : <span><Badge tone="warn">Not answered</Badge></span>}
        {r.changedSinceAnswer && !r.answer && <span><Badge tone="warn">Changed since you confirmed</Badge></span>}
      </div>
    ) },
  ];

  const fixRow = fixFor ? rows.find((r) => r.emp === fixFor) ?? null : null;
  const who = mode === 'reviewer' ? 'your' : 'the reviewer’s';

  return (
    <Card id="confirm" clip>
      <CardHead title="The run sign-off" sub="Each employee’s defaults, for everyone paid this period"
        actions={rows.length === 0
          ? <Badge>No one to confirm yet</Badge>
          : <Badge tone={answered === rows.length ? 'ok' : 'warn'}>{answered} of {rows.length} answered</Badge>} />
      {under}
      <CardBody>
        <div className="n-stack">
          <p className="n-measure n-m0">
            These are the settings the portal uses for each person on every payroll. Answer <em>Correct</em> if they
            still hold, or <em>Needs change</em>: tick which is wrong and say what it should be.
            {mode === 'admin' && toFix > 0 && <> <strong className="n-strong">{toFix} {toFix === 1 ? 'change is' : 'changes are'} waiting for the office</strong>: open <em>Fix…</em> on the row.</>}
          </p>
          <div className="n-row">
            {filters.length > 1 && <Seg label="Show" value={only} onChange={setOnly} items={filters} />}
            {/* Never for the reviewer: she confirms row by row. An admin can, with a typed reason, and it is logged. */}
            {live && mode === 'admin' && clean.length > 0 && (
              <Button size="sm" disabled={busy} onClick={() => { setBulk(true); setBulkReason(''); }}>
                Mark the {clean.length} not answered Correct…</Button>
            )}
          </div>
        </div>
      </CardBody>
      <DataTable caption="The run sign-off" columns={columns} rows={shown} rowKey={(r) => r.emp} stickyKey={`payroll.confirm.table.${mode}`}
        attention={(r) => r.answer === 'needs_change' && !r.fixedAt}
        empty={rows.length === 0
          /* With no one on the time cards yet, "every employee is answered" read as work finished. */
          ? <Empty title="No one paid this period yet">Each person with hours on this period’s time cards is listed here to confirm.</Empty>
          : <Empty title="Nothing here">Every employee in this view is answered.</Empty>} />

      {noteFor && (
        <Drawer title={`${noteFor.name}: needs change`} context="The run sign-off" onClose={() => setNoteFor(null)}
          note="The office is told, and fixes it from the sign-off. You see on this row when it is done."
          footer={<><Button onClick={() => setNoteFor(null)}>Cancel</Button>
            <Button variant="primary" disabled={!note.trim() || !fields.length} busy={busy}
              onClick={async () => { const x = await answer([noteFor.emp], 'needs_change', note, undefined, fields); if (x.ok) { setNoteFor(null); setNote(''); setFields([]); } }}>
              Mark needs change</Button></>}>
          <div className="n-stack">
            <fieldset className="n-choices">
              <legend>What needs changing</legend>
              <div className="n-checks">
                {askable.map((f) => (
                  <label key={f} className="n-check">
                    <input type="checkbox" checked={fields.includes(f)}
                      onChange={(e) => setFields((xs) => e.target.checked ? [...xs, f] : xs.filter((x) => x !== f))} />
                    <span><strong className="n-strong">{SIGN_OFF_LABEL[f]}</strong>: {SIGN_OFF_ASK[f]}</span>
                  </label>
                ))}
              </div>
            </fieldset>
            <Field label="What it should be" htmlFor="rc-note" hint="Say what is wrong and what it should be, e.g. “Position should be Janitor, not Maintenance”.">
              <textarea id="rc-note" className="n-textarea" rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
            </Field>
          </div>
        </Drawer>
      )}

      {undoFor && (
        <Confirm title={`Take ${who} answer off for ${undoFor.name}?`} confirmLabel="Take the answer off" busy={busy}
          onClose={() => { if (!busy) setUndoFor(null); }}
          onConfirm={async () => { const x = await answer([undoFor.emp], null, null); if (x.ok) setUndoFor(null); }}>
          <div className="n-stack tight">
            <p className="n-m0">This removes {who} answer, <strong className="n-strong">{undoFor.answer === 'correct' ? 'Correct'
              : `Needs change${(undoFor.fields ?? []).length ? ` (${fieldList(undoFor.fields)})` : ''}`}</strong>, and the row goes back
              to <em>Not answered</em> until it is answered again. The sign-off is not finished while it is open.</p>
            {undoFor.answer === 'needs_change' && <p className="n-m0">The office’s request to fix it is withdrawn
              {undoFor.fixedAt ? ', and what the office marked done is kept only in the run’s history' : ''}. Nothing in Fingercheck or the portal’s settings changes.</p>}
            <p className="n-sub n-m0">Recorded in the run’s history.</p>
          </div>
        </Confirm>
      )}

      {fixRow && <FixDrawer runId={runId} row={fixRow} positionList={positionList} onClose={() => setFixFor(null)} act={act} busy={busy}
        onFixed={(done, note) => setFixedHere((m) => ({ ...m, [fixRow.emp]: { done, note, at: Date.now() } }))} />}

      {bulk && (
        <Drawer title={`Mark ${clean.length} employees Correct at once?`} context="The run sign-off" onClose={() => setBulk(false)}
          note="Recorded in the run history as a bulk action, with your reason."
          footer={<><Button onClick={() => setBulk(false)}>Cancel</Button>
            <Button variant="primary" disabled={bulkReason.trim().length < 5} busy={busy}
              onClick={async () => { const x = await answer(clean.map((r) => r.emp), 'correct', null, bulkReason); if (x.ok) setBulk(false); }}>
              Mark {clean.length} Correct</Button></>}>
          <p className="n-m0">This answers <strong>{clean.length}</strong> rows without looking at each one: {clean.slice(0, 8).map((r) => r.name).join('; ')}
            {clean.length > 8 ? '…' : ''}.</p>
          <Field label="Why it is all right to do these at once" htmlFor="rc-bulk">
            <input id="rc-bulk" className="n-input" value={bulkReason} onChange={(e) => setBulkReason(e.target.value)} />
          </Field>
        </Drawer>
      )}
    </Card>
  );
}

/** A change the office is about to make, with what it does, waiting for a yes. */
type Pending = { title: string; does: React.ReactNode; label: string; run: () => Promise<any>;
  /** Marking done or reopening finishes the row: the drawer closes. A setting goes back to the row's fixes. */
  closes?: boolean; reopens?: boolean;
  /** What the row says it was done with, until the server's copy arrives. */
  doneNote?: string | null };

/**
 * The office's side of one "Needs change" row: what the reviewer asked, field by field with where
 * each is fixed, the portal settings it can change here, Fingercheck's link for the rest, and
 * "Mark the change done". Each change first says what it will do (the drawer turns into that
 * question) and waits for a yes.
 */
function FixDrawer({ runId, row, positionList, onClose, act, busy, onFixed }: {
  runId: string; row: any; positionList: { code: string; label: string }[]; onClose: () => void;
  /** Said to the list the moment a change is marked done (or reopened), so the row moves at once. */
  onFixed: (done: boolean, note: string | null) => void;
  act: ReturnType<typeof useRun>['run']; busy: boolean;
}) {
  const [pending, setPending] = useState<Pending | null>(null);
  const [fixNote, setFixNote] = useState('');
  const usualCode = positionList.find((p) => p.label === row.positions.usual)?.code ?? '';
  const [billAs, setBillAs] = useState<string>(row.billAs ?? usualCode);
  const asked: string[] = (row.fields ?? []).length ? row.fields : [...SIGN_OFF_FIELDS];
  const labelOf = (code: string | null) => positionList.find((p) => p.code === code)?.label ?? code ?? '';
  const ten99 = row.gas === '1099';
  /* The row's gas is the setting itself (the sign-off is about defaults); hidden (null) for someone who may not see it. */
  const gasNow = row.gas === 'yes' ? 'Yes' : row.gas === 'no' ? 'No' : 'not set';
  const go = async () => {
    if (!pending) return;
    const x = await act(pending.run);
    if (x?.ok) {
      if (pending.closes) { onFixed(!pending.reopens, pending.reopens ? null : (pending.doneNote ?? null)); onClose(); }
      else setPending(null);
    }
  };

  const gasAsk = (to: 'yes' | 'no') => setPending({
    title: `Set ${row.name}’s gas to ${to === 'yes' ? 'Yes' : 'No'}?`, label: `Set gas to ${to === 'yes' ? 'Yes' : 'No'}`,
    does: <>
      <p className="n-m0">Their gas setting on Payroll setup › Employee defaults changes from <strong className="n-strong">{gasNow}</strong> to{' '}
        <strong className="n-strong">{to === 'yes' ? 'Yes' : 'No'}</strong>, for this run and every one after it.</p>
      <p className="n-m0">{to === 'yes'
        ? `The time-card review then expects gas for them and stops flagging it${ten99 ? ', though they are paid by 1099' : ''}.`
        : 'Any gas on their time card is then flagged in the review as gas that should not be paid.'}</p>
      <p className="n-m0">It does not {to === 'yes' ? 'add' : 'take off'} gas in Fingercheck: {to === 'yes'
        ? 'if gas is missing from this payroll, add it at Payroll Entry.' : 'take it off their time card there.'}</p>
      <p className="n-m0">The row is marked done and leaves the list to fix. Then load a new Preview register (Step 5) to see it on the checks.</p>
    </>,
    run: () => fixSignOffSetting(runId, row.emp, { gasEligible: to }), closes: true,
  });
  const billAsk = (code: string | null) => setPending({
    title: code ? `Always bill ${row.name} as ${labelOf(code)}?` : `Bill ${row.name} as Fingercheck has it again?`,
    label: code ? `Always bill as ${labelOf(code)}` : 'Stop billing as one position',
    does: code ? <>
      <p className="n-m0">From this run on, every hour and check line {row.name} is paid is billed as{' '}
        <strong className="n-strong">{labelOf(code)}</strong>, whatever position Fingercheck puts on the time card, until it is cleared
        on Payroll setup › Employee defaults. Contractor work is still billed as contractor work.</p>
      <p className="n-m0">This run’s bills are worked out again with it. Fingercheck is not changed: the time card and the check still say what they say.</p>
      <p className="n-m0">The row is marked done and leaves the list to fix.</p>
    </> : <>
      <p className="n-m0">{row.name} has been billed as <strong className="n-strong">{labelOf(row.billAs)}</strong> whatever Fingercheck says.
        From this run on they are billed as the position on each time card, as Fingercheck has it.</p>
      <p className="n-m0">This run’s bills are worked out again without it.</p>
    </>,
    run: () => fixSignOffSetting(runId, row.emp, { billAs: code }), closes: true,
  });
  const doneAsk = () => setPending({
    title: `Mark ${row.name}’s change done?`, label: 'Mark the change done',
    does: <>
      <p className="n-m0">This records that the office made the change the reviewer asked for ({fieldList(asked)}), with your note:</p>
      <blockquote className="n-quote n-m0">{fixNote.trim()}</blockquote>
      <p className="n-m0">The reviewer sees on her row that it is done, by you. It changes nothing in Fingercheck or the portal by itself:
        make the change first. If what she sees later is still wrong, she can answer the row again.</p>
    </>,
    run: () => markSignOffFixed(runId, row.emp, true, fixNote), closes: true, doneNote: fixNote.trim(),
  });
  const reopenAsk = () => setPending({
    title: `Reopen ${row.name}’s change?`, label: 'Reopen',
    does: <p className="n-m0">The row goes back to waiting for the office to fix it, and the reviewer no longer sees it as done. Your note is kept only in the run’s history.</p>,
    run: () => markSignOffFixed(runId, row.emp, false, null), closes: true, reopens: true,
  });

  if (pending) return (
    <Drawer title={pending.title} context={`The run sign-off · ${row.name}`} onClose={() => { if (!busy) setPending(null); }} wide
      note="Recorded in the run’s history."
      footer={<><Button onClick={() => setPending(null)} disabled={busy}>Back</Button>
        <Button variant="primary" busy={busy} onClick={go}>{pending.label}</Button></>}>
      <div className="n-stack">
        <span className="n-sub">What this will do</span>
        {pending.does}
      </div>
    </Drawer>
  );

  return (
    <Drawer title={`${row.name}: fix the sign-off`} context="The run sign-off" onClose={onClose} wide
      footer={<><Button onClick={onClose}>Close</Button>
        {row.fixedAt
          ? <Button disabled={busy} onClick={reopenAsk}>Reopen…</Button>
          : <Button variant="primary" disabled={busy || !fixNote.trim()} onClick={doneAsk}>Mark the change done…</Button>}</>}>
      <div className="n-stack">
        <div className="n-stack tight">
          <span className="n-sub">The reviewer asked, {firstName(row.answeredBy)}, {fmtDateTime(row.answeredAt)}</span>
          <span><Badge tone="warn">Needs change: {fieldList(asked)}</Badge></span>
          {row.note && <p className="n-m0"><WithHidden text={row.note} /></p>}
        </div>

        {asked.map((f) => (
          <section key={f} className="n-stack tight" aria-label={SIGN_OFF_LABEL[f as SignOffField]}>
            <h3 className="n-h3 n-m0">{SIGN_OFF_LABEL[f as SignOffField]}</h3>
            <p className="n-sub n-m0">{SIGN_OFF_WHERE[f as SignOffField]}</p>
            {f === 'gas' && (
              <div className="n-stack tight">
                <span>Gets gas: {row.gas == null ? <Hidden /> : <strong className="n-strong">{ten99 ? 'No (1099)' : gasNow}</strong>}</span>
                {row.gas != null && (
                  <div className="n-row">
                    {row.gas !== 'yes' && <Button size="sm" disabled={busy} onClick={() => gasAsk('yes')}>Set gas to Yes…</Button>}
                    {row.gas !== 'no' && !ten99 && <Button size="sm" disabled={busy} onClick={() => gasAsk('no')}>Set gas to No…</Button>}
                  </div>
                )}
              </div>
            )}
            {f === 'position' && (
              <div className="n-stack tight">
                <span>Usual position: {row.positions.usual || 'none set'}
                  {row.billAs ? <> · <strong className="n-strong">Always billed as {labelOf(row.billAs)}</strong></> : null}</span>
                {positionList.length > 0 && (
                  <div className="n-row">
                    <label className="n-sub" htmlFor={`billas-${row.emp}`}>Always bill as</label>
                    <select id={`billas-${row.emp}`} className="n-select" value={billAs} disabled={busy} onChange={(e) => setBillAs(e.target.value)}>
                      {positionList.map((p) => <option key={p.code} value={p.code}>{p.label}</option>)}
                    </select>
                    <Button size="sm" disabled={busy || !billAs || billAs === row.billAs} onClick={() => billAsk(billAs)}>Set…</Button>
                    {row.billAs && <TextButton disabled={busy} onClick={() => billAsk(null)}>Bill as Fingercheck has it…</TextButton>}
                  </div>
                )}
              </div>
            )}
            {f === 'department' && <span>Usual department: {row.departments.usual || 'none set'}</span>}
            {f === 'properties' && <span>{(row.deptProperties ?? []).length
              ? (row.deptProperties ?? []).map((d: any) => `${d.dept} covers ${d.properties.join(', ')}`).join('; ')
              : 'Their department covers no SBM property'}</span>}
            <span className="n-row">
              {SIGN_OFF_SETUP[f as SignOffField] && <a className="n-link" href={SIGN_OFF_SETUP[f as SignOffField]!.href}>{SIGN_OFF_SETUP[f as SignOffField]!.label}</a>}
              {f !== 'properties' && <a className="n-link" href={FINGERCHECK_URL} target="_blank" rel="noreferrer">Open Fingercheck ↗</a>}
            </span>
          </section>
        ))}

        {row.fixedAt ? (
          <div className="n-stack tight">
            <span><Badge tone="ok">Done</Badge> {firstName(row.fixedBy)}, {fmtDateTime(row.fixedAt)}</span>
            {row.fixNote && <p className="n-m0"><WithHidden text={row.fixNote} /></p>}
          </div>
        ) : (
          <Field label="What was changed" htmlFor={`fix-${row.emp}`}
            hint="Kept on the row and in the run’s history, e.g. “Moved the 11/14 punches to SBM janitor in Fingercheck”. The reviewer sees that it is done; a typed note is shown only to people who see every pay figure.">
            <textarea id={`fix-${row.emp}`} className="n-textarea" rows={2} value={fixNote} onChange={(e) => setFixNote(e.target.value)} />
          </Field>
        )}
      </div>
    </Drawer>
  );
}

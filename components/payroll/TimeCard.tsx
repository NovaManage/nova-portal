'use client';

/**
 * One person's time card, opened from the time-card review (owner, Nov 23 2026): the reviewer reads the
 * punches, notes and hours here instead of finding the person in Fingercheck, because Fingercheck has
 * no address that opens one person's card.
 *
 * Laid out as Fingercheck's Time Card is (DESIGN.md, Day grid): In and Out, Work, Break, Meal and
 * Total time, Scheduled time and Punch errors; Total hours and each earning; the hours by department,
 * job position and job; absences, deductions and notes; and the pay period's totals under it. A punch,
 * the schedule, the day's exceptions, its hours, an absence or a note opens its detail in a window, as
 * on Fingercheck. Hours only: nothing here carries pay (lib/payroll-timecard).
 */

import { plainError } from '@/lib/plain-error';
import { useCallback, useEffect, useState } from 'react';
import { openTimeCard } from '@/lib/payroll-timecard-actions';
import { savePunch, deletePunch } from '@/lib/payroll-punch-actions';
import { inputFromPunch, PUNCH_TYPES, type PunchInput } from '@/lib/payroll-punch';
import { useToast } from '@/components/Toast';
import type { TimeCard as Card_, TcDay, TcPunch } from '@/lib/payroll-timecard';
import { todayNY } from '@/lib/dates';
import {
  Alert, Button, Card, CardBody, CardHead, Confirm, DataTable, DayCell, DayGrid, DayStack, Dialog, DL, Drawer, Field, Skeleton, fmtDateTime, type DayGridRow,
} from '@/components/ui';

export type TimeCardFlag = { date: string | null; rule: string; detail: string; state: string };

const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "Thu, Nov 12" for a YYYY-MM-DD day. */
const dayLabel = (d: string) => {
  const t = new Date(`${d}T12:00:00Z`);
  return `${WEEKDAY[t.getUTCDay()]}, ${MONTH[t.getUTCMonth()]} ${t.getUTCDate()}`;
};
/** "8:06 AM" for a Fingercheck local time ("2026-11-12T08:06:00"), with no time-zone shift: it is already New York's. */
const clock = (v: string | null | undefined) => {
  const m = /T(\d{2}):(\d{2})/.exec(v ?? '');
  if (!m) return '';
  const h = Number(m[1]);
  return `${h % 12 === 0 ? 12 : h % 12}:${m[2]} ${h < 12 ? 'AM' : 'PM'}`;
};
/* Hours, not money: a day cell with no time stays blank, as on the Fingercheck card the office reads it
   beside. A single figure said in words (the drawer) shows 0.00, since zero there is a value (`hrsSaid`). */
const hrs = (n: number | null | undefined) => (n ? n.toFixed(2) : '');
const hrsSaid = (n: number | null | undefined) => Number(n ?? 0).toFixed(2);
/** "SP27 – 166 Collins St", or the code alone when its name says nothing more. */
const withName = (code: string, name: string | null | undefined) => (name && name !== code ? `${code} – ${name}` : code);

type Detail =
  | { kind: 'punch'; p: TcPunch }
  | { kind: 'add'; date: string; type: string }
  | { kind: 'edit'; p: TcPunch }
  | { kind: 'schedule' | 'hours' | 'absence' | 'errors' | 'notes'; d: TcDay };

export default function TimeCard({ runId, emp, name, flags, onClose }: {
  runId: string; emp: string; name: string; flags: TimeCardFlag[]; onClose: () => void;
}) {
  const [res, setRes] = useState<Awaited<ReturnType<typeof openTimeCard>> | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const load = useCallback(() => openTimeCard(runId, emp)
    .catch(() => ({ ok: false as const, error: 'The time card could not be read. Try again in a moment.' })), [runId, emp]);
  useEffect(() => {
    let live = true;
    load().then((r) => { if (live) setRes(r); });
    return () => { live = false; };
  }, [load]);

  const card = res && res.ok ? res.card : null;
  /* Punches are changed here only by someone allowed to, and only while the server sends changes to
     Fingercheck (lib/payroll-punch-actions checks both again). */
  const editable = Boolean(res && res.ok && res.canEdit && res.editsOn);
  const switchedOff = Boolean(res && res.ok && res.canEdit && !res.editsOn);
  const changed = async () => { setDetail(null); setRes(await load()); };
  const toast = useToast();
  /* Delete from the punch's read view (owner, Nov 23 2026), after asking. The error, if any, is the window's to show. */
  const removePunch = async (p: TcPunch): Promise<string | null> => {
    if (!p.id) return 'This punch came from the last pull, which does not carry Fingercheck’s id for it, so it can’t be deleted from here.';
    const r = await deletePunch(runId, emp, p.id);
    if (r.ok === false) return r.error;
    toast(r.message);
    await changed();
    return null;
  };
  const title = card ? `${card.employee.name} – ${card.employee.number}` : name;
  const context = card ? `Time card, ${dayLabel(card.start)} – ${dayLabel(card.end)}, ${card.end.slice(0, 4)}` : 'Time card';

  return (
    <Drawer wide="full" title={title} context={context} onClose={onClose} label={`${name}’s time card`}
      note={card ? fresh(card, res && res.ok ? res.ms : 0) : undefined}
      footer={editable && card ? <Button onClick={() => setDetail({ kind: 'add', date: firstDay(card), type: 'In' })}>Add a punch</Button> : undefined}>
      {!res && <><Skeleton lines={2} /><Skeleton block /></>}
      {res && res.ok === false && <Alert tone="stop" title="The time card could not be opened.">{res.error}</Alert>}
      {switchedOff && <Alert tone="info" title="Punches can’t be changed from here yet.">Changing punches in Fingercheck is switched off on this server, so the card is read only. Fix punches in Fingercheck for now.</Alert>}
      {card && <Grid card={card} flags={flags} open={setDetail} editable={editable} />}
      {card && <Totals card={card} />}
      {/* A punch opens read first (owner, Nov 23 2026); Edit turns it into the form, and Cancel goes back. */}
      {detail && card && (detail.kind === 'add' || detail.kind === 'edit')
        ? <PunchForm runId={runId} emp={emp} card={card} detail={detail} onChanged={changed}
            onClose={() => setDetail(detail.kind === 'edit' ? { kind: 'punch', p: detail.p } : null)} />
        : detail && card && <DetailWindow detail={detail} card={card} flags={flags} onClose={() => setDetail(null)}
            onEdit={editable ? (p) => setDetail({ kind: 'edit', p }) : undefined}
            onDelete={editable ? removePunch : undefined} />}
    </Drawer>
  );
}

/** The day an added punch starts on: today when it is in the period, else the period's first day. */
function firstDay(card: Card_) {
  const t = todayNY();
  return t >= card.start && t <= card.end ? t : card.start;
}

/** Where the card came from, said once under it. */
function fresh(card: Card_, ms: number) {
  if (card.source === 'live') {
    const gaps = card.gaps.length ? ` The ${card.gaps.join(' and ')} did not come in time, so ${card.gaps.length === 1 ? 'it is' : 'they are'} from the last pull.` : '';
    return `Read from Fingercheck just now (${(ms / 1000).toFixed(1)} s).${gaps}`;
  }
  return card.liveProblem
    ? `From the Fingercheck pull of ${fmtDateTime(card.readAt)}: the punches could not be read live. ${card.liveProblem}.`
    : `From the Fingercheck pull of ${fmtDateTime(card.readAt)}. The portal is not reading Fingercheck live here.`;
}

function Grid({ card, flags, open, editable }: { card: Card_; flags: TimeCardFlag[]; open: (d: Detail) => void; editable: boolean }) {
  const today = todayNY();
  const byDate = new Map(card.days.map((d) => [d.date, d]));
  const day = (k: string) => byDate.get(k)!;
  const errorsOn = (k: string) => flags.filter((f) => f.date === k);
  const pairsMax = Math.max(1, ...card.days.map((d) => d.pairs.length));
  const n = card.names;
  const keysOf = (f: (d: TcDay) => Record<string, number>) => [...new Set(card.days.flatMap((d) => Object.keys(f(d))))].filter(Boolean).sort();

  const punchCell = (p: TcPunch | null | undefined, side: 'in' | 'out') =>
    p ? <DayCell label={`${side === 'in' ? 'In' : 'Out'} punch, ${dayLabel(p.date)}, ${clock(p.time)}`} edited={p.edited}
      onClick={() => open({ kind: 'punch', p })}>{clock(p.time)}</DayCell> : null;

  /* A missing punch: words, or for someone who may change punches, the way to add it. */
  const missing = (k: string, type: 'In' | 'Out') => (editable
    ? <DayCell warn label={`Add the missing ${type.toLowerCase()} punch, ${dayLabel(k)}`} onClick={() => open({ kind: 'add', date: k, type })}>Missing</DayCell>
    : 'Missing');

  const rows: DayGridRow[] = [];
  for (let i = 0; i < pairsMax; i++) {
    const nth = pairsMax > 1 ? ` ${i + 1}` : '';
    rows.push({ key: `in${i}`, label: `In${nth}`,
      tone: (k) => (day(k).pairs[i]?.in ? 'in' : day(k).pairs[i] ? 'warn' : undefined),
      cell: (k) => { const pr = day(k).pairs[i]; return pr ? (pr.in ? punchCell(pr.in, 'in') : missing(k, 'In')) : null; } });
    rows.push({ key: `out${i}`, label: `Out${nth}`,
      tone: (k) => (day(k).pairs[i]?.out ? 'out' : day(k).pairs[i] ? 'warn' : undefined),
      cell: (k) => { const pr = day(k).pairs[i]; return pr ? (pr.out ? punchCell(pr.out, 'out') : missing(k, 'Out')) : null; } });
  }
  rows.push({ key: 'g-total', group: 'Total time' },
    { key: 'work', label: 'Work time', cell: (k) => hrs(day(k).work) },
    { key: 'break', label: 'Break time', cell: (k) => hrs(day(k).brk) },
    { key: 'meal', label: 'Meal time', cell: (k) => hrs(day(k).meal) },
    { key: 'total', label: 'Total time', cell: (k) => hrs(day(k).total) },
    { key: 'sched', label: 'Scheduled time', cell: (k) => (day(k).scheduled ? <DayCell label={`Schedule, ${dayLabel(k)}`}
      onClick={() => open({ kind: 'schedule', d: day(k) })}>{hrs(day(k).scheduled)}</DayCell> : null) },
    { key: 'errors', label: 'Punch errors', cell: (k) => {
      const e = errorsOn(k);
      if (!e.length) return null;
      return <DayCell warn label={`Exceptions, ${dayLabel(k)}`} onClick={() => open({ kind: 'errors', d: day(k) })}>
        {e.length === 1 ? e[0].rule : `${e.length} errors`}</DayCell>;
    } },
    { key: 'g-hours', group: 'Accumulated hours' },
    { key: 'hours', label: 'Total hours', cell: (k) => (day(k).totalHours ? <DayCell label={`Hours, ${dayLabel(k)}`}
      onClick={() => open({ kind: 'hours', d: day(k) })}>{hrs(day(k).totalHours)}</DayCell> : null) });
  for (const code of keysOf((d) => d.byEarning)) {
    const name = card.totals.byEarning.find((e) => e.code === code)?.name ?? code;
    rows.push({ key: `earn-${code}`, label: name, cell: (k) => hrs(day(k).byEarning[code]) });
  }
  const section = (key: string, label: string, f: (d: TcDay) => Record<string, number>, names: Record<string, string>) => {
    const ks = keysOf(f);
    if (!ks.length) return;
    rows.push({ key: `g-${key}`, group: label });
    for (const c of ks) rows.push({ key: `${key}-${c}`, label: names[c] || c, title: names[c] ? `${names[c]} (${c})` : c, cell: (k) => hrs(f(day(k))[c]) });
  };
  section('dept', 'Department', (d) => d.byDepartment, n.departments);
  section('pos', 'Job positions', (d) => d.byPosition, n.positions);
  section('job', 'Job', (d) => d.byJob, n.jobs);
  const absenceCodes = [...new Set(card.days.flatMap((d) => d.absences.map((a) => a.code)))].sort();
  if (absenceCodes.length) {
    rows.push({ key: 'g-abs', group: 'Absence' });
    for (const c of absenceCodes) {
      const nameOf = card.days.flatMap((d) => d.absences).find((a) => a.code === c)?.name ?? c;
      rows.push({ key: `abs-${c}`, label: nameOf, cell: (k) => {
        const h = day(k).absences.filter((a) => a.code === c).reduce((a, x) => a + x.hours, 0);
        return h ? <DayCell label={`${nameOf}, ${dayLabel(k)}`} onClick={() => open({ kind: 'absence', d: day(k) })}>{hrs(h)}</DayCell> : null;
      } });
    }
  }
  if (card.days.some((d) => d.deduction)) {
    rows.push({ key: 'g-ded', group: 'Deductions' }, { key: 'ded', label: 'Break', cell: (k) => hrs(day(k).deduction) });
  }
  rows.push({ key: 'g-notes', group: 'Notes' }, { key: 'notes', label: 'Notes', cell: (k) => {
    const ns = day(k).notes;
    return ns.length ? <DayCell label={`Notes, ${dayLabel(k)}`} onClick={() => open({ kind: 'notes', d: day(k) })}>
      {ns.length === 1 ? 'Note' : `${ns.length} notes`}</DayCell> : null;
  } });

  return <DayGrid caption={`${card.employee.name}’s time card`} rows={rows}
    days={card.days.map((d) => ({ key: d.date, label: dayLabel(d.date), today: d.date === today }))} />;
}

function Totals({ card }: { card: Card_ }) {
  const t = card.totals;
  const f = (n: number) => n.toFixed(2);
  return (
    <div className="n-grid c3">
      <Card><CardHead level={3} title="Time total" /><CardBody><DL items={[
        { label: 'Worked time', value: f(t.worked), mono: true }, { label: 'Break time', value: f(t.brk), mono: true },
        { label: 'Meal time', value: f(t.meal), mono: true }, { label: 'Deduction time', value: f(t.deduction), mono: true },
        { label: 'Scheduled time', value: f(t.scheduled), mono: true }, { label: 'Total', value: f(t.total), mono: true },
      ]} /></CardBody></Card>
      <Card><CardHead level={3} title="Total by type" /><CardBody><DL items={[
        { label: 'Working hours', value: f(t.working), mono: true }, { label: 'Absence hours', value: f(t.absence), mono: true },
        { label: 'Total paid hours', value: f(t.paid), mono: true },
      ]} /></CardBody></Card>
      <Card><CardHead level={3} title="Total by earning" /><CardBody><DL items={[
        ...t.byEarning.map((e) => ({ label: e.name, value: f(e.hours), mono: true })),
        { label: 'Total', value: f(t.paid), mono: true },
      ]} /></CardBody></Card>
    </div>
  );
}

function DetailWindow({ detail, card, flags, onClose, onEdit, onDelete }: {
  detail: Detail; card: Card_; flags: TimeCardFlag[]; onClose: () => void; onEdit?: (p: TcPunch) => void;
  onDelete?: (p: TcPunch) => Promise<string | null>;
}) {
  const n = card.names;
  if (detail.kind === 'punch') return <PunchView p={detail.p} card={card} onClose={onClose} onEdit={onEdit} onDelete={onDelete} />;
  if (detail.kind === 'add' || detail.kind === 'edit') return null;   // PunchForm's
  const d = detail.d;
  const when = dayLabel(d.date);
  if (detail.kind === 'schedule') {
    return <Dialog title={`Schedule, ${when}`} onClose={onClose}>
      <DL items={d.schedule.map((s, i) => ({ label: d.schedule.length > 1 ? `Shift ${i + 1}` : 'Shift', value: `${clock(s.start)} – ${clock(s.end)}` }))
        .concat([{ label: 'Scheduled time', value: hrsSaid(d.scheduled) }])} />
    </Dialog>;
  }
  if (detail.kind === 'errors') {
    return <Dialog title={`Exceptions, ${when}`} onClose={onClose}>
      <DL items={flags.filter((f) => f.date === d.date).map((f) => ({ label: f.rule, value: <>{f.detail}<div className="n-sub">{f.state}</div></> }))} />
    </Dialog>;
  }
  if (detail.kind === 'hours') {
    /* As Fingercheck's Employee Paid Hour window: each line of the day, hours only (no rate or amount). */
    const rows = d.paid.map((l, i) => ({ ...l, i }));
    return <Dialog wide title={`Paid hours, ${when}`} onClose={onClose}>
      <DataTable caption={`Paid hours, ${when}`} rowKey={(r) => String(r.i)} rows={rows} compact cards={false}
        columns={[
          { key: 'type', label: 'Type', render: (r) => (r.absence ? 'Absence' : 'Worked') },
          { key: 'name', label: 'Pay type', render: (r) => withName(r.code, r.name) },
          { key: 'hours', label: 'Hours', kind: 'num', render: (r) => r.hours.toFixed(2), total: <span className="n-strong">{d.totalHours.toFixed(2)}</span> },
          { key: 'department', label: 'Department', render: (r) => (r.department ? withName(r.department, n.departments[r.department]) : null) },
          { key: 'position', label: 'Job position', render: (r) => (r.position ? withName(r.position, n.positions[r.position]) : null) },
          { key: 'job', label: 'Job', render: (r) => (r.job ? withName(r.job, n.jobs[r.job]) : null) },
          { key: 'note', label: 'Note', render: (r) => r.note },
        ]} totalsLabel={() => 'Total'} />
    </Dialog>;
  }
  if (detail.kind === 'absence') {
    return <Dialog title={`Absence, ${when}`} onClose={onClose}>
      <DL items={d.absences.map((a) => ({ label: a.name, value: `${a.hours.toFixed(2)} hours${a.status ? ` · ${a.status}` : ''}` }))} />
    </Dialog>;
  }
  return <Dialog title={`Notes, ${when}`} onClose={onClose}>
    <DL items={d.notes.map((t, i) => ({ label: d.notes.length > 1 ? `Note ${i + 1}` : 'Note', value: t }))} />
  </Dialog>;
}

/**
 * A punch, changed or added, as Fingercheck's Clock Punch window has it: the day, the time, the type,
 * department, job position, job and task, and a note. Sent to Fingercheck when saved
 * (lib/payroll-punch-actions), and the card read again.
 */
function PunchForm({ runId, emp, card, detail, onClose, onChanged }: {
  runId: string; emp: string; card: Card_; detail: Detail; onClose: () => void; onChanged: () => void;
}) {
  const toast = useToast();
  const existing = detail.kind === 'edit' ? detail.p : null;
  const [v, setV] = useState<PunchInput>(() => existing ? inputFromPunch(existing)
    : { date: detail.kind === 'add' ? detail.date : card.start, time: '', type: detail.kind === 'add' ? detail.type : 'In',
      department: null, position: null, job: null, task: null, note: null });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const set = (k: keyof PunchInput) => (e: { target: { value: string } }) => setV((x) => ({ ...x, [k]: e.target.value }));
  const n = card.names;
  /* The lists to choose from: every code the run knows, and the punch's own even if it is not among them. */
  const options = (names: Record<string, string>, current: string | null | undefined) =>
    [...new Set([...(current ? [current] : []), ...Object.keys(names)])].sort()
      .map((c) => <option key={c} value={c}>{withName(c, names[c])}</option>);
  const finish = (r: Awaited<ReturnType<typeof savePunch>>) => {
    setBusy(false);
    if (r.ok === false) { setError(r.error); return; }
    /* Fingercheck took it. Not seen on the card yet is not a success to show in green: the run page says it
       too, for a day, until a read shows it (lib/payroll-guide backgroundIssues). */
    toast(r.message, (r as any).verified !== false);
    onChanged();
  };
  const save = async () => { setBusy(true); setError(null); finish(await savePunch(runId, emp, v, existing?.id ?? null)); };
  const remove = async () => { setAsking(false); setBusy(true); setError(null); finish(await deletePunch(runId, emp, existing!.id!)); };
  const id = (k: string) => `pf-${k}`;
  const title = existing ? `${existing.type} punch, ${dayLabel(existing.date)}` : 'Add a punch';

  return (
    <>
      <Dialog title={title} onClose={onClose} footer={<>
        {existing?.id && <Button variant="quiet-danger" disabled={busy} onClick={() => setAsking(true)}>Delete</Button>}
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="primary" busy={busy} disabled={Boolean(existing && !existing.id)} onClick={save}>{existing ? 'Save in Fingercheck' : 'Add in Fingercheck'}</Button>
      </>}>
        {error && <Alert tone="stop" title="Nothing was changed.">{plainError(error)}</Alert>}
        {existing && !existing.id && <Alert tone="warn" title="This punch can’t be changed from here.">The card came from the last pull, which does not carry Fingercheck’s id for the punch. Open the card again when Fingercheck answers.</Alert>}
        <div className="n-form-grid">
          <Field label="Punch date" htmlFor={id('date')}>
            <select id={id('date')} className="n-select" value={v.date} onChange={set('date')}>
              {card.days.map((d) => <option key={d.date} value={d.date}>{dayLabel(d.date)}</option>)}
            </select>
          </Field>
          <Field label="Punch time" htmlFor={id('time')} hint={existing && existing.actual !== existing.time ? `Punched at ${clock(existing.actual)}` : undefined}>
            <input id={id('time')} className="n-input" type="time" value={v.time} onChange={set('time')} required />
          </Field>
          <Field label="Punch type" htmlFor={id('type')}>
            <select id={id('type')} className="n-select" value={v.type} onChange={set('type')}>
              {PUNCH_TYPES.map((t) => <option key={t}>{t}</option>)}
            </select>
          </Field>
          <Field label="Department" htmlFor={id('dept')} optional>
            <select id={id('dept')} className="n-select" value={v.department ?? ''} onChange={set('department')}>
              <option value="">Their usual</option>{options(n.departments, v.department)}
            </select>
          </Field>
          <Field label="Job position" htmlFor={id('pos')} optional>
            <select id={id('pos')} className="n-select" value={v.position ?? ''} onChange={set('position')}>
              <option value="">Their usual</option>{options(n.positions, v.position)}
            </select>
          </Field>
          <Field label="Job" htmlFor={id('job')} optional>
            <select id={id('job')} className="n-select" value={v.job ?? ''} onChange={set('job')}>
              <option value="">No job</option>{options(n.jobs, v.job)}
            </select>
          </Field>
          <Field label="Task" htmlFor={id('task')} optional>
            <input id={id('task')} className="n-input" value={v.task ?? ''} onChange={set('task')} />
          </Field>
          {existing?.source && <Field label="Punch source"><span>{existing.source}</span></Field>}
          <Field label="Note" htmlFor={id('note')} optional className="span-2">
            <textarea id={id('note')} className="n-textarea" rows={3} maxLength={1000} value={v.note ?? ''} onChange={set('note')} />
          </Field>
        </div>
      </Dialog>
      {asking && <Confirm danger title="Delete this punch in Fingercheck?" confirmLabel="Delete the punch" busy={busy}
        onConfirm={remove} onClose={() => setAsking(false)}>
        {`${existing!.type} at ${clock(existing!.time)} on ${dayLabel(existing!.date)} comes off ${card.employee.name}’s time card in Fingercheck.`}
      </Confirm>}
    </>
  );
}

/**
 * A punch, read first (owner, Nov 23 2026): its details, and for someone who may change punches, Delete
 * (asks first) and Edit. Delete is here as well as on the form, so a stray punch goes in two clicks.
 */
function PunchView({ p, card, onClose, onEdit, onDelete }: {
  p: TcPunch; card: Card_; onClose: () => void; onEdit?: (p: TcPunch) => void; onDelete?: (p: TcPunch) => Promise<string | null>;
}) {
  const n = card.names;
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const remove = async () => { setAsking(false); setBusy(true); setError(null); const e = await onDelete!(p); setBusy(false); if (e) setError(e); };
  const footer = onEdit || onDelete ? <>
    {onDelete && <Button variant="quiet-danger" disabled={busy || !p.id} onClick={() => setAsking(true)}>Delete</Button>}
    <Button onClick={onClose} disabled={busy}>Close</Button>
    {onEdit && <Button variant="primary" disabled={busy} onClick={() => onEdit(p)}>Edit</Button>}
  </> : undefined;
  return (
    <>
      <Dialog title={`${p.type} punch, ${dayLabel(p.date)}`} onClose={onClose} footer={footer}>
        {error && <Alert tone="stop" title="Nothing was changed.">{plainError(error)}</Alert>}
        {busy && <p className="n-sub n-m0">Deleting in Fingercheck…</p>}
        <DL items={[
          { label: 'Punch time', value: clock(p.time) },
          p.actual !== p.time && { label: 'Actual time', value: `${clock(p.actual)} (rounded to ${clock(p.time)})` },
          { label: 'Punch type', value: p.type },
          p.department && { label: 'Department', value: withName(p.department, n.departments[p.department]) },
          p.position && { label: 'Job position', value: withName(p.position, n.positions[p.position]) },
          p.job && { label: 'Job', value: withName(p.job, p.jobName ?? n.jobs[p.job]) },
          p.task && { label: 'Task', value: p.task },
          p.source && { label: 'Punch source', value: p.source },
          p.note && { label: 'Note', value: p.note },
          p.edited && { label: 'Edited', value: 'Yes, changed in Fingercheck after it was punched' },
        ]} />
      </Dialog>
      {asking && <Confirm danger title="Delete this punch in Fingercheck?" confirmLabel="Delete the punch" busy={busy}
        onConfirm={remove} onClose={() => setAsking(false)}>
        {`${p.type} at ${clock(p.time)} on ${dayLabel(p.date)} comes off ${card.employee.name}’s time card in Fingercheck.`}
      </Confirm>}
    </>
  );
}

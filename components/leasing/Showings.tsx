'use client';

import { useEffect, useState } from 'react';
import type { Showing, UnitChoice } from '@/lib/leasing-data';
import { bookShowing, changeShowing, dayForBooking, setShowingStatus, type BusyTime } from '@/lib/leasing-showing-actions';
import { freeSlots, hoursLabel, weekdayOf, type Hours, type Slot } from '@/lib/leasing-contacts-core';
import { useAct } from '@/components/leasing/useAct';
import { Alert, Badge, Button, Drawer, Field, fmtDate, fmtTime, type Tone } from '@/components/ui';

export const SHOWING_LABEL: Record<Showing['status'], string> = { booked: 'Booked', showed: 'Shown', no_show: 'Didn’t come', cancelled: 'Cancelled' };
export const SHOWING_TONE: Record<Showing['status'], Tone> = { booked: 'plum', showed: 'ok', no_show: 'warn', cancelled: 'neutral' };

const nyDay = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(iso));
const nyTime = (iso: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));

/** "Wed, Dec 9, 2:30 PM to 3:00 PM" */
export function showingWhen(s: Pick<Showing, 'starts_at' | 'ends_at'>): string {
  return `${fmtDate(nyDay(s.starts_at))}, ${fmtTime(s.starts_at)} to ${fmtTime(s.ends_at)}`;
}

/** What a showing needs from the person: a result once its time has come. */
export function ShowingActions({ s, canEdit }: { s: Showing; canEdit: boolean }) {
  const { run, busy } = useAct();
  if (!canEdit || s.status !== 'booked') return null;
  const started = Date.parse(s.starts_at) <= Date.now() + 30 * 60_000;
  return (
    <div className="n-row">
      {started && <Button size="sm" busy={busy} onClick={() => run(() => setShowingStatus(s.id, 'showed'))}>Shown</Button>}
      {started && <Button size="sm" busy={busy} onClick={() => run(() => setShowingStatus(s.id, 'no_show'))}>Didn’t come</Button>}
      <Button size="sm" variant="ghost" busy={busy} onClick={() => run(() => setShowingStatus(s.id, 'cancelled'))}>Cancel it</Button>
    </div>
  );
}

type Agent = { id: string; name: string; property_ids: string[]; hours?: Hours };

/**
 * An agent's free showing times on a day (owner, Dec 7 2026: "an option to see only available slots"):
 * their working hours, less their own showings and the leasing calendar's busy blocks (other agents'
 * showings don't take their time). The showing being moved doesn't count against itself.
 */
export function agentFree(a: Agent | undefined, day: string, busy: BusyTime[], minutes: number, skip?: string | null): Slot[] {
  if (!a?.hours) return [];
  const taken = busy.filter((b) => b.showing_id !== skip && (!b.showing_id || b.agent_id === a.id));
  return freeSlots(a.hours, day, taken, { minutes, now: new Date() });
}

/**
 * Book a showing, or move one: the day and time (New York), how long, the agent and the unit. The day's
 * busy times are shown from the leasing calendar (the agents' own calendars are synced into it) and the
 * portal's other showings, so a clash is seen before booking; booking over one asks first.
 */
export function ShowingDrawer({ leadId, showing, agents, units, propertyId, defaultAgent, minutes, onClose }: {
  leadId: string; showing?: Showing | null; agents: Agent[]; units: UnitChoice[]; propertyId: string | null; defaultAgent: string | null;
  minutes: number; onClose: () => void;
}) {
  const { run, busy } = useAct();
  const today = nyDay(new Date().toISOString());
  const [f, setF] = useState({
    date: showing ? nyDay(showing.starts_at) : today, time: showing ? nyTime(showing.starts_at) : '',
    minutes: showing ? Math.round((Date.parse(showing.ends_at) - Date.parse(showing.starts_at)) / 60_000) : minutes,
    agent_id: showing?.agent_id ?? defaultAgent ?? '', unit_id: showing?.unit_id ?? '', note: showing?.note ?? '',
  });
  const [error, setError] = useState<string | null>(null);
  const [clash, setClash] = useState<string | null>(null);
  const [day, setDay] = useState<{ busy: BusyTime[]; calendar: boolean } | null>(null);

  useEffect(() => {
    let live = true;
    setDay(null);
    dayForBooking(f.date).then((r) => { if (live && r.ok) setDay({ busy: r.busy, calendar: r.calendar }); });
    return () => { live = false; };
  }, [f.date]);

  const mine = units.filter((u) => propertyId && u.property_id === propertyId);
  const rest = units.filter((u) => !mine.includes(u));
  const covering = propertyId ? agents.filter((a) => a.property_ids.includes(propertyId)) : [];
  const save = async (anyway = false) => {
    setError(null);
    const x = { lead_id: leadId, ...f, agent_id: f.agent_id || null, unit_id: f.unit_id || null, anyway };
    const r = await run(() => (showing ? changeShowing(showing.id, x) : bookShowing(x)), { quiet: true });
    if (r?.ok) onClose();
    else if (r && r.ok === false) { if (r.clash) setClash(r.error); else setError(r.error); }
  };
  const unitLabel = (u: UnitChoice) => `${u.name}${u.shape ? ` (${u.shape})` : ''}${u.status === 'notice' ? ', on notice' : ''}`;

  return (
    <Drawer title={showing ? 'Move the showing' : 'Book a showing'} context="On the leasing calendar, with the agent invited" onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button>
        {clash ? <Button variant="primary" busy={busy} onClick={() => save(true)}>{showing ? 'Move it anyway' : 'Book it anyway'}</Button>
          : <Button variant="primary" busy={busy} disabled={!f.time} onClick={() => save(false)}>{showing ? 'Move the showing' : 'Book the showing'}</Button>}</>}>
      <div className="n-stack loose">
        {error && <Alert tone="stop" title={error} />}
        {clash && <Alert tone="warn" title={clash} />}
        <div className="n-form-grid">
          <Field label="Day" htmlFor="sh-date">
            <input id="sh-date" className="n-input" type="date" min={today} value={f.date} onChange={(e) => { setClash(null); setF({ ...f, date: e.target.value }); }} />
          </Field>
          <Field label="Time" htmlFor="sh-time" hint="New York time.">
            <input id="sh-time" className="n-input" type="time" step={900} value={f.time} onChange={(e) => { setClash(null); setF({ ...f, time: e.target.value }); }} />
          </Field>
          <Field label="How long" htmlFor="sh-min">
            <select id="sh-min" className="n-select" value={String(f.minutes)} onChange={(e) => setF({ ...f, minutes: Number(e.target.value) })}>
              {[15, 20, 30, 45, 60, 90].map((m) => <option key={m} value={m}>{m < 60 ? `${m} minutes` : m === 60 ? '1 hour' : '1½ hours'}</option>)}
            </select>
          </Field>
          <Field label="Agent" htmlFor="sh-agent" optional hint="They are invited, so it is on their own calendar.">
            <select id="sh-agent" className="n-select" value={f.agent_id} onChange={(e) => { setClash(null); setF({ ...f, agent_id: e.target.value }); }}>
              <option value="">Nobody yet</option>
              {covering.length > 0 && <optgroup label="Covers this property">{covering.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</optgroup>}
              <optgroup label={covering.length ? 'Other agents' : 'Agents'}>{agents.filter((a) => !covering.includes(a)).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</optgroup>
            </select>
          </Field>
        </div>
        <Field label="Unit" htmlFor="sh-unit" optional hint="Vacant or on notice, and offered.">
          <select id="sh-unit" className="n-select" value={f.unit_id} onChange={(e) => setF({ ...f, unit_id: e.target.value })}>
            <option value="">Not chosen</option>
            {mine.length > 0 && <optgroup label="At their property">{mine.map((u) => <option key={u.id} value={u.id}>{unitLabel(u)}</option>)}</optgroup>}
            {rest.length > 0 && <optgroup label={mine.length ? 'Elsewhere' : 'Units'}>{rest.map((u) => <option key={u.id} value={u.id}>{`${unitLabel(u)}, ${u.property_name}`}</option>)}</optgroup>}
          </select>
        </Field>
        <Field label="Note for the agent" htmlFor="sh-note" optional>
          <textarea id="sh-note" className="n-textarea" rows={2} maxLength={500} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
        </Field>
        {f.agent_id && (() => {
          const a = agents.find((x) => x.id === f.agent_id);
          const free = day ? agentFree(a, f.date, day.busy, f.minutes, showing?.id) : [];
          const set = a?.hours && Object.keys(a.hours).length;
          return (
            <div className="n-stack">
              <div className="n-strong">{a?.name ?? 'The agent'}’s free times on {fmtDate(f.date)}</div>
              {!set ? <p className="n-sub">Their working hours aren’t set on Leasing setup, so free times can’t be shown.</p>
                : !a!.hours![weekdayOf(f.date)] ? <p className="n-sub">They don’t work that day.</p>
                : !day ? <p className="n-sub">Looking at the calendar…</p>
                : !free.length ? <p className="n-sub">No free time left that day ({hoursLabel(a!.hours![weekdayOf(f.date)])}).</p>
                : <div className="n-chips">{free.map((sl) => {
                  const t = nyTime(sl.start);
                  return <Button key={sl.start} size="sm" variant={f.time === t ? 'primary' : undefined} aria-pressed={f.time === t}
                    onClick={() => { setClash(null); setF({ ...f, time: t }); }}>{fmtTime(sl.start)}</Button>;
                })}</div>}
            </div>);
        })()}
        <div className="n-stack">
          <div className="n-strong">Taken on {fmtDate(f.date)}</div>
          {!day ? <p className="n-sub">Looking at the calendar…</p>
            : !day.busy.length ? <p className="n-sub">Nothing booked that day{day.calendar ? '' : ' in the portal (the leasing calendar can’t be read yet)'}.</p>
              : <ul className="n-list">{day.busy.map((b, i) => <li key={i}>{fmtTime(b.start)} to {fmtTime(b.end)}: {b.what}</li>)}</ul>}
        </div>
      </div>
    </Drawer>
  );
}

/** One showing as a line: when, who, where, and its state. */
export function ShowingLine({ s, withLead }: { s: Showing; withLead?: boolean }) {
  return (
    <div className="n-stack tight">
      <div><span className="n-strong">{showingWhen(s)}</span> <Badge tone={SHOWING_TONE[s.status]}>{SHOWING_LABEL[s.status]}</Badge></div>
      <div className="n-sub">{[withLead && (s.lead_name ?? 'A renter'), s.unit_name ? `${s.unit_name}, ${s.property_name ?? ''}`.replace(/, $/, '') : s.property_name,
        s.agent_name ? `with ${s.agent_name}` : 'no agent yet'].filter(Boolean).join(' · ')}</div>
      {s.note && <div className="n-sub">{s.note}</div>}
      {s.status === 'booked' && !s.on_calendar && <div className="n-sub">Not on the leasing calendar{s.calendar_error ? `: ${s.calendar_error}` : ''}</div>}
    </div>
  );
}

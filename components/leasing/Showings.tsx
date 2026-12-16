'use client';

import { useEffect, useState } from 'react';
import type { Showing, UnitChoice } from '@/lib/leasing-data';
import { bookShowing, changeShowing, dayForBooking, daysForBooking, setShowingStatus, type BusyTime } from '@/lib/leasing-showing-actions';
import { agentsNear, farLine, fmtMinutes, gapLabel, planLine, planShowing, shortLine, GAPS, MAX_UNITS, type Stop } from '@/lib/leasing-route-core';
import { freeSlots, hoursLabel, weekdayOf, type Hours, type Slot } from '@/lib/leasing-contacts-core';
import { useRun } from '@/lib/useRun';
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
  const { run, busy } = useRun();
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
/** The time at each unit a showing can take. */
const PER_UNIT = [15, 20, 30, 45, 60, 90];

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

/** The days after one, as New York dates ("2026-12-15"). */
function daysAfter(day: string, n: number): string[] {
  const t = Date.parse(`${day}T12:00:00Z`);
  return Array.from({ length: n }, (_, i) => new Date(t + (i + 1) * 86_400_000).toISOString().slice(0, 10));
}

/**
 * Book a showing, or move one: the day and time (New York), the agent and the units, in the order they are seen
 * (owner, Dec 14 2026: the unit and the agent are required, a lead can see several units, and the length follows the
 * number of units). The showing lasts the time at each unit for every unit, plus the drive between buildings. Units far
 * apart are flagged as not recommended, with an agent who covers the far one, or another day, offered instead. The
 * day's busy times are shown from the leasing calendar and the portal's other showings, so a clash is seen before
 * booking; booking over one asks first.
 */
export function ShowingDrawer({ leadId, showing, agents, units, propertyId, defaultAgent, minutes, onClose, pathOf }: {
  leadId: string; showing?: Showing | null; agents: Agent[]; units: UnitChoice[]; propertyId: string | null; defaultAgent: string | null;
  minutes: number; onClose: () => void;
  /** Each property's path from its Rent Manager property down (the foundation's), so an agent covering a property or a group covers its buildings. */
  pathOf?: Record<string, string[]>;
}) {
  const { run, busy } = useRun();
  const today = nyDay(new Date().toISOString());
  const unitOf = (id: string) => units.find((u) => u.id === id);
  const stopOf = (id: string): Stop | null => {
    const u = unitOf(id);
    return u ? { id: u.id, name: u.name, property_id: u.property_id, property_name: u.property_name, place_id: u.place_id, lat: u.lat, lng: u.lng } : null;
  };
  // Moving a showing keeps its time at each unit and between units: its length less the time between, shared by its
  // units. One booked before the time between was chosen used the estimated drive, so that is taken off instead.
  const firstIds = showing?.unit_ids?.length ? showing.unit_ids : showing?.unit_id ? [showing.unit_id] : [];
  const gapOf = () => {
    if (showing?.gap_minutes != null) return showing.gap_minutes;
    if (!showing || firstIds.length < 2) return 0;
    const stops = firstIds.map(stopOf).filter(Boolean) as Stop[];
    const each = planShowing(stops, 0).travel / Math.max(1, stops.length - 1);
    return GAPS.reduce((best, m) => (Math.abs(m - each) < Math.abs(best - each) ? m : best), GAPS[0]);
  };
  const perUnitOf = () => {
    if (!showing) return minutes;
    const total = Math.round((Date.parse(showing.ends_at) - Date.parse(showing.starts_at)) / 60_000);
    const stops = firstIds.map(stopOf).filter(Boolean) as Stop[];
    const between = showing.gap_minutes != null ? showing.gap_minutes * Math.max(0, stops.length - 1) : planShowing(stops, 0).travel;
    const each = Math.round((total - between) / Math.max(1, stops.length || 1));
    return PER_UNIT.reduce((best, m) => (Math.abs(m - each) < Math.abs(best - each) ? m : best), PER_UNIT[0]);
  };
  const [f, setF] = useState({
    date: showing ? nyDay(showing.starts_at) : today, time: showing ? nyTime(showing.starts_at) : '',
    perUnit: perUnitOf(), gap: gapOf(), agent_id: showing?.agent_id ?? defaultAgent ?? '',
    unit_ids: firstIds.length ? firstIds : [''], note: showing?.note ?? '',
  });
  const [clash, setClash] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  // A unit left out of this showing to be booked next, on its own, with the agent who covers it.
  const [then, setThen] = useState<{ unit_id: string; agent_id: string } | null>(null);
  const [day, setDay] = useState<{ busy: BusyTime[]; calendar: boolean } | null>(null);
  const [ahead, setAhead] = useState<{ busy: BusyTime[] } | null>(null);
  const edit = (x: Partial<typeof f>) => { setClash(null); setF({ ...f, ...x }); };

  useEffect(() => {
    let live = true;
    setDay(null);
    dayForBooking(f.date).then((r) => { if (live && r.ok) setDay({ busy: r.busy, calendar: r.calendar }); });
    return () => { live = false; };
  }, [f.date]);

  const chosen = f.unit_ids.filter(Boolean);
  const stops = chosen.map(stopOf).filter(Boolean) as Stop[];
  const plan = stops.length ? planShowing(stops, f.perUnit, f.gap) : null;
  const length = plan?.minutes ?? f.perUnit;
  const far = plan?.far ?? [];
  const agent = agents.find((x) => x.id === f.agent_id);

  // Other days only when they would help: units far apart, or the agent has no time left that day.
  const freeToday = day && agent ? agentFree(agent, f.date, day.busy, length, showing?.id) : null;
  const wantAhead = !!agent && (far.length > 0 || (freeToday !== null && freeToday.length === 0 && !!agent.hours?.[weekdayOf(f.date)]));
  useEffect(() => {
    if (!wantAhead) { setAhead(null); return; }
    let live = true;
    daysForBooking(daysAfter(f.date, 1)[0], 7).then((r) => { if (live && r.ok) setAhead({ busy: r.busy }); });
    return () => { live = false; };
  }, [wantAhead, f.date]);

  const homeProp = propertyId ?? unitOf(chosen[0] ?? '')?.property_id ?? null;
  const mine = units.filter((u) => homeProp && u.property_id === homeProp);
  const rest = units.filter((u) => !mine.includes(u));
  const covering = (() => {
    const props = new Set([propertyId, ...stops.map((x) => x.property_id)].filter(Boolean) as string[]);
    // A property covered takes what is under it: the unit's building is under the property (or group) the agent covers.
    const under = new Set([...props].flatMap((p) => pathOf?.[p] ?? [p]));
    return agents.filter((a) => a.property_ids.some((p) => under.has(p)));
  })();
  const save = async (anyway = false) => {
    const x = { lead_id: leadId, date: f.date, time: f.time, minutes: f.perUnit, between: f.gap, note: f.note, agent_id: f.agent_id || null, unit_ids: chosen, anyway };
    // A clash with the agent's calendar is said here, with "Book it anyway" (a `field` error, no toast); any other
    // refusal is the toast's, in plain words (lib/useRun).
    const r = await run(async () => {
      const a = await (showing ? changeShowing(showing.id, x) : bookShowing(x));
      return a.ok === false && a.clash ? { ...a, field: 'clash' } : a;
    }) as Awaited<ReturnType<typeof bookShowing>>;
    if (r?.ok && then) {
      // The unit left out is booked next, with the agent who covers it, on a fresh form.
      setDone(`${r.message} Now book ${unitOf(then.unit_id)?.name ?? 'the other unit'} on its own.`);
      setF({ ...f, time: '', agent_id: then.agent_id, unit_ids: [then.unit_id], note: f.note });
      setThen(null); setClash(null);
    } else if (r?.ok) onClose();
    else if (r.ok === false && r.clash) setClash(r.error);
  };
  const unitLabel = (u: UnitChoice) => `${u.name}${u.shape ? ` (${u.shape})` : ''}${u.status === 'notice' ? ', on notice' : ''}`;
  const setUnit = (i: number, id: string) => edit({ unit_ids: f.unit_ids.map((v, j) => (j === i ? id : v)) });
  const dropUnit = (i: number) => edit({ unit_ids: f.unit_ids.length > 1 ? f.unit_ids.filter((_, j) => j !== i) : [''] });
  const ready = !!f.time && !!f.agent_id && chosen.length > 0;

  return (
    <Drawer title={showing ? 'Move the showing' : 'Book a showing'} context="On the leasing calendar, with the agent invited" onClose={onClose}
      footer={<><Button onClick={onClose}>{done ? 'Close' : 'Cancel'}</Button>
        {clash ? <Button variant="primary" busy={busy} onClick={() => save(true)}>{showing ? 'Move it anyway' : 'Book it anyway'}</Button>
          : <Button variant="primary" busy={busy} disabled={!ready} onClick={() => save(false)}>{showing ? 'Move the showing' : 'Book the showing'}</Button>}</>}>
      <div className="n-stack loose">
        {done && <Alert tone="ok" title={done} />}
        {clash && <Alert tone="warn" title={clash} />}
        <div className="n-form-grid">
          <Field label="Day" htmlFor="sh-date">
            <input id="sh-date" className="n-input" type="date" min={today} value={f.date} onChange={(e) => edit({ date: e.target.value })} />
          </Field>
          <Field label="Time" htmlFor="sh-time" hint="New York time.">
            <input id="sh-time" className="n-input" type="time" step={900} value={f.time} onChange={(e) => edit({ time: e.target.value })} />
          </Field>
          <Field label="Agent" htmlFor="sh-agent" hint="They are invited, so it is on their own calendar.">
            <select id="sh-agent" className="n-select" value={f.agent_id} onChange={(e) => edit({ agent_id: e.target.value })}>
              <option value="" disabled>Choose the agent</option>
              {covering.length > 0 && <optgroup label="Covers these units">{covering.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</optgroup>}
              <optgroup label={covering.length ? 'Other agents' : 'Agents'}>{agents.filter((a) => !covering.includes(a)).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</optgroup>
            </select>
          </Field>
          <Field label="Time at each unit" htmlFor="sh-min">
            <select id="sh-min" className="n-select" value={String(f.perUnit)} onChange={(e) => edit({ perUnit: Number(e.target.value) })}>
              {PER_UNIT.map((m) => <option key={m} value={m}>{m < 60 ? `${m} minutes` : m === 60 ? '1 hour' : '1½ hours'}</option>)}
            </select>
          </Field>
        </div>
        <fieldset className="n-fieldset">
          <legend className="n-strong">{f.unit_ids.length > 1 ? 'Units, in the order they are seen' : 'Unit'}</legend>
          <div className="n-stack">
            {f.unit_ids.map((v, i) => (
              <div key={i} className="n-row fit">
                <select id={i === 0 ? 'sh-unit' : `sh-unit-${i}`} className="n-select" aria-label={f.unit_ids.length > 1 ? `Unit ${i + 1}` : 'Unit'} value={v}
                  onChange={(e) => setUnit(i, e.target.value)}>
                  <option value="" disabled>Choose a unit</option>
                  {mine.length > 0 && <optgroup label="At their property">{mine.map((u) => <option key={u.id} value={u.id} disabled={u.id !== v && chosen.includes(u.id)}>{unitLabel(u)}</option>)}</optgroup>}
                  {rest.length > 0 && <optgroup label={mine.length ? 'Elsewhere' : 'Units'}>{rest.map((u) => <option key={u.id} value={u.id} disabled={u.id !== v && chosen.includes(u.id)}>{`${unitLabel(u)}, ${u.property_name}`}</option>)}</optgroup>}
                </select>
                {f.unit_ids.length > 1 && <Button size="sm" variant="ghost" onClick={() => dropUnit(i)}>Remove</Button>}
              </div>
            ))}
            <p className="n-sub">Vacant or on notice, and offered.</p>
            {f.unit_ids.length < MAX_UNITS && chosen.length === f.unit_ids.length &&
              <div><Button size="sm" onClick={() => edit({ unit_ids: [...f.unit_ids, ''] })}>Add another unit</Button></div>}
          </div>
        </fieldset>
        {f.unit_ids.length > 1 && (
          <Field label="Time between units" htmlFor="sh-gap" hint="To walk or drive from one unit to the next.">
            <select id="sh-gap" className="n-select" value={String(f.gap)} onChange={(e) => edit({ gap: Number(e.target.value) })}>
              {GAPS.map((m) => <option key={m} value={m}>{gapLabel(m)}</option>)}
            </select>
          </Field>
        )}
        {plan && <p className="n-sub">How long: {planLine(plan)}{(() => { const s = shortLine(plan); return s ? ` ${s}` : ''; })()}{plan.unknown && plan.short.length ? ' Where a building is isn’t known yet, so its drive is a guess.' : ''}</p>}
        {far.length > 0 && (() => {
          const leg = far[0];
          const near = agentsNear(agents, f.agent_id || null, far.map((l) => l.to));
          const freeNear = near.map((a) => ({ a, free: day ? agentFree(a, f.date, day.busy, f.perUnit) : [] })).filter((x) => x.free.length).slice(0, 3);
          const later = ahead && agent ? daysAfter(f.date, 7).map((d) => ({ d, free: agentFree(agent, d, ahead.busy, length) })).filter((x) => x.free.length).slice(0, 3) : null;
          return (
            <Alert tone="warn" title="Not recommended: these units are far apart">
              <div className="n-stack">
                <p>{farLine(leg)} The agent would spend the showing driving.</p>
                {near.length > 0 ? <>
                  <p>{freeNear.length ? 'An agent who covers ' : 'Agents who cover '}{leg.to.property_name ?? 'the far unit'}{freeNear.length ? ' and is free that day' : ' (none free that day)'}:</p>
                  {(freeNear.length ? freeNear : near.slice(0, 3).map((a) => ({ a, free: [] as Slot[] }))).map(({ a, free }) => (
                    <div key={a.id} className="n-row">
                      <span>{a.name}{free.length ? `: free at ${free.slice(0, 3).map((x) => fmtTime(x.start)).join(', ')}` : ''}</span>
                      <Button size="sm" onClick={() => { setThen({ unit_id: leg.to.id, agent_id: a.id }); edit({ unit_ids: f.unit_ids.filter((x) => x !== leg.to.id) }); }}>
                        Leave {leg.to.name} out, book it with {a.name} next
                      </Button>
                    </div>))}
                </> : <p>No other agent covers {leg.to.property_name ?? 'the far unit'} yet.</p>}
                {agent && !!agent.hours && Object.keys(agent.hours).length > 0 && <p>{!ahead ? `Looking at ${agent.name}’s next days…` : later?.length
                  ? `Or another day: ${agent.name} has ${fmtMinutes(length)} free on `
                  : `${agent.name} has no ${fmtMinutes(length)} free in the next week.`}</p>}
                {later && later.length > 0 && <div className="n-chips">{later.map(({ d, free }) => (
                  <Button key={d} size="sm" onClick={() => edit({ date: d, time: nyTime(free[0].start) })}>{fmtDate(d)}, {fmtTime(free[0].start)}</Button>))}</div>}
              </div>
            </Alert>);
        })()}
        <Field label="Note for the agent" htmlFor="sh-note" optional>
          <textarea id="sh-note" className="n-textarea" rows={2} maxLength={500} value={f.note} onChange={(e) => edit({ note: e.target.value })} />
        </Field>
        {agent && (() => {
          const free = freeToday ?? [];
          const set = agent.hours && Object.keys(agent.hours).length;
          const later = ahead ? daysAfter(f.date, 7).map((d) => ({ d, free: agentFree(agent, d, ahead.busy, length) })).filter((x) => x.free.length).slice(0, 3) : [];
          return (
            <div className="n-stack">
              <div className="n-strong">{agent.name}’s free times on {fmtDate(f.date)}{stops.length > 1 ? `, for ${fmtMinutes(length)}` : ''}</div>
              {!set ? <p className="n-sub">Their working hours aren’t set on Leasing setup, so free times can’t be shown.</p>
                : !agent.hours![weekdayOf(f.date)] ? <p className="n-sub">They don’t work that day.</p>
                : !day ? <p className="n-sub">Looking at the calendar…</p>
                : !free.length ? <>
                  <p className="n-sub">No {fmtMinutes(length)} free that day ({hoursLabel(agent.hours![weekdayOf(f.date)])}).{far.length ? '' : later.length ? ' Free on another day:' : ''}</p>
                  {!far.length && later.length > 0 && <div className="n-chips">{later.map(({ d, free: fr }) => (
                    <Button key={d} size="sm" onClick={() => edit({ date: d, time: nyTime(fr[0].start) })}>{fmtDate(d)}, {fmtTime(fr[0].start)}</Button>))}</div>}
                </>
                : <div className="n-chips">{free.map((sl) => {
                  const t = nyTime(sl.start);
                  return <Button key={sl.start} size="sm" variant={f.time === t ? 'primary' : undefined} aria-pressed={f.time === t}
                    onClick={() => edit({ time: t })}>{fmtTime(sl.start)}</Button>;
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

/** A showing's units as words: "#1, Sample Court; #5, Demo Towers". */
export function unitsText(s: Pick<Showing, 'units' | 'unit_name' | 'property_name'>): string | null {
  const list = s.units?.length ? s.units : s.unit_name ? [{ name: s.unit_name, property_name: s.property_name }] : [];
  if (!list.length) return s.property_name;
  // Units at one property together: "136-2E and 124-3D, Sample Court; 106-1E, Example Gardens".
  const groups: { property: string | null; names: string[] }[] = [];
  for (const u of list) {
    const g = groups.find((x) => x.property === u.property_name);
    if (g) g.names.push(u.name); else groups.push({ property: u.property_name, names: [u.name] });
  }
  const and = (n: string[]) => (n.length > 1 ? `${n.slice(0, -1).join(', ')} and ${n.at(-1)}` : n[0]);
  return groups.map((g) => `${and(g.names)}${g.property ? `, ${g.property}` : ''}`).join('; ');
}

/** One showing as a line: when, who, where, and its state. */
export function ShowingLine({ s, withLead }: { s: Showing; withLead?: boolean }) {
  return (
    <div className="n-stack tight">
      <div><span className="n-strong">{showingWhen(s)}</span> <Badge tone={SHOWING_TONE[s.status]}>{SHOWING_LABEL[s.status]}</Badge></div>
      <div className="n-sub">{[withLead && (s.lead_name ?? 'A renter'), unitsText(s),
        s.agent_name ? `with ${s.agent_name}` : 'no agent yet'].filter(Boolean).join(' · ')}</div>
      {s.note && <div className="n-sub">{s.note}</div>}
      {s.status === 'booked' && !s.on_calendar && <div className="n-sub">Not on the leasing calendar{s.calendar_error ? `: ${s.calendar_error}` : ''}</div>}
      {s.on_calendar && s.calendar_error && <div className="n-sub">The leasing calendar doesn’t match this yet; it is tried again in a few minutes. {s.calendar_error}</div>}
    </div>
  );
}

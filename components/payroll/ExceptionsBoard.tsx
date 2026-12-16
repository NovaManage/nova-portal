'use client';

/**
 * The time-card review as a work list (designed with the owner, Nov 18 2026).
 *
 * Two views of the same items. By employee (the default): one row per person — name, position,
 * department, the properties they worked, what is on their card, and the counts — that opens in place
 * to their items, one compact line each. By rule: a full-width section per rule, "What to do" said once
 * at its head, and a sortable table of its items. Never cards side by side: at real volume (37 people,
 * 95 items) a wall of cards of different heights left holes and buried the work.
 *
 * Every item has one main button and the rest of its actions under "⋯". Which action is promoted
 * depends on the rule and the state, never on the view: an early or late punch is most often agreed
 * hours, so "Not an error…"; a missing punch or a job that differs is a fix, so "Fixed" (owner).
 *
 * The office (`admin`), the reviewer (`reviewer`, handed reviewerView() only: no money) and the
 * office's read-only look at her page (`preview`) all use this board; only the actions differ.
 */

import { WithHidden, NoteHidden } from '@/components/Hidden';
import { isHiddenText, noteSeed, noteToSend } from '@/lib/permissions/redact';
import { todayNY } from '@/lib/dates';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useRun } from '@/lib/useRun';
import { markExceptions, settleNotError, setOffHoursExclusion } from '@/lib/payroll-review-actions';
import { reviewException } from '@/lib/fingercheck-run-actions';
import { RULE_NAMES, noteExplains, firstName } from '@/lib/payroll-words';
import TimeCard from './TimeCard';
import { DONE, NEEDS_ACTION } from '@/lib/payroll-review-counts';
import {
  Badge, Button, Card, CardBody, CardHead, DataTable, Drawer, Empty, Field, Figures, Fold, Icon, Menu, RowToggle, Seg,
  TextButton, Toolbar, fmtDate, useSticky, type Column, type MenuItem, type Tone,
} from '@/components/ui';

export type BoardMode = 'admin' | 'reviewer' | 'preview';

/* The states, as every count of exceptions has them (lib/payroll-review-counts). */
const OPEN = NEEDS_ACTION;
const SEP = ' · ';

/** A state in words, the same wherever it shows (DESIGN.md, Words). The reviewer's own items are hers to answer. */
export function stateLabel(state: string, mode: BoardMode): string {
  if (mode !== 'admin' && (state === 'open' || state === 'sent')) return 'To answer';
  if (mode !== 'admin' && state === 'not_error_pending') return 'Waiting for review';
  return ({
    open: 'Not sent yet', sent: 'With the reviewer', still_present: 'Still in Fingercheck', fixed: 'Being checked',
    verified: 'Verified fixed', not_error_pending: 'Not an error — to accept', not_error: 'Not an error', ok: 'OK, reviewed',
  } as Record<string, string>)[state] ?? state;
}
const TONE: Record<string, Tone> = {
  open: 'warn', sent: 'warn', still_present: 'stop', fixed: 'info', verified: 'ok', not_error_pending: 'warn', not_error: 'neutral', ok: 'neutral',
};
/** The rules whose items are most often right as they are: their main button is "Not an error…" (owner, Nov 18 2026). */
const NOT_ERROR_FIRST = new Set(['off_hours']);

/** "Tue, Oct 27": the portal's date with the weekday the reviewer works by. */
export const dayLabel = (d: string | null | undefined) => d ? new Date(`${d.slice(0, 10)}T12:00:00Z`)
  .toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }) : 'The whole period';
/** "Tue 2:14 PM" */
export const whenShort = (iso: string | null | undefined) => iso ? new Date(iso).toLocaleString('en-US',
  { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).replace(/,(?= \d{1,2}:)/, '') : '';

/**
 * What is wrong, without the day and time the When column already shows (display only; the rules'
 * own words in lib/ are unchanged): "Clocked in Mon, Sep 28 at 7:55 AM, 45 min before…" reads
 * "In at 7:55 AM, 45 min before…", and a line's "(7:53 AM–4:34 PM)" span goes.
 */
export function shortWhat(detail: string): string {
  if (!detail) return detail;
  let s = detail.replace(/^Clocked (in|out) [A-Z][a-z]{2}, [A-Z][a-z]{2} \d{1,2}(?:, \d{4})? at /, (_m, way) => `${way === 'in' ? 'In' : 'Out'} at `);
  s = s.replace(/^(\d+(?:\.\d+)? h of [a-z -]+) \(\d{1,2}:\d{2} [AP]M–\d{1,2}:\d{2} [AP]M\)/, '$1');
  return s;
}

type Item = { rule: string; ruleTitle: string; key: string; who: string; emp: string; date: string | null; time: string | null;
  job: string | null; detail: string; state: string; note: string | null; by: string | null; at: string | null;
  /** The note in English when it was written in another language (lib/payroll-note-english); the office's board only. */
  noteEnglish: string | null;
  /** The rule's money-free words for it, when it has them: what a mark keeps a copy of. */
  plain: string | null;
  /** When the office reopened the reviewer's "not an error": its note to the reviewer, who, and when. */
  officeNote: string | null; reopenedBy: string | null; reopenedAt: string | null };
type Filter = 'open' | 'checking' | 'verified' | 'not_error' | 'ok' | 'pending' | 'done' | 'all';
type Dialog = { kind: 'not_error' | 'note' | 'exclude' | 'reopen'; item: Item } | null;

export default function ExceptionsBoard({ runId, mode, rules, cards, jobPlaces, stillOnClock = [], excludedCount = 0,
  closed = false, waitingForPull = false }: {
  runId: string; mode: BoardMode; rules: any[]; cards: Record<string, any>; jobPlaces: Record<string, any>;
  stillOnClock?: any[]; excludedCount?: number; closed?: boolean; waitingForPull?: boolean;
}) {
  const { run: act, busy } = useRun();
  const admin = mode === 'admin';
  const live = mode !== 'preview' && !closed;
  const [view, setView] = useSticky<'employee' | 'rule'>(`payroll.xb.view.${mode}`, 'employee');
  const [filter, setFilter] = useSticky<Filter>(`payroll.xb.filter.${mode}`, 'open');
  const [q, setQ] = useSticky(`payroll.xb.q.${mode}`, '');
  const [ruleF, setRuleF] = useSticky(`payroll.xb.rule.${mode}`, '');
  const [locF, setLocF] = useSticky(`payroll.xb.loc.${mode}`, '');
  const [deptF, setDeptF] = useSticky(`payroll.xb.dept.${mode}`, '');
  const [opened, setOpened] = useState<Set<string>>(new Set());
  /* A link from the run (a rule's line on Step 2, a figure) opens the review on just what it named:
     ?rule= that rule's open items, ?show= one of the figures (owner, Nov 23 2026). It overrides
     whatever was last chosen here, once, on arrival; a search stays cleared so nothing is hidden. */
  const params = useSearchParams();
  useEffect(() => {
    const rule = params?.get('rule'), show = params?.get('show') as Filter | null;
    if (!rule && !show) return;
    setQ(''); setLocF(''); setDeptF('');
    if (rule) { setView('employee'); setRuleF(rule); setFilter(show ?? 'open'); }
    else if (show) { setRuleF(''); setFilter(show); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);
  const [clockOpen, setClockOpen] = useState(false);
  const [dialog, setDialog] = useState<Dialog>(null);
  /* The person whose time card is open (components/payroll/TimeCard): read in the portal, because
     Fingercheck has no address that opens one person's card (owner, Nov 23 2026). */
  const [card, setCard] = useState<{ emp: string; name: string } | null>(null);

  /* A mark shows the moment it is clicked; it gives way to the server's state once that
     agrees (or after a few seconds), and is taken back if the server refuses it. */
  const [overrides, setOverrides] = useState<Record<string, { state: string; at: number }>>({});
  useEffect(() => {
    setOverrides((o) => {
      const serverState = new Map<string, string>(rules.flatMap((r: any) => r.flags.map((f: any) => [`${r.key}|${f.key}`, f.state])));
      return Object.fromEntries(Object.entries(o).filter(([k, v]) => serverState.get(k) !== v.state && Date.now() - v.at < 15000));
    });
  }, [rules]);
  /* What was marked here stays where it is, with its new state, until the filter is changed: an item
     that vanished the moment it was answered, and a person who jumped down the list, made it hard to
     work through one person at a time (owner, Nov 23 2026). */
  const [touched, setTouched] = useState<Set<string>>(new Set());
  useEffect(() => { setTouched(new Set()); }, [filter]);
  const optimistic = (keys: { rule: string; key: string }[], state: string) => () => {
    const ks = keys.map((k) => `${k.rule}|${k.key}`);
    setTouched((t) => new Set([...t, ...ks]));
    setOverrides((o) => ({ ...o, ...Object.fromEntries(ks.map((k) => [k, { state, at: Date.now() }])) }));
    return () => setOverrides((o) => Object.fromEntries(Object.entries(o).filter(([k]) => !ks.includes(k))));
  };

  const items: Item[] = useMemo(() => rules.flatMap((r: any) => r.flags.map((f: any) => ({
    rule: r.key, ruleTitle: RULE_NAMES[r.key] ?? String(r.title).replace(/^\d+\.\s*/, ''), key: f.key, who: f.who,
    emp: String(f.emp ?? f.who), date: f.date ?? null, time: f.time ?? null, job: f.job ?? null,
    detail: admin ? f.detail : (f.plain ?? f.detail), plain: f.plain ?? null, state: overrides[`${r.key}|${f.key}`]?.state ?? f.state,
    note: f.note ?? null, noteEnglish: f.noteEnglish ?? null, by: f.by ?? null, at: f.at ?? null,
    officeNote: f.officeNote ?? null, reopenedBy: f.reopenedBy ?? null, reopenedAt: f.reopenedAt ?? null }))), [rules, admin, overrides]);
  const ruleOf = useMemo(() => new Map<string, any>(rules.map((r: any) => [r.key, r])), [rules]);

  /* Which states each figure stands for, as reviewCounts (lib/payroll-review-counts) counts them, so
     the office's "Open" is the overview's and Step 2's number: with the reviewer, the office's own
     rules, and the answers it has to accept. For the reviewer, "To answer" is what her email lists. */
  const inFilter = (i: Item, f: Filter) => {
    switch (f) {
      case 'open': return OPEN.has(i.state) || (admin && i.state === 'not_error_pending');
      case 'checking': return i.state === 'fixed';
      case 'verified': return i.state === 'verified';
      case 'not_error': return i.state === 'not_error' || i.state === 'not_error_pending';
      case 'pending': return i.state === 'not_error_pending';
      case 'ok': return i.state === 'ok';
      case 'done': return DONE.has(i.state);
      default: return true;
    }
  };
  const count = (f: Filter) => items.filter((i) => inFilter(i, f)).length;
  const toAccept = items.filter((i) => i.state === 'not_error_pending').length;
  const nameOf = (emp: string, who: string) => cards[emp]?.name ?? who;
  const placeOf = (job: string | null) => (job ? jobPlaces?.[job]?.property ?? null : null);

  /* Each choice is offered only when the list under it has something for it (owner, Nov 23 2026):
     the options come from the items the chosen figure shows, not from everyone on the run. */
  const inView = items.filter((i) => inFilter(i, filter));
  const locations = [...new Set(inView.flatMap((i) => cards[i.emp]?.locations ?? []))].sort() as string[];
  const departments = [...new Set(inView.map((i) => cards[i.emp]?.department).filter(Boolean))].sort() as string[];
  const ruleList = rules.filter((r: any) => inView.some((i) => i.rule === r.key))
    .map((r: any) => ({ key: r.key, title: RULE_NAMES[r.key] ?? String(r.title).replace(/^\d+\.\s*/, '') }));
  /* A choice that no longer has anything in this view stops narrowing it, rather than leave an empty list. */
  const ruleOn = ruleList.some((r) => r.key === ruleF) ? ruleF : '';
  const deptOn = departments.includes(deptF) ? deptF : '';
  const locOn = locations.includes(locF) ? locF : '';
  const term = q.trim().toLowerCase();
  const narrowed = Boolean(term || ruleOn || locOn || deptOn);
  const shown = items.filter((i) => (inFilter(i, filter) || touched.has(`${i.rule}|${i.key}`))
    && (!term || nameOf(i.emp, i.who).toLowerCase().includes(term))
    && (!ruleOn || i.rule === ruleOn)
    && (!locOn || (cards[i.emp]?.locations ?? []).includes(locOn))
    && (!deptOn || cards[i.emp]?.department === deptOn));

  /* ------------------------------------------------------------------ actions */
  const payloadOf = (i: Item) => [{ rule: i.rule, key: i.key, who: i.who, date: i.date, detail: i.detail, emp: i.emp, plain: i.plain }];
  const mark = (i: Item, status: 'fixed' | 'not_error' | null, note: string | null) =>
    act(() => markExceptions(runId, payloadOf(i), status, note), true,
      { optimistic: optimistic(payloadOf(i), status === 'fixed' ? 'fixed' : status === 'not_error' ? 'not_error_pending' : 'open') });
  const settle = (i: Item, decision: 'accept' | 'fixed' | 'reopen', reopenNote: string | null = null) =>
    act(() => settleNotError(runId, payloadOf(i), decision, reopenNote), true,
      { optimistic: optimistic(payloadOf(i), decision === 'accept' ? 'not_error' : decision === 'fixed' ? 'fixed' : 'open') });
  const reviewed = (i: Item, on: boolean, note: string | null) =>
    act(async () => { await reviewException(runId, i.rule, i.key, note, on); return { ok: true, message: on ? 'Marked reviewed.' : 'Undone.' }; },
      true, { optimistic: optimistic(payloadOf(i), on ? 'ok' : 'open') });

  /** The item's actions, in one fixed order, and which one is its main button. */
  const actionsOf = (i: Item): { main: string | null; list: { label: string; run: () => void; divider?: boolean }[] } => {
    const keep = noteToSend('', i.note);
    const list: { label: string; run: () => void; divider?: boolean }[] = [];
    let main: string | null = null;
    if (OPEN.has(i.state)) {
      list.push({ label: 'Fixed', run: () => mark(i, 'fixed', keep) });
      list.push({ label: 'Not an error…', run: () => setDialog({ kind: 'not_error', item: i }) });
      if (admin) list.push({ label: 'Reviewed: nothing to do', run: () => reviewed(i, true, keep) });
      if (admin) list.push({ label: 'Add a note…', run: () => setDialog({ kind: 'note', item: i }) });
      if (admin && i.rule === 'off_hours') list.push({ label: `Exclude ${nameOf(i.emp, i.who)} from the early/late check…`, run: () => setDialog({ kind: 'exclude', item: i }), divider: true });
      main = NOT_ERROR_FIRST.has(i.rule) ? 'Not an error…' : 'Fixed';
    } else if (i.state === 'not_error_pending') {
      if (admin) {
        list.push({ label: 'Accept', run: () => settle(i, 'accept') });
        /* The note sometimes says it was changed after all. Then it is not the office's to accept:
           hand it to the portal, which checks it against the next pull. */
        list.push({ label: 'It was fixed', run: () => settle(i, 'fixed') });
        /* Reopening asks why, for the reviewer (owner, Dec 1 2026): the note goes back with the item. */
        list.push({ label: 'Reopen…', run: () => setDialog({ kind: 'reopen', item: i }) });
        list.push({ label: 'Add a note…', run: () => setDialog({ kind: 'note', item: i }) });
        main = 'Accept';
      } else {
        list.push({ label: 'Undo my answer', run: () => mark(i, null, null) });
      }
    } else if (i.state === 'fixed' || i.state === 'not_error') {
      list.push({ label: 'Undo', run: () => mark(i, null, null) });
      if (admin) list.push({ label: 'Add a note…', run: () => setDialog({ kind: 'note', item: i }) });
    } else if (i.state === 'ok' && admin) {
      list.push({ label: 'Undo', run: () => reviewed(i, false, null) });
      list.push({ label: 'Add a note…', run: () => setDialog({ kind: 'note', item: i }) });
    } else if (i.state === 'verified' && admin) {
      list.push({ label: 'Add a note…', run: () => setDialog({ kind: 'note', item: i }) });
    }
    return { main, list };
  };

  const ActionCell = ({ i }: { i: Item }) => {
    if (!live && mode !== 'preview') return null;
    const { main, list } = actionsOf(i);
    if (!list.length) return null;
    const off = busy || !live;
    const promoted = list.find((a) => a.label === main);
    const menu: MenuItem[] = list.flatMap((a) => [...(a.divider ? ['divider' as const] : []),
      { label: a.label, onSelect: a.run, disabled: off }]);
    return (
      <span className="n-row nowrap end">
        {promoted && <Button size="sm" disabled={off} onClick={promoted.run}>{promoted.label}</Button>}
        <Menu items={menu} label={`More for ${nameOf(i.emp, i.who)}, ${dayLabel(i.date)}`} />
      </span>
    );
  };

  const StatusCell = ({ i }: { i: Item }) => {
    const by = i.by && i.state !== 'open' && i.state !== 'sent' ? `${firstName(i.by)}, ${whenShort(i.at)}` : null;
    return (
      <span className="n-stack tight">
        <span><Badge tone={TONE[i.state] ?? 'warn'}>{stateLabel(i.state, mode)}</Badge></span>
        {i.state === 'still_present' && <span className="n-sub">Marked fixed {whenShort(i.at)}, but Fingercheck still shows it</span>}
        {by && i.state !== 'still_present' && <span className="n-sub">{by}</span>}
        {i.reopenedAt && (i.state === 'open' || i.state === 'sent') && <span className="n-sub">
          Reopened by {admin && i.reopenedBy ? firstName(i.reopenedBy) : 'the office'}, {whenShort(i.reopenedAt)}</span>}
      </span>
    );
  };

  const when = (i: Item) => (i.time ? <>{dayLabel(i.date)}{SEP}<span className="n-nowrap">{i.time.replace('–', ' – ')}</span></> : dayLabel(i.date));
  const whenSort = (i: Item) => `${i.date ?? '0000'}|${i.time ?? ''}`;
  const jobCell = (i: Item) => (i.job ? <>{i.job}{placeOf(i.job) ? `${SEP}${placeOf(i.job)}` : ''}</> : null);
  /* The reviewer's note, and under it the office's when it reopened the item: both stay, so each side
     sees what the other said. A note in Spanish (often the tech's own words from the punch) reads in
     English, with what was written beneath it, whole, as the tubs show theirs. */
  const noteCell = (i: Item) => (i.note || i.officeNote ? <span className="n-stack tight">
    {i.note && <span className="n-prewrap">“<WithHidden text={i.noteEnglish ?? i.note} />”</span>}
    {i.note && i.noteEnglish && <span className="n-sub n-prewrap">As written: “<WithHidden text={i.note} />”</span>}
    {i.officeNote && <span className="n-prewrap"><span className="n-strong">Office:</span> “<WithHidden text={i.officeNote} />”</span>}
  </span> : null);

  /* Fingercheck's employee id is digits; an item keyed by a name has no card to open. */
  const hasCard = (emp: string) => /^\d+$/.test(emp);
  const itemColumns = (withWho: boolean): Column<Item>[] => [
    ...(withWho ? [{ key: 'who', label: 'Employee', sortValue: (i: Item) => nameOf(i.emp, i.who),
      render: (i: Item) => <>
        <span className="n-strong">{nameOf(i.emp, i.who)}</span>
        {hasCard(i.emp) && <div><TextButton onClick={() => setCard({ emp: i.emp, name: nameOf(i.emp, i.who) })}
          aria-label={`Open ${nameOf(i.emp, i.who)}’s time card`}>Time card</TextButton></div>}
      </> }] : [
      { key: 'rule', label: 'Rule', sortValue: (i: Item) => i.ruleTitle, render: (i: Item) => <span className="n-strong">{i.ruleTitle}</span> }]),
    { key: 'when', label: 'When', sortValue: whenSort, render: when, width: '10.5rem' },
    { key: 'what', label: 'What is wrong', sortValue: (i) => shortWhat(i.detail), render: (i) => <WithHidden text={shortWhat(i.detail)} /> },
    { key: 'job', label: 'Job · property', sortValue: (i) => i.job ?? '', render: jobCell, className: 'n-col-wide' },
    { key: 'note', label: 'Notes', sortValue: (i) => i.noteEnglish ?? i.note ?? i.officeNote ?? null, render: noteCell },
    { key: 'state', label: 'Status', sortValue: (i) => stateLabel(i.state, mode), render: (i) => <StatusCell i={i} />, width: '13rem' },
    { key: 'act', label: '', noSort: true, className: 'actions', render: (i) => <ActionCell i={i} />, width: '12rem' },
  ];

  /* ------------------------------------------------------------- by employee */
  type Person = { emp: string; name: string; position: string; department: string; places: string; what: string;
    todo: number; accept: number; checking: number; items: Item[] };
  const mine = (emp: string) => items.filter((i) => i.emp === emp);
  /* The order people are listed in is fixed the first time each is seen — most to do first — and kept
     while the reviewer works: answering an item lowers the person's count, and re-sorting on it moved
     them down the list mid-work (owner, Nov 23 2026). It is worked out afresh on a new filter or view. */
  const rank = useRef<{ on: string; order: Map<string, number> }>({ on: '', order: new Map() });
  const people: Person[] = useMemo(() => {
    if (rank.current.on !== `${filter}|${view}`) rank.current = { on: `${filter}|${view}`, order: new Map() };
    const order = rank.current.order;
    const m = new Map<string, Item[]>();
    for (const i of shown) m.set(i.emp, [...(m.get(i.emp) ?? []), i]);
    const list = [...m.entries()].map(([emp, its]) => {
      const c = cards[emp] ?? {};
      const places = [...new Set(its.map((i) => placeOf(i.job)).filter(Boolean))].sort() as string[];
      const byRule = new Map<string, number>();
      for (const i of its) byRule.set(i.ruleTitle, (byRule.get(i.ruleTitle) ?? 0) + 1);
      return { emp, name: c.name ?? its[0].who, position: c.position ?? '', department: c.department ?? '',
        places: (places.length ? places : (c.locations ?? [])).join(', '),
        what: [...byRule.entries()].sort((a, b) => b[1] - a[1]).map(([t, n]) => (n > 1 ? `${t} ×${n}` : t)).join(SEP),
        /* The counts are the person's whole card, whatever the figures above are showing. */
        todo: mine(emp).filter((i) => OPEN.has(i.state)).length, accept: mine(emp).filter((i) => i.state === 'not_error_pending').length,
        checking: mine(emp).filter((i) => i.state === 'fixed').length,
        items: [...its].sort((a, b) => whenSort(a).localeCompare(whenSort(b))) };
    });
    const fresh = list.filter((p) => !order.has(p.emp))
      .sort((a, b) => (b.todo + b.accept) - (a.todo + a.accept) || a.name.localeCompare(b.name));
    for (const p of fresh) order.set(p.emp, order.size);
    return list.sort((a, b) => (order.get(a.emp) ?? 0) - (order.get(b.emp) ?? 0));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown.map((i) => `${i.rule}|${i.key}|${i.state}`).join(','), items, cards, filter, view]);
  const toggle = (emp: string) => setOpened((s) => { const n = new Set(s); if (n.has(emp)) n.delete(emp); else n.add(emp); return n; });
  const allOpen = people.length > 0 && people.every((p) => opened.has(p.emp));
  // Nothing to count is a blank cell: a column of zeros on most rows reads as noise (owner, Nov 19 2026).
  const countCell = (n: number, tone: 'warn' | 'quiet') => (n ? <Badge tone={tone === 'warn' ? 'warn' : 'neutral'}>{n}</Badge> : null);

  const personColumns: Column<Person>[] = [
    { key: 'name', label: 'Employee', render: (p) => <RowToggle open={opened.has(p.emp)} onClick={() => toggle(p.emp)}>{p.name}</RowToggle> },
    /* A phone's card keeps what to act on: the name, what is on the card, and the counts. */
    { key: 'position', label: 'Position', phoneHide: true, className: 'n-col-wide' },
    { key: 'department', label: 'Department', phoneHide: true, className: 'n-col-wide' },
    { key: 'places', label: 'Properties', phoneHide: true, className: 'n-col-wide', render: (p) => p.places || <span className="n-muted">—</span> },
    { key: 'what', label: 'On the time card', render: (p) => p.what },
    { key: 'todo', label: admin ? 'To do' : 'To answer', kind: 'num', render: (p) => countCell(p.todo, 'warn') },
    ...(admin ? [{ key: 'accept', label: 'To accept', kind: 'num' as const, render: (p: Person) => countCell(p.accept, 'warn') }] : []),
    { key: 'checking', label: 'Being checked', kind: 'num', phoneHide: true, render: (p) => countCell(p.checking, 'quiet') },
  ];

  /* What to do, said once per rule: at the head of each rule's section, or here for the person view. */
  const rulesHere = [...new Set(shown.map((i) => i.rule))].map((k) => ruleOf.get(k)).filter(Boolean);

  const figures = admin ? [
    { key: 'open' as Filter, label: 'Open', value: count('open'), sub: toAccept ? `${toAccept} to accept` : undefined, tone: count('open') ? 'warn' as const : undefined },
    /* Everything the reviewer answered "not an error" that the office has still to accept, on its own (owner, Nov 23 2026). */
    { key: 'pending' as Filter, label: 'To accept', value: count('pending'), sub: '“not an error” answers', tone: count('pending') ? 'warn' as const : undefined },
    { key: 'checking' as Filter, label: 'Being checked', value: count('checking'), sub: 'at the next pull' },
    { key: 'verified' as Filter, label: 'Verified fixed', value: count('verified') },
    { key: 'not_error' as Filter, label: 'Not an error', value: count('not_error') },
    { key: 'ok' as Filter, label: 'OK, reviewed', value: count('ok') },
    { key: 'all' as Filter, label: 'Everything', value: items.length },
  ] : [
    { key: 'open' as Filter, label: 'To answer', value: count('open'), tone: count('open') ? 'warn' as const : undefined },
    { key: 'pending' as Filter, label: 'Waiting for review', value: count('pending'), sub: 'your “not an error” answers' },
    { key: 'checking' as Filter, label: 'Being checked', value: count('checking'), sub: 'against the next read of Fingercheck' },
    { key: 'done' as Filter, label: 'Done', value: count('done') },
    { key: 'all' as Filter, label: 'Everything', value: items.length },
  ];

  const emptyTitle = filter === 'open' && !count('open') && !narrowed
    ? (admin ? 'Nothing left to do on the time cards' : 'Nothing left on your list') : 'Nothing here';

  return (
    <div className="n-stack n-worklist">
      <Figures label="Show" items={figures.filter((f) => f.value > 0 || f.key === filter || f.key === 'open' || f.key === 'all').map((f) => ({ label: f.label, value: f.value, sub: f.sub, tone: f.tone,
        onClick: () => setFilter(f.key), pressed: filter === f.key }))} />

      {(stillOnClock.length > 0 || (excludedCount > 0 && admin)) && (
        <p className="n-sub n-m0">
          {stillOnClock.length > 0 && (
            <>
              <TextButton aria-expanded={clockOpen} onClick={() => setClockOpen(!clockOpen)}>
                {waitingForPull ? 'Waiting for the next pull' : 'Still on the clock'}: {stillOnClock.length} {stillOnClock.length === 1 ? 'person' : 'people'}</TextButton>
              {' '}— {waitingForPull
                ? 'clocked in on the day of the last pull with no clock-out in that data yet; checked again at the next pull.'
                : 'in today with no out yet; not exceptions until the day is over.'}{' '}
              {clockOpen && <span className="n-strong">{stillOnClock.map((f: any) => `${f.who} (in ${f.time ?? ''})`).join(SEP)}. </span>}
            </>
          )}
          {excludedCount > 0 && admin && (
            <a href="/payroll/setup#employees">{excludedCount} {excludedCount === 1 ? 'person' : 'people'} excluded from the early/late check</a>
          )}
        </p>
      )}

      <Card clip>
        <Toolbar end={<span className="n-row">
          <span className="n-sub">{shown.length} item{shown.length === 1 ? '' : 's'}{view === 'employee' ? `${SEP}${people.length} ${people.length === 1 ? 'person' : 'people'}` : ''}</span>
          {view === 'employee' && people.length > 0 && (
            <TextButton onClick={() => setOpened(allOpen ? new Set() : new Set(people.map((p) => p.emp)))}>{allOpen ? 'Close all' : 'Open all'}</TextButton>
          )}
        </span>}>
          <Seg label="Group" value={view} onChange={setView} items={[{ key: 'employee', label: 'By employee' }, { key: 'rule', label: 'By rule' }]} />
          <label className="n-search"><Icon name="search" /><span className="n-sr">Find a person</span>
            <input type="search" className="n-input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a person" /></label>
          {view === 'employee' && ruleList.length > 1 && (
            <select className="n-select" value={ruleOn} onChange={(e) => setRuleF(e.target.value)} aria-label="Rule">
              <option value="">Every rule</option>{ruleList.map((r) => <option key={r.key} value={r.key}>{r.title}</option>)}
            </select>
          )}
          {departments.length > 1 && (
            <select className="n-select" value={deptOn} onChange={(e) => setDeptF(e.target.value)} aria-label="Department">
              <option value="">Every department</option>{departments.map((d) => <option key={d}>{d}</option>)}
            </select>
          )}
          {/* Payroll billing locations (payroll_locations), not portal properties: rows carry no property_id until
              Payroll moves onto the foundation (docs/property-foundation-plan.md, phase 3), so no <PropertyFilter> yet. */}
          {locations.length > 1 && (
            <select className="n-select" value={locOn} onChange={(e) => setLocF(e.target.value)} aria-label="Location">
              <option value="">Every location</option>{locations.map((l) => <option key={l}>{l}</option>)}
            </select>
          )}
        </Toolbar>

        {shown.length === 0 && (
          <Empty ok={emptyTitle !== 'Nothing here'} title={items.length ? emptyTitle : 'No exceptions in this period'}>
            {!items.length ? 'Nothing on the time cards needs a second look.' : narrowed ? 'A search or filter is in force: clear it to see the rest.' : null}
          </Empty>
        )}

        {shown.length > 0 && view === 'employee' && (
          <DataTable caption="The time-card review, by employee" stickyKey={`payroll.xb.people2.${mode}`} rows={people} rowKey={(p) => p.emp}
            columns={personColumns} onRowClick={(p) => toggle(p.emp)}
            expanded={(p) => (opened.has(p.emp) ? (
              <>
                {hasCard(p.emp) && <div className="n-card-body n-row">
                  <Button size="sm" onClick={() => setCard({ emp: p.emp, name: p.name })} aria-label={`Open ${p.name}’s time card`}>Open time card</Button>
                  <span className="n-sub">Every punch, note and hour of the pay period, as Fingercheck shows it.</span>
                </div>}
                <DataTable caption={`${p.name}: the items`} stickyKey={`payroll.xb.items.${mode}`} rows={p.items} rowKey={(i) => `${i.rule}|${i.key}`}
                  columns={itemColumns(false)} compact attention={(i) => i.state === 'still_present'} />
              </>
            ) : null)} />
        )}
      </Card>

      {shown.length > 0 && view === 'employee' && rulesHere.length > 0 && (
        <Fold title="What to do, rule by rule" summary={`${rulesHere.length} rule${rulesHere.length === 1 ? '' : 's'} on these time cards`}>
          <ul className="n-list">
            {rulesHere.map((r: any) => (
              <li key={r.key}><span className="n-strong">{RULE_NAMES[r.key] ?? r.title}</span>: {r.fix}</li>
            ))}
          </ul>
        </Fold>
      )}

      {shown.length > 0 && view === 'rule' && ruleList.map((r) => {
        const its = shown.filter((i) => i.rule === r.key);
        if (!its.length) return null;
        const rule = ruleOf.get(r.key);
        const left = its.filter((i) => OPEN.has(i.state)).length;
        const pend = its.filter((i) => i.state === 'not_error_pending').length;
        const chk = its.filter((i) => i.state === 'fixed').length;
        return (
          <Card key={r.key} clip id={`rule-${r.key}`}>
            <CardHead title={r.title}
              sub={[left ? `${left} ${admin ? 'to do' : 'to answer'}` : '', admin && pend ? `${pend} to accept` : '', chk ? `${chk} being checked` : '']
                .filter(Boolean).join(SEP) || `${its.length} item${its.length === 1 ? '' : 's'}`}
              />
            {rule?.fix && <CardBody><p className="n-m0"><span className="n-strong">What to do:</span> {rule.fix}</p></CardBody>}
            <DataTable caption={r.title} stickyKey={`payroll.xb.rule.${mode}`} rows={its} rowKey={(i) => `${i.rule}|${i.key}`}
              columns={itemColumns(true)} defaultSort={{ key: 'when', dir: 'asc' }} pageSize={15}
              attention={(i) => i.state === 'still_present'} />
          </Card>
        );
      })}

      {dialog?.kind === 'not_error' && <NotErrorDrawer item={dialog.item} who={nameOf(dialog.item.emp, dialog.item.who)} mode={mode} busy={busy}
        onClose={() => setDialog(null)} mark={mark} />}
      {dialog?.kind === 'note' && <NoteDrawer item={dialog.item} who={nameOf(dialog.item.emp, dialog.item.who)} busy={busy}
        onClose={() => setDialog(null)}
        onSave={async (note: string | null, as?: 'fixed' | 'ok') => {
          const i = dialog.item;
          /* A note goes with a mark, as it always has: on an open item with the one the office picks,
             on a marked one with the mark it already has. */
          const r = as === 'fixed' || i.state === 'fixed' || i.state === 'verified' ? await mark(i, 'fixed', note)
            : as === 'ok' || i.state === 'ok' ? await reviewed(i, true, note)
            : await mark(i, 'not_error', note);
          if (r?.ok) setDialog(null);
        }} />}
      {card && <TimeCard runId={runId} emp={card.emp} name={card.name} onClose={() => setCard(null)}
        flags={items.filter((i) => i.emp === card.emp).map((i) => ({ date: i.date, rule: i.ruleTitle, detail: shortWhat(i.detail), state: stateLabel(i.state, mode) }))} />}
      {dialog?.kind === 'reopen' && <ReopenDrawer item={dialog.item} who={nameOf(dialog.item.emp, dialog.item.who)} busy={busy}
        onClose={() => setDialog(null)}
        onReopen={async (note: string | null) => { const r = await settle(dialog.item, 'reopen', note); if (r?.ok) setDialog(null); }} />}
      {dialog?.kind === 'exclude' && <ExcludeDrawer item={dialog.item} who={nameOf(dialog.item.emp, dialog.item.who)} busy={busy}
        onClose={() => setDialog(null)} act={act} />}
    </div>
  );
}

/** What is wrong, said at the top of each drawer, so the person writes the reason with it in view. */
function ItemSummary({ item, who }: { item: Item; who: string }) {
  return (
    <p className="n-m0"><span className="n-strong">{who}</span>{SEP}{dayLabel(item.date)}{item.time ? `${SEP}${item.time}` : ''}<br />
      {item.ruleTitle}: <WithHidden text={shortWhat(item.detail)} /></p>
  );
}

/** "Not an error…": the reason is required. Never seeded with the "Note hidden" marker. */
function NotErrorDrawer({ item, who, mode, busy, onClose, mark }: any) {
  const [why, setWhy] = useState(noteSeed(item.note));
  const send = noteToSend(why, item.note);
  const kept = isHiddenText(item.note) && !why.trim();
  const problem = why.trim() && !kept ? noteExplains(why) : null;
  const id = `ne-${item.rule}-${item.key}`.replace(/[^\w-]/g, '_');
  return (
    <Drawer title="Not an error" context="Time-card review" onClose={onClose}
      note={mode === 'admin' ? 'Waits for the office to accept it.' : 'Your reason goes for review.'}
      footer={<>
        <Button onClick={onClose}>Cancel</Button>
        {/* Written "I fixed it" in the box? That is the other button: it goes to the portal's check, not for acceptance. */}
        <Button disabled={busy} title="Changed in Fingercheck: the portal checks it at the next pull"
          onClick={async () => { const r = await mark(item, 'fixed', send); if (r?.ok) onClose(); }}>I fixed it instead</Button>
        <Button variant="primary" busy={busy} disabled={!kept && (!why.trim() || Boolean(problem))}
          onClick={async () => { const r = await mark(item, 'not_error', send); if (r?.ok) onClose(); }}>Not an error</Button>
      </>}>
      <ItemSummary item={item} who={who} />
      <Field label="Why it is right as it is" htmlFor={id} error={problem}
        hint={isHiddenText(item.note) ? <>Leave it empty to keep the note already there (<NoteHidden />), or write a new one.</>
          : item.rule === 'off_hours' ? 'Say who agreed the early or late hours.' : 'Required.'}>
        <textarea id={id} className="n-textarea" rows={3} autoFocus value={why} onChange={(e) => setWhy(e.target.value)} />
      </Field>
    </Drawer>
  );
}

function NoteDrawer({ item, who, busy, onClose, onSave }: any) {
  const [note, setNote] = useState(noteSeed(item.note));
  const id = `nt-${item.rule}-${item.key}`.replace(/[^\w-]/g, '_');
  return (
    <Drawer title="Note" context="Time-card review" onClose={onClose} note="Kept with the item."
      footer={OPEN.has(item.state)
        ? <><Button onClick={onClose}>Cancel</Button>
            <Button busy={busy} onClick={() => onSave(noteToSend(note, item.note), 'ok')}>Reviewed, with this note</Button>
            <Button variant="primary" busy={busy} onClick={() => onSave(noteToSend(note, item.note), 'fixed')}>Fixed, with this note</Button></>
        : <><Button onClick={onClose}>Cancel</Button>
            <Button variant="primary" busy={busy} onClick={() => onSave(noteToSend(note, item.note))}>Save the note</Button></>}>
      <ItemSummary item={item} who={who} />
      <Field label="Note" htmlFor={id}
        hint={isHiddenText(item.note) ? <>Leave it empty to keep the note already there (<NoteHidden />), or type a new one.</> : undefined}>
        <textarea id={id} className="n-textarea" rows={3} autoFocus value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
    </Drawer>
  );
}

/**
 * "Reopen…" on the reviewer's "not an error" (owner, Dec 1 2026): the office says why, and the reviewer
 * sees it with the item and in the next email. Optional: some reopens need no words.
 */
function ReopenDrawer({ item, who, busy, onClose, onReopen }: any) {
  const [note, setNote] = useState('');
  const id = `ro-${item.rule}-${item.key}`.replace(/[^\w-]/g, '_');
  return (
    <Drawer title="Reopen for the reviewer" context="Time-card review" onClose={onClose}
      note="It goes back on the reviewer’s list to answer again."
      footer={<><Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" busy={busy} onClick={() => onReopen(note.trim() || null)}>Reopen</Button></>}>
      <ItemSummary item={item} who={who} />
      {item.note && <div className="n-quote">
        <span className="n-quote-by">The reviewer said it is not an error</span>
        <span className="n-quote-text"><WithHidden text={item.noteEnglish ?? item.note} /></span>
        {item.noteEnglish && <span className="n-quote-orig"><WithHidden text={item.note} /></span>}
      </div>}
      <Field label="Note for the reviewer" htmlFor={id}
        hint="Optional. Say what to fix. The reviewer sees this as you write it, so leave out pay and rates.">
        <textarea id={id} className="n-textarea" rows={3} autoFocus value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
    </Drawer>
  );
}

function ExcludeDrawer({ item, who, busy, onClose, act }: any) {
  const [reason, setReason] = useState('');
  const [from, setFrom] = useState(() => todayNY());
  const id = `ex-${item.emp}`.replace(/[^\w-]/g, '_');
  return (
    <Drawer title={`Exclude ${who} from the early/late check`} context="Time-card review" onClose={onClose} note="Logged with your reason."
      footer={<><Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" disabled={!reason.trim() || !from} busy={busy}
          onClick={async () => { const r = await act(() => setOffHoursExclusion(item.emp, true, reason, from)); if (r.ok) onClose(); }}>
          Exclude from {fmtDate(from)}</Button></>}>
      <p className="n-m0">Their punches are never flagged early or late from this date. Every other rule still applies.</p>
      <Field label="Reason" htmlFor={`${id}-r`} hint="e.g. works the 6 AM shift by arrangement">
        <input id={`${id}-r`} className="n-input" value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
      <Field label="From" htmlFor={`${id}-f`}><input id={`${id}-f`} className="n-input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
    </Drawer>
  );
}

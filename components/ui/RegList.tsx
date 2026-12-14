'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import Icon from './Icon';
import { useSticky } from './useSticky';

export type RegItem = {
  id: string; href: string;
  /** The record's name (policy number, tenant). */
  a: React.ReactNode;
  /** Its key figure, top right (premium, owed). */
  b?: React.ReactNode;
  /** One line under it (carrier · property). */
  c?: React.ReactNode;
  /** A short note, bottom right (47 days, late). */
  d?: React.ReactNode;
  /** Text searched by the filter box. */
  text: string;
  /** Which pill it belongs to. */
  group?: string;
};

/**
 * The list beside the record (from Direction B): on a record page the register stays open
 * on the left, so moving from one policy, case or move-out to the next is one click. Its
 * filter and pill are remembered for the session.
 *
 * It is open by default from 1440px, where it, the record and the record's side column all fit.
 * Below that it folds to a button
 * above the record ("Cases · 42") that opens it, so it never squeezes the record. The person's
 * choice is remembered for the session across every register. It sets data-reg on its
 * .n-beside parent; the template's CSS does the rest, so the server render already has the
 * right layout for each width.
 */
export default function RegList({ title, items, currentId, pills, newAction, stickyKey, label, filters }: {
  title: string; items: RegItem[]; currentId: string;
  pills?: Array<{ key: string; label: string }>; newAction?: React.ReactNode; stickyKey: string; label?: string;
  /**
   * The list page's own filters, shared: the same search, pill and any further filter (`match`,
   * drawn by `extra`), so the list beside a record shows what the list page showed and changing
   * either changes both (Policies, owner Nov 26 2026). Without it the list keeps its own.
   */
  filters?: {
    q: string; setQ: (v: string) => void; pill: string; setPill: (v: string) => void;
    match?: (it: RegItem) => boolean; extra?: React.ReactNode;
  };
}) {
  const [ownQ, setOwnQ] = useSticky(`reg.${stickyKey}.q`, '');
  const [ownPill, setOwnPill] = useSticky(`reg.${stickyKey}.pill`, pills?.[0]?.key ?? '');
  const q = filters ? filters.q : ownQ;
  const setQ = filters ? filters.setQ : setOwnQ;
  const pill = filters ? filters.pill : ownPill;
  const setPill = filters ? filters.setPill : setOwnPill;
  const match = filters?.match;
  // "Policies" reads "policies" in a sentence; "NTQ cases" keeps its capitals.
  const lower = title.replace(/^[A-Z](?![A-Z])/, (m) => m.toLowerCase());
  const list = useRef<HTMLDivElement>(null);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  // The open record is listed only when it matches, like any other (owner, Nov 26 2026): a filter
  // that leaves it out means it isn't one of the records being worked through.
  const narrowed = useMemo(() => {
    const t = q.trim().toLowerCase();
    return items.filter((it) => (!t || it.text.toLowerCase().includes(t)) && (!match || match(it)));
  }, [items, q, match]);
  const shown = useMemo(() => narrowed.filter((it) => !pills || !pill || pill === 'all' || it.group === pill),
    [narrowed, pill, pills]);
  // Bring the open record into view in the list.
  useEffect(() => {
    if (!mounted) return;
    list.current?.querySelector<HTMLElement>('[aria-current="page"]')?.scrollIntoView({ block: 'nearest' });
  }, [mounted, currentId]);
  // 'auto' leaves it to the width (open from 1440px); a click makes it the person's choice.
  const [fold, setFold] = useSticky<'auto' | 'open' | 'closed'>('reg.layout', 'auto', { lasting: true });
  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    const parent = nav.current?.parentElement;
    if (!parent) return;
    if (fold === 'auto') delete parent.dataset.reg; else parent.dataset.reg = fold;
  }, [fold]);
  // Each pill counts what the search and filters leave, as on the list page.
  const counts = useMemo(() => Object.fromEntries((pills ?? []).map((p) => [p.key,
    p.key === 'all' ? narrowed.length : narrowed.filter((i) => i.group === p.key).length])), [narrowed, pills]);

  return (
    <>
    <button type="button" className="n-reg-fold" onClick={() => setFold('open')} title={`Show the list of ${lower}`} aria-expanded={false}>
      <Icon name="menu" /><span>{title}&nbsp;· {items.length}</span>
    </button>
    <nav className="n-reglist" aria-label={label ?? title} ref={nav}>
      <div className="n-reglist-head">
        <div className="n-row between"><span className="n-strong">{title}</span>
          <span className="n-row">{newAction}
            <button type="button" className="n-btn ghost sm icon n-reglist-hide" onClick={() => setFold('closed')} aria-label={`Hide the list of ${lower}`} title="Hide the list">
              <Icon name="close" />
            </button>
          </span>
        </div>
        <div className="n-search">
          <Icon name="search" />
          <input className="n-input sm" value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Filter ${lower}`}
            aria-label={`Filter ${lower}`} />
        </div>
        {filters?.extra}
        {pills && (
          <div className="n-pills" role="group" aria-label="Show">
            {pills.map((p) => (
              <button key={p.key} type="button" className="n-pill sm"
                aria-pressed={pill === p.key} onClick={() => setPill(p.key)}>
                {p.label}<span className="n-pill-count">{counts[p.key]}</span>
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="n-reglist-items" ref={list}>
        {shown.map((it) => (
          <Link key={it.id} href={it.href} className="n-reglist-item" aria-current={it.id === currentId ? 'page' : undefined}>
            <span className="a">{it.a}</span><span className="b">{it.b}</span>
            <span className="c">{it.c}</span><span className="d">{it.d}</span>
          </Link>
        ))}
        {!shown.length && <div className="n-empty tight"><div className="n-empty-line">Nothing matches.</div></div>}
      </div>
    </nav>
    </>
  );
}

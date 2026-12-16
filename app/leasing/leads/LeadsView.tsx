'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { LeadRow } from '@/lib/leasing-data';
import { fmtPhone, isOpen, SOURCE_LABEL, STAGES, STAGE_LABEL, STAGE_TONE, type Stage } from '@/lib/leasing-core';
import AddLead, { type Choice, type AgentChoice } from '@/components/leasing/AddLead';
import { TODO_KINDS, type Todo, type TodoKey } from '@/lib/leasing-contacts-core';
import {
  Badge, Button, Card, DataTable, Figures, Page, PageHead, Pills, PropertyFilter, Toolbar, fmtDateTime, plural, usePropertyPick, useSticky, type Column,
} from '@/components/ui';
import { matchesPick, type Foundation } from '@/lib/property-foundation';

type Show = 'due' | 'open' | 'all' | Stage;
/** A lead as the list shows and searches it; the rest is on the lead's own page. */
export type ListLead = Pick<LeadRow, 'id' | 'name' | 'phone' | 'email' | 'property_id' | 'property_name' | 'listing_name' | 'stage' | 'lost_reason'
  | 'waiting_since' | 'source' | 'agent_name' | 'received_at'>;

/**
 * Leads: every lead, newest first, each with what is outstanding on it
 * (owner, Dec 7 2026: "show each lead if it is outstanding to do something and tell user what needs to be
 * done"), narrowed by what is to do, by stage and by a search on name, phone, email, listing or property.
 * Today's counts open it on one kind of work (?todo=). A row opens the lead. "Add a lead" opens the drawer
 * to add one from a call, a text, an email, a walk-in or another site.
 */
export default function LeadsView({ leads, todos, todo, agents, properties, foundation, canEdit, startAdding, stage }: {
  leads: ListLead[]; todos: Record<string, Todo | null>; todo: TodoKey | null; agents: AgentChoice[]; properties: Choice[]; foundation: Foundation;
  canEdit: boolean; startAdding: boolean; stage: string | null;
}) {
  const router = useRouter();
  const [adding, setAdding] = useState(startAdding && canEdit);
  // Opened from Today on one kind of work: that work, whatever was chosen before.
  const [show, setShow] = useSticky<Show>('leasing.leads.show', (todo ? 'due' : STAGES.some((s) => s.key === stage) ? stage : 'open') as Show);
  const [kind, setKind] = useState<TodoKey | 'any'>(todo ?? 'any');
  useEffect(() => {
    if (todo) { setShow('due'); setKind(todo); } else if (STAGES.some((s) => s.key === stage)) setShow(stage as Show);
  }, [todo, stage, setShow]);
  const [q, setQ] = useSticky('leasing.leads.q', '');
  // The one property filter, the same as every register (owner, Dec 16 2026).
  const [place, setPlace] = usePropertyPick('leasing.leads');
  const placed = useMemo(() => leads.filter((l) => matchesPick(foundation, l.property_id, place)), [leads, foundation, place]);

  const isDue = (l: ListLead) => !!todos[l.id]?.due;
  const counts = useMemo(() => {
    const c: Record<string, number> = { open: 0, all: placed.length, due: 0 };
    for (const l of placed) { c[l.stage] = (c[l.stage] ?? 0) + 1; if (isOpen(l.stage)) c.open++; }
    for (const l of placed) {
      const t = todos[l.id];
      if (t?.due) { c.due++; c[`todo:${t.key}`] = (c[`todo:${t.key}`] ?? 0) + 1; }
    }
    return c;
  }, [placed, todos]);
  const words = q.trim().toLowerCase();
  const digits = words.replace(/\D/g, '');
  const rows = placed.filter((l) => (show === 'all' ? true : show === 'due' ? isDue(l) && (kind === 'any' || todos[l.id]?.key === kind)
    : show === 'open' ? isOpen(l.stage) : l.stage === show))
    .filter((l) => !words || [l.name, l.email, l.listing_name, l.property_name, l.agent_name].some((x) => x?.toLowerCase().includes(words))
      || (digits.length >= 3 && (l.phone ?? '').includes(digits)));

  const who = (l: ListLead) => l.name ?? (l.phone ? fmtPhone(l.phone) : l.email) ?? 'No name given';
  const cols: Column<ListLead>[] = [
    { key: 'name', label: 'Lead', sortValue: (l) => who(l).toLowerCase(), render: (l) => <>
      <div className="n-strong"><Link href={`/leasing/leads/${l.id}`}>{who(l)}</Link></div>
      <div className="n-sub">{[l.phone && fmtPhone(l.phone), l.email].filter(Boolean).join(' · ') || 'No phone or email'}</div></> },
    { key: 'property_name', label: 'For', sortValue: (l) => l.property_name ?? l.listing_name ?? '', render: (l) => l.property_name ?? l.listing_name ?? 'No property yet' },
    { key: 'stage', label: 'Stage', sortValue: (l) => STAGES.findIndex((s) => s.key === l.stage), render: (l) => <>
      <Badge tone={STAGE_TONE[l.stage] as any}>{STAGE_LABEL[l.stage]}</Badge>
      {l.waiting_since && <div className="n-sub">Wrote again</div>}
      {l.lost_reason && <div className="n-sub">{l.lost_reason}</div>}</> },
    { key: 'todo', label: 'To do', sortValue: (l) => { const t = todos[l.id]; return t ? (t.late ? 0 : t.due ? 1 : 2) : 3; }, render: (l) => {
      const t = todos[l.id];
      if (!t) return <span className="n-sub">Nothing</span>;
      return <>{t.due && <Badge tone={t.late ? 'stop' : 'warn'}>{t.late ? (t.key === 'result' ? 'Overdue' : 'Late') : 'To do'}</Badge>}
        <div className={t.due ? undefined : 'n-sub'}>{t.label}</div></>;
    } },
    { key: 'source', label: 'From', render: (l) => SOURCE_LABEL[l.source] },
    { key: 'agent_name', label: 'Agent', render: (l) => l.agent_name ?? 'Nobody yet' },
    { key: 'received_at', label: 'Came in', kind: 'date', render: (l) => fmtDateTime(l.received_at) },
  ];
  const zillow = leads.filter((l) => l.source === 'zillow').length;
  const moved = leads.filter((l) => l.stage === 'moved').length;
  const lost = leads.filter((l) => l.stage === 'lost').length;

  return (
    <Page template="list">
      <PageHead title={plural(rows.length, 'lead')}
        lede="Every lead, newest first. Zillow’s arrive by themselves; add the ones from a call, a text, an email or a walk-in."
        short="Every lead, newest first."
        actions={canEdit ? <Button variant="primary" onClick={() => setAdding(true)}>Add a lead</Button> : null} />
      <Figures items={[
        { label: 'Leads', value: String(leads.length), sub: `${zillow} from Zillow · ${leads.length - zillow} added by hand` },
        { label: 'To do now', value: String(counts.due), sub: 'Leads waiting on the team', tone: counts.due ? 'warn' : undefined, onClick: () => { setShow('due'); setKind('any'); }, pressed: show === 'due' },
        { label: 'Still open', value: String(counts.open), onClick: () => setShow('open'), pressed: show === 'open' },
        { label: 'Moved in', value: String(moved), sub: `${leads.length ? Math.round((moved / leads.length) * 100) : 0}% of the leads`, onClick: () => setShow('moved'), pressed: show === 'moved' },
        { label: 'Lost', value: String(lost), onClick: () => setShow('lost'), pressed: show === 'lost' },
      ]} />
      <Card>
        <Toolbar>
          <input className="n-input n-search" type="search" aria-label="Find a lead" placeholder="Name, phone, email, listing or property"
            value={q} onChange={(e) => setQ(e.target.value)} />
          <PropertyFilter size="md" foundation={foundation} rows={leads.map((l) => l.property_id)} value={place} onChange={setPlace} />
          <Pills<Show> label="Stage" value={show} onChange={setShow} items={[
            { key: 'due', label: 'To do', count: counts.due },
            { key: 'open', label: 'Open', count: counts.open },
            ...STAGES.filter((s) => counts[s.key]).map((s) => ({ key: s.key as Show, label: s.label, count: counts[s.key] })),
            { key: 'all', label: 'Every lead', count: counts.all },
          ]} />
        </Toolbar>
        {show === 'due' && counts.due > 0 && <Toolbar>
          <Pills<TodoKey | 'any'> label="What to do" value={kind} onChange={setKind} items={[
            { key: 'any', label: 'Everything', count: counts.due },
            ...TODO_KINDS.filter((k) => counts[`todo:${k.key}`]).map((k) => ({ key: k.key, label: k.title, count: counts[`todo:${k.key}`] })),
          ]} />
        </Toolbar>}
        <DataTable columns={cols} rows={rows} rowKey={(l) => l.id} rowHref={(l) => `/leasing/leads/${l.id}`}
          defaultSort={{ key: 'todo', dir: 'asc' }} stickyKey="leasing.leads.todo" pageSize={50}
          attention={(l) => isDue(l)}
          empty={show === 'due' && !q ? 'Nothing is waiting on the team. Every lead is answered and moving.'
            : q || show !== 'all' ? 'No lead matches. Clear the search or choose another stage.' : 'No lead in this period yet.'} />
      </Card>
      {adding && <AddLead agents={agents} properties={properties} onClose={() => setAdding(false)}
        onAdded={(id) => { setAdding(false); router.push(`/leasing/leads/${id}`); }} />}
    </Page>
  );
}

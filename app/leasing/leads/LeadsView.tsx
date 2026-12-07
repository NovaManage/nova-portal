'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { LeadRow } from '@/lib/leasing-data';
import { fmtPhone, isOpen, SOURCE_LABEL, STAGES, STAGE_LABEL, STAGE_TONE, type Stage } from '@/lib/leasing-core';
import AddLead, { type Choice, type AgentChoice } from '@/components/leasing/AddLead';
import {
  Badge, Button, Card, DataTable, Figures, Page, PageHead, PillLinks, Pills, Toolbar, fmtDateTime, plural, useSticky, type Column,
} from '@/components/ui';

type Show = 'open' | 'all' | Stage;

/**
 * Leads: every lead of the period, newest first, narrowed by stage and a search on name, phone,
 * email, listing or property. A row opens the lead. "Add a lead" opens the drawer to add one from a
 * call, a text, an email, a walk-in or another site.
 */
export default function LeadsView({ leads, days, agents, properties, canEdit, startAdding, stage }: {
  leads: LeadRow[]; days: number; agents: AgentChoice[]; properties: Choice[]; canEdit: boolean; startAdding: boolean; stage: string | null;
}) {
  const router = useRouter();
  const [adding, setAdding] = useState(startAdding && canEdit);
  const [show, setShow] = useSticky<Show>('leasing.leads.show', (STAGES.some((s) => s.key === stage) ? stage : 'open') as Show);
  const [q, setQ] = useSticky('leasing.leads.q', '');

  const counts = useMemo(() => {
    const c: Record<string, number> = { open: 0, all: leads.length };
    for (const l of leads) { c[l.stage] = (c[l.stage] ?? 0) + 1; if (isOpen(l.stage)) c.open++; }
    return c;
  }, [leads]);
  const words = q.trim().toLowerCase();
  const digits = words.replace(/\D/g, '');
  const rows = leads.filter((l) => (show === 'all' ? true : show === 'open' ? isOpen(l.stage) : l.stage === show))
    .filter((l) => !words || [l.name, l.email, l.listing_name, l.property_name, l.agent_name].some((x) => x?.toLowerCase().includes(words))
      || (digits.length >= 3 && (l.phone ?? '').includes(digits)));

  const who = (l: LeadRow) => l.name ?? (l.phone ? fmtPhone(l.phone) : l.email) ?? 'No name given';
  const cols: Column<LeadRow>[] = [
    { key: 'name', label: 'Lead', sortValue: (l) => who(l).toLowerCase(), render: (l) => <>
      <div className="n-strong"><Link href={`/leasing/leads/${l.id}`}>{who(l)}</Link></div>
      <div className="n-sub">{[l.phone && fmtPhone(l.phone), l.email].filter(Boolean).join(' · ') || 'No phone or email'}</div></> },
    { key: 'property_name', label: 'For', sortValue: (l) => l.property_name ?? l.listing_name ?? '', render: (l) => l.property_name ?? l.listing_name ?? 'No property yet' },
    { key: 'stage', label: 'Stage', sortValue: (l) => STAGES.findIndex((s) => s.key === l.stage), render: (l) => <>
      <Badge tone={STAGE_TONE[l.stage] as any}>{STAGE_LABEL[l.stage]}</Badge>
      {l.waiting_since && <div className="n-sub">Wrote again</div>}
      {l.lost_reason && <div className="n-sub">{l.lost_reason}</div>}</> },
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
        lede={`Leads from the last ${days} days: Zillow’s arrive by themselves; add the ones from a call, a text, an email or a walk-in.`}
        short={`The last ${days} days.`}
        actions={canEdit ? <Button variant="primary" onClick={() => setAdding(true)}>Add a lead</Button> : null} />
      <Figures items={[
        { label: 'Leads', value: String(leads.length), sub: `${zillow} from Zillow · ${leads.length - zillow} added by hand` },
        { label: 'Still open', value: String(counts.open), onClick: () => setShow('open'), pressed: show === 'open' },
        { label: 'Moved in', value: String(moved), sub: `${leads.length ? Math.round((moved / leads.length) * 100) : 0}% of the leads`, onClick: () => setShow('moved'), pressed: show === 'moved' },
        { label: 'Lost', value: String(lost), onClick: () => setShow('lost'), pressed: show === 'lost' },
      ]} />
      <Card>
        <Toolbar end={<PillLinks label="Period" current={`/leasing/leads?days=${days}`} items={[30, 90, 365].map((d) => ({ href: `/leasing/leads?days=${d}`, label: d === 365 ? 'A year' : `${d} days` }))} />}>
          <input className="n-input n-search" type="search" aria-label="Find a lead" placeholder="Name, phone, email, listing or property"
            value={q} onChange={(e) => setQ(e.target.value)} />
          <Pills<Show> label="Stage" value={show} onChange={setShow} items={[
            { key: 'open', label: 'Open', count: counts.open },
            ...STAGES.filter((s) => counts[s.key]).map((s) => ({ key: s.key as Show, label: s.label, count: counts[s.key] })),
            { key: 'all', label: 'All', count: counts.all },
          ]} />
        </Toolbar>
        <DataTable columns={cols} rows={rows} rowKey={(l) => l.id} rowHref={(l) => `/leasing/leads/${l.id}`}
          defaultSort={{ key: 'received_at', dir: 'desc' }} stickyKey="leasing.leads" pageSize={50}
          attention={(l) => l.stage === 'new' || Boolean(l.waiting_since)}
          empty={q || show !== 'all' ? 'No lead matches. Clear the search or choose another stage.' : 'No lead in this period yet.'} />
      </Card>
      {adding && <AddLead agents={agents} properties={properties} onClose={() => setAdding(false)}
        onAdded={(id) => { setAdding(false); router.push(`/leasing/leads/${id}`); }} />}
    </Page>
  );
}

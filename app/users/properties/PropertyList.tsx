'use client';

import { useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { decidePropertyLinks, confirmProposed } from '@/lib/property-link-actions';
import { Alert, Badge, Button, Card, CardBody, CardHead, DataTable, Empty, Pills, Toolbar, useSticky, type Column } from '@/components/ui';

type Link = {
  id: string; system: 'appwork' | 'payroll'; location_id: number | null;
  location_name: string | null; ext_id: string; ext_code: string | null; ext_name: string;
  property_id: string | null; status: 'proposed' | 'confirmed' | 'not_a_property';
  proposed_how: 'name' | 'code' | 'manual' | null; seen_at: string; confirmed_at: string | null;
};
type Prop = { id: string; name: string; active: boolean | null; parent_property_id: string | null };

type View = 'check' | 'nomatch' | 'confirmed' | 'not' | 'all';

const SYSTEM: Record<Link['system'], string> = { appwork: 'AppWork', payroll: 'Payroll' };

const viewOf = (l: Link): Exclude<View, 'all'> =>
  l.status === 'confirmed' ? 'confirmed' : l.status === 'not_a_property' ? 'not'
  : l.property_id ? 'check' : 'nomatch';

/**
 * AppWork and Payroll name properties their own way. Each name is linked to a portal
 * property; the portal proposes a match by name, and nothing counts until confirmed.
 */
export default function PropertyList({ links, properties }: { links: Link[]; properties: Prop[] }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const counts = useMemo(() => {
    const c = { check: 0, nomatch: 0, confirmed: 0, not: 0, all: links.length };
    for (const l of links) c[viewOf(l)]++;
    return c;
  }, [links]);
  const [view, setView] = useSticky<View>('props.links.view', counts.check ? 'check' : counts.nomatch ? 'nomatch' : 'all');
  // A choice made in a row's picker before it is confirmed (id → property id).
  const [picked, setPicked] = useState<Record<string, string>>({});

  const ORDER = { appwork: 0, payroll: 1 } as const;
  const shown = links.filter((l) => view === 'all' || viewOf(l) === view)
    .sort((a, b) => ORDER[a.system] - ORDER[b.system] || a.ext_name.localeCompare(b.ext_name));

  const run = (fn: () => Promise<{ ok: boolean; message?: string; error?: string }>) => start(async () => {
    const r = await fn();
    setMsg(r.ok ? { ok: true, text: r.message ?? 'Done.' } : { ok: false, text: r.error ?? 'That did not work.' });
    if (r.ok) { setPicked({}); router.refresh(); }
  });

  const checkable = shown.filter((l) => viewOf(l) === 'check');
  const propName = (id: string | null) => properties.find((p) => p.id === id)?.name ?? null;

  const columns: Column<Link>[] = [
    { key: 'ext_name', label: 'As the system names it', render: (l) => <><span className="n-strong">{l.ext_name}</span>
      {l.ext_code && l.ext_code !== l.ext_name && <span className="n-sub">Code {l.ext_code}</span>}</> },
    { key: 'system', label: 'Where', sortValue: (l) => SYSTEM[l.system], render: (l) => SYSTEM[l.system] },
    { key: 'property_id', label: 'Portal property', sortValue: (l) => propName(picked[l.id] ?? l.property_id), render: (l) => {
      if (viewOf(l) === 'not') return <span className="n-muted">None</span>;
      return (
        <select className="n-select n-maxw" aria-label={`Portal property for ${l.ext_name}`} value={picked[l.id] ?? l.property_id ?? ''} disabled={busy}
          onChange={(e) => setPicked((x) => ({ ...x, [l.id]: e.target.value }))}>
          <option value="">Pick a property…</option>
          {properties.map((p) => <option key={p.id} value={p.id}>{p.name}{p.active === false ? ' (inactive)' : ''}</option>)}
        </select>
      );
    } },
    { key: 'status', label: 'State', sortValue: (l) => viewOf(l), render: (l) => {
      const v = viewOf(l);
      return v === 'confirmed' ? <Badge tone="ok">Confirmed</Badge>
        : v === 'check' ? <Badge tone="warn">Matched by {l.proposed_how === 'code' ? 'Payroll’s Rent Manager name' : 'name'}</Badge>
        : v === 'nomatch' ? <Badge>No match</Badge> : <Badge>Not a property</Badge>;
    } },
    { key: 'act', label: '', noSort: true, className: 'actions', render: (l) => {
      const v = viewOf(l);
      const choice = picked[l.id] ?? l.property_id ?? '';
      const changed = !!choice && choice !== l.property_id;
      return (
        <span className="n-btn-group">
          {v !== 'not' && choice && (v !== 'confirmed' || changed) && (
            <Button size="sm" disabled={busy}
              onClick={() => run(() => decidePropertyLinks([l.id], { status: 'confirmed', property_id: choice }))}>
              {v === 'confirmed' ? 'Save change' : 'Confirm'}
            </Button>
          )}
          {v !== 'not' && v !== 'confirmed' && (
            <Button size="sm" variant="ghost" disabled={busy}
              onClick={() => run(() => decidePropertyLinks([l.id], { status: 'not_a_property' }))}>Not a property</Button>
          )}
          {(v === 'confirmed' || v === 'not') && !changed && (
            <Button size="sm" variant="ghost" disabled={busy}
              onClick={() => run(() => decidePropertyLinks([l.id], { status: 'proposed' }))}>Undo</Button>
          )}
        </span>
      );
    } },
  ];

  return (
    <Card aria-labelledby="links-h">
      <CardHead id="links-h" title="AppWork and Payroll names"
        sub="Each name is linked to a portal property. The portal proposes a match by name; nothing counts until you confirm it." />
      <Toolbar end={view === 'check' && checkable.length > 0 && (
        <Button size="sm" disabled={busy} onClick={() => run(() => confirmProposed(checkable.map((l) => l.id)))}>
          {checkable.length === 1 ? 'Confirm the 1 match' : `Confirm all ${checkable.length} matches`}
        </Button>
      )}>
        <Pills label="Which names to show" value={view} onChange={setView} items={[
          { key: 'check', label: 'To confirm', count: counts.check },
          { key: 'nomatch', label: 'No match', count: counts.nomatch },
          { key: 'confirmed', label: 'Confirmed', count: counts.confirmed },
          { key: 'not', label: 'Not a property', count: counts.not },
          { key: 'all', label: 'All', count: counts.all },
        ]} />
      </Toolbar>
      {msg && <CardBody><Alert tone={msg.ok ? 'ok' : 'stop'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</Alert></CardBody>}
      {links.length === 0 ? (
        <Empty title="No AppWork or Payroll names yet">
          Read Rent Manager again above: AppWork&rsquo;s properties and Payroll&rsquo;s names are read with it, and the portal
          proposes a match for each by name.
        </Empty>
      ) : (
        <DataTable columns={columns} rows={shown} rowKey={(l) => l.id} stickyKey="props-links" caption="AppWork and Payroll names"
          empty={<Empty title="No names in this list">Choose another list above, or All.</Empty>} />
      )}
    </Card>
  );
}

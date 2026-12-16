'use client';

import { useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { tieProperty, addRmProperty, markRmProperty, refreshPropertyLinks } from '@/lib/property-link-actions';
import {
  Alert, Button, Card, CardBody, CardHead, Confirm, DataTable, Empty, Figures, Fold, Icon, type Column,
} from '@/components/ui';

export type RmRow = { location_id: number; property_id: number; location_name: string | null; short_name: string | null;
  name: string; is_property: boolean; gone_at: string | null };
export type TieRow = { id: string; name: string; guess: string | null; how: 'name' | 'near' | null; parts: number;
  /** Made by Insurance from what is bound, not in Rent Manager yet: tied when Rent Manager has it, and it holds nothing up. */
  insurance?: boolean };

const key = (r: { location_id: number; property_id: number }) => `${r.location_id}|${r.property_id}`;
const where = (r: RmRow) => r.location_name ?? `Location ${r.location_id}`;

type Ask = { title: string; body: React.ReactNode; label: string; go: () => Promise<{ ok: boolean; message?: string; error?: string }> };

/**
 * Rent Manager is the source of every property. Ties each property already in the portal to
 * its Rent Manager property (once, and for good), and lists what Rent Manager has that the
 * portal doesn't. A tie or an addition can't be undone, so each asks first.
 */
export default function RmTieUp({ untied, free, waiting, notProperty, gone, counts, parts, children }: {
  untied: TieRow[]; free: RmRow[]; waiting: RmRow[]; notProperty: RmRow[]; gone: { id: string; name: string; where: string }[];
  /** Parts not tied to a Rent Manager property of their own, for "it's this part". */
  parts: { id: string; name: string; under: string }[];
  counts: { tied: number; total: number; rmRead: number };
  /** What comes between the Rent Manager work and the entries kept out (the AppWork and Payroll names). */
  children?: React.ReactNode;
}) {
  const router = useRouter();
  const [busy, start] = useTransition();
  // Only the properties that should already be in Rent Manager hold back the morning's additions.
  const blocking = untied.filter((u) => !u.insurance).length;
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pick, setPick] = useState<Record<string, string>>({});
  const [ask, setAsk] = useState<Ask | null>(null);
  const run = (fn: () => Promise<{ ok: boolean; message?: string; error?: string }>) => start(async () => {
    const r = await fn();
    setMsg(r.ok ? { ok: true, text: r.message ?? 'Done.' } : { ok: false, text: r.error ?? 'That did not work.' });
    if (r.ok) { setPick({}); router.refresh(); }
  });

  const byLoc = useMemo(() => {
    const m = new Map<string, RmRow[]>();
    for (const r of free) m.set(where(r), [...(m.get(where(r)) ?? []), r]);
    return [...m.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [free]);
  const rmByKey = useMemo(() => new Map([...free, ...waiting].map((r) => [key(r), r])), [free, waiting]);

  const tieCols: Column<TieRow>[] = [
    { key: 'name', label: 'In the portal', render: (u) => <><span className="n-strong">{u.name}</span>
      {u.parts > 0 && <span className="n-sub">{u.parts} part{u.parts === 1 ? '' : 's'} under it</span>}
      {u.insurance && <span className="n-sub">Made by Insurance; tie it once Rent Manager has it</span>}</> },
    { key: 'guess', label: 'Rent Manager property', sortValue: (u) => rmByKey.get(pick[u.id] ?? u.guess ?? '')?.name ?? null,
      render: (u) => {
        const choice = pick[u.id] ?? u.guess ?? '';
        return (
          <div className="n-stack tight">
            <select className="n-select n-maxw" aria-label={`Rent Manager property for ${u.name}`} value={choice} disabled={busy}
              onChange={(e) => setPick((x) => ({ ...x, [u.id]: e.target.value }))}>
              <option value="">Pick the Rent Manager property…</option>
              {byLoc.map(([loc, rows]) => (
                <optgroup key={loc} label={loc}>
                  {rows.map((x) => <option key={key(x)} value={key(x)}>{x.name}{x.short_name ? ` (${x.short_name})` : ''}</option>)}
                </optgroup>
              ))}
            </select>
            {u.guess && choice === u.guess && (
              <span className="n-sub">{u.how === 'name' ? 'Same name in Rent Manager' : 'A close name in Rent Manager: check it'}</span>
            )}
          </div>
        );
      } },
    { key: 'act', label: '', noSort: true, className: 'actions', render: (u) => {
      const r = rmByKey.get(pick[u.id] ?? u.guess ?? '');
      return (
        <Button size="sm" disabled={busy || !r} onClick={() => r && setAsk({
          title: `Tie ${u.name} to ${r.name}?`,
          body: <><p>{u.name} becomes Rent Manager&rsquo;s <strong>{r.name}</strong> in {where(r)}, and takes Rent Manager&rsquo;s name
            from now on.{u.parts > 0 && ` Its ${u.parts} part${u.parts === 1 ? '' : 's'} tie through it.`}</p>
            <p>A tie is for good: nothing unties it. It decides who sees this property&rsquo;s records.</p></>,
          label: `Tie to ${r.name}`, go: () => tieProperty(u.id, r.location_id, r.property_id),
        })}>Tie</Button>
      );
    } },
  ];

  const waitCols: Column<RmRow>[] = [
    { key: 'name', label: 'Rent Manager property', render: (r) => <><span className="n-strong">{r.name}</span>
      {r.short_name && <span className="n-sub">Code {r.short_name}</span>}</> },
    { key: 'location_name', label: 'Location', sortValue: where, render: where },
    ...(parts.length ? [{ key: 'part', label: 'Or it’s a part already here', noSort: true, render: (r: RmRow) => (
      <select className="n-select" aria-label={`Part that is ${r.name}`} value={pick[`part:${key(r)}`] ?? ''} disabled={busy}
        onChange={(e) => setPick((x) => ({ ...x, [`part:${key(r)}`]: e.target.value }))}>
        <option value="">No</option>
        {parts.map((p) => <option key={p.id} value={p.id}>{p.name} (under {p.under})</option>)}
      </select>
    ) } as Column<RmRow>] : []),
    { key: 'act', label: '', noSort: true, className: 'actions', render: (r) => {
      const part = parts.find((p) => p.id === pick[`part:${key(r)}`]);
      return (
        <span className="n-btn-group">
          {part ? (
            <Button size="sm" disabled={busy} onClick={() => setAsk({
              title: `Tie ${part.name} to ${r.name}?`,
              body: <><p>The part {part.name} (under {part.under}) is tied to Rent Manager&rsquo;s <strong>{r.name}</strong> in
                {' '}{where(r)} as well, so its Rent Manager records follow it and it is never added twice.</p>
                <p>A tie is for good: nothing unties it.</p></>,
              label: `Tie ${part.name}`, go: () => tieProperty(part.id, r.location_id, r.property_id),
            })}>Tie to the part</Button>
          ) : (
            <Button size="sm" disabled={busy} onClick={() => setAsk({
              title: `Add ${r.name} to the portal now?`,
              body: <p>It is added with Rent Manager&rsquo;s name, tied to {r.name} in {where(r)} for good.
                {untied.length > 0 && ' Check first that it isn’t one of the properties above waiting to be tied, or it would be in the portal twice.'}</p>,
              label: `Add ${r.name}`, go: () => addRmProperty(r.location_id, r.property_id),
            })}>Add now</Button>
          )}
          <Button size="sm" variant="ghost" disabled={busy}
            onClick={() => run(() => markRmProperty(r.location_id, r.property_id, false))}>Not a real property</Button>
        </span>
      );
    } },
  ];

  const notCols: Column<RmRow>[] = [
    { key: 'name', label: 'Rent Manager entry', render: (r) => <span className="n-strong">{r.name}</span> },
    { key: 'location_name', label: 'Location', sortValue: where, render: where },
    { key: 'act', label: '', noSort: true, className: 'actions', render: (r) => (
      <Button size="sm" variant="ghost" disabled={busy}
        onClick={() => run(() => markRmProperty(r.location_id, r.property_id, true))}>Undo: it is a property</Button>
    ) },
  ];

  return (
    <>
      <Figures label="The property list" items={[
        { label: 'Tied to Rent Manager', value: <>{counts.tied}<span className="n-sub"> of {counts.total}</span></>, sub: 'Properties in the portal' },
        { label: 'To tie', value: untied.length, sub: 'In the portal, not yet tied', tone: untied.length ? 'warn' : undefined },
        { label: 'New in Rent Manager', value: waiting.length, sub: blocking ? 'Added once every property is tied' : 'Added every morning' },
        { label: 'Kept out', value: notProperty.length, sub: 'Rent Manager entries that aren’t real buildings' },
      ]} />

      {msg && <Alert tone={msg.ok ? 'ok' : 'stop'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</Alert>}

      {gone.length > 0 && (
        <Alert tone="warn" title={`Rent Manager no longer has ${gone.length === 1 ? 'this property' : 'these properties'}`}>
          {gone.map((g) => `${g.name} (${g.where})`).join(', ')}. They stay in the portal because records point at them. Check Rent Manager.
        </Alert>
      )}

      <Card aria-labelledby="rm-h">
        <CardHead id="rm-h" title="Rent Manager"
          sub={`Read ${counts.rmRead} properties across every location. Read again every morning.`}
          actions={<Button onClick={() => run(refreshPropertyLinks)} busy={busy}><Icon name="refresh" />Read Rent Manager again</Button>} />
        {counts.rmRead === 0 ? (
          <Empty title="Nothing read from Rent Manager yet">
            Read it to start: each property already in the portal is then matched to its Rent Manager property for you to confirm.
          </Empty>
        ) : untied.length === 0 && waiting.length === 0 ? (
          <Empty ok title="Every property is tied">Nothing in Rent Manager is waiting to be added.</Empty>
        ) : null}

        {untied.length > 0 && (
          <>
            <CardBody>
              <div className="n-stack tight"><h3 className="n-h3">Tie each property to Rent Manager</h3>
              <div className="n-sub n-measure">Every property in the portal is a Rent Manager property. Pick which one; it then takes
                Rent Manager&rsquo;s name. Parts under it (condo sections, buildings) tie through it.</div></div>
            </CardBody>
            <DataTable columns={tieCols} rows={untied} rowKey={(u) => u.id} stickyKey="props-untied" caption="Properties to tie" />
          </>
        )}

        {waiting.length > 0 && (
          <>
            <CardBody>
              <div className="n-stack tight"><h3 className="n-h3">In Rent Manager, not in the portal</h3>
              <div className="n-sub n-measure">
                {blocking
                  ? 'These are added by themselves once every property above is tied, so none is added twice. Mark any that aren’t real buildings.'
                  : 'Added by themselves every morning. Mark any that aren’t real buildings.'}
              </div></div>
            </CardBody>
            <DataTable columns={waitCols} rows={waiting} rowKey={key} stickyKey="props-waiting" caption="In Rent Manager, not in the portal" />
          </>
        )}
      </Card>

      {children}

      {/* Reference, rarely changed: folded so the work above stays in the first screen. */}
      {notProperty.length > 0 && (
        <Fold title={`${notProperty.length} Rent Manager entr${notProperty.length === 1 ? 'y' : 'ies'} kept out`}
          summary="Marked as not a real building, so never added to the portal">
          <DataTable columns={notCols} rows={notProperty} rowKey={key} stickyKey="props-not" caption="Not real properties" />
        </Fold>
      )}

      {ask && (
        <Confirm title={ask.title} confirmLabel={ask.label} busy={busy} onClose={() => setAsk(null)}
          onConfirm={() => { const go = ask.go; setAsk(null); run(go); }}>
          {ask.body}
        </Confirm>
      )}
    </>
  );
}

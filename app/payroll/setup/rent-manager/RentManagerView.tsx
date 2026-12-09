'use client';

import { plainError } from '@/lib/plain-error';
import { useMemo, useState } from 'react';
import { useCan } from '@/components/Session';
import { useRun } from '@/lib/useRun';
import { rmEnvironmentWord } from '@/components/payroll/rmEnvironment';
import { Alert, Badge, Button, DataTable, Disclosure, fmtDateTime, fmtMoney } from '@/components/ui';
import { readRentManager, confirmRmMapping } from '@/lib/rm-actions';

import { guessPortal, proposeLocation } from '@/lib/rm-mapping-propose';

export default function RentManagerView({ status, readAt, rows, mappings, properties, glRoles,
  portalLocations }: any) {
  const canMap = useCan('payroll.map_rm', 'allow');
  const { run: act, busy } = useRun();

  const locations: any[] = rows.find((r: any) => r.kind === 'locations')?.records ?? [];
  const byLoc = useMemo(() => {
    const m = new Map<number, any[]>();
    for (const r of rows) if (r.location_id != null) m.set(r.location_id, [...(m.get(r.location_id) ?? []), r]);
    return m;
  }, [rows]);
  const portalKeys = portalLocations.map((l: any) => l.key);
  const [pick, setPick] = useState<Record<number, string>>({});

  return (
    <>
      <div className="n-card">
        <header className="n-card-head">
          <h2>Connection</h2>
          <span className="n-row">
            <Badge tone={status.environment === 'live' ? 'stop' : 'warn'}>
              {rmEnvironmentWord(status.environment)}</Badge>
            <Badge tone={status.posting ? 'stop' : 'neutral'}>Posting {status.posting ? 'on' : 'off'}</Badge>
          </span>
        </header>
        <div className="n-card-body n-small">
          {!status.configured ? (
            /* Plain words for whoever reads it; the server's setting names, which only the person who
               looks after the portal needs, are folded under Technical details. */
            <Alert tone="warn" title="Rent Manager is not connected on this server yet.">
              Nothing can be read from Rent Manager or posted to it until it is. Whoever looks after the portal can
              connect it; posting stays off until an administrator turns it on separately.
              <Disclosure summary="Technical details">
                <p className="n-sub n-m0">Not set in Vercel: <span className="n-break">{status.missing.join(', ')}</span>.
                  Leave <span className="n-break">RM_ENABLE_POSTING</span> unset: reading works without it, and every write
                  is refused until it is turned on.</p>
              </Disclosure>
            </Alert>
          ) : (
            <>
              <p className="n-m0">
                {status.environment === 'live'
                  ? 'This is Nova’s live Rent Manager. The pass below only reads.'
                  : 'The pass below only reads.'}
                {readAt ? ` Last read ${fmtDateTime(readAt)}.` : ' Not read yet.'}
              </p>
              {canMap && (
                <Button variant="primary" busy={busy} onClick={() => act(() => readRentManager())}>Read from Rent Manager</Button>
              )}
            </>
          )}
        </div>
      </div>

      {locations.map((loc: any) => {
        const id = Number(loc.LocationID);
        const name = String(loc.FriendlyName || loc.Name || id);
        const mine = byLoc.get(id) ?? [];
        const lookup = (path: string) => mine.find((r: any) => r.kind === 'lookup' && r.path === path);
        const docs = mine.filter((r: any) => r.kind === 'documents');
        const probes = mine.filter((r: any) => r.kind === 'probe');
        const confirmed = mappings.filter((m: any) => m.location_id === id && m.confirmed_at);
        const portal = pick[id] ?? confirmed.find((m: any) => m.kind === 'location')?.portal_key
          ?? guessPortal(name, portalKeys);

        // The same proposal Step 9 makes: one function, so the two never disagree.
        const lines = proposeLocation({ locationId: id, name, portal, rows: mine, properties, glRoles });
        const missing = lines.filter((l) => !l.rm_id);

        return (
          <div className="n-card" key={id}>
            <header className="n-card-head">
              <h2>{name} <span className="n-sub">· location {id}</span></h2>
              {confirmed.length > 0 && <span className="n-badge ok">{confirmed.length} confirmed</span>}
            </header>
            <div className="n-card-body n-small n-stack">
              <label className="n-inline-form">
                <span className="n-nowrap">Portal location</span>
                <select className="n-select auto" value={portal} onChange={(e) => setPick({ ...pick, [id]: e.target.value })}>
                  <option value="">— not a payroll location —</option>
                  {portalLocations.map((l: any) => <option key={l.key} value={l.key}>{l.label}</option>)}
                </select>
              </label>

              <h3 className="n-h3 n-m0">The last run&rsquo;s documents, found here by amount</h3>
              {docs.length === 0 && <p className="n-sub n-m0">None looked for here.</p>}
              {docs.map((d: any) => (
                <div key={d.path}>
                  <strong>{d.path}</strong>{' '}
                  {d.summary.error ? <span className="n-badge stop" title={d.summary.error}>{plainError(d.summary.error)}</span>
                    : <>— {d.summary.matched} found among the newest {d.summary.scanned}</>}
                  {(d.records ?? []).map((h: any, i: number) => (
                    <details key={i} className="n-indent-1">
                      <summary>{h.matched.label}&nbsp;· {fmtMoney(Number(h.matched.amount))}</summary>
                      <pre className="n-json">
                        {JSON.stringify(h.record, null, 2)}</pre>
                    </details>
                  ))}
                </div>
              ))}

              {portal && (
                <>
                  <h3 className="n-h3 n-m0">IDs posting will use in {name}</h3>
                  <DataTable<any> compact stickyKey="payroll.rm-mapping" caption={`IDs posting will use in ${name}`}
                    rows={lines} rowKey={(l) => `${l.kind}|${l.portal_key}`}
                    columns={[
                      { key: 'kind', label: 'Kind', render: (l) => l.kind.replace('_', ' ') },
                      { key: 'portal_key', label: 'Portal', className: 'n-mono' },
                      { key: 'rm_label', label: 'Rent Manager here', sortValue: (l) => (l.rm_id ? l.rm_label : null),
                        render: (l) => (l.rm_id ? <>{l.rm_label} <span className="n-mono n-muted">#{l.rm_id}</span></>
                          : <span className="n-badge stop">not found here</span>) },
                    ]} />
                  <p className="n-sub n-m0">
                    Units, and in Nova South the invoice accounts and charge types, are looked up here
                    by name each time a run is reviewed for posting, and shown on that review.
                  </p>
                  {canMap && (
                    <Button disabled={busy || missing.length > 0}
                      title={missing.length ? `${missing.length} not found here yet` : undefined}
                      onClick={() => act(() => confirmRmMapping(id, name, lines as any))}>
                      Confirm {name}&rsquo;s mapping
                    </Button>
                  )}
                </>
              )}

              <details className="n-mt-4">
                <summary className="n-sub">What answers here ({probes.length} resources)</summary>
                <DataTable<any> compact stickyKey="payroll.rm-probes" caption="What answers here"
                  rows={probes} rowKey={(p) => p.path}
                  columns={[
                    { key: 'path', label: 'Resource', className: 'n-mono' },
                    { key: 'status', label: 'HTTP', kind: 'num', render: (p) => p.status ?? '—' },
                    { key: 'total', label: 'Records', kind: 'num', sortValue: (p) => p.summary.total ?? null, render: (p) => p.summary.total ?? '' },
                    { key: 'fields', label: 'Fields', sortValue: (p) => p.summary.error ?? (p.summary.fields ?? []).join(', '),
                      render: (p) => <span className="n-muted" title={p.summary.error ?? undefined}>{p.summary.error ? plainError(p.summary.error) : (p.summary.fields ?? []).join(', ')}</span> },
                  ]} />
              </details>
            </div>
          </div>
        );
      })}
    </>
  );
}

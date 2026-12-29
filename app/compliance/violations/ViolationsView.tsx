'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import type { CaseRow, PropertyPick, UnitPick } from '@/lib/compliance-violations-data';
import { matchesPick, NO_PICK, pickIsEmpty, type Foundation } from '@/lib/property-foundation';
import { acceptUnit, updateCase } from '@/lib/compliance-violations-actions';
import { stageLabel, type Kind, type UnitFlag } from '@/lib/compliance-violations-core';
import { STAGE_TONE } from '@/components/compliance/ViolationParts';
import { useRun } from '@/lib/useRun';
import { UnitDialog } from '@/components/compliance/UnitDialog';
import {
  Alert, Badge, Card, CardHead, Chip, DataTable, Empty, Figures, Footnote, Icon, LinkButton, Money, Page, PageHead, PropertyFilter, Pills, TextButton, Toolbar,
  fmtDate, fmtMoney, plural, usePropertyPick, useSticky, type Column,
} from '@/components/ui';

type Show = 'open' | 'late' | 'soon' | 'order' | 'tocall' | 'appeal' | 'toset' | 'unit' | 'abated' | 'closed' | 'all';
const SHOW_LABEL: Record<Show, string> = {
  open: 'Open', late: 'Late', soon: 'Due soon', order: 'Needs a work order', toset: 'Repairs to set after the work order', abated: 'Payment abated', unit: 'Unit to check',
  tocall: 'To call for the re-inspection', appeal: 'Citations to appeal', closed: 'Closed', all: 'Every case',
};


/**
 * Every case on two tabs, City and Section 8, with the old sheet's columns: who sent it (the inspector,
 * or the caseworker), the day it was created, Due By, the address, who has the work (the technician on the
 * AppWork order) and what it is about; a city case also says whether a fine was assessed and how much,
 * and a Section 8 case what the abated payment has cost so far. Open cases show first, the latest due on
 * top; a click opens the case.
 */
export default function ViolationsView({ cases, today, dueSoonDays, waiting, reading, people, foundation, canEdit, flags, fix, initialKind, initialShow }: {
  cases: CaseRow[]; today: string; dueSoonDays: number; waiting: number; reading: number; people: { id: string; name: string }[]; foundation: Foundation;
  canEdit: boolean; flags: Record<string, UnitFlag>; fix: { units: UnitPick[]; properties: PropertyPick[] } | null; initialKind: Kind; initialShow: Show;
}) {
  const [kind, setKind] = useSticky<Kind>('cm.vio.kind', initialKind);
  const [show, setShow] = useSticky<Show>('cm.vio.show', initialShow);
  const { run, busy } = useRun();
  const [unitOf, setUnitOf] = useState<string | null>(null);
  const [q, setQ] = useSticky('cm.vio.q', '');
  const [follow, setFollow] = useSticky('cm.vio.follow', '');
  // The property filter every module shares (location, portfolio, group, property; owner, Dec 15 2026).
  const [place, setPlace] = usePropertyPick('cm.vio');
  const [inspector, setInspector] = useSticky('cm.vio.inspector', '');

  const ofKind = useMemo(() => cases.filter((c) => c.kind === kind), [cases, kind]);
  const followers = useMemo(() => people.filter((p) => ofKind.some((c) => c.follow_by === p.id)), [people, ofKind]);
  // The inspector for a city case; for Section 8 the inspector the letter names (the caseworker is a column of its own).
  const inspectors = useMemo(() => [...new Set(ofKind.map((c) => inspectorOf(c)).filter(Boolean) as string[])].sort(), [ofKind]);
  const insp = inspectors.includes(inspector) ? inspector : '';
  // Every filter but the property filter, which counts its own choices from what these leave.
  const others = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return ofKind.filter((c) => (!follow || c.follow_by === follow) && (!insp || inspectorOf(c) === insp)
      && words.every((w) => [c.place, c.property, c.ref_no, c.inspector_name, c.contact_name, c.tenant_name, c.summary, c.issuer, c.assigned, c.unit_name, ...c.tickets]
        .some((x) => String(x ?? '').toLowerCase().includes(w))));
  }, [ofKind, q, follow, insp]);
  const placeRows = useMemo(() => others.map((c) => c.property_id), [others]);
  const scoped = useMemo(() => others.filter((c) => matchesPick(foundation, c.property_id, place)), [others, foundation, place]);

  const open = scoped.filter((c) => !c.closed_on);
  const late = open.filter((c) => c.late);
  const soon = open.filter((c) => !c.late && c.dueSoon);
  const needsOrder = open.filter((c) => c.stage === 'needs_order');
  const abated = open.filter((c) => c.kind === 'section8' && c.abated_from);
  const toSet = open.filter((c) => c.toSet > 0);
  const toCheck = open.filter((c) => flags[c.id]);
  const toCall = open.filter((c) => c.call);
  const toAppeal = scoped.filter((c) => c.appeal?.state === 'to_file');
  const lost = scoped.reduce((s, c) => s + c.hap_lost_cents, 0);
  const pick: Record<Show, CaseRow[]> = {
    open, late, soon, order: needsOrder, tocall: toCall, appeal: toAppeal, toset: toSet, unit: toCheck, abated, closed: scoped.filter((c) => c.closed_on), all: scoped,
  };
  const rows = [...(pick[show] ?? open)].sort((a, b) => rank(a).localeCompare(rank(b)));
  const fixing = cases.find((c) => c.id === unitOf) ?? null;
  const toggle = (s: Show) => setShow(show === s ? 'open' : s);
  const openOf = (k: Kind) => cases.filter((c) => c.kind === k && !c.closed_on).length;
  const filtering = Boolean(q.trim() || follow || insp || !pickIsEmpty(place));
  const clear = () => { setQ(''); setFollow(''); setPlace(NO_PICK); setInspector(''); };

  return (
    <Page template="list">
      <PageHead title="Violations and Section 8"
        lede={takeaway(kind, open.length, late.length, soon.length, needsOrder.length, dueSoonDays, filtering)}
        short="Each case is a letter we must answer with repairs: a city violation, or a failed Section 8 inspection."
        actions={canEdit ? <LinkButton href="/compliance/violations/letters" variant="primary">Add letters</LinkButton> : null} />

      {(waiting > 0 || reading > 0) && (
        <Alert tone="warn" title={waiting ? `${plural(waiting, 'letter')} read and waiting to be checked` : `${plural(reading, 'letter')} uploaded and not read yet`}
          action={{ href: '/compliance/violations/letters', label: waiting ? 'Check them' : 'See them' }}>
          {waiting ? 'Nothing is filed until someone checks what the letter says and opens its case.' : 'Open them to read them again.'}
        </Alert>
      )}

      <Pills label="Kind of case" value={kind} onChange={(k) => { setKind(k); setPlace({ ...place, properties: [] }); }}
        items={[{ key: 'city', label: 'City violations', count: openOf('city') }, { key: 'section8', label: 'Section 8', count: openOf('section8') }]} />

      <div className="n-stack loose">
        <Toolbar>
          <div className="n-search">
            <Icon name="search" />
            <input className="n-input" type="search" placeholder="Address, number, inspector, tenant, work order" value={q}
              onChange={(e) => setQ(e.target.value)} aria-label="Search cases" />
          </div>
          <PropertyFilter size="md" foundation={foundation} rows={placeRows} value={place} onChange={setPlace} />
          {inspectors.length > 0 && (
            <select className="n-select" value={insp} onChange={(e) => setInspector(e.target.value)} aria-label="Inspector">
              <option value="">Every inspector</option>
              {inspectors.map((x) => <option key={x} value={x}>{x}</option>)}
            </select>
          )}
          {followers.length > 0 && (
            <select className="n-select" value={follow} onChange={(e) => setFollow(e.target.value)} aria-label="Followed by">
              <option value="">Followed by anyone</option>
              {followers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          )}
          {filtering && <TextButton onClick={clear}>Clear filters</TextButton>}
        </Toolbar>

        {toAppeal.length > 0 && show !== 'appeal' && (
          <Alert tone="stop" title={`${plural(toAppeal.length, 'citation')} to appeal: the work isn’t finished`}
            action={{ onClick: () => setShow('appeal'), label: 'Show those cases' }}>
            {(() => { const first = toAppeal.map((c) => c.appeal!.due).sort()[0]; return `A citation for a missed due date can be appealed for a few days only; the first is due ${fmtDate(first)}. File the appeal, then put it in on the case.`; })()}
          </Alert>
        )}

        {toSet.length > 0 && show !== 'toset' && (
          <Alert tone="warn" title={`${plural(toSet.reduce((t, c) => t + c.toSet, 0), 'repair needs', 'repairs need')} your word after the work order`}
            action={{ onClick: () => setShow('toset'), label: 'Show those cases' }}>
            The technician finished the work order, and their notes did not say whether these were fixed. Open the case and set each one.
          </Alert>
        )}

        {toCheck.length > 0 && show !== 'unit' && (
          <Alert tone="warn" title={`${plural(toCheck.length, 'case needs its', 'cases need their')} unit checked`}
            action={{ onClick: () => setShow('unit'), label: 'Show those cases' }}>
            The case has no Rent Manager unit, or not the one its letter names. Fix it, or accept it with a reason.
          </Alert>
        )}

        <Figures label="Cases" items={[
          { label: 'Open', value: open.length, onClick: () => setShow('open'), pressed: show === 'open',
            sub: `${plural(open.reduce((s, c) => s + c.openItems, 0), 'item')} of ours to fix` },
          { label: 'Late', value: late.length, tone: late.length ? 'stop' : undefined, onClick: () => toggle('late'), pressed: show === 'late',
            sub: 'Past Due By, not closed' },
          { label: `Due within ${plural(dueSoonDays, 'day')}`, value: soon.length, tone: soon.length ? 'warn' : undefined, onClick: () => toggle('soon'), pressed: show === 'soon',
            sub: 'Not late yet' },
          { label: 'Needs a work order', value: needsOrder.length, tone: needsOrder.length ? 'warn' : undefined, onClick: () => toggle('order'), pressed: show === 'order',
            sub: 'Repairs with no technician' },
          { label: 'To call for re-inspection', value: toCall.length, tone: toCall.length ? 'warn' : undefined, onClick: () => toggle('tocall'), pressed: show === 'tocall',
            sub: kind === 'section8' ? 'Work done or no date: call the agency' : 'Work done or no date: call the inspector' },
          kind === 'section8'
            ? { label: 'Payment abated', value: abated.length, onClick: () => toggle('abated'), pressed: show === 'abated',
                sub: lost ? `${fmtMoney(lost / 100)} not paid so far` : 'The housing authority stopped paying' }
            : { label: 'Closed', value: pick.closed.length, onClick: () => toggle('closed'), pressed: show === 'closed', sub: 'Complied, dismissed or passed' },
        ]} />

        <Card>
          <CardHead title={show === 'open' ? plural(rows.length, 'open case') : `${SHOW_LABEL[show]}: ${plural(rows.length, 'case')}`}
            sub="Click a case to see its items, work orders, letters and what happened."
            actions={show !== 'open' ? <Chip onRemove={() => setShow('open')} removeLabel="Show the open cases">{SHOW_LABEL[show]}</Chip> : null} />
          <DataTable caption={kind === 'city' ? 'City violations' : 'Section 8 failed inspections'} stickyKey={`cm.vio.${kind}`}
            rows={rows} rowKey={(r) => r.id} rowHref={(r) => `/compliance/violations/${r.id}`} pageSize={50}
            columns={columns(kind, today, rows.some((r) => r.hap_lost_cents > 0), flags, fix ? setUnitOf : null)}
            defaultSort={null}
            attention={(r) => r.late} rowClass={(r) => (r.closed_on ? 'dim' : undefined)}
            empty={cases.length === 0
              ? <Empty title="No cases yet" action={canEdit ? <LinkButton href="/compliance/violations/letters">Add letters</LinkButton> : undefined}>
                  Upload a letter from the city or the housing authority; the portal reads it and fills in the case for you to check.</Empty>
              : <Empty ok={show === 'late' || show === 'order' || show === 'tocall' || show === 'appeal' || show === 'unit'} title={show === 'late' ? 'Nothing is late' : show === 'order' ? 'Every repair has a work order'
                : show === 'tocall' ? 'Nobody to call' : show === 'appeal' ? 'No citation to appeal' : show === 'unit' ? 'Every unit is right' : 'No cases here'}>
                  {filtering ? 'Nothing matches the search or filters.' : show === 'open' ? 'Every case is closed.' : 'Try another figure above.'}</Empty>} />
        </Card>
        <Footnote>Due By is the earliest day an item of ours is due; a tenant’s items are tracked, never late against us.
          {kind === 'section8' ? ' Payment lost counts each abated day at the monthly housing payment Rent Manager shows for the unit.' : ' A fine is recorded as the letter assesses it; a threatened daily fine is not a fine.'}</Footnote>
      </div>
      {fix && fixing && flags[fixing.id] && <UnitDialog key={fixing.id} r={fixing} flag={flags[fixing.id]} units={fix.units} properties={fix.properties} busy={busy} onClose={() => setUnitOf(null)}
        onSave={(f) => run(() => updateCase(fixing.id, f)).then(({ ok }) => { if (ok) setUnitOf(null); })}
        onAccept={(why) => run(() => acceptUnit(fixing.id, why)).then(({ ok }) => { if (ok) setUnitOf(null); })} />}
    </Page>
  );
}

/** Who inspected: the city's inspector (or its contact), or the inspector a Section 8 letter names. */
const inspectorOf = (c: CaseRow) => (c.kind === 'city' ? c.inspector_name ?? c.contact_name : c.inspector_name)?.trim() || null;

/** Open cases first, late on top (the most late first), then by Due By; closed ones after, newest first. */
const rank = (r: CaseRow) => (r.closed_on ? `9${String(99999999 - Number(r.closed_on.replaceAll('-', ''))).padStart(8, '0')}`
  : r.late ? `0${String(99999 - r.daysLate).padStart(5, '0')}` : `1${r.due ?? '9999-99-99'}`);

function columns(kind: Kind, today: string, anyLost: boolean, flags: Record<string, UnitFlag>, onUnit: ((id: string) => void) | null): Column<CaseRow>[] {
  const cols: Column<CaseRow>[] = [
    { key: 'stage', label: 'Where it stands', sortValue: rank,
      render: (r) => <>
        <Badge tone={r.late ? 'stop' : STAGE_TONE[r.stage]}>{r.late ? `Late ${plural(r.daysLate, 'day')}` : stageLabel(r.stage)}</Badge>
        {r.late && <span className="n-sub">{stageLabel(r.stage)}</span>}
        {r.appeal?.state === 'to_file' ? <span className="n-sub">Appeal by {fmtDate(r.appeal.due)}</span>
          : r.call ? <span className="n-sub">{r.call.why === 'again' ? 'Call again' : r.kind === 'section8' ? 'Call the agency' : 'Call the inspector'}</span> : null}
      </> },
    kind === 'city'
      ? { key: 'inspector', label: 'Inspector', sortValue: (r) => r.inspector_name ?? r.issuer ?? '',
          render: (r) => <>{r.inspector_name ?? r.contact_name ?? ''}{r.issuer && <span className="n-sub">{r.issuer}</span>}</> }
      : { key: 'caseworker', label: 'Caseworker', sortValue: (r) => r.contact_name ?? r.issuer ?? '',
          render: (r) => <>{r.contact_name ?? ''}{(r.issuer || r.inspector_name) && <span className="n-sub">{[r.issuer, r.inspector_name && `Inspected by ${r.inspector_name}`].filter(Boolean).join(' · ')}</span>}</> },
    { key: 'created', label: 'Created', kind: 'date', sortValue: (r) => r.letter_date ?? r.inspection_date ?? r.received_on,
      render: (r) => <>{fmtDate(r.letter_date ?? r.inspection_date ?? r.received_on)}{r.ref_no && <span className="n-sub">{r.ref_no}</span>}</> },
    { key: 'due', label: 'Due by', kind: 'date', sortValue: (r) => r.due ?? '9999',
      render: (r) => (r.closed_on ? <span className="n-sub">Closed {fmtDate(r.closed_on)}</span>
        : r.due ? <>{fmtDate(r.due)}{r.reinspect_on && r.reinspect_on >= today && <span className="n-sub">Re-inspection {fmtDate(r.reinspect_on)}</span>}</> : '') },
    { key: 'address', label: 'Address', sortValue: (r) => r.place,
      render: (r) => <><Link href={`/compliance/violations/${r.id}`}>{r.place}</Link><span className="n-sub">{r.property}</span>
        {flags[r.id] && <div className="n-row"><Badge tone="warn">{flags[r.id].title}</Badge>{onUnit && <TextButton onClick={() => onUnit(r.id)}>Fix or accept</TextButton>}</div>}
        {!r.closed_on && r.unit_ok_at && <span className="n-sub">Unit accepted: {r.unit_ok_why}</span>}</> },
    { key: 'assigned', label: 'Assigned to', sortValue: (r) => r.assigned ?? '',
      render: (r) => <>{r.assigned ?? (r.tickets.length ? 'Nobody yet' : '')}
        {(r.tickets.length > 0 || r.follow_name) && <span className="n-sub">{[r.tickets.join(', '), r.follow_name && `Followed by ${r.follow_name}`].filter(Boolean).join(' · ')}</span>}</> },
    { key: 'description', label: 'Description', sortValue: (r) => r.summary ?? '', phoneHide: true,
      render: (r) => <>{r.summary ?? ''}<span className="n-sub">{[r.openItems && plural(r.openItems, 'item') + ' open', r.tenantItems && `${r.tenantItems} the tenant’s`].filter(Boolean).join(' · ')}</span></> },
  ];
  if (kind === 'city') cols.push({ key: 'fine', label: 'Fine', kind: 'money', sortValue: (r) => (r.fine_assessed ? r.fine_cents ?? 0 : -1),
    render: (r) => (r.fine_assessed ? <Money value={(r.fine_cents ?? 0) / 100} /> : r.fine_threat ? <span className="n-sub">Threatened</span> : '') });
  if (kind === 'section8' && anyLost) cols.push({ key: 'lost', label: 'Payment lost', kind: 'money', sortValue: (r) => r.hap_lost_cents,
    render: (r) => (r.abated_from ? <><Money value={r.hap_lost_cents / 100} /><span className="n-sub">Since {fmtDate(r.abated_from)}</span></> : '') });
  return cols;
}

/** One sentence on where the tab stands. */
function takeaway(kind: Kind, open: number, late: number, soon: number, order: number, days: number, filtering: boolean) {
  const what = kind === 'city' ? 'city violation' : 'Section 8 failed inspection';
  if (!open) return filtering ? `No open ${what}s match the search or filters.` : `No open ${what}s.`;
  const parts = [late && `${late} late`, soon && `${soon} due within ${plural(days, 'day')}`, order && `${order} waiting for a work order`].filter(Boolean);
  return `${plural(open, `open ${what}`)}${parts.length ? `: ${parts.join(', ')}.` : ', none late.'}`;
}

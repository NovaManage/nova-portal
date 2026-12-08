'use client';

import Link from 'next/link';
import { Hidden } from '@/components/Hidden';
import { useEffect, useState } from 'react';
import CourtFlow, { DocketPrompt, docketDue } from '@/components/collections/CourtFlow';
import { courtStep } from '@/lib/collections-court';
import { courtCaseLink, rmTenantLink, courtStatus, followUp, daysToFollowUp, sheetSort, daysBetween, stipState } from '@/lib/collections';
import {
  Badge, Button, Card, DataTable, Drawer, Empty, Footnote, Icon, LinkButton, MultiSelect, Pills, Tabs, TextButton, Toolbar, useSticky, fmtDate, fmtMoney, type Column,
} from '@/components/ui';

/** The legal statuses in the order a case moves through them. */
export const LEGAL_ORDER = ['Sent to attorney', 'Filed WSC', 'Return date', 'Default denied', 'Court', 'Default Judgment', 'Judgment', 'Stipulation', 'Non-compliance', 'Filed for execution', 'Execution', 'Motion to open', 'Eviction date', 'Judgment kept', 'Case closed'];

/** The register's Advance names the step it advances. */
const STEP_SHORT: Record<string, string> = {
  filed: 'Filing date', return: 'Return date', appeared: 'Appearance', default_filed: 'Default filed', default_judgment: 'Judgment',
  court_date: 'Court date', court_result: 'Court result', stip: 'Stipulation', execution: 'Execution', eviction_date: 'Eviction date',
  evicted: 'Close the case', motion_date: 'Hearing date', motion_result: 'Motion order', judgment_kept: 'Rent check',
};

/** `status`: any number of statuses (owner, Nov 2026); none is every one. A kept filter from before was one status, a string. */
type F = { tab: 'cases' | 'stip'; loc: string; status: string[] | string; focus: '' | 'overdue' | 'today'; closed: boolean; q: string };
const START: F = { tab: 'cases', loc: '', status: [], focus: '', closed: false, q: '' };
const statusesOf = (v: F['status']) => (Array.isArray(v) ? v : v ? [v] : []);

/**
 * Legal cases: the Eviction Status sheet kept by the portal. What is overdue or due today,
 * the docket (large enough to read, linked to the court site), where each case stands and
 * its next step. The filters stay for the session; every column sorts; on a phone each case
 * is a card with its docket and next step in view.
 */
export default function CourtSheet({ rows, today, rmUrl, canEdit, initialStatus, owedHidden = false }: { rows: any[]; today: string; rmUrl?: string | null; canEdit: boolean; initialStatus?: string | null; owedHidden?: boolean }) {
  const [f, setF] = useSticky<F>('coll.legal.filters', START);
  const [adv, setAdv] = useState<any>(null);
  const [dock, setDock] = useState<any>(null);
  // A link from Today names a status: it wins over what was kept.
  useEffect(() => {
    if (!initialStatus) return;
    setF(initialStatus === 'Stipulation' ? { ...START, tab: 'stip' } : { ...START, status: [initialStatus], closed: initialStatus === 'Case closed' });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialStatus]);

  const enriched = rows.map((r) => {
    const ct = r.court ?? {};
    // A case on hold is not overdue: its follow-up is the day the hold ends.
    const fu = followUp(r.sent_attorney_on, ct, r.closed_on, r.status === 'closed' ? null : r.hold_until);
    const st = courtStatus(r.sent_attorney_on, ct, r.closed_on);
    const ss = st === 'Stipulation' ? stipState(r.stip, today) : null;
    // A stipulation is due on its next payment, not on a follow-up.
    const due = ss ? (ss.next?.due ?? null) : fu.date;
    const days = ss ? (due ? daysBetween(today, due) : null) : daysToFollowUp(fu, today);
    // Held on a promise to pay: nothing is overdue until the hold ends (owner, Nov 2026).
    const held = Boolean(r.hold_until && r.hold_until > today && r.status !== 'closed');
    const missed = ss && !held ? ss.payments.filter((p) => !p.paid && p.late).length : 0;
    return { ...r, ct, status: st, fu, ss, due, days, missed, held, step: st === 'Case closed' ? '' : (STEP_SHORT[courtStep(r).key] ?? 'Advance') };
  });
  const locs = [...new Set(enriched.map((r) => r.location_name).filter(Boolean))].sort() as string[];
  const stips = enriched.filter((r) => r.status === 'Stipulation');
  const active = enriched.filter((r) => r.status !== 'Stipulation');
  const base = (f.tab === 'stip' ? stips : active).filter((r) => (!f.loc || r.location_name === f.loc) && (f.closed || r.status !== 'Case closed'));
  // Overdue: a follow-up past its date, or a stipulation payment not in Rent Manager. A payment due today needs nothing yet.
  const isOverdue = (r: any) => r.status !== 'Case closed' && (r.ss ? r.missed > 0 : r.days != null && r.days < 0);
  const isToday = (r: any) => r.status !== 'Case closed' && !r.ss && r.days === 0;
  const overdue = base.filter(isOverdue).length;
  const dueToday = base.filter(isToday).length;
  const t = f.q.trim().toLowerCase();
  const picked = statusesOf(f.status);
  const shown = sheetSort(base.filter((r) => (!picked.length || picked.includes(r.status)) && (!f.focus || (f.focus === 'overdue' ? isOverdue(r) : isToday(r)))
    && (!t || `${r.name} ${r.property_short ?? ''} ${r.unit ?? ''} ${r.docket_no ?? ''}`.toLowerCase().includes(t))));
  const statuses = LEGAL_ORDER.filter((x) => x !== 'Stipulation' && base.some((r) => r.status === x));
  const dirty = f.loc || picked.length || f.focus || f.closed || f.q;

  const tenant: Column<any> = { key: 'name', label: 'Tenant', render: (r) => {
    const rm = rmTenantLink(rmUrl, r.location_id, r.tenant_id, r.tenant_display_id);
    const missing = r.status !== 'Case closed' && [r.auto?.ssn === false && 'SSN', r.auto?.dob === false && 'DOB'].filter(Boolean) as string[];
    return <><Link href={`/collections/court/${r.id}`}>{r.name}</Link>
      {/* The property and unit have their own column; the line under the name is the way to Rent Manager. */}
      {rm && <span className="n-sub"><a href={rm} target="_blank" rel="noreferrer">Open in Rent Manager ↗</a></span>}
      {(r.is_test || (missing && missing.length > 0)) && <span className="n-row">{r.is_test && <Badge tone="warn">Test</Badge>}
        {missing && missing.length > 0 && <Badge tone="stop">No {missing.join(' or ')}</Badge>}</span>}</>;
  } };
  // Property, then unit: the sheet's own order, and a column to sort back to it.
  const property: Column<any> = { key: 'property', label: 'Property', sortValue: (r) => `${r.property_name || r.property_short || ''} ${r.unit ?? ''}`,
    render: (r) => <>{r.property_short || r.property_name || 'No property'}<span className="n-sub">{r.unit ?? ''}</span></> };
  // The docket links to the court site; it is the one way there from the register.
  const docket: Column<any> = { key: 'docket_no', label: 'Docket', render: (r) => r.docket_no
    ? (courtCaseLink(r.docket_no) ? <a className="n-code" href={courtCaseLink(r.docket_no)!} target="_blank" rel="noreferrer" title="Open on the court site">{r.docket_no} ↗</a>
      : <span className="n-code">{r.docket_no}</span>)
    // From the return date on, the docket is on the summons: add it here, where it will show (owner, Dec 2026).
    : canEdit && docketDue(r) ? <TextButton onClick={() => setDock(r)} aria-label={`Add the docket for ${r.name}`}>Add docket</TextButton>
    : <span className="n-sub">Not yet</span> };

  const legalCols: Column<any>[] = [
    tenant, property, docket,
    { key: 'status', label: 'Status', sortValue: (r) => LEGAL_ORDER.indexOf(r.status), render: (r) => r.status === 'Case closed' ? <Badge>Closed</Badge> : r.status },
    { key: 'due', label: 'Follow up', render: (r) => r.status === 'Case closed' ? fmtDate(r.closed_on) : r.fu.date
      ? <span className="n-row">{fmtDate(r.fu.date, { year: false })}{r.days != null && r.days < 0 ? <Badge tone="stop">{-r.days} day{r.days === -1 ? '' : 's'} overdue</Badge> : r.days === 0 ? <Badge tone="warn">Today</Badge> : r.fu.held && r.fu.date === r.fu.held ? <Badge tone="info">On hold</Badge> : r.fu.stay && r.fu.date === r.fu.stay ? <Badge tone="info">Stay</Badge> : null}</span>
      : <span className="n-sub">{r.fu.text}</span> },
    { key: 'step', label: 'Next step', render: (r) => r.status === 'Case closed' ? '' : canEdit
      /* A quiet link, not a button: one outlined button on each of 44 rows read as noise (the visual sweep). */
      ? <TextButton arrow onClick={() => setAdv(r)} aria-label={`${r.step} for ${r.name}`}>{r.step}</TextButton> : r.step },
  ];
  const stipCols: Column<any>[] = [
    tenant, property, docket,
    { key: 'due', label: 'Next payment', render: (r) => r.held ? <span className="n-row">{r.due ? fmtDate(r.due, { year: false }) : ''}<Badge tone="info">Promised by {fmtDate(r.hold_until, { year: false })}</Badge></span>
      : r.missed ? <span className="n-row">{r.due ? fmtDate(r.due, { year: false }) : ''}<Badge tone="stop">{r.missed} missed</Badge></span>
      : r.due ? fmtDate(r.due, { year: false }) : <span className="n-sub">{r.ss.payments.length ? 'All paid' : 'No schedule'}</span> },
    { key: 'amount', label: 'Amount', kind: 'money', sortValue: (r) => Number(r.ss.next?.amount ?? 0) || null,
      render: (r) => r.ss.next ? (Number(r.ss.next.amount) > 0 ? fmtMoney(r.ss.next.amount) : 'Not set') : '' },
    { key: 'paid', label: 'Paid', sortValue: (r) => r.ss.paidAmount, render: (r) => <>{r.ss.paid} of {r.ss.payments.length}<span className="n-sub n-mono">{fmtMoney(r.ss.paidAmount)} of {fmtMoney(r.ss.total)}</span></> },
    { key: 'end', label: 'Ends', sortValue: (r) => r.stip?.end_on ?? null, render: (r) => r.stip?.end_on ? fmtDate(r.stip.end_on) : 'Not set' },
  ];

  return (
    <div className="n-stack">
      <Tabs label="Show" idPrefix="legal" value={f.tab} onChange={(k) => setF({ ...f, tab: k, status: [], focus: '' })}
        items={[{ key: 'cases', label: 'Cases with the attorney', count: active.filter((r) => r.status !== 'Case closed').length }, { key: 'stip', label: 'Stipulations', count: stips.length }]} />
      <div role="tabpanel" id={`legal-panel-${f.tab}`} aria-labelledby={`legal-${f.tab}`}><Card clip>
        <Toolbar end={<Pills label="Focus" value={f.focus} onChange={(k) => setF({ ...f, focus: f.focus === k ? '' : k })} items={[
          { key: 'overdue' as const, label: 'Overdue', count: overdue }, ...(f.tab === 'cases' ? [{ key: 'today' as const, label: 'Due today', count: dueToday }] : []),
        ]} />}>
          <div className="n-search"><Icon name="search" />
            <input className="n-input sm" placeholder="Tenant, unit or docket" aria-label="Find a case" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} /></div>
          {locs.length > 1 && <select className="n-select sm" aria-label="Location" value={f.loc} onChange={(e) => setF({ ...f, loc: e.target.value })}>
            <option value="">Every location</option>{locs.map((l) => <option key={l}>{l}</option>)}</select>}
          {f.tab === 'cases' && <MultiSelect label="Status" all="Every status" noun="statuses" value={picked} onChange={(v) => setF({ ...f, status: v })}
            items={statuses.map((x) => ({ key: x, label: x, count: base.filter((r) => r.status === x).length }))} />}
          {f.tab === 'cases' && <label className="n-check"><input type="checkbox" checked={f.closed} onChange={(e) => setF({ ...f, closed: e.target.checked })} /> Closed too</label>}
          {dirty && <Button size="sm" variant="ghost" onClick={() => setF({ ...START, tab: f.tab })}>Clear filters</Button>}
        </Toolbar>
        <DataTable columns={f.tab === 'stip' ? stipCols : legalCols} rows={shown} rowKey={(r) => r.id} rowHref={(r) => `/collections/court/${r.id}`}
          stickyKey={`coll.legal.${f.tab}`} attention={isOverdue} caption={f.tab === 'stip' ? 'Stipulations' : 'Legal cases'}
          empty={<Empty ok={f.focus === 'overdue'} title={f.focus ? 'Nothing here: all caught up.' : 'No cases here.'}>{dirty ? 'Clear the filters to see every case.' : ''}</Empty>} />
      </Card></div>
      <Footnote>Follow-up dates are the Eviction Status sheet’s own formulas. Stipulations are due on their next payment, checked in Rent Manager the day after; only a payment that was not there is flagged.</Footnote>

      {dock && <DocketPrompt key={dock.id} c={dock} onDone={() => setDock(null)} />}
      {adv && <Drawer context={`${adv.name}\u00a0· ${adv.property_short ?? ''} ${adv.unit ?? ''}`} title={`Advance: ${adv.step}`} onClose={() => setAdv(null)}
        footer={<LinkButton href={`/collections/court/${adv.id}`} variant="ghost">Open the whole case</LinkButton>}>
        <CourtFlow quick c={rows.find((x) => x.id === adv.id) ?? adv} canEdit={canEdit} onDone={() => setAdv(null)} />
      </Drawer>}
    </div>
  );
}

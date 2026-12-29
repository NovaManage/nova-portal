import { todayNY } from '@/lib/dates';
import { ontoSources } from '@/lib/renewal-onto';
import { removedProperties } from '@/lib/policy-removed';
import { seenThrough, stripClaim, stripColumns } from '@/lib/permissions/redact';
import { Hidden } from '@/components/Hidden';
import { holds, myPermissions } from '@/lib/permissions/server';
import { tableReader } from '@/lib/permissions/pay-reader';
import { Badge, Figures, Joined, Money, Page, fmtDate, type RegItem } from '@/components/ui';
import PolicyRegList from '../PolicyRegList';
import { stateOf } from '../states';
import { notFound } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { PAY_TYPE_LABEL } from '@/lib/format';
import PolicyRecordView from './PolicyRecord';
import { insurancePart } from '@/lib/insurance-part';
import { readAll } from '@/lib/supabase/read-all';
import { insurancePropertyChoices } from '@/lib/insurance-properties';
import { loadPropertyFoundation } from '@/lib/property-foundation-load';
import { PolicyPartDetail } from '../PolicyParts';
import {
  generatePremiumAccrual, generateFinanceChargeAccrual, noteShareOf,
  type Policy as P, type Allocation as A, type NoteMember,
} from '@/lib/accrual';

export const dynamic = 'force-dynamic';

export default async function PolicyDetail(
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const sb = await supabaseServer();
  /* Someone limited to certain properties sees their part of the policy, read only: only a
     policy with one of their properties on it opens (lib/insurance-part). */
  const part = await insurancePart(sb, 'insurance.policies', { accruals: true });
  if (part) {
    const mine = part.policies.find((p) => p.id === id);
    if (!mine) notFound();
    return <PolicyPartDetail policy={mine} part={part} />;
  }

  /* Policies › Money and accruals (owner, Nov 2026): without it the premium, refunds, each property's
     share, the schedule and the journal never reach the page. Its own tables are closed by the database;
     the money columns of the policy row are taken off at the hand-off below. */
  const perms = await myPermissions();
  const seesMoney = holds(perms, 'insurance.policies.money');
  const { data: pol } = await sb.from('policies_seen')
    .select('*, carriers(name), policy_types(code, name, gl_account_premium, gl_account_finance, gl_account_billing_fee), brokerages(name), broker_contacts(name, email)')
    .eq('id', id).maybeSingle();
  if (!pol) notFound();

  const [allocs, terms, accruals, cash, docs, notices, refs] = await Promise.all([
    sb.from('policy_allocations_seen')
      .select('id, premium, property_id, ended_date, endorsement_note, properties(name, unit_count), entities(name)')
      .eq('policy_id', id),
    sb.from('finance_agreement_policies')
      .select(`premium,
               policy_finance_terms!inner(*,
                 finance_agreement_policies(policy_id, premium,
                   policies:policies_seen(id, policy_number, is_draft, status, total_premium,
                     effective_date, carriers(name), policy_types(code),
                     policy_allocations:policy_allocations_seen(id, premium, ended_date,
                       properties(name), entities(name))))))`)
      .eq('policy_id', id),
    sb.from('accrual_entries').select('id, allocation_id, period_month, category, source, amount, memo')
      .eq('policy_id', id).order('period_month'),
    sb.from('cash_events').select('*').eq('policy_id', id).order('due_date'),
    sb.from('policy_documents').select('*').eq('policy_id', id).eq('active', true),
    // The letters running a clock against this policy, open and closed.
    sb.from('policy_notices').select('*, properties(name)')
      .eq('policy_id', id).order('received_date', { ascending: false }),
    Promise.all([
      sb.from('carriers').select('id, name').eq('active', true).order('name'),
      sb.from('policy_types')
      .select('id, code, name, category, gl_account_premium, gl_account_finance, gl_account_billing_fee')
      .eq('active', true).order('sort_order').order('code'),
      sb.from('brokerages').select('id, name').eq('active', true).order('name'),
      sb.from('broker_contacts').select('id, name, brokerage_id').eq('active', true).order('name'),
      sb.from('finance_companies').select('id, name').eq('active', true).order('name'),
    ]),
  ]);

  const [carriers, ptypes, brokerages, contacts, finCos] = refs;

  // The other policies on this policy's notes, with their payments on those notes,
  // so the whole agreement can be read — and checked — from any policy on it.
  const noteIds = (terms.data ?? []).map((r: any) => r.policy_finance_terms?.id).filter(Boolean);
  const memberIds = [...new Set((terms.data ?? []).flatMap((r: any) =>
    (r.policy_finance_terms?.finance_agreement_policies ?? []).map((m: any) => m.policy_id)))]
    .filter(Boolean) as string[];
  const [{ data: noteCash }, { data: memberTerms }] = await Promise.all([
    noteIds.length
      ? sb.from('cash_events').select('*').in('finance_terms_id', noteIds).order('due_date')
      : Promise.resolve({ data: [] as any[] }),
    // Which lines on each policy belong to an agreement of their own.
    memberIds.length
      ? sb.from('policy_finance_terms').select('id, policy_id, allocation_id')
          .in('policy_id', memberIds).eq('active', true)
      : Promise.resolve({ data: [] as any[] }),
  ]);

  const allocRows = allocs.data ?? [];
  const allocSum = allocRows.reduce((s, a) => s + (a.premium === null ? 0 : Number(a.premium)), 0);
  const anyMissing = allocRows.some((a) => a.premium === null);
  const ties = !anyMissing && Math.abs(allocSum - Number(pol.total_premium)) < 0.005;

  // Roll the accrual rows up into a month strip: premium plus any write-offs.
  const byMonth = new Map<string, number>();
  for (const a of accruals.data ?? []) {
    byMonth.set(a.period_month, (byMonth.get(a.period_month) ?? 0) + Number(a.amount));
  }
  const strip = [...byMonth.entries()].sort().map(([m, v]) => ({ period_month: m, amount: v }));
  const memos = (accruals.data ?? []).filter((a) => a.memo).map((a) => a.memo);

  // Journal lines. Live policies read their posted entries; a draft shows what
  // WOULD be posted, so the numbers can be checked before anything is committed.
  const glPremium = pol.policy_types?.gl_account_premium ?? null;
  const glFinance = pol.policy_types?.gl_account_finance ?? null;
  const glBankCharge = pol.policy_types?.gl_account_billing_fee ?? null;
  // Three destinations, not two: premium, the cost of borrowing, and the flat
  // per-invoice charge, which is a bank charge rather than interest.
  const accountFor = (category: string) =>
    category === 'premium' ? glPremium
    : category === 'bank_charge' ? glBankCharge
    : glFinance;
  const nameFor = (a: any) => a.properties?.name ?? a.entities?.name ?? '—';

  let journal: any[] = (accruals.data ?? []).map((a: any) => ({
    period_month: a.period_month,
    category: a.category,
    source: a.source,
    amount: Number(a.amount),
    property: nameFor(a),
    gl_account: accountFor(a.category),
    memo: a.memo,
  }));
  let projected = false;

  if (journal.length === 0 && ties && pol.pay_type) {
    projected = true;
    const propName = new Map(allocRows.map((a: any) =>
      [a.id, a.properties?.name ?? a.entities?.name ?? '—']));
    const p: P = {
      id: pol.id, policyNumber: pol.policy_number, policyTypeId: pol.policy_type_id,
      effectiveDate: pol.effective_date, expirationDate: pol.expiration_date,
      totalPremium: Number(pol.total_premium), payType: pol.pay_type,
    };
    const allocs2: A[] = allocRows.map((a: any) => ({
      id: a.id, policyId: pol.id, entityId: '', propertyId: null,
      premium: Number(a.premium),
    }));
    const rows = [...generatePremiumAccrual(p, allocs2)];
    // A line another agreement was written for belongs to that agreement alone.
    const scopedElsewhere = new Set((terms.data ?? [])
      .map((r: any) => r.policy_finance_terms?.allocation_id).filter(Boolean));
    for (const row of terms.data ?? []) {
      const ft: any = (row as any).policy_finance_terms;
      if (!ft) continue;
      // A note shared across policies charges each one its share — the same
      // whole-cent split go-live posts.
      const members: NoteMember[] = (ft.finance_agreement_policies ?? [])
        .map((m: any) => ({ policyId: m.policy_id, premium: Number(m.premium ?? 0) }));
      rows.push(...generateFinanceChargeAccrual(p, allocs2, {
        downPayment: noteShareOf(Number(ft.down_payment), members, pol.id),
        installmentCount: ft.installment_count,
        firstInstallmentDate: ft.first_installment_date,
        financeFee: noteShareOf(Number(ft.finance_fee), members, pol.id),
        coversPremium: Number((row as any).premium ?? ft.covers_premium ?? 0),
        allocationId: ft.allocation_id ?? null,
        coversAllocationIds: ft.allocation_id ? null
          : allocs2.map((a) => a.id).filter((id) => !scopedElsewhere.has(id)),
      }));
    }
    journal = rows.map((r) => ({
      period_month: r.periodMonth, category: r.category, source: r.source,
      amount: r.amount, property: propName.get(r.allocationId) ?? '—',
      gl_account: accountFor(r.category), memo: null,
    }));
  }

  // Policies covering any of the same properties — candidates for a rewrite link.
  const propIds = allocRows.map((a: any) => a.property_id).filter(Boolean);
  const { data: sibRows } = propIds.length
    ? await sb.from('policy_allocations_seen')
        .select('policy_id, policies:policies_seen(id, policy_number, effective_date, expiration_date, is_draft, record_only, carriers(name))')
        .in('property_id', propIds)
    : { data: [] as any[] };
  /* Live policies, and past policies kept for the record (they are drafts that never go live, and
     are linked as the term before a live one: lib/past-policy). Not drafts still to finish. */
  const siblings = Object.values(
    Object.fromEntries((sibRows ?? [])
      .map((r: any) => r.policies)
      .filter((p: any) => p && p.id !== pol.id && (!p.is_draft || p.record_only))
      .map((p: any) => [p.id, { id: p.id, policy_number: p.policy_number,
        effective_date: p.effective_date, expiration_date: p.expiration_date, record_only: !!p.record_only,
        carrier: p.carriers?.name }]))
  );

  // Every term of this coverage, oldest first.
  // A consolidation — two policies replaced by one — gives this policy two
  // roots, so a single-row fetch found nothing and the History tab went blank.
  const [{ data: chainRoots }, { data: predRows }, foundation,
         { data: financeable }, { data: actionRows },
         { data: renewalCycles }, { data: policyClaims },
         { data: policyRecs }, { data: noticeConditions },
         { data: renewalBlocks }] = await Promise.all([
    sb.from('v_policy_chain').select('root_id').eq('policy_id', id),
    sb.from('policy_links')
      .select('predecessor_id, kind, effective_date, note, policies:policies_seen!policy_links_predecessor_id_fkey(policy_number, total_premium, record_only, carriers(name), policy_types(code))')
      .eq('successor_id', id),
    loadPropertyFoundation(sb, { tree: true }),
    // Policies a note could also finance, with enough detail to tell them apart
    // in the picker. One entry per destructured name above — an extra query here
    // shifts every result after it onto the wrong variable.
    sb.from('policies_seen')
      .select(`id, policy_number, total_premium, effective_date, expiration_date,
               pay_type, is_draft, status, carriers(name), policy_types(code),
               policy_allocations:policy_allocations_seen(property_id, ended_date, properties(name), entities(name)),
               finance_agreement_policies(finance_terms_id, policy_finance_terms(active))`)
      .in('pay_type', ['financed', 'carrier_installment'])
      // Ended by its dates, as the policy list judges it, not by the stored status:
      // the Aug 2026 import marked drafts running to 2027 "expired", which hid
      // XS20000417 from the AFCO note it shares with NCP-8000417-00.
      .not('status', 'in', '(cancelled,rewritten)')
      .gte('expiration_date', todayNY())
      .order('effective_date', { ascending: false }).limit(300),
    sb.from('policy_actions_seen').select('*, profiles!policy_actions_performed_by_fkey(full_name)')
      .eq('policy_id', id).order('performed_at', { ascending: false }),
    sb.from('renewal_cycles_seen')
      .select(`id, expiration_date, stage, incumbent_premium, decision_note, closed_at, opened_at,
               renewal_quotes(id, premium, status, is_incumbent,
                 brokerages(name), carriers(name)),
               renewal_events(kind, occurred_at, body, indicated_premium,
                 profiles(full_name))`)
      .eq('policy_id', id).order('expiration_date', { ascending: false }),
    // Losses against this policy. The register lives at /claims; this is the
    // part of it that belongs on the policy.
    /* v_claims follows claims, readable with one's own session only with the adjuster's email
       and phone: read for anyone else who may see Claims, and stripped where it is passed on. */
    /* Read as Policies › Claims on this policy shows them (owner's rule 2), not as the Claims page would. */
    tableReader(sb, 'claims', 'insurance.policies.claims').then((r) => r.refused ? { data: [] as any[] } : r.db.from('v_claims').select('*')
      .eq('policy_id', id).order('date_of_loss', { ascending: false })),
    // Carrier recommendations are Carmen's list, on their own page. The policy
    // record carries a count and a way through to them, nothing more.
    sb.from('recommendations')
      .select('id, status, due_date, property_id, policy_id, rec_number, rec_text, resolution_kind')
      .eq('policy_id', id),
    // What an extension on a notice hangs on, and whether a carrier is holding
    // the renewal until the inspection work is done.
    sb.from('notice_conditions')
      .select('notice_id, recommendation_id, recommendations(rec_number, rec_text, status, resolution_kind)'),
    sb.from('v_renewal_blocks').select('*').eq('policy_id', id),
  ]);
  const roots = [...new Set((chainRoots ?? []).map((r: any) => r.root_id))];
  const { data: chainRows } = roots.length
    ? await sb.from('v_policy_chain').select('*')
        .in('root_id', roots).order('effective_date')
    : { data: [] as any[] };
  // The same term can appear under more than one root; show it once.
  const chain = [...new Map((chainRows ?? [])
    .map((r: any) => [r.policy_id, r])).values()]
    .sort((a: any, b: any) => a.effective_date.localeCompare(b.effective_date));

  const predecessors = (predRows ?? []).map((r: any) => ({
    predecessor_id: r.predecessor_id, kind: r.kind, effective_date: r.effective_date, note: r.note,
    policy_number: r.policies?.policy_number,
    total_premium: r.policies?.total_premium, record_only: !!r.policies?.record_only,
    carrier: r.policies?.carriers?.name, type: r.policies?.policy_types?.code ?? null,
  }));

  /* What this policy became, and what it is linked to: its renewal, the package it went into, the
     policies it was split into, its rewrite, a policy a property moved to (owner, Nov 25 2026). Each
     side of a link leads to the other. */
  // What was agreed for this term at its renewal (policy_coverage_terms), shown on its History.
  const { data: agreed } = await sb.from('policy_coverage_terms').select('*').eq('policy_id', id).maybeSingle();
  const { data: succRows } = await sb.from('policy_links')
    .select('successor_id, kind, effective_date, note, policies:policies_seen!policy_links_successor_id_fkey(policy_number, is_draft, record_only, effective_date, carriers(name), policy_types(code))')
    .eq('predecessor_id', id);
  const successors = (succRows ?? []).map((r: any) => ({
    successor_id: r.successor_id, kind: r.kind, effective_date: r.effective_date, note: r.note,
    policy_number: r.policies?.policy_number, is_draft: r.policies?.is_draft, record_only: !!r.policies?.record_only,
    starts: r.policies?.effective_date ?? null,
    carrier: r.policies?.carriers?.name, type: r.policies?.policy_types?.code ?? null,
  }));

  /* Every renewal of every term of this coverage, with all the quotes offered and which was
     chosen, so the history shows what Nova was offered and what it took (owner, Nov 25 2026). */
  const termIds = [...new Set([id, ...chain.map((t: any) => t.policy_id), ...predecessors.map((p: any) => p.predecessor_id)])];
  const { data: termCycles } = await sb.from('renewal_cycles_seen')
    .select(`id, policy_id, expiration_date, stage, decision_note, chosen_quote_id, closed_at,
             renewal_quotes(id, premium, status, is_incumbent, quoted_at, exclusions_confirmed_at,
               brokerages(name), carriers(name), quote_documents(id, file_name, kind, storage_path))`)
    .in('policy_id', termIds).order('expiration_date', { ascending: false });
  const termNumber = new Map<string, string>([...chain.map((t: any) => [t.policy_id, t.policy_number] as [string, string]),
    ...predecessors.map((p: any) => [p.predecessor_id, p.policy_number] as [string, string]), [id, pol.policy_number]]);

  /* Live policies and what they cover: where a property moved here came from, and what this policy
     could renew as one package with. */
  const { data: liveRows } = await sb.from('policies_seen')
    .select('id, policy_number, status, is_draft, expiration_date, policy_types(code, name), carriers(name), policy_allocations:policy_allocations_seen(property_id, ended_date)')
    .not('status', 'in', '(cancelled,rewritten)')
    // Drafts too (owner, Nov 26 2026: not only bound policies). In force at some point of this policy's term, not only today: an expired policy can still be
    // the one this renews together with (Willard's umbrella and excess, owner Nov 26 2026).
    .gte('expiration_date', [todayNY(), pol.effective_date].sort()[0]).neq('id', id)
    // A past policy, for the record, is never a partner to renew with.
    .eq('record_only', false);
  const livePolicies = (liveRows ?? []).map((n: any) => ({ id: n.id, policy_number: n.policy_number, status: n.status,
    is_draft: n.is_draft, code: n.policy_types?.code ?? null, type: n.policy_types?.name ?? null, carrier: n.carriers?.name ?? null,
    expiration_date: n.expiration_date,
    propertyIds: (n.policy_allocations ?? []).filter((a: any) => !a.ended_date).map((a: any) => a.property_id).filter(Boolean) }));

  /* Expiring policies with an open renewal whose properties this policy could take on instead of a renewal
     (owner, Dec 2 2026: 2-8 Baldwin's Ace policy onto Lexington 019000417-01; lib/renewal-onto). */
  const { data: ontoRows } = pol.is_draft ? { data: [] as any[] } : await sb.from('renewal_cycles_seen')
    .select(`policy_id, policies:policies_seen!renewal_cycles_policy_id_fkey(id, policy_number, effective_date, expiration_date,
       is_draft, status, total_premium, policy_types(code, name), carriers(name),
       policy_allocations:policy_allocations_seen(property_id, ended_date, premium, properties(name)))`)
    .is('closed_at', null).neq('policy_id', id)
    .gte('expiration_date', pol.effective_date).lt('expiration_date', pol.expiration_date);
  const ontoOlds = ontoSources({ id, code: pol.policy_types?.code ?? null, effective_date: pol.effective_date, expiration_date: pol.expiration_date },
    (ontoRows ?? []).map((r: any) => r.policies).filter(Boolean).map((o: any) => ({ ...o, code: o.policy_types?.code ?? null }))).map((o: any) => ({
      id: o.id, policy_number: o.policy_number, type: o.policy_types?.name ?? null, carrier: o.carriers?.name ?? null,
      expiration_date: o.expiration_date, renewalOpen: true,
      premium: seesMoney && o.total_premium != null ? Number(o.total_premium) : null,
      properties: [...new Map((o.policy_allocations ?? []).filter((a: any) => !a.ended_date && a.property_id)
        .map((a: any) => [a.property_id, { propertyId: a.property_id, name: a.properties?.name ?? 'A property',
          premium: seesMoney && a.premium != null ? Number(a.premium) : null }])).values()],
    }));

  const actions = (actionRows ?? []).map((a: any) => ({
    ...a, performed_by_name: a.profiles?.full_name ?? null,
  }));


  const monthly = Number(pol.total_premium) / 12;
  const cashThisTerm = (cash.data ?? []).reduce((t: number, c: any) => t + Number(c.amount), 0);
  const cashPayments = (cash.data ?? [])
    .filter((c: any) => c.kind !== 'fee' && c.kind !== 'billing_fee').length;

  const today = todayNY();
  const status = pol.record_only ? { label: 'Past policy, for the record', tone: 'neutral' as const }
    : pol.is_draft ? { label: 'Draft', tone: 'warn' as const }
    : pol.status === 'rewritten' ? { label: 'Rewritten', tone: 'neutral' as const }
    : pol.status === 'cancelled' ? { label: 'Cancelled', tone: 'stop' as const }
    : pol.expiration_date < today ? { label: 'Expired', tone: 'neutral' as const }
    : { label: 'In force', tone: 'ok' as const };
  // What it covers now, apart from what came off part-way through the term (owner, Dec 29 2026).
  const onIt = allocRows.filter((a: any) => !a.ended_date);
  const covers = onIt.map((a: any) => a.properties?.name ?? a.entities?.name ?? 'entity level');
  const removed = removedProperties(allocRows as any[], actions, (accruals.data ?? []) as any[], successors, seesMoney);
  const docCount = (docs.data ?? []).length;

  // The register beside the record: every policy, in the pills the list page uses.
  const { data: register } = await sb.from('v_policy_list')
    .select('id, policy_number, policy_type, carrier, brokerage, pay_type, total_premium, effective_status, expiration_date')
    .order('expiration_date');
  // The property filter finds a policy by the properties it covers, as the list page does (the shared
  // foundation: a part counts under its property). Read whole: one read stops at 1,000 rows.
  const { data: regAllocs } = await readAll(() => sb.from('policy_allocations_seen')
    .select('id, policy_id, property_id, ended_date, properties(name), entities(name)').order('id'));
  // The property names on each policy, as the list page searches them.
  const searchNames = new Map<string, string[]>();
  const idsOf: Record<string, string[]> = {};
  // What each policy covers, for its line in the list: the property (the entity when the
  // line has none), which tells two policies apart where the carrier often doesn't.
  const coversOf = new Map<string, string[]>();
  for (const a of (regAllocs ?? []) as any[]) {
    if (a.properties?.name) searchNames.set(a.policy_id, [...(searchNames.get(a.policy_id) ?? []), a.properties.name]);
    if (a.property_id && !(idsOf[a.policy_id] ??= []).includes(a.property_id)) idsOf[a.policy_id].push(a.property_id);
    const place = a.properties?.name ?? a.entities?.name;
    const had = coversOf.get(a.policy_id) ?? [];
    // A property taken off still finds the policy in a search, but is not what it covers.
    if (place && !a.ended_date && !had.includes(place)) coversOf.set(a.policy_id, [...had, place]);
  }
  /** The first property, and how many more: one line in a narrow list. */
  const coversLine = (id: string) => {
    const all = coversOf.get(id) ?? [];
    return all.length > 1 ? `${all[0]} +${all.length - 1}` : all[0] ?? 'No property';
  };
  const regItems: RegItem[] = ((register ?? []) as any[]).map((r) => ({
    id: r.id, href: `/policies/${r.id}`, a: r.policy_number, b: seesMoney ? <Money value={r.total_premium} /> : <Hidden />,
    c: [r.policy_type, coversLine(r.id)].filter(Boolean).join('\u00a0· '), d: r.effective_status === 'draft' ? 'Draft' : `Expires ${fmtDate(r.expiration_date, { year: false })}`,
    // The same words the Policies list searches, so both show the same policies (owner, Nov 26 2026).
    text: [r.policy_number, r.carrier, r.brokerage, r.policy_type, r.pay_type ? PAY_TYPE_LABEL[r.pay_type] : '',
      ...(searchNames.get(r.id) ?? [])].filter(Boolean).join(' '), group: stateOf(r.effective_status),
  }));

  return (
    <Page template="beside">
      <div className="n-beside">
        <PolicyRegList items={regItems} currentId={pol.id} foundation={foundation} idsOf={idsOf} />
        <div className="n-stack loose">
      <PolicyRecordView
        // The record draws the head and the key figures: its Actions menu sits in the head,
        // beside the premium, and the windows those actions open live in the record.
        head={{
          crumbs: [{ label: 'Policies', href: '/policies' }, { label: pol.policy_types?.code ?? 'Policy' },
            ...(predecessors.some((p: any) => p.kind === 'renewal') ? [{ label: 'Renewal' }] : [])],
          title: pol.policy_number, badge: <Badge tone={status.tone}>{status.label}</Badge>,
          lede: [
            <Joined key="who" items={[<span key="c" className="n-strong">{pol.carriers?.name ?? 'No carrier recorded'}</span>,
              pol.brokerages?.name, pol.broker_contacts?.name]} />,
            <span key="covers">Covers {covers.length ? covers.join(', ') : 'no property attached'}</span>,
            ...(removed.length ? [<span key="removed" className="n-strong">Removed mid-term: {removed.map((r) => `${r.name} (${fmtDate(r.on)})`).join(', ')}</span>] : []),
          ],
          // A past policy's premium is optional (kept for the record only); none entered is not a $0 premium.
          value: !seesMoney ? <Hidden /> : pol.record_only && !Number(pol.total_premium) ? <span className="n-muted">Premium not recorded</span>
            : <Money value={pol.total_premium} />,
          term: `${fmtDate(pol.effective_date)} – ${fmtDate(pol.expiration_date)}`,
        }}
        figures={<Figures label="Key figures" items={pol.record_only ? [
            // A past policy, for the record: nothing accrues or is paid, so no accrual, pay type or cash.
            { label: 'Term', value: `${pol.effective_date.slice(0, 4)}–${pol.expiration_date.slice(0, 4)}`, sub: 'ended before the portal tracked it' },
            { label: 'Claims', value: String((policyClaims ?? []).length), sub: (policyClaims ?? []).some((c: any) => c.is_open) ? 'one or more open' : 'none open' },
            { label: 'Properties', value: String(onIt.length), sub: covers.length ? covers.slice(0, 2).join(', ') : 'none attached' },
            { label: 'Documents', value: String(docCount), sub: docCount ? 'attached' : 'none attached' },
          ] : [
            { label: 'Monthly accrual', value: seesMoney ? <Money value={monthly} /> : <Hidden />, sub: 'even twelfths' },
            { label: 'Pay type', value: pol.pay_type ? PAY_TYPE_LABEL[pol.pay_type] : 'Not set', word: true,
              tone: pol.pay_type ? undefined : 'warn', sub: pol.pay_type === 'escrow' ? 'no direct cash' : 'paid by Nova' },
            // A charge is part of the payment it arrives with, not another payment.
            { label: 'Scheduled cash', value: seesMoney ? <Money value={cashThisTerm ?? 0} /> : <Hidden />, sub: seesMoney ? `${cashPayments} payment${cashPayments === 1 ? '' : 's'}` : 'Hidden' },
            { label: 'Properties', value: String(onIt.length), tone: ties ? undefined : 'warn',
              sub: (removed.length ? `${removed.length} removed mid-term\u00a0· ` : '') + (anyMissing ? 'Some shares not entered' : ties ? 'Matches the premium' : 'Doesn’t match the premium') },
            { label: 'Documents', value: String(docCount), sub: docCount ? 'attached' : 'none attached' },
          ]} />}
        policy={seesMoney ? pol : stripColumns([pol], 'policies', perms)[0]}
        agreements={(terms.data ?? [])
          .map((r: any) => ({ ...r.policy_finance_terms, myPremium: Number(r.premium ?? 0) }))
          .filter((t: any) => t.active)}
        removed={removed}
        allocRows={seesMoney ? allocRows : stripColumns(allocRows, 'policy_allocations', perms)}
        cash={cash.data ?? []}
        noteCash={noteCash ?? []}
        memberTerms={seesMoney ? memberTerms ?? [] : []}
        docs={docs.data ?? []}
        notices={notices.data ?? []}
        journal={seesMoney ? journal : []}
        projected={seesMoney ? projected : false}
        carriers={carriers.data ?? []}
        ptypes={ptypes.data ?? []}
        brokerages={brokerages.data ?? []}
        contacts={contacts.data ?? []}
        finCos={finCos.data ?? []}
        ties={ties}
        anyMissing={anyMissing}
        allocSum={seesMoney ? allocSum : null}
        siblings={seesMoney ? siblings : stripColumns(siblings as any[], 'policies', perms)}
        chain={seesMoney ? chain ?? [] : stripColumns((chain ?? []) as any[], 'policies', perms)}
        predecessors={seesMoney ? predecessors : stripColumns(predecessors as any[], 'policies', perms)}
        allProperties={insurancePropertyChoices(foundation, allocRows.map((a: any) => a.property_id))}
        financeableOptions={seesMoney ? financeable ?? [] : []}
        actions={actions}
        renewalCycles={renewalCycles ?? []}
        successors={successors}
        termCycles={(termCycles ?? []).map((c: any) => ({ ...c, policy_number: termNumber.get(c.policy_id) ?? null }))}
        agreed={agreed ?? null}
        livePolicies={livePolicies}
        ontoOlds={ontoOlds}
        claims={await (async () => { const p = seenThrough(await myPermissions(), ['claims'], 'insurance.policies.claims');
          return (policyClaims ?? []).map((c: any) => stripClaim(c, p)); })()}
        recs={policyRecs ?? []}
        noticeConditions={noticeConditions ?? []}
        renewalBlocks={renewalBlocks ?? []}
      />
        </div>
      </div>
    </Page>
  );
}

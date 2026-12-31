'use client';

import { Alert, Attention, Badge, Card, CardBody, CardFoot, Seg, Timeline, CardHead, DataTable, Drawer, Empty, LinkButton, Mark, Menu, PageHead, Tabs, fmtDateTime, fmtMoney, Button, TextButton, fmtDate, type MenuItem } from '@/components/ui';
import { todayNY } from '@/lib/dates';
import { pastLinkProblem, latestEnd } from '@/lib/past-policy';
import { Hidden } from '@/components/Hidden';
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { monthLabel, PAY_TYPE_LABEL, CATEGORY_LABEL, CATEGORY_SHORT, CATEGORY_CHIP, PAY_TYPE_CHIP, groupTypes } from '@/lib/format';
import type { ConfirmSpec } from "@/components/ui";
import { Confirm as SysConfirm } from "@/components/ui";
import { useToast } from '@/components/Toast';
import { useCan } from '@/components/Session';
import { useRun } from '@/lib/useRun';
import { Allocations, Documents } from './forms';
import NoticesPanel, { noticeState } from './NoticesPanel';
import ClaimForm from '../../claims/ClaimForm';
import { CLAIM_STATUS, STATUS_CHIP } from '../../claims/status';
import FinancePanel from './FinancePanel';
import JournalBreakdown from './JournalBreakdown';
import { categoryTone } from '../tones';
import WriteOffTable, { useWriteOffReview } from './WriteOffReview';
import { NOTICE_LABEL } from '@/lib/notices';
import { RenewButton } from '../PolicyDialogs';
import {
  savePolicy, saveFinanceTerms, goLive, cancelPolicy, deletePolicy,
  rewritePolicy, linkPolicies, unlinkPolicies,
  addPropertyMidTerm, removePropertyMidTerm, undoAction, reopenPolicy,
  reassignAllocation, addPropertyToDraft, removePropertyFromDraft, endorsePremium,
  rebuildSchedule,
  removeFinanceAgreement, saveNoteSchedules, openRenewalCycle,
} from '@/lib/actions';
import { noteSchedule, noteShareOf, type NotePayment, type NoteMember } from '@/lib/accrual';
import type { RemovedProperty as Removed } from '@/lib/policy-removed';
import { draftRewrite, linkPropertyMove } from '@/lib/renewal-actions';
import ReturnPremiumDrawer, { PaymentsChoice, type OpenReturn } from './ReturnPremium';
import { recordReturnPremium } from '@/lib/return-premium-actions';
import { PackageForm, SeparateForm, renewModes } from '../../renewals/PackageForms';
import { OntoPolicyForm, type OntoOld } from '../../renewals/OntoPolicyForm';

/** What each kind of link between two policies says, from either side (owner, Nov 25 2026). */
const LINK_FROM: Record<string, string> = {
  renewal: 'Renews', rewrite: 'Rewrites', consolidation: 'Combines', split: 'Split from', property_move: 'A property came from',
};
const LINK_TO: Record<string, string> = {
  renewal: 'Renewed as', rewrite: 'Rewritten as', consolidation: 'Combined into', split: 'Split into', property_move: 'A property moved to',
};

const Row = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div><dt>{label}</dt><dd>{children}</dd></div>
);
const none = (t = 'not set') => <span className="n-muted">{t}</span>;

export default function PolicyRecord(props: any) {
  const toast = useToast();
  const {
    policy, agreements, allocRows, removed = [], cash, noteCash, memberTerms, docs, journal, projected,
    carriers, ptypes, brokerages, contacts, finCos, ties, anyMissing, allocSum, siblings, chain, predecessors, allProperties, financeableOptions,
  actions, renewalCycles, notices = [], claims = [], recs = [],
  noticeConditions = [], renewalBlocks = [], head, figures,
  successors = [], termCycles = [], livePolicies = [], ontoOlds = [] as OntoOld[], agreed = null,
  } = props;

  /* A notice past its deadline is worth a dot on the tab: it is the one thing
     on a policy that someone else is waiting on. */
  const openNotices = notices.filter((n: any) => !n.resolved_at);
  const lateNotices = openNotices.filter((n: any) => noticeState(n) === 'overdue');
  const openClaims = claims.filter((c: any) => c.is_open);
  const [claimForm, setClaimForm] = useState(false);

  const { run, busy } = useRun();
  const cancelReview = useWriteOffReview(policy.id, 'cancel');
  const rewriteReview = useWriteOffReview(policy.id, 'rewrite');
  const router = useRouter();
  const canEdit = useCan('insurance.policies', 'edit');
  const seesMoney = useCan('insurance.policies.money');
  const editsMoney = useCan('insurance.policies.money', 'edit');
  // A claim and a renewal are written by their own pages' parts: the buttons show only to who may write them.
  const canClaim = useCan('insurance.claims.details', 'edit');
  const canRenew = useCan('insurance.renewals.work', 'edit');
  // The high-stakes steps are permissions of their own; their buttons show only to those who hold them.
  const mayGoLive = useCan('insurance.go_live', 'allow');
  const canEnd = useCan('insurance.end_policy', 'allow');
  const canUndo = useCan('insurance.undo', 'allow');
  // Deleting takes the policy's documents with it, so both are needed (as on the server).
  const mayDeletePolicy = useCan('insurance.delete_policy', 'allow');
  const mayDeleteDocs = useCan('insurance.delete_document', 'allow');
  const canDelete = canEdit && mayDeletePolicy && mayDeleteDocs;

  /** Runs an action and closes the open dialog when it succeeds. */
  const runAndClose = async (fn: () => Promise<any>) => {
    const r = await run(fn);
    if (r.ok) setDlg(null);
    return r;
  };
  const [confirmText, setConfirmText] = useState('');
  // The open tab is remembered for the session, so returning to a policy —
  // or saving something on it — lands you where you were.
  const tabKey = `nova.policy.tab.${policy.id}`;
  const [tab, setTabState] = useState<string>('record');
  const params = useSearchParams();
  useEffect(() => {
    // A link that names a tab (the Overview's "Open the notice", Needs attention) wins.
    const asked = params.get('tab');
    if (asked) { setTab(asked); return; }
    try { const saved = sessionStorage.getItem(tabKey); if (saved) setTabState(saved); } catch {}
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabKey, params]);
  const setTab = (t: string) => {
    setTabState(t);
    try { sessionStorage.setItem(tabKey, t); } catch {}
  };
  const [payType, setPayType] = useState<string>(policy.pay_type ?? '');
  const [carrierId, setCarrierId] = useState<string>(policy.carrier_id ?? '');
  const [brokerageId, setBrokerageId] = useState<string>(policy.brokerage_id ?? '');
  const [basis, setBasis] = useState('pro_rata');
  const [dlg, setDlg] = useState<
    null | 'details' | 'terms' | 'cancel' | 'delete' | 'rewrite'
    | 'link' | 'linknext' | 'addprop' | 'removeprop' | 'reassign'
    | 'draftadd' | 'draftremove' | 'endorse' | 'renew' | 'renewpkg' | 'renewsep' | 'return' | 'onto'>(null);
  const [rewriteNew, setRewriteNew] = useState(false);
  const [movedProp, setMovedProp] = useState('');
  const [movedFrom, setMovedFrom] = useState('');
  const [movedOn, setMovedOn] = useState('');
  // How the payments change, asked when a property comes off or the policy is cancelled (owner, Nov 26 2026).
  const [payHow, setPayHow] = useState<'unknown' | 'check' | 'credited' | 'reset'>('unknown');
  const [linkPicks, setLinkPicks] = useState<string[]>([]);
  // A past policy, for the record (lib/past-policy): a draft for good, linked as the term before another.
  const isPast = !!policy.record_only;
  const [nextPick, setNextPick] = useState<string>('');
  /* Who may be linked as coming before this policy: an earlier past policy only, on a past one; on any
     other, live policies and past ones, a past one only if it ends by the time this one starts. */
  const linkable = (siblings as any[]).filter((sb: any) => !isPast || sb.record_only);
  const latestEndDay = isPast ? latestEnd(successors.map((x: any) => ({ effective_date: x.starts })).filter((x: any) => x.effective_date)) : null;
  const [confirmSpec, setConfirmSpec] = useState<ConfirmSpec | null>(null);
  const [editAlloc, setEditAlloc] = useState(false);
  const [agreement, setAgreement] = useState<any | null>(null);
  const [endorseSplit, setEndorseSplit] = useState<'pro_rata' | 'each'>('pro_rata');
  const [schedulePolicies, setSchedulePolicies] =
    useState<{ policyId: string; premium: string }[]>([]);

  const [pickingPolicies, setPickingPolicies] = useState(false);
  const [picks, setPicks] = useState<string[]>([]);
  const [pickQuery, setPickQuery] = useState('');
  // After terms are saved: each policy on the note, what its schedule would be,
  // and whether saving it changes anything already recorded.
  const [scheduleCheck, setScheduleCheck] = useState<null | {
    agreementId: string;
    lines: { policyId: string; number: string; state: 'new' | 'same' | 'differs' | 'live';
             plan: NotePayment[]; savedCents: number }[];
  }>(null);
  const [scheduleChecks, setScheduleChecks] = useState<string[]>([]);

  // The note's Schedule of Policies, loaded each time the dialog opens. A new note
  // starts with this policy alone, at its own premium.
  useEffect(() => {
    if (!agreement) { setSchedulePolicies([]); setPickingPolicies(false); return; }
    const existing = (agreement.finance_agreement_policies ?? []).map((m: any) => ({
      policyId: m.policy_id, premium: String(m.premium ?? ''),
    }));
    setSchedulePolicies(existing.length ? existing
      : [{ policyId: policy.id,
           premium: String(agreement.covers_premium ?? policy.total_premium ?? '') }]);
  }, [agreement]);

  // Everything the schedule and the picker show about a policy. A member of an
  // existing note can be outside the picker's list (an expired term), so fall back
  // to what the note itself carries.
  const policyInfo = (pid: string) => {
    const op = (financeableOptions ?? []).find((p: any) => p.id === pid);
    const member = (agreement?.finance_agreement_policies ?? [])
      .find((m: any) => m.policy_id === pid);
    const src = op ?? (pid === policy.id ? { ...policy, policy_allocations: allocRows } : null);
    const properties = [...new Set(((src?.policy_allocations ?? []) as any[])
      .filter((a: any) => !a.ended_date)
      .map((a: any) => a.properties?.name ?? a.entities?.name)
      .filter(Boolean))] as string[];
    return {
      number: src?.policy_number ?? member?.policies?.policy_number ?? '—',
      type: src?.policy_types?.code ?? member?.policies?.policy_types?.code ?? '',
      carrier: src?.carriers?.name ?? '',
      effective: src?.effective_date ?? null,
      expiration: src?.expiration_date ?? null,
      premium: src?.total_premium != null ? Number(src.total_premium) : null,
      properties,
    };
  };
  /** An agreement covering more than this policy, and this policy's share of a figure on it. */
  const isShared = (ft: any) => (ft.finance_agreement_policies ?? []).length > 1;
  const shareOn = (ft: any, field: 'covers_premium' | 'down_payment' | 'finance_fee') => {
    const members: NoteMember[] = (ft.finance_agreement_policies ?? [])
      .map((m: any) => ({ policyId: m.policy_id, premium: Number(m.premium ?? 0) }));
    if (field === 'covers_premium') {
      return isShared(ft)
        ? members.find((m) => m.policyId === policy.id)?.premium ?? 0
        : Number(ft.covers_premium ?? policy.total_premium ?? 0);
    }
    return noteShareOf(Number(ft[field] ?? 0), members, policy.id);
  };

  const noteCents = (v: string) =>
    Math.round((parseFloat(v.replace(/[$,\s]/g, '')) || 0) * 100);
  const noteTotalCents = schedulePolicies.reduce((t, r) => t + noteCents(r.premium), 0);
  const [financeChoice, setFinanceChoice] = useState<'' | 'existing' | 'new'>('');

  const visibleContacts = useMemo(
    () => contacts.filter((c: any) => !brokerageId || c.brokerage_id === brokerageId),
    [contacts, brokerageId]
  );

  const scheduled = payType === 'financed' || payType === 'carrier_installment';
  /* A carrier's own installment plan has terms just as a finance note does — the
     same form, without a lender, and with the flat fee each invoice adds. */
  const isCarrierPlan = payType === 'carrier_installment';

  // Property lines in the shape the finance panel needs to split a payment.
  const financeAllocations = allocRows
    .filter((a: any) => !a.ended_date)
    .map((a: any) => ({
      id: a.id,
      premium: a.premium == null ? null : Number(a.premium),
      name: a.properties?.name ?? a.entities?.name ?? 'entity level',
    }));
  /**
   * The property lines one agreement's payments split across. A note written for
   * a property added mid-term covers that line alone, and the note that came
   * before it covers everything except the lines later notes were written for —
   * it never financed them.
   */
  const allocationsFor = (ft: any) => {
    if (ft?.allocation_id) {
      return financeAllocations.filter((a: any) => a.id === ft.allocation_id);
    }
    const scopedElsewhere = new Set(agreements
      .map((x: any) => x.allocation_id).filter(Boolean));
    return financeAllocations.filter((a: any) => !scopedElsewhere.has(a.id));
  };

  const canGoLive = ties && !!payType && !!carrierId;

  // A policy that has been cancelled, rewritten or superseded by a renewal is
  // closed. Nothing further should be done to it — the successor is where any
  // new activity belongs.
  const closedReason =
    policy.status === 'cancelled' ? 'cancelled'
    : policy.status === 'rewritten' ? 'rewritten'
    : chain.some((t: any) => t.policy_id !== policy.id
        && t.effective_date > policy.effective_date) ? 'renewed'
    : null;
  const isClosed = !!closedReason;

  // What still stands between this draft and a posted schedule.
  const checklist = [
    { done: !!carrierId,                 text: 'Carrier recorded' },
    { done: !!payType,                   text: 'Pay type set' },
    { done: ties,                        text: allocRows.length > 1
                                            ? 'The broker’s breakdown matches the premium'
                                            : 'Premium allocated' },
    { done: payType !== 'financed' || agreements.length > 0,
      text: agreements.length > 1 ? 'Finance agreements entered' : 'Finance terms entered' },
    { done: !scheduled || cash.length > 0,     text: 'Payment schedule entered' },
    // The policy itself (Policy / dec pages), not a binder, quote or invoice filed beside it: a binder
    // is temporary, and the check stays until the issued policy is attached (owner, Nov 26 2026).
    { done: docs.some((d: any) => d.kind === 'policy'), text: 'Policy document attached' },
  ];
  const outstanding = checklist.filter((c) => !c.done).length;

  // What the ledger says versus what the policy now says it should.
  // The schedule only: a write-off (a property taken off, a refund, its true-up) lowers what is posted on
  // purpose, and was flagged as the journals falling short of the premium (Nov 26 2026).
  const postedPremium = journal
    .filter((j: any) => j.category === 'premium' && (j.source ?? 'schedule') === 'schedule')
    .reduce((s: number, j: any) => s + Number(j.amount), 0);

  /* What is wrong with this policy right now, in the order it should be dealt with.
     A live policy's side column leads with this instead of a go-live checklist
     whose every line is already ticked. */
  const journalGap = Math.round((allocSum - postedPremium) * 100) / 100;
  const nonRenewal = openNotices.find((n: any) => n.kind === 'non_renewal');
  const attention: { text: string; detail?: string; act?: { label: string; tab: string; go: () => void };
                     level: 'stop' | 'warn' }[] = [];
  // Only with Money and accruals: without it the premium and the journal never reach the page.
  if (seesMoney && !policy.is_draft && Math.abs(journalGap) > 0.005) attention.push({
    level: 'stop', text: `The journals are ${fmtMoney(Math.abs(journalGap))} ${journalGap > 0 ? 'short of' : 'over'} the premium`,
    detail: `Posted ${fmtMoney(postedPremium)} against ${fmtMoney(allocSum)}.`,
    act: { label: 'See the journal', tab: 'journal', go: () => setTab('journal') } });
  for (const n of lateNotices) attention.push({
    level: 'stop', text: `${NOTICE_LABEL[n.kind] ?? 'A notice'} is past its answer date`,
    act: { label: 'Open the notice', tab: 'notices', go: () => setTab('notices') } });
  if (nonRenewal && !lateNotices.includes(nonRenewal)) attention.push({
    level: 'warn', text: 'The carrier has sent a non-renewal notice',
    detail: nonRenewal.deadline_date ? `Answer by ${fmtDate(nonRenewal.deadline_date)}.` : undefined,
    act: { label: 'Open the notice', tab: 'notices', go: () => setTab('notices') } });
  const quietClaims = openClaims.filter((c: any) => !c.last_contact);
  if (quietClaims.length) attention.push({
    level: 'warn', text: `${quietClaims.length} open claim${quietClaims.length === 1 ? '' : 's'} with nothing logged`,
    act: { label: 'Open claims', tab: 'claims', go: () => setTab('claims') } });
  if (!policy.is_draft) for (const c of checklist.filter((c) => !c.done)) attention.push({
    level: 'warn', text: c.text.replace(/ (recorded|set|allocated|entered|attached)$/, '') + ' missing' });

  /* Rows an action created (accruals, cash, allocations): what Undo takes away. */
  const actionRows = (a: any) => (a.accrual_ids?.length ?? 0) + (a.cash_ids?.length ?? 0) + (a.allocation_ids?.length ?? 0);
  /* Each term of the coverage with its change on the term before. */
  const chainRows = chain.map((t: any, i: number) => {
    const prev = chain[i - 1];
    const pct = prev && Number(prev.total_premium)
      ? ((Number(t.total_premium) - Number(prev.total_premium)) / Number(prev.total_premium)) * 100 : null;
    return { ...t, pct, carrierChanged: !!prev && prev.carrier !== t.carrier };
  });

  const TABS: { k: string; label: string; n?: number; alert?: boolean;
                alertTitle?: string }[] = [
    { k: 'record',   label: 'Record' },
    // The schedule and the journal are Money and accruals: without it they never reach the page.
    // A past policy, for the record, has neither: it is never paid or posted through the portal.
    ...(seesMoney && !isPast ? [{ k: 'schedule', label: 'Schedule',  n: cash.length || undefined }] : []),
    ...(seesMoney && !isPast ? [
    { k: 'journal',  label: 'Journal',   n: journal.length || undefined,
      alert: seesMoney && !policy.is_draft && Math.abs(postedPremium - allocSum) > 0.005,
      alertTitle: 'The journals need rebuilding' },
    ] : []),
    { k: 'docs',     label: 'Documents', n: docs.length || undefined },
    { k: 'claims',   label: 'Claims',    n: claims.length || undefined,
      alert: openClaims.some((c: any) => !c.last_contact),
      alertTitle: 'An open claim with nothing logged against it' },
    { k: 'notices',  label: 'Notices',   n: openNotices.length || undefined,
      alert: lateNotices.length > 0,
      alertTitle: `${lateNotices.length} past the date it had to be answered by` },
    { k: 'history',  label: 'History',   n: chain.length > 1 ? chain.length : undefined },
    { k: 'activity', label: 'Activity',  n: actions.filter((a: any) => !a.undone_at).length || undefined },
  ];

  /* Renewing as one with other policies (any policy, owner Dec 14 2026), or as separate policies: a package by
     kind, or any policy with two or more properties divided by them. */
  const pkgModes = renewModes({ id: policy.id, code: ptypes.find((t: any) => t.id === policy.policy_type_id)?.code ?? null,
    propertyIds: allocRows.filter((a: any) => !a.ended_date).map((a: any) => a.property_id).filter(Boolean),
    expiration_date: policy.expiration_date, carrier: carriers.find((c: any) => c.id === policy.carrier_id)?.name ?? null }, livePolicies);

  /* Properties taken off whose return premium is still to record (owner, Nov 26 2026): each removal
     not undone, less those a recorded return premium settled. */
  // Which properties (or 'cancel') each recorded decision covers, and what it said.
  const decidedBy = new Map<string, string>();
  for (const a of (actions as any[]).filter((a) => a.kind === 'return_premium' && !a.undone_at)) {
    for (const k of a.prior?.return_for ?? []) decidedBy.set(k, a.summary);
  }
  const openReturns: OpenReturn[] = (actions as any[])
    .filter((a) => a.kind === 'remove_property' && !a.undone_at && a.prior?.ended_allocation_id)
    .map((a) => {
      const al = allocRows.find((x: any) => x.id === a.prior.ended_allocation_id);
      return { allocationId: a.prior.ended_allocation_id, name: al?.properties?.name ?? al?.entities?.name ?? 'A property',
        endedDate: al?.ended_date ?? null, summary: a.summary, decided: decidedBy.get(a.prior.ended_allocation_id) ?? null };
    });
  /* Not decided yet how the payments change (owner, Nov 26 2026): a property taken off with no decision,
     or a cancelled policy still scheduled to pay installments after it ended. Flagged until decided. */
  const undecidedRemovals = policy.pay_type === 'escrow' ? [] : openReturns.filter((o) => !o.decided);
  const cancelUndecided = policy.status === 'cancelled' && ['financed', 'carrier_installment'].includes(policy.pay_type)
    && !decidedBy.has('cancel')
    && cash.some((c: any) => c.kind === 'installment' && policy.cancellation_date && c.due_date > policy.cancellation_date);
  if (undecidedRemovals.length || cancelUndecided) attention.push({
    level: 'warn', text: 'How the payments change is not decided yet',
    detail: cancelUndecided ? 'Installments are still scheduled after the cancellation.'
      : `${undecidedRemovals.map((o) => o.name).join(', ')} came off; the installments still show the old amounts.`,
    act: { label: 'Decide it', tab: 'record', go: () => setDlg('return') } });

  /* Every action on the policy, behind one Actions button in the head beside the premium:
     an open card of buttons pushed the record's side column long and the actions out of
     sight. Grouped as the card grouped them; the windows they open are the same. */
  const pick = (d: typeof dlg) => () => setDlg(d);
  // Each group under its name, as the card had them; names say what happens, with no "…".
  const groups: { heading: string; items: MenuItem[] }[] = !canEdit ? [] : isPast ? [{
    heading: 'Properties', items: [
      { label: 'Add a property', onSelect: pick('draftadd') },
      ...(allocRows.length > 1 ? [{ label: 'Remove a property', onSelect: pick('draftremove') }] : []),
      { label: 'Correct a property', onSelect: pick('reassign') },
    ] }, { heading: 'Links', items: [
      { label: 'Link the policy that came after it', onSelect: () => { setNextPick(''); setDlg('linknext'); } },
      { label: 'Link an earlier past policy', onSelect: () => { setLinkPicks([]); setDlg('link'); } },
    ] }] : policy.is_draft ? [{
    heading: 'Properties', items: [
      { label: 'Add a property', onSelect: pick('draftadd') },
      ...(allocRows.length > 1 ? [{ label: 'Remove a property', onSelect: pick('draftremove') }] : []),
      { label: 'Correct a property', onSelect: pick('reassign') },
    ] }] : isClosed ? [] : [
    { heading: 'Change the cover', items: [
      ...(editsMoney ? [{ label: 'Renew', onSelect: pick('renew') }] : []),
      ...(editsMoney && pkgModes.package ? [{ label: 'Renew together with another policy, as one', onSelect: pick('renewpkg') }] : []),
      ...(editsMoney && pkgModes.separate ? [{ label: 'Renew as separate policies (by kind or by property)', onSelect: pick('renewsep') }] : []),
      { label: 'Record an endorsement', onSelect: pick('endorse') },
      { label: 'Add a property mid-term', onSelect: pick('addprop') },
      // An expired policy's properties added here instead of renewing it, its renewal closed too (owner, Dec 2 2026).
      ...(editsMoney && ontoOlds.length ? [{ label: 'Add an expired policy’s properties and close its renewal', onSelect: pick('onto') }] : []),
      ...(allocRows.length > 1 ? [{ label: 'Remove a property mid-term', onSelect: pick('removeprop') }] : []),
      ...(editsMoney && openReturns.length ? [{ label: 'How the payments change', onSelect: pick('return') }] : []),
    ] },
    { heading: 'Fix a mistake', items: [{ label: 'Correct a property', onSelect: pick('reassign') },
      // Also in the History tab; here so a link missed at the time is easy to find (owner, Nov 26 2026).
      { label: 'Link a policy this one replaced', onSelect: () => { setLinkPicks([]); setDlg('link'); } }] },
    { heading: 'End this policy', items: canEnd ? [
      { label: 'Rewrite with a new carrier', onSelect: pick('rewrite'), danger: true },
      { label: 'Cancel this policy', onSelect: pick('cancel'), danger: true },
    ] : [] },
  ];
  if (canDelete) {
    // Set apart by a line, with no name over the one item.
    groups.push({ heading: '', items: [{ label: 'Delete this policy', danger: true,
      onSelect: () => { setConfirmText(''); setDlg('delete'); } }] });
  }
  const menuItems: MenuItem[] = groups.filter((g) => g.items.length)
    .flatMap((g, i) => [...(i ? ['divider' as const] : []), ...(g.heading ? [{ heading: g.heading }] : []), ...g.items]);

  return (
    <>
      {head && <PageHead {...head} />}
      {figures}
      <div className="n-detail tabbed">
        {/* Under the head, above the cards: the record's actions in one menu over the side column. */}
        {menuItems.length > 0 && (
          <div className="n-detail-tools">
            <Menu text="Actions" label={`Actions for ${policy.policy_number}`} items={menuItems} />
          </div>
        )}
        <div className="n-detail-tabs">
          <Tabs label="Policy record" value={tab} onChange={setTab} idPrefix="ptab"
            items={TABS.map((t) => ({ key: t.k, count: t.n ?? null,
              label: t.alert ? <>{t.label} <Mark state="attention" label={t.alertTitle} /></> : t.label }))} />
        </div>
        <div className="n-detail-main">

          <div role="tabpanel" id={`ptab-panel-${tab}`} aria-labelledby={`ptab-${tab}`} className="n-stack">
          {tab === 'record' && (
            <>
              <div className="n-card">
                <div className="n-card-head">
                  <h2>Policy details</h2>
                  {canEdit && (
                    <div className="n-row">
                      <Button size="sm"
                        onClick={() => setDlg('details')}>Edit</Button>
                    </div>
                  )}
                </div>
                <dl className="n-dl n-card-body">
                  <Row label="Carrier">
                    {carriers.find((c: any) => c.id === carrierId)?.name ?? none()}
                  </Row>
                  <Row label="Policy type">
                    {ptypes.find((t: any) => t.id === policy.policy_type_id)?.name ?? '—'}
                    {(() => {
                      const t = ptypes.find((x: any) => x.id === policy.policy_type_id);
                      return t?.category ? (
                        <span className={`n-badge ${categoryTone(t.category)}`}
>
                          {CATEGORY_SHORT[t.category]}
                        </span>
                      ) : null;
                    })()}
                  </Row>
                  <Row label="Brokerage">
                    {brokerages.find((b: any) => b.id === brokerageId)?.name ?? none('none')}
                  </Row>
                  <Row label="Contact">
                    {contacts.find((c: any) => c.id === policy.broker_contact_id)?.name
                      ?? none('none')}
                  </Row>
                  <Row label="Pay type">
                    {isPast ? none('never paid through the portal')
                      : payType ? PAY_TYPE_LABEL[payType] : <span className="n-badge warn">not set</span>}
                  </Row>
                  <Row label="Of which taxes &amp; fees">
                    {policy.taxes_and_fees ? fmtMoney(policy.taxes_and_fees) : none('not recorded')}
                  </Row>
                  {policy.notes && (
                    <div className="wide">
                      <dt>Notes</dt>
                      <dd>{policy.notes}</dd>
                    </div>
                  )}
                </dl>
              </div>

              {/* Seen on the record itself, not only in Activity (owner, Dec 29 2026). */}
              {removed.length > 0 && (
                <Card clip aria-labelledby="premoved-h">
                  <CardHead id="premoved-h" title="Removed mid-term" level={2}
                    sub="No longer covered by this policy. The share stays in the breakdown, since the premium was written for it." />
                  <DataTable<Removed> caption="Properties removed from this policy" stickyKey="ins.policy.removed"
                    rows={removed} rowKey={(r) => r.id}
                    columns={[
                      { key: 'name', label: 'Property', render: (r) => <span className="n-strong">{r.name}</span> },
                      { key: 'on', label: 'Removed', kind: 'date', render: (r) => <span className="n-nowrap">{fmtDate(r.on)}</span> },
                      ...(seesMoney ? [
                        { key: 'premium', label: 'Share of premium', kind: 'money' as const,
                          render: (r: Removed) => (r.premium == null ? <Badge tone="warn">Not set</Badge> : fmtMoney(r.premium)) },
                        { key: 'returned', label: 'Written off', kind: 'money' as const, render: (r: Removed) => fmtMoney(r.returned ?? 0) },
                      ] : []),
                      { key: 'what', label: 'What happened', noSort: true, render: (r) => (
                        <>
                          {r.movedTo && <div>Moved to <Link href={`/policies/${r.movedTo.id}`}>{r.movedTo.number}</Link></div>}
                          {r.note && <div>{r.note}</div>}
                          {seesMoney && <div className="n-sub">{decidedBy.get(r.id)
                            ?? (policy.pay_type === 'escrow' ? 'Paid from escrow' : 'How the payments change is not decided yet')}</div>}
                          {!seesMoney && !r.movedTo && !r.note && <span className="n-muted">No reason was given</span>}
                        </>) },
                    ]} />
                </Card>
              )}

              {/* One property carries the whole premium, so a live policy shows no split, unless its share is off. */}
              {(allocRows.length > 1 || policy.is_draft || (seesMoney && allocRows.length === 1 && !ties)) && (
                <div className="n-card">
                  <div className="n-card-head">
                    <h2>{allocRows.length > 1 ? 'Premium breakdown' : 'Property'}</h2>
                    <div className="n-row">
                      <span className={`n-badge ${ties ? 'ok' : 'warn'}`}>
                        {!seesMoney ? 'Shares hidden' : anyMissing ? 'Some shares not entered' : ties ? 'Matches the premium'
                          : `Off by ${fmtMoney(Number(policy.total_premium) - allocSum)}`}
                      </span>
                      {canEdit && !editAlloc && (
                        <Button size="sm"
                          onClick={() => setEditAlloc(true)}>Edit</Button>
                      )}
                    </div>
                  </div>
                  <div className="n-card-body">
                    {/* Without Money and accruals: which properties, not their shares. */}
                    {!seesMoney ? <ul className="n-bullets">{allocRows.map((a: any) => <li key={a.id}>{a.properties?.name ?? a.entities?.name ?? 'A property'}
                      {a.ended_date && <> <Badge tone="stop">Removed {fmtDate(a.ended_date)}</Badge></>}</li>)}</ul> : <Allocations
                      key={allocRows.map((a: any) =>
                        `${a.id}:${a.premium}:${a.property_id}`).join('|')}
                      policyId={policy.id} rows={allocRows}
                      totalPremium={Number(policy.total_premium)}
                      editing={editAlloc} onDone={() => setEditAlloc(false)} />}
                  </div>
                </div>
              )}

            </>
          )}

          {/* A note's schedule can carry a column per policy — give it the window. */}
          {tab === 'schedule' && (
            scheduled ? (
              <div className="n-stack">
                {agreements.map((ft: any) => (
                  <FinancePanel key={ft.id}
                    policyId={policy.id} agreement={ft} payType={payType}
                    premium={Number(policy.total_premium)} finCos={finCos}
                    allocations={allocationsFor(ft)}
                    autoBuild
                    policyHasAnyEvents={cash.length > 0}
                    onEditTerms={() => setAgreement(ft)}
                    noteEvents={(noteCash ?? []).filter((c: any) => c.finance_terms_id === ft.id)}
                    memberTerms={memberTerms ?? []}
                    breakdownDrift={anyMissing ? 0
                      : Math.round((allocSum - Number(policy.total_premium)) * 100) / 100}
                    events={agreements.length === 1
                      // With one agreement, payments carrying no id still belong
                      // to it — showing them separately reads as two schedules.
                      ? cash
                      : cash.filter((c: any) => c.finance_terms_id === ft.id)} />
                ))}

                {/* Only when nothing owns them: a carrier plan entered straight
                    from its invoices, with no agreement recorded. */}
                {agreements.length === 0 && (
                  <FinancePanel
                    policyId={policy.id} agreement={null} payType={payType}
                    premium={Number(policy.total_premium)} finCos={finCos}
                    allocations={financeAllocations}
                    events={cash.filter((c: any) => !c.finance_terms_id)} />
                )}

                {canEdit && agreements.length === 0 && (
                  <div className="n-card">
                    <div className="n-card-body">
                      <Button variant="primary" onClick={() => setAgreement({})}>
                        Add {payType === 'carrier_installment'
                          ? 'the installment terms' : 'the finance agreement'}
                      </Button>
                      <div className="n-hint">
                        {payType === 'carrier_installment'
                          ? 'The carrier’s plan: the down payment, how many installments, '
                            + 'the first due date, and any charge or fee on each one. Saving '
                            + 'them builds the payment schedule for you to confirm, exactly '
                            + 'as for a financed policy.'
                          : 'The note from the finance company. Saving it builds the '
                            + 'payment schedule for you to confirm.'}
                      </div>
                    </div>
                  </div>
                )}
                {canEdit && agreements.length > 1 && (
                  <p className="n-sub">
                    Two agreements run on this policy — the original note and one written
                    for a mid-term addition. That is the only way a second one appears.
                  </p>
                )}
              </div>
            ) : (
              <div className="n-card">
                <Empty title={payType === 'escrow' ? 'Escrowed: no cash schedule to keep'
                  : payType === 'paid_in_full' ? 'Paid in full' : 'No pay type set'}>
                  {payType === 'escrow'
                    ? 'The premium leaves through the servicer, not Nova’s account.'
                    : payType === 'paid_in_full'
                    ? 'A single payment at inception, generated when the policy goes live.'
                    : 'Set a pay type on the Record tab and the schedule appears here.'}
                </Empty>
              </div>
            )
          )}

          {tab === 'journal' && (
            <>
            {!policy.is_draft && Math.abs(postedPremium - allocSum) > 0.005 && (
              <div className="n-alert warn" role="status">
                <Mark state="attention" />
                <div className="n-alert-body n-stack tight">
                  <div className="n-alert-title">These journals are out of date</div>
                  <p>
                    The posted entries come to <strong>{fmtMoney(postedPremium)}</strong>, but the
                    property breakdown now totals <strong>{fmtMoney(allocSum)}</strong>. The
                    premium was changed after the schedule was generated.
                  </p>
                  <p className="n-sub">
                    Rebuilding works out each property’s months again from the current figures.
                    Endorsements, write-offs and anything else recorded later are left
                    alone.
                  </p>
                  {canEdit && mayGoLive && (
                    <Button variant="primary" disabled={busy}
                      onClick={() => setConfirmSpec({
                        title: 'Rebuild the schedule',
                        body: (<>
                          <p>
                            The premium entries, those of a property added since included, are
                            worked out again at the current premium of{' '}
                            <strong>{fmtMoney(allocSum)}</strong>.
                          </p>
                          <p>
                            Endorsements and write-offs stay exactly as they are, and the
                            change log keeps a copy of everything removed.
                          </p>
                        </>),
                        confirmLabel: 'Rebuild it',
                        onConfirm: async () => {
                          await run(() => rebuildSchedule(policy.id));
                          setConfirmSpec(null);
                        },
                      })}>Rebuild the schedule</Button>
                  )}
                </div>
              </div>
            )}
            </>
          )}

          {tab === 'journal' && (
            journal.length ? <JournalBreakdown entries={journal} projected={projected} /> : (
              <div className="n-card">
                <Empty title="Nothing to post yet">
                  Complete the policy and the twelve months of entries
                  appear here, ready to key into Rent Manager.
                </Empty>
              </div>
            )
          )}

          {tab === 'docs' && <Documents policyId={policy.id} docs={docs} />}

          {tab === 'notices' && (
            <NoticesPanel policyId={policy.id} notices={notices}
              allocations={allocRows} documents={docs}
              recs={recs} conditions={noticeConditions} />
          )}

          {tab === 'claims' && (
            <Card clip aria-labelledby="pclaims-h">
              <CardHead id="pclaims-h" title="Claims" sub={`${openClaims.length} open of ${claims.length}`}
                actions={<>
                  <LinkButton size="sm" href="/claims">The whole register</LinkButton>
                  {/* Recording a claim writes the claim, so it needs Edit on Claims (it was shown for Policies Edit and refused). */}
                  {canClaim && <Button size="sm" onClick={() => setClaimForm(true)}>Record a claim</Button>}
                </>} />
              <DataTable rows={claims} rowKey={(c: any) => c.id} rowHref={(c: any) => `/claims/${c.id}`}
                stickyKey="ins.policy.claims" caption="Claims on this policy"
                attention={(c: any) => c.is_open && !c.last_contact}
                columns={[
                  { key: 'claim_number', label: 'Claim', render: (c: any) => (<>
                    <Link href={`/claims/${c.id}`}>{c.claim_number ?? 'No claim number'}</Link>
                    {c.cause && <div className="n-sub">{c.cause}</div>}</>) },
                  { key: 'date_of_loss', label: 'Loss', render: (c: any) => fmtDate(c.date_of_loss) },
                  { key: 'status', label: 'Status', render: (c: any) => <Badge tone={STATUS_CHIP[c.status] ?? 'neutral'}>{CLAIM_STATUS[c.status] ?? c.status}</Badge> },
                  { key: 'reserve_amount', label: 'Reserve', kind: 'money', sortValue: (c: any) => (c.reserve_amount == null ? null : Number(c.reserve_amount)) },
                  { key: 'paid_amount', label: 'Paid', kind: 'money', sortValue: (c: any) => (c.paid_amount == null ? null : Number(c.paid_amount)) },
                  { key: 'last_contact', label: 'Last contact', render: (c: any) => (c.last_contact ? fmtDate(c.last_contact) : <Badge tone="stop">Nothing logged</Badge>) },
                ]}
                empty={<Empty title="No losses recorded against this policy">A claim recorded here appears on the register with its own log of calls and letters.</Empty>} />
            </Card>
          )}

          {claimForm && (
            <ClaimForm claim={{}} policyId={policy.id}
              properties={allProperties} carriers={carriers}
              onClose={() => setClaimForm(false)} />
          )}

          {tab === 'activity' && (
            <Card clip aria-labelledby="pact-h">
              <CardHead id="pact-h" title="What has been done to this policy" sub="Each action can be reversed" />
              <DataTable rows={actions} rowKey={(a: any) => a.id} stickyKey="ins.policy.activity" caption="Actions on this policy"
                defaultSort={null} rowClass={(a: any) => (a.undone_at ? 'dim' : undefined)}
                columns={[
                  { key: 'performed_at', label: 'When', render: (a: any) => <span className="n-nowrap">{fmtDateTime(a.performed_at)}</span> },
                  { key: 'summary', label: 'Action', render: (a: any) => (<>{a.summary}{a.undone_at && <div><Badge>Undone</Badge></div>}</>) },
                  { key: 'performed_by_name', label: 'By', render: (a: any) => a.performed_by_name ?? <Badge>System</Badge> },
                  { key: 'rows', label: 'Rows created', kind: 'num', sortValue: (a: any) => actionRows(a),
                    render: (a: any) => String(actionRows(a)) },
                  { key: 'undo', label: 'Undo', noSort: true, render: (a: any) => (!a.undone_at && canEdit && canUndo ? (
                    <Button size="sm" disabled={busy}
                      onClick={() => {
                        const rows = actionRows(a);
                        setConfirmSpec({
                          title: 'Undo this action',
                          body: (<>
                            <p><strong>{a.summary}</strong></p>
                            <p>
                              {rows > 0
                                ? `The ${rows} row${rows === 1 ? '' : 's'} this created will be removed and the policy fields it changed put back.`
                                : 'The policy fields this changed will be put back.'}
                              {' '}Anything done afterwards stays as it is, and the
                              change log keeps a copy of everything removed.
                            </p>
                          </>),
                          confirmLabel: 'Undo it',
                          onConfirm: async () => {
                            await run(() => undoAction(a.id));
                            setConfirmSpec(null);
                          },
                        });
                      }}>Undo…</Button>
                  ) : null) },
                ]}
                empty={<Empty title="Nothing recorded yet">Going live, cancelling, rewriting and endorsing all log here and can be reversed.</Empty>} />
              <CardFoot><span className="n-sub">
                Undo removes exactly the rows that action created and puts back exactly the
                fields it changed. Anything done afterwards stays where it is, and the change
                log keeps a copy of everything removed.
              </span></CardFoot>
            </Card>
          )}

          {tab === 'history' && (
            <div className="n-card">
              <div className="n-card-head">
                <h2>Every term of this coverage</h2>
                <span className="n-label">{chain.length} term{chain.length === 1 ? '' : 's'}</span>
              </div>
              {chain.length > 1 ? (
                <DataTable rows={chainRows} rowKey={(t: any) => t.policy_id} stickyKey="ins.policy.chain" caption="Every term of this coverage"
                  empty={<Empty title="No earlier or later terms" />}
                  defaultSort={null} selected={(t: any) => t.policy_id === policy.id}
                  columns={[
                    { key: 'effective_date', label: 'Term', render: (t: any) => (<span className="n-nowrap">{fmtDate(t.effective_date)}<div className="n-sub">{fmtDate(t.expiration_date)}</div></span>) },
                    { key: 'policy_number', label: 'Policy', render: (t: any) => (t.policy_id === policy.id
                      ? <strong>{t.policy_number}</strong> : <Link href={`/policies/${t.policy_id}`}>{t.policy_number}</Link>) },
                    { key: 'carrier', label: 'Carrier', render: (t: any) => (<>{t.carrier ?? '—'}{t.carrierChanged && <div><Badge tone="info">Carrier changed</Badge></div>}</>) },
                    ...(seesMoney ? [{ key: 'total_premium', label: 'Premium', kind: 'money', sortValue: (t: any) => Number(t.total_premium) } as any] : []),
                    { key: 'pct', label: 'Change', kind: 'num', sortValue: (t: any) => t.pct,
                      // No change to show: the first term, or a term before it with no premium recorded.
                      render: (t: any) => (t.pct != null ? `${t.pct > 0 ? '+' : ''}${t.pct.toFixed(1)}%`
                        : <span className="n-muted">{chainRows[0] === t ? 'First term' : 'No premium on the term before'}</span>) },
                    { key: 'status', label: 'Status', render: (t: any) => <Badge tone={t.status === 'active' ? 'ok' : 'neutral'}>{String(t.status).replace(/^./, (c) => c.toUpperCase())}</Badge> },
                  ]} />
              ) : (
                <Empty title="This is the only recorded term">Renewing it, or linking it to a prior policy, builds the chain here.</Empty>
              )}
              {/* Every quote offered on every renewal of this coverage, and the one chosen: what Nova
                  was offered and what it took (owner, Nov 25 2026). */}
              {(termCycles ?? []).length > 0 && (
                <div className="n-card-foot n-stack">
                  <div className="n-label">Quotes offered at each renewal</div>
                  {termCycles.map((rc: any) => {
                    const qs = [...(rc.renewal_quotes ?? [])].sort((x: any, y: any) =>
                      Number(y.id === rc.chosen_quote_id) - Number(x.id === rc.chosen_quote_id)
                      || Number(x.premium ?? 1e12) - Number(y.premium ?? 1e12));
                    return (
                      <div key={rc.id} className="n-stack tight">
                        <div className="n-small">
                          Renewal of {rc.policy_id === policy.id ? 'this policy' : <Link href={`/policies/${rc.policy_id}`}>{rc.policy_number ?? 'an earlier term'}</Link>},
                          term ending {fmtDate(rc.expiration_date)}&nbsp;·{' '}
                          <span className="n-badge">{rc.stage.replace(/_/g, ' ')}</span>{' '}
                          <Link className="n-link arrow" href={`/renewals/${rc.id}`}>Open the renewal</Link>
                        </div>
                        {qs.length === 0 ? <div className="n-sub">No quotes recorded.</div> : qs.map((q: any) => (
                          <div key={q.id} className="n-row between nowrap n-small">
                            <span className="n-grow">{q.carriers?.name ? `${q.carriers.name} via ` : ''}{q.brokerages?.name ?? '—'}
                              {q.is_incumbent && <> <span className="n-badge info">current broker</span></>}
                              {q.id === rc.chosen_quote_id && <> <Badge tone="ok">Chosen</Badge></>}
                              {(q.quote_documents ?? []).length > 0 && <span className="n-sub">&nbsp;· {(q.quote_documents ?? []).length} document{(q.quote_documents ?? []).length === 1 ? '' : 's'}</span>}</span>
                            <span className="n-tabular n-nowrap">
                              {q.premium != null ? fmtMoney(q.premium) : String(q.status).replace(/_/g, ' ')}
                            </span>
                          </div>
                        ))}
                        {rc.decision_note && <div className="n-sub">Why: {rc.decision_note}</div>}
                      </div>
                    );
                  })}
                </div>
              )}
              {(renewalCycles ?? []).some((rc: any) => (rc.renewal_events ?? []).length > 0) && (
                <div className="n-card-foot n-stack">
                  <div className="n-label">What happened on this policy’s renewals</div>
                  {renewalCycles.filter((rc: any) => (rc.renewal_events ?? []).length > 0).map((rc: any) => (
                    <Timeline key={rc.id} items={[...rc.renewal_events]
                      .sort((a: any, b: any) => new Date(b.occurred_at).getTime()
                        - new Date(a.occurred_at).getTime())
                      .map((ev: any) => ({
                        when: fmtDate(ev.occurred_at.slice(0, 10)),
                        what: <>
                          <Badge>{String(ev.kind).replace(/_/g, ' ').replace(/^./, (c: string) => c.toUpperCase())}</Badge>
                          {ev.indicated_premium != null && <> <span className="n-tabular">{fmtMoney(ev.indicated_premium)}</span></>}
                          {ev.body && <div>{ev.body}</div>}
                        </>,
                        who: ev.profiles?.full_name ?? undefined,
                      }))} />
                  ))}
                </div>
              )}

              {/* Both sides of every link: what this policy replaced or took a property from, and
                  what it became or gave a property to. Each opens the other policy. */}
              <div className="n-card-foot n-stack tight">
                <div className="n-label">Linked policies</div>
                {predecessors.length === 0 && successors.length === 0 && (
                  <div className="n-sub">No other policy is linked to this one.</div>
                )}
                {successors.map((p: any) => (
                  <div key={`s-${p.successor_id}`} className="n-row n-small">
                    <span className="n-badge">{LINK_TO[p.kind] ?? p.kind}</span>
                    <Link href={`/policies/${p.successor_id}`}>{p.policy_number}</Link>
                    <span className="n-sub">{[p.type, p.carrier, p.record_only ? 'past policy' : p.is_draft ? 'draft' : null, p.effective_date ? `from ${fmtDate(p.effective_date)}` : null]
                      .filter(Boolean).join('\u00a0· ')}{p.note ? ` — ${p.note}` : ''}</span>
                    {/* A past policy's link to what came after it is undone from here: it is the one that was linked. */}
                    {canEdit && isPast && (
                      <Button size="sm" className="n-push"
                        onClick={() => run(() => unlinkPolicies(policy.id, p.successor_id))}>Unlink</Button>
                    )}
                  </div>
                ))}
                {predecessors.map((p: any) => (
                  <div key={`p-${p.predecessor_id}`} className="n-row n-small">
                    <span className="n-badge">{LINK_FROM[p.kind] ?? p.kind}</span>
                    <Link href={`/policies/${p.predecessor_id}`}>{p.policy_number}</Link>
                    <span className="n-sub">
                      {[p.type, p.carrier, p.record_only ? 'past policy' : null].filter(Boolean).join('\u00a0· ')}
                      {p.kind !== 'property_move' && <>&nbsp;· {seesMoney ? fmtMoney(p.total_premium) : <Hidden />}</>}
                      {p.note ? ` — ${p.note}` : ''}
                    </span>
                    {canEdit && (
                      <Button size="sm" className="n-push"
                        onClick={() => run(() =>
                          unlinkPolicies(p.predecessor_id, policy.id))}>Unlink</Button>
                    )}
                  </div>
                ))}
                {canEdit && isPast && (
                  <Button size="sm"
                    onClick={() => { setNextPick(''); setDlg('linknext'); }}>
                    Link the policy that came after it
                  </Button>
                )}
                {canEdit && !isPast && (
                  <Button size="sm"
                    onClick={() => { setLinkPicks([]); setDlg('link'); }}>
                    Link a policy this one replaced
                  </Button>
                )}
              </div>
            </div>
          )}
          {/* What was agreed for this term at its renewal: the chosen quote's terms and the broker's answers,
              kept so next year's review starts from them (owner, Dec 2 2026). */}
          {tab === 'history' && agreed && (
            <Card aria-labelledby="pagreed-h">
              <CardHead id="pagreed-h" title="Agreed at renewal" sub={`Kept ${fmtDate(String(agreed.recorded_at).slice(0, 10))} from the chosen quote; next year’s quotes are checked against it`} />
              <CardBody>
                <div className="n-grid c2">
                  <section className="n-stack tight">
                    <h3 className="n-h3">Exclusions</h3>
                    {(agreed.exclusions ?? []).length ? <p className="n-small">{agreed.exclusions.map((e: any) => e.name).join(', ')}</p>
                      : <p className="n-hint">None on the quote.</p>}
                    <h3 className="n-h3">Sub-limits</h3>
                    {(agreed.sublimits ?? []).length ? (agreed.sublimits as any[]).map((x) => (
                      <div key={x.id} className="n-row between n-small"><span>{x.name}</span>
                        <span className="n-tabular">{x.amount == null ? 'not stated' : fmtMoney(x.amount)}</span></div>
                    )) : <p className="n-hint">None recorded.</p>}
                    <p className="n-small">Nova Realty Management as additional insured: {agreed.additional_insured == null ? 'not confirmed'
                      : agreed.additional_insured ? 'named' : 'not named'}</p>
                  </section>
                  <section className="n-stack tight">
                    <h3 className="n-h3">The broker’s answers</h3>
                    {(agreed.answers ?? []).length ? (
                      <ul className="n-stack tight">
                        {(agreed.answers as any[]).map((a, i) => (
                          <li key={i} className="n-small">{a.point}: <strong>{({ confirmed: 'confirmed fine', corrected: 'corrected by the broker',
                            accepted: 'accepted as it is' } as Record<string, string>)[a.outcome] ?? a.outcome}</strong>{a.note ? ` — ${a.note}` : ''}</li>
                        ))}
                      </ul>
                    ) : <p className="n-hint">Nothing was asked of the broker.</p>}
                  </section>
                </div>
              </CardBody>
            </Card>
          )}
          </div>
        </div>

        {/* ----------------------------------------------------- action column */}
        <aside className="n-detail-side" aria-label="Needs attention and actions">
          {/* Where this policy went: its renewal, the package it went into, its rewrite, its split. */}
          {successors.some((x: any) => x.kind !== 'property_move') && (
            <Card aria-labelledby="pnext-h">
              <CardHead id="pnext-h" title="Continued as" level={2} />
              <div className="n-card-body n-stack tight">
                {successors.filter((x: any) => x.kind !== 'property_move').map((x: any) => (
                  <div key={x.successor_id} className="n-small">
                    {LINK_TO[x.kind] ?? x.kind} <Link className="n-strong" href={`/policies/${x.successor_id}`}>{x.policy_number}</Link>
                    <span className="n-sub">{[x.type, x.carrier, x.record_only ? 'past policy' : x.is_draft ? 'draft' : null].filter(Boolean).length
                      ? `\u00a0· ${[x.type, x.carrier, x.record_only ? 'past policy' : x.is_draft ? 'draft' : null].filter(Boolean).join('\u00a0· ')}` : ''}</span>
                  </div>
                ))}
              </div>
            </Card>
          )}
          {!policy.is_draft && !isClosed && (
            attention.length ? (
              <Attention items={attention.map((x) => ({ title: x.text, line: x.detail, tone: x.level,
                href: x.act ? `/policies/${policy.id}?tab=${x.act.tab}` : undefined, linkLabel: x.act?.label }))} />
            ) : (
              <Card className="n-attention clear"><CardHead title="Nothing needs attention"
                sub="The journal entries add up, no notice is open and nothing is outstanding." /></Card>
            )
          )}
          {!policy.is_draft && (() => {
            /* The renewal belongs to the policy it renews: it is opened from here,
               and its own page leads back here. */
            const open = (renewalCycles ?? []).find((rc: any) => !rc.closed_at
              && !['policy_received', 'abandoned'].includes(rc.stage));
            const last = (renewalCycles ?? []).find((rc: any) => rc !== open);
            if (!open && isClosed && !last) return null;
            return (
              <div className="n-card">
                <div className="n-card-head"><h2>Renewal</h2></div>
                {/* A stack, so the button sits a step below the line about the renewal, not on it. */}
                <div className="n-card-body n-stack">
                  {open ? (
                    <>
                      <div className="n-small">
                        Under way for the term ending {fmtDate(open.expiration_date)}.
                        <div className="n-hint">
                          {(open.renewal_quotes ?? []).length} quote
                          {(open.renewal_quotes ?? []).length === 1 ? '' : 's'} so far&nbsp;·{' '}
                          {open.stage.replace(/_/g, ' ')}</div>
                      </div>
                      <Link className="n-btn primary block" href={`/renewals/${open.id}`}>Open the renewal</Link>
                    </>
                  ) : !isClosed ? (
                    <>
                      <p className="n-sub">
                        {nonRenewal
                          ? <>The carrier will not renew this policy. Start the renewal to market it
                              before {fmtDate(policy.expiration_date)}.</>
                          : <>Nothing under way. A renewal opens by itself before the policy expires
                              on {fmtDate(policy.expiration_date)}, or start it now.</>}
                      </p>
                      {canRenew && (
                        <Button variant={nonRenewal ? 'primary' : undefined} block busy={busy}
                          onClick={async () => {
                            const r: any = await run(() => openRenewalCycle(policy.id), false);
                            if (r.ok && r.id) router.push(`/renewals/${r.id}`);
                          }}>Start the renewal</Button>
                      )}
                    </>
                  ) : null}
                  {last && (
                    <div className="n-small">
                      {last.stage === 'abandoned' ? 'A renewal was cancelled' : 'Last renewal finished'}
                      {last.closed_at ? ` ${fmtDate(last.closed_at.slice(0, 10))}` : ''}&nbsp;·{' '}
                      <Link className="n-link" href={`/renewals/${last.id}`}>view it</Link>
                    </div>
                  )}
                </div>
              </div>
            );
          })()}
          {recs.length > 0 && (() => {
            const outstandingRecs = recs.filter((r: any) => r.status !== 'completed');
            const lateRecs = outstandingRecs.filter((r: any) =>
              r.due_date && r.due_date < todayNY());
            const propIds = [...new Set(allocRows
              .map((a: any) => a.property_id).filter(Boolean))];
            const href = propIds.length === 1
              ? `/recs?property=${propIds[0]}` : '/recs';
            return (
              <div className="n-card">
                <div className="n-card-head"><h2>Recommendations</h2></div>
                <div className="n-card-body">
                  {renewalBlocks.length > 0 && (
                    <div className="n-alert stop">
                      <strong>The carrier will not quote the renewal</strong> until this
                      work is done.
                      {renewalBlocks[0].blocks_renewal_note
                        ? ` ${renewalBlocks[0].blocks_renewal_note}` : ''}
                    </div>
                  )}
                  <div className="n-small">
                    <strong>{outstandingRecs.length}</strong> outstanding of {recs.length}
                    {lateRecs.length > 0 && (
                      <span className="n-badge stop">
                        {lateRecs.length} overdue
                      </span>
                    )}
                  </div>
                  <p className="n-sub">
                    The inspection items on this policy&rsquo;s properties. They are worked
                    through on their own page.
                  </p>
                  <a className="n-btn sm" href={href}>Open the recommendations</a>
                </div>
              </div>
            );
          })()}
          {isPast && (
          <div className="n-card">
            <div className="n-card-head">
              <h2>Past policy, for the record</h2>
            </div>
            <div className="n-card-body n-stack">
              <p className="n-m0">
                It ended before the portal tracked it. It posts nothing, is never paid through the portal
                and never goes live. Its claims are recorded on it like any other policy&rsquo;s.
              </p>
              <p className="n-sub n-m0">
                {latestEndDay
                  ? <>It has to end by {fmtDate(latestEndDay)}, when the policy that came after it starts.</>
                  : <>Link the policy that came after it, and this one shows as its earlier term.</>}
              </p>
              {canEdit && (
                <Button size="sm" onClick={() => { setNextPick(''); setDlg('linknext'); }}>
                  Link the policy that came after it
                </Button>
              )}
            </div>
          </div>
          )}
          {policy.is_draft && !isPast && (
          <div className="n-card">
            <div className="n-card-head">
              <h2>Before it can go live</h2>
            </div>
            {/* A stack, so the go-live button has room above it rather than sitting on the last item. */}
            <div className="n-card-body n-stack">
              <ul className="n-checklist">
                {checklist.map((c, i) => {
                  // Each open item leads to the place it is fixed.
                  const fix = c.done || !canEdit ? null
                    : /Carrier|Pay type/.test(c.text) ? () => setDlg('details')
                    : /breakdown|allocated/.test(c.text) ? () => { setTab('record'); setEditAlloc(true); }
                    : /schedule/.test(c.text) ? () => setTab('schedule')
                    : /document/.test(c.text) ? () => setTab('docs')
                    : () => setTab('record');
                  return (
                    <li key={i}>
                      <Mark state={c.done ? 'done' : 'todo'} />
                      {fix
                        ? <TextButton onClick={fix}>{c.text}</TextButton>
                        : <span>{c.text}<span className="n-sr">{c.done ? ' (done)' : ' (to do)'}</span></span>}
                    </li>
                  );
                })}
              </ul>
              {canEdit && mayGoLive && (
                <div className="n-stack tight">
                  <Button variant="primary" block
                    disabled={!canGoLive || busy}
                    onClick={() => setConfirmSpec({
                      title: `Go live with ${policy.policy_number}`,
                      body: (() => {
                        const months = [...new Set<string>(journal.map((j: any) => String(j.period_month)))].sort();
                        const total = journal.reduce((t: number, j: any) => t + Number(j.amount), 0);
                        return (
                          <>
                            <p>This posts the schedule to the ledger:</p>
                            <dl className="n-dl">
                              <div><dt>Accrual entries</dt><dd className="n-tabular">{journal.length}</dd></div>
                              <div><dt>Total</dt><dd className="n-tabular">{fmtMoney(total)}</dd></div>
                              <div><dt>Months</dt><dd>{months.length
                                ? `${monthLabel(months[0])} – ${monthLabel(months[months.length - 1])}` : '—'}</dd></div>
                            </dl>
                            <p>The lines are on the Journal tab to check first.
                              It can be undone from Activity.</p>
                          </>
                        );
                      })(),
                      confirmLabel: 'Post and go live',
                      onConfirm: async () => { setConfirmSpec(null); await run(() => goLive(policy.id)); },
                    })}>
                    {busy ? 'Generating…' : 'Generate schedule and go live'}
                  </Button>
                  <div className="n-hint">
                    {canGoLive
                      ? 'Documents can follow later.'
                      : `${outstanding} item${outstanding === 1 ? '' : 's'} outstanding.`}
                  </div>
                </div>
              )}
            </div>
          </div>
          )}

          {scheduled && (
            <div className="n-card">
              <div className="n-card-head">
                <h2>{isCarrierPlan ? 'Installment terms'
                  : `Finance ${agreements.length > 1 ? 'agreements' : 'terms'}`}</h2>
                {canEdit && (
                  <Button size="sm" onClick={() => setAgreement({})}>
                    {agreements.length ? 'Add' : 'Add terms'}
                  </Button>
                )}
              </div>
              {agreements.length ? agreements.map((ft: any, i: number) => (
                <div key={ft.id} className={i ? 'n-rule-top' : undefined}>
                  <div className="n-agreement-head">
                    <div className="n-small n-strong">
                      {/* The number named as the Terms window names it, not shown bare. */}
                      {ft.agreement_number
                        ? `${isCarrierPlan ? 'Plan or account no.' : 'Agreement no.'} ${ft.agreement_number}`
                        : (isCarrierPlan
                          ? (i === 0 ? 'Carrier plan' : `Plan ${i + 1}`)
                          : (i === 0 ? 'Original note' : `Agreement ${i + 1}`))}
                      {ft.allocation_id && (
                        <span className="n-badge slate">
                          {allocRows.find((a: any) => a.id === ft.allocation_id)
                            ?.properties?.name ?? 'added property'}
                        </span>
                      )}
                    </div>
                    {canEdit && (
                      <Button size="sm"
                        onClick={() => setAgreement(ft)}>Edit</Button>
                    )}
                  </div>
                  {/* This policy's share, with the note's own figure beneath it —
                      the card sat beside a schedule showing the share and gave the
                      whole note's numbers the same labels. */}
                  <dl className="n-dl n-cols-2 n-card-body">
                    <Row label="Financed">
                      <span className="n-tabular">{fmtMoney(shareOn(ft, 'covers_premium'))}</span>
                      {isShared(ft) && (
                        <div className="n-sub">of {fmtMoney(ft.covers_premium ?? 0)} on the note</div>
                      )}
                    </Row>
                    <Row label="Down payment">
                      <span className="n-tabular">{fmtMoney(shareOn(ft, 'down_payment'))}</span>
                      {isShared(ft) && (
                        <div className="n-sub">of {fmtMoney(ft.down_payment ?? 0)}</div>
                      )}
                    </Row>
                    <Row label="Payments">
                      <span className="n-tabular">{ft.installment_count}</span></Row>
                    <Row label="First due">{fmtDate(ft.first_installment_date)}</Row>
                    <Row label={isCarrierPlan ? 'Installment charge' : 'Finance fee'}>
                      <span className="n-tabular">{fmtMoney(shareOn(ft, 'finance_fee'))}</span>
                      {isShared(ft) && (
                        <div className="n-sub">of {fmtMoney(ft.finance_fee ?? 0)}</div>
                      )}
                    </Row>
                    {isCarrierPlan ? (
                      <Row label="Fee per installment">
                        <span className="n-tabular">{fmtMoney(Number(ft.installment_fee ?? 0))}</span>
                      </Row>
                    ) : (
                      <Row label="Lender">
                        {finCos.find((f: any) => f.id === ft.finance_company_id)?.name ?? none()}
                      </Row>
                    )}
                  </dl>
                </div>
              )) : (
                <div className="n-card-body" >
                  {isCarrierPlan
                    ? 'Down payment, how many installments, the first due date, and any '
                      + 'charge or fee on each one. Saving the terms builds the payment '
                      + 'schedule; the schedule can still be typed from the invoices instead.'
                    : 'Down payment, installments, first due date and the finance fee — all '
                      + 'four are needed before this policy can go live.'}
                </div>
              )}
            </div>
          )}

          {['cancelled','rewritten'].includes(policy.status) && (
            <div className="n-card">
              <div className="n-card-head">
                <h2>{policy.cancellation_basis === 'rewritten' ? 'Rewritten' : 'Refund'}</h2>
                {canEdit && canEnd && <Button size="sm" onClick={() => setDlg('return')}>Record</Button>}
              </div>
              <dl className="n-dl n-card-body">
                <Row label="Expected">
                  <span className="n-tabular">{fmtMoney(policy.expected_refund)}</span></Row>
                <Row label="Received">
                  <span className="n-tabular">{policy.actual_refund_amount != null
                    ? fmtMoney(policy.actual_refund_amount) : none('awaiting')}</span></Row>
                <div className="wide">
                  <dt>Status</dt>
                  <dd>{policy.cancellation_basis === 'rewritten'
                    ? <span className="n-badge info">rewritten — no refund due</span>
                    : policy.actual_refund_amount == null
                      ? <span className="n-badge warn">awaiting refund</span>
                      : Math.abs(Number(policy.actual_refund_amount)
                          - Number(policy.expected_refund ?? 0)) < 1
                        ? <span className="n-badge ok">agreed</span>
                        : <span className="n-badge stop">query carrier</span>}</dd>
                </div>
              </dl>
              {canEdit && canUndo && (
              <div className="n-card-foot n-stack tight">
                <Button block disabled={busy}
                  onClick={() => setConfirmSpec({
                    title: `Reopen ${policy.policy_number}`,
                    body: (<>
                      <p>
                        Every write-off created by the {policy.status} will be removed and the
                        policy returns to its previous state, with its cancellation date,
                        basis and refund figures cleared.
                      </p>
                      <p>Use this only when the {policy.status} was recorded in error.</p>
                    </>),
                    confirmLabel: 'Reopen it',
                    onConfirm: async () => {
                      await run(() => reopenPolicy(policy.id));
                      setConfirmSpec(null);
                    },
                  })}>
                  Reopen this policy
                </Button>
                <div className="n-hint">
                  Removes the cancellation and its write-offs. Use this when the cancellation
                  itself was a mistake.
                </div>
              </div>
              )}
            </div>
          )}

        </aside>
      </div>

      {/* ------------------------------------------------------------ dialogs */}
      {dlg === 'renew' && (
        <RenewButton policy={policy} carriers={carriers} onClose={() => setDlg(null)}
          hasBreakdown={allocRows.some((a: any) => a.premium !== null)} />
      )}
      {dlg === 'renewpkg' && (
        <Drawer title={`Renew ${policy.policy_number} together with other policies`} onClose={() => setDlg(null)}>
          <PackageForm cycleId={null} policy={policy} partners={pkgModes.partners} types={ptypes} carriers={carriers}
            premium={null} carrierId={policy.carrier_id ?? null} start={policy.expiration_date}
            onDone={(id) => { setDlg(null); router.push(`/policies/${id}`); }} onCancel={() => setDlg(null)} />
        </Drawer>
      )}
      {dlg === 'renewsep' && (
        <Drawer title={`Renew ${policy.policy_number} as separate policies`} onClose={() => setDlg(null)}>
          <SeparateForm cycleId={null} types={ptypes} carriers={carriers}
            policy={{ ...policy, policy_allocations: allocRows,
              policy_types: { code: ptypes.find((t: any) => t.id === policy.policy_type_id)?.code ?? null } }}
            carrierId={policy.carrier_id ?? null} start={policy.expiration_date}
            onDone={(id) => { setDlg(null); router.push(`/policies/${id}`); }} onCancel={() => setDlg(null)} />
        </Drawer>
      )}
      {dlg === 'details' && (
        <Drawer title="Edit policy details" onClose={() => setDlg(null)}>
          <form className="n-stack" onSubmit={async (e) => {
            e.preventDefault();
            await runAndClose(() => savePolicy(policy.id, new FormData(e.currentTarget)));
          }}>
            <div className="n-form-grid">
              <div className="n-field"><label htmlFor="prec-policy-number">Policy number</label>
                <input id="prec-policy-number" name="policy_number" defaultValue={policy.policy_number} required /></div>
              <div className="n-field"><label htmlFor="prec-policy-type-id">Type</label>
                <select id="prec-policy-type-id" className="n-select" name="policy_type_id" defaultValue={policy.policy_type_id}>
                  {groupTypes(ptypes).map((g) => (
                    <optgroup key={g.category} label={CATEGORY_LABEL[g.category]}>
                      {g.types.map((t: any) =>
                        <option key={t.id} value={t.id}>{t.code} — {t.name}</option>)}
                    </optgroup>
                  ))}
                </select></div>
            </div>
            <div className="n-form-grid">
              <div className="n-field"><label htmlFor="prec-carrier-id">Carrier</label>
                <select id="prec-carrier-id" className="n-select" name="carrier_id" value={carrierId}
                  onChange={(e) => setCarrierId(e.target.value)}>
                  <option value="">— not set —</option>
                  {carriers.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select></div>
              {/* A past policy is never paid through the portal, so it has no pay type (savePolicy clears it). */}
              {!isPast && <div className="n-field"><label htmlFor="prec-pay-type">Pay type</label>
                <select id="prec-pay-type" className="n-select" name="pay_type" value={payType}
                  onChange={(e) => setPayType(e.target.value)}>
                  <option value="">— not set —</option>
                  {Object.entries(PAY_TYPE_LABEL).map(([k, v]) =>
                    <option key={k} value={k}>{v}</option>)}
                </select></div>}
            </div>
            <div className="n-form-grid">
              <div className="n-field"><label htmlFor="prec-brokerage-id">Brokerage</label>
                <select id="prec-brokerage-id" className="n-select" name="brokerage_id" value={brokerageId}
                  onChange={(e) => setBrokerageId(e.target.value)}>
                  <option value="">—</option>
                  {brokerages.map((b: any) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select></div>
              <div className="n-field"><label htmlFor="prec-broker-contact-id">Contact</label>
                <select id="prec-broker-contact-id" className="n-select" name="broker_contact_id" defaultValue={policy.broker_contact_id ?? ''}>
                  <option value="">—</option>
                  {visibleContacts.map((c: any) =>
                    <option key={c.id} value={c.id}>{c.name}</option>)}
                </select></div>
            </div>
            <div className="n-form-grid">
              <div className="n-field"><label htmlFor="prec-effective-date">Effective</label>
                <input id="prec-effective-date" type="date" name="effective_date"
                  defaultValue={policy.effective_date} required /></div>
              <div className="n-field"><label htmlFor="prec-expiration-date">Expires</label>
                <input id="prec-expiration-date" type="date" name="expiration_date"
                  defaultValue={policy.expiration_date} required /></div>
            </div>
            {/* The premium is Money and accruals: offered only to someone who can change it (review H5). */}
            {editsMoney && <div className="n-form-grid">
              <div className="n-field"><label htmlFor="prec-total-premium">Total premium</label>
                <input id="prec-total-premium" className="n-input money" name="total_premium"
                  defaultValue={policy.total_premium} required /></div>
              <div className="n-field"><label htmlFor="prec-taxes-and-fees">Of which taxes &amp; fees</label>
                <input id="prec-taxes-and-fees" className="n-input money" name="taxes_and_fees"
                  defaultValue={policy.taxes_and_fees ?? ''} placeholder="optional" />
                <div className="n-hint">Only changes the refund basis.</div></div>
            </div>}
            <div className="n-field"><label htmlFor="prec-notes">Notes</label>
              <textarea id="prec-notes" name="notes" rows={2} defaultValue={policy.notes ?? ''} /></div>
            <div className="n-row end">
              <Button onClick={() => setDlg(null)}>Cancel</Button>
              <Button variant="primary" type="submit" disabled={busy}>Save details</Button>
            </div>
          </form>
        </Drawer>
      )}

      {agreement && (
        <Drawer title={isCarrierPlan
            ? (agreement.id ? 'Edit the installment terms' : 'Add the installment terms')
            : (agreement.id ? 'Edit finance agreement' : 'Add a finance agreement')} wide
          onClose={() => setAgreement(null)}>
          <p className="n-sub">
            {isCarrierPlan
              ? <>The carrier bills the premium itself, in installments. Enter its plan as the
                  carrier&rsquo;s invoice or billing schedule states it, and the payment schedule
                  is built from it. Any interest the carrier charges accrues to 6003; the flat
                  fee on each invoice posts to 5010.</>
              : <>The finance fee accrues over the <strong>note</strong> term, not the policy
                  term. A 12-month policy on 11 installments accrues premium for 12 months and
                  the charge for 11.</>}
          </p>
          <form className="n-stack" onSubmit={async (e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            const r: any = await run(() => saveFinanceTerms(policy.id, fd));
            if (!r.ok) return;
            setAgreement(null);

            // Walk through the schedule each policy on the note gets from these terms.
            const agreementId: string = r.id ?? agreement.id;
            const members = schedulePolicies.map((x) => ({
              policyId: x.policyId, premium: noteCents(x.premium) / 100 }));
            const terms = {
              downPayment: parseFloat(String(fd.get('down_payment') ?? '')) || 0,
              installmentCount: parseInt(String(fd.get('installment_count') ?? ''), 10) || 1,
              firstInstallmentDate: String(fd.get('first_installment_date') ?? ''),
              downPaymentDate: String(fd.get('down_payment_date') ?? '') || null,
              financeFee: parseFloat(String(fd.get('finance_fee') ?? '')) || 0,
              coversPremium: noteTotalCents / 100,
            };
            const onlyThisNote = agreements.filter((a: any) => a.id !== agreementId).length === 0;
            const key = (e: { d: string; k: string; c: number }) => `${e.d}|${e.k}|${e.c}`;
            const lines = members.map((m) => {
              const plan = noteSchedule(terms, members, m.policyId, m.premium);
              // The invoice's flat fee, shared by premium across the policies on the plan.
              const instFee = noteShareOf(parseFloat(String(fd.get('installment_fee') ?? '')) || 0, members, m.policyId);
              const saved = (m.policyId === policy.id ? cash : noteCash ?? [])
                .filter((e: any) => e.policy_id === m.policyId || m.policyId === policy.id)
                .filter((e: any) => e.finance_terms_id === agreementId
                  || (m.policyId === policy.id && onlyThisNote && !e.finance_terms_id))
                .filter((e: any) => ['down_payment', 'installment', 'full_payment', 'fee',
                  ...(instFee > 0 ? ['billing_fee'] : [])].includes(e.kind));
              const want = plan.flatMap((p) => [
                { d: p.dueDate, k: p.kind, c: p.premiumCents },
                ...(p.chargeCents ? [{ d: p.dueDate, k: 'fee', c: p.chargeCents }] : []),
                ...(instFee > 0 && p.kind === 'installment'
                  ? [{ d: p.dueDate, k: 'billing_fee', c: Math.round(instFee * 100) }] : []),
              ]).map(key).sort().join(',');
              const have = saved.map((e: any) => key({ d: e.due_date, k: e.kind,
                c: Math.round(Number(e.amount) * 100) })).sort().join(',');
              const info = policyInfo(m.policyId);
              const live = m.policyId === policy.id ? !policy.is_draft
                : (financeableOptions ?? []).find((p: any) => p.id === m.policyId)?.is_draft === false;
              return {
                policyId: m.policyId, number: info.number, plan,
                savedCents: saved.reduce((t: number, e: any) =>
                  t + Math.round(Number(e.amount) * 100), 0),
                state: (live ? 'live' : !saved.length ? 'new'
                  : want === have ? 'same' : 'differs') as 'new' | 'same' | 'differs' | 'live',
              };
            });
            // Nothing to decide when every schedule already matches the terms.
            if (lines.every((l) => l.state === 'same' || l.state === 'live')) return;
            setScheduleChecks(lines.filter((l) => l.state === 'new').map((l) => l.policyId));
            setScheduleCheck({ agreementId, lines });
          }}>
            <input type="hidden" name="id" value={agreement.id ?? ''} />
            <div className={`n-field${isCarrierPlan && schedulePolicies.length <= 1 ? ' n-hidden' : ''}`}>
              <label>Policies on this note</label>
              <div className="n-boxed-flush">
                <DataTable<typeof schedulePolicies[number]> cards={false} caption="Policies on this note"
                  stickyKey="ins.policy.note.policies"
                  rows={schedulePolicies} rowKey={(row) => row.policyId}
                  empty={<Empty title="No policies on this note"
                    action={<Button size="sm" onClick={() => { setPicks([]); setPickQuery(''); setPickingPolicies(true); }}>+ Add a policy</Button>} />}
                  totalsLabel={() => (
                    <Button size="sm"
                      onClick={() => { setPicks([]); setPickQuery(''); setPickingPolicies(true); }}>
                      + Add a policy</Button>
                  )}
                  columns={[
                    { key: 'policy', label: 'Policy', className: 'n-small n-nowrap', noSort: true, render: (row) => {
                      const info = policyInfo(row.policyId);
                      const self = row.policyId === policy.id;
                      return <>
                        {/* Hidden, not a disabled checkbox: a disabled field is
                            left out of the form, which is what dropped this policy
                            from its own note. */}
                        <input type="hidden" name="covered_ids" value={row.policyId} />
                        {info.number}
                        {info.type && <span className="n-badge">
                          {info.type}</span>}
                        {self && <span className="n-sub">
                          {' '}· this one</span>}
                      </>;
                    } },
                    { key: 'carrier', label: 'Carrier', className: 'n-small', noSort: true, render: (row) => policyInfo(row.policyId).carrier || '—' },
                    { key: 'effective', label: 'Effective', className: 'n-small n-nowrap', noSort: true, render: (row) => {
                      const info = policyInfo(row.policyId);
                      return info.effective ? fmtDate(info.effective) : '—';
                    } },
                    { key: 'premium', label: 'Premium on the note', kind: 'money', className: 'n-col-md', noSort: true,
                      total: fmtMoney(noteTotalCents / 100),
                      render: (row) => {
                        const i = schedulePolicies.indexOf(row);
                        return (
                          <input className="n-input money" name={`covered_premium_${row.policyId}`}
                            value={row.premium} required aria-label={`Premium on the note, ${policyInfo(row.policyId).number}`}
                            onChange={(e) => setSchedulePolicies(schedulePolicies.map((x, j) =>
                              j === i ? { ...x, premium: e.target.value } : x))} />
                        );
                      } },
                    { key: 'remove', label: '', noSort: true, className: 'n-col-xs', render: (row) => {
                      const i = schedulePolicies.indexOf(row);
                      return row.policyId === policy.id ? null : (
                        <Button size="sm"
                          aria-label={`Take ${policyInfo(row.policyId).number} off the note`}
                          onClick={() => setSchedulePolicies(
                            schedulePolicies.filter((_, j) => j !== i))}>×</Button>
                      );
                    } },
                  ]} />
              </div>
              <div className="n-hint">
                Each premium starts at the policy&rsquo;s own premium. Match it to the note&rsquo;s
                Schedule of Policies, including that policy&rsquo;s taxes and fees. The finance
                charge and the down payment are split by these figures.
              </div>
            </div>

            <div className="n-form-grid">
              {isCarrierPlan && schedulePolicies.length === 1 ? (
                // The table of policies is hidden on a one-policy carrier plan, which
                // left its premium with no way to change it (WBP1000417, Nov 2026). It is
                // edited here instead; the hidden row's field carries the same figure.
                <div className="n-field"><label htmlFor="prec-plan-premium">Premium on the plan</label>
                  <input id="prec-plan-premium" className="n-input money" inputMode="decimal"
                    value={schedulePolicies[0].premium} required
                    onChange={(e) => setSchedulePolicies([{ ...schedulePolicies[0], premium: e.target.value }])} />
                  <div className="n-hint">
                    The policy premium, taxes and fees included.
                    {noteCents(schedulePolicies[0].premium) !== Math.round(Number(policy.total_premium ?? 0) * 100)
                      && <> The policy&rsquo;s premium is {fmtMoney(Number(policy.total_premium ?? 0))}.</>}
                  </div>
                  {/* A carrier's plan can bill several policies together, as a finance note can (owner, Nov 26 2026). */}
                  <TextButton onClick={() => { setPicks([]); setPickQuery(''); setPickingPolicies(true); }}>
                    + The plan also covers other policies</TextButton>
                </div>
              ) : (
              <div className="n-field"><label>{isCarrierPlan
                  ? 'Premium on the plan' : 'Total premium financed'}</label>
                <div className="n-tabular n-pad-y n-fig">
                  {fmtMoney(noteTotalCents / 100)}</div>
                <div className="n-hint">{isCarrierPlan
                  ? 'The policy premium, taxes and fees included.'
                  : 'Block A on the note — the sum of the policies above.'}</div>
              </div>
              )}
              <div className="n-field"><label htmlFor="prec-down-payment">Down payment</label>
                <input id="prec-down-payment" className="n-input money" name="down_payment"
                  defaultValue={agreement.down_payment ?? ''} required /></div>

              <div className="n-field"><label htmlFor="prec-down-payment-date">Down payment due</label>
                <input id="prec-down-payment-date" type="date" name="down_payment_date"
                  defaultValue={agreement.down_payment_date ?? ''} />
                <div className="n-hint">{isCarrierPlan
                  ? 'The first invoice, usually due at inception.'
                  : 'Usually taken at binding.'}</div></div>
              <div className="n-field"><label htmlFor="prec-installment-count">Installments</label>
                <input id="prec-installment-count" className="n-input money" name="installment_count" type="number" min={1}
                  defaultValue={agreement.installment_count ?? ''} required /></div>
            </div>
            <div className="n-form-grid">
              <div className="n-field"><label htmlFor="prec-first-installment-date">First installment</label>
                <input id="prec-first-installment-date" type="date" name="first_installment_date"
                  defaultValue={agreement.first_installment_date ?? ''} required /></div>
              <div className="n-field"><label htmlFor="prec-finance-fee">{isCarrierPlan
                  ? 'Installment charge, in total' : 'Finance fee'}</label>
                <input id="prec-finance-fee" className="n-input money" name="finance_fee" placeholder={isCarrierPlan ? '0.00' : ''}
                  defaultValue={agreement.finance_fee ?? ''} required={!isCarrierPlan} />
                {isCarrierPlan && <div className="n-hint">Interest for paying in installments,
                  if the carrier charges any. Spread across the installments.</div>}</div>
            </div>
            {isCarrierPlan && (
              <div className="n-form-grid">
                <div className="n-field"><label htmlFor="prec-installment-fee">Fee on each installment{schedulePolicies.length > 1 ? ' invoice' : ''}</label>
                  <input id="prec-installment-fee" className="n-input money" name="installment_fee" placeholder="0.00"
                    defaultValue={Number(agreement.installment_fee ?? 0) || ''} />
                  <div className="n-hint">The flat charge printed on each installment invoice,
                    e.g. $8. Leave blank if there is none.{schedulePolicies.length > 1
                      ? ' Shared by premium across the policies on the plan, to the cent.' : ''}</div></div>
                <div className="n-field"><label htmlFor="prec-agreement-number">Plan or account number</label>
                  <input id="prec-agreement-number" name="agreement_number"
                    defaultValue={agreement.agreement_number ?? ''} /></div>
              </div>
            )}
            <div className={`n-form-grid${isCarrierPlan ? ' n-hidden' : ''}`}>
              <div className="n-field"><label htmlFor="prec-finance-company-id">Finance company</label>
                <select id="prec-finance-company-id" className="n-select" name="finance_company_id" defaultValue={agreement.finance_company_id ?? ''}>
                  <option value="">—</option>
                  {finCos.map((f: any) => <option key={f.id} value={f.id}>{f.name}</option>)}
                </select></div>
              {!isCarrierPlan && (
                <div className="n-field"><label htmlFor="prec-agreement-number-2">Agreement number</label>
                  <input id="prec-agreement-number-2" name="agreement_number"
                    defaultValue={agreement.agreement_number ?? ''} /></div>
              )}
            </div>
            <div className="n-field">
              <label htmlFor="prec-stated-installment">{isCarrierPlan ? 'Installment stated on the invoice'
                : 'Installment stated on the agreement'}</label>
              <input id="prec-stated-installment" className="n-input money" name="stated_installment"
                defaultValue={agreement.stated_installment ?? ''} />
              <div className="n-hint">Compared against the computed figure at go-live.</div>
            </div>
            <div className="n-row end">
              {agreement.id && agreements.length > 1 && (
                <Button className="n-pull"
                  onClick={async () => {
                    const r = await run(() =>
                      removeFinanceAgreement(policy.id, agreement.id));
                    if (r.ok) setAgreement(null);
                  }}>Remove agreement</Button>
              )}
              <Button
                onClick={() => setAgreement(null)}>Cancel</Button>
              <Button variant="primary" type="submit" disabled={busy}>
                {isCarrierPlan ? 'Save the terms' : 'Save agreement'}</Button>
            </div>
          </form>
        </Drawer>
      )}

      {scheduleCheck && (
        <Drawer title="Payment schedules from these terms" wide
          onClose={() => setScheduleCheck(null)}>
          <p className="n-sub">
            {scheduleCheck.lines.length > 1
              ? 'Each policy on the note gets its share of every payment. '
              : ''}
            A policy with no schedule yet is ticked. Anything already saved is left alone
            unless you tick it.
          </p>
          <DataTable<typeof scheduleCheck.lines[number]> cards={false} caption="Payment schedules from these terms"
            stickyKey="ins.policy.schedule.check"
            rows={scheduleCheck.lines} rowKey={(l) => l.policyId}
            empty={<Empty title="No policies on these terms" />}
            columns={[
              { key: 'tick', label: '', noSort: true, className: 'n-col-xs', render: (l) => {
                const can = l.state === 'new' || l.state === 'differs';
                const on = scheduleChecks.includes(l.policyId);
                return (
                  <input type="checkbox" disabled={!can}
                    checked={on} aria-label={`Save the schedule on ${l.number}`}
                    onChange={() => setScheduleChecks(on
                      ? scheduleChecks.filter((x) => x !== l.policyId)
                      : [...scheduleChecks, l.policyId])} />
                );
              } },
              // The state and what ticking would do to it, in the policy's own
              // cell: a chip alone left "differs" to be guessed at.
              { key: 'number', label: 'Policy', className: 'n-small', render: (l) => <>
                <div className="n-nowrap">
                  {l.number}{l.policyId === policy.id && (
                    <span className="n-sub">&nbsp;· this one</span>
                  )}
                </div>
                <div>
                  {l.state === 'new' && <span className="n-badge info">no schedule yet</span>}
                  {l.state === 'same' && <span className="n-badge ok">already matches</span>}
                  {l.state === 'live' && <span className="n-badge">live</span>}
                  {l.state === 'differs' && <span className="n-badge warn">differs</span>}
                </div>
                <div className="n-footnote n-measure-sm">
                  {l.state === 'new'
                    && 'Nothing is saved here yet — the payments on the right will be.'}
                  {l.state === 'same'
                    && 'The payments saved here are already these. Nothing to do.'}
                  {l.state === 'live'
                    && 'Live policies keep the payments they went live with. '
                      + 'Change this one from its own page.'}
                  {l.state === 'differs' && (
                    <>Payments totalling {fmtMoney(l.savedCents / 100)} are saved here and
                      they are not these. Ticking deletes them and saves the payments
                      on the right instead. Billing fees you entered by hand are kept,
                      and nothing is posted to the ledger either way.</>
                  )}
                </div>
              </> },
              { key: 'down', label: 'Down payment', kind: 'money',
                sortValue: (l) => l.plan.find((p) => p.kind === 'down_payment')?.premiumCents ?? 0,
                // No down payment is a down payment of $0.
                render: (l) => fmtMoney((l.plan.find((p) => p.kind === 'down_payment')?.premiumCents ?? 0) / 100) },
              { key: 'installment', label: 'Installment', kind: 'money',
                sortValue: (l) => { const f = l.plan.find((p) => p.kind === 'installment'); return f ? f.premiumCents + f.chargeCents : 0; },
                render: (l) => {
                  const first = l.plan.find((p) => p.kind === 'installment');
                  return <>
                    {fmtMoney(first ? (first.premiumCents + first.chargeCents) / 100 : 0)}
                    {first && first.chargeCents > 0 && (
                      <div className="n-sub">
                        incl. {fmtMoney(first.chargeCents / 100)} charge</div>
                    )}
                  </>;
                } },
              { key: 'total', label: 'Total', kind: 'money',
                sortValue: (l) => l.plan.reduce((t, p) => t + p.premiumCents + p.chargeCents, 0),
                render: (l) => fmtMoney(l.plan.reduce((t, p) => t + p.premiumCents + p.chargeCents, 0) / 100) },
            ]} />
          <div className="n-row end">
            <Button onClick={() => setScheduleCheck(null)}>
              Not now</Button>
            <Button variant="primary" disabled={busy || !scheduleChecks.length}
              onClick={async () => {
                const r = await run(() =>
                  saveNoteSchedules(scheduleCheck.agreementId, scheduleChecks));
                if (r.ok) setScheduleCheck(null);
              }}>
              {scheduleChecks.length > 1
                ? `Save ${scheduleChecks.length} schedules` : 'Save schedule'}
            </Button>
          </div>
        </Drawer>
      )}

      {agreement && pickingPolicies && (() => {
        const onNote = new Set(schedulePolicies.map((r) => r.policyId));
        const myProps = new Set(allocRows.map((a: any) => a.property_id).filter(Boolean));
        const q = pickQuery.trim().toLowerCase();
        const options = (financeableOptions ?? [])
          .filter((p: any) => !onNote.has(p.id))
          // A carrier's plan bills only policies the carrier bills in installments.
          .filter((p: any) => !isCarrierPlan || p.pay_type === 'carrier_installment')
          .map((p: any) => ({
            p,
            info: policyInfo(p.id),
            samePlace: (p.policy_allocations ?? [])
              .some((a: any) => !a.ended_date && myProps.has(a.property_id)),
            otherNote: (p.finance_agreement_policies ?? []).some((m: any) =>
              m.policy_finance_terms?.active && m.finance_terms_id !== agreement.id),
          }))
          .filter(({ info }: any) => !q || [info.number, info.type, info.carrier,
            ...info.properties].join(' ').toLowerCase().includes(q))
          // Policies on the same properties are the likely ones; they come first.
          .sort((a: any, b: any) => Number(b.samePlace) - Number(a.samePlace)
            || String(b.info.effective).localeCompare(String(a.info.effective)));
        return (
          <Drawer title={isCarrierPlan ? "Add policies to this plan" : "Add policies to this note"} wide
            onClose={() => setPickingPolicies(false)}>
            <input placeholder="Search by policy number, carrier or property"
              value={pickQuery} onChange={(e) => setPickQuery(e.target.value)}
              autoFocus />
            <div className="n-boxed-flush n-scroll tall">
              <DataTable<any> cards={false} caption="Policies that can be added" stickyKey="ins.policy.note.pick"
                rows={options} rowKey={(o) => o.p.id}
                onRowClick={(o) => setPicks(picks.includes(o.p.id) ? picks.filter((x) => x !== o.p.id) : [...picks, o.p.id])}
                selected={(o) => picks.includes(o.p.id)}
                empty={<Empty title={q ? 'No financed or carrier-plan policy matches that'
                  : 'Every financed or carrier-plan policy is already on this note'} />}
                columns={[
                  { key: 'tick', label: '', noSort: true, className: 'n-col-xs', render: ({ p, info }) => {
                    const on = picks.includes(p.id);
                    return (
                      <input type="checkbox" checked={on}
                        onChange={() => setPicks(on ? picks.filter((x) => x !== p.id) : [...picks, p.id])}
                        aria-label={`Add ${info.number}`} />
                    );
                  } },
                  { key: 'number', label: 'Policy', className: 'n-small n-nowrap', sortValue: (o) => o.info.number, render: ({ p, info, samePlace, otherNote }) => <>
                    {info.number}
                    {info.type && <span className="n-badge">
                      {info.type}</span>}
                    <div className="n-row">
                      {p.is_draft && <span className="n-badge">draft</span>}
                      {samePlace && <span className="n-badge ok">same property</span>}
                      {otherNote && <span className="n-badge warn"
                        title="Already on another active finance agreement">
                        on another note</span>}
                    </div>
                  </> },
                  { key: 'carrier', label: 'Carrier', className: 'n-small', sortValue: (o) => o.info.carrier || null, render: ({ info }) => info.carrier || '—' },
                  { key: 'properties', label: 'Properties', className: 'n-small', sortValue: (o) => o.info.properties[0] ?? null, render: ({ info }) => info.properties.join(', ') || '—' },
                  { key: 'term', label: 'Term', className: 'n-small n-nowrap', sortValue: (o) => o.info.effective || null, render: ({ info }) => <>
                    {info.effective ? fmtDate(info.effective) : '—'}
                    {info.expiration ? <> – {fmtDate(info.expiration)}</> : null}
                  </> },
                  { key: 'plan', label: 'Plan', className: 'n-small', sortValue: (o) => PAY_TYPE_LABEL[o.p.pay_type] ?? o.p.pay_type, render: ({ p }) => PAY_TYPE_LABEL[p.pay_type] ?? p.pay_type },
                  // A premium not yet known stays a dash: it is missing, not zero.
                  { key: 'premium', label: 'Premium', kind: 'money', sortValue: (o) => o.info.premium, render: ({ info }) => (info.premium != null ? fmtMoney(info.premium) : '—') },
                ]} />
            </div>
            <div className="n-row end">
              <Button
                onClick={() => setPickingPolicies(false)}>Cancel</Button>
              <Button variant="primary" disabled={!picks.length}
                onClick={() => {
                  setSchedulePolicies([...schedulePolicies, ...picks.map((pid) => {
                    const prem = policyInfo(pid).premium;
                    return { policyId: pid, premium: prem != null ? String(prem) : '' };
                  })]);
                  setPickingPolicies(false);
                }}>
                {picks.length > 1 ? `Add ${picks.length} policies` : 'Add policy'}
              </Button>
            </div>
          </Drawer>
        );
      })()}

      {dlg === 'cancel' && (
        <Drawer title={`Cancel ${policy.policy_number}`} context={`${policy.policy_types?.name ?? 'Policy'}\u00a0· ${policy.carriers?.name ?? 'no carrier'}`}
          steps={['The details', 'Review what posts, then confirm']} at={cancelReview.ready ? 1 : 0}
          onClose={() => setDlg(null)} note="You can undo this from Activity."
          footer={<>
            <Button onClick={() => setDlg(null)}>Keep the policy</Button>
            {cancelReview.ready
              ? <Button variant="danger" type="submit" form="cancel-policy" disabled={busy}>
                  {busy ? 'Writing off…' : <>Cancel and write off <span className="n-amount">{fmtMoney(Math.abs((cancelReview.preview as any).writtenOff))}</span></>}
                </Button>
              : <Button variant="primary" type="submit" form="cancel-policy" disabled={cancelReview.checking}>
                  {cancelReview.checking ? 'Working it out…' : 'Review the write-off'}
                </Button>}
          </>}>
          <p className="n-sub">
            The refund drives the write-off: months wholly after the cancellation come off at
            their scheduled amount, and the cancellation month absorbs the rest so the total
            ties to the money. Closed months are never touched.
          </p>
          <form id="cancel-policy" className="n-stack" onChange={cancelReview.reset} onSubmit={async (e) => {
            e.preventDefault();
            if (!cancelReview.ready) { await cancelReview.review(e.currentTarget); return; }
            const fd = new FormData(e.currentTarget);
            const r = await run(() => cancelPolicy(policy.id, fd));
            if (!r.ok) return;
            // The payments still scheduled after it ended, decided now or flagged until someone does.
            if (payHow !== 'unknown' && policy.pay_type !== 'escrow') {
              const p = new FormData();
              for (const k of ['amount', 'date', 'new_installment']) { const v = fd.get(k); if (v != null) p.set(k, String(v)); }
              p.set('how', payHow);
              await run(() => recordReturnPremium(policy.id, p));
            }
            setPayHow('unknown');
            // Its properties went onto another policy: the two are linked, so each leads to the other.
            const to = String(fd.get('moved_to_policy_id') ?? '');
            if (to) await run(() => linkPropertyMove(policy.id, to,
              // Not one that came off before: it had already gone elsewhere.
              allocRows.filter((a: any) => !a.ended_date).map((a: any) => a.properties?.name).filter(Boolean).join(', ') || 'Its properties',
              String(fd.get('cancellation_date') ?? '')));
            setDlg(null);
          }}>
            <div className="n-form-grid">
              <div className="n-field"><label htmlFor="prec-cancellation-date">Cancellation date</label>
                <input id="prec-cancellation-date" type="date" name="cancellation_date" required /></div>
              <div className="n-field"><label htmlFor="prec-cancellation-basis">Basis</label>
                <select id="prec-cancellation-basis" className="n-select" name="cancellation_basis" value={basis}
                  onChange={(e) => setBasis(e.target.value)}>
                  <option value="pro_rata">Pro rata</option>
                  <option value="short_rate">Short rate</option>
                  <option value="flat">Flat, back to inception</option>
                </select></div>
            </div>
            {basis === 'short_rate' && (
              <div className="n-field">
                <label htmlFor="prec-carrier-earned-premium">Carrier’s earned premium</label>
                <input id="prec-carrier-earned-premium" className="n-input money" name="carrier_earned_premium" required />
                <div className="n-hint">
                  The difference is the penalty, booked in the cancellation month with a memo.
                </div>
              </div>
            )}
            {basis === 'pro_rata' && policy.taxes_and_fees && (
              <div className="n-alert warn" >
                {fmtMoney(policy.taxes_and_fees)} of taxes and fees is recorded here. Those are
                normally fully earned, so the refund is computed on premium net of them.
              </div>
            )}
            <div className="n-form-grid">
              <div className="n-field"><label htmlFor="prec-actual-refund-amount">Refund received (if known)</label>
                <input id="prec-actual-refund-amount" className="n-input money" name="actual_refund_amount" /></div>
              <div className="n-field"><label htmlFor="prec-refund-received-date">Date received</label>
                <input id="prec-refund-received-date" type="date" name="refund_received_date" /></div>
            </div>
            {(() => {
              // Policies that now carry one of this policy's properties: where its cover went, if anywhere.
              const mine = new Set(allocRows.map((a: any) => a.property_id).filter(Boolean));
              const to = (livePolicies as any[]).filter((x) => x.propertyIds.some((p: string) => mine.has(p)));
              return (
                <div className="n-field">
                  <label htmlFor="prec-moved-to">Where did its properties go?</label>
                  <select id="prec-moved-to" className="n-select" name="moved_to_policy_id" defaultValue="">
                    <option value="">Nowhere: the cover ends</option>
                    {to.map((x) => <option key={x.id} value={x.id}>Onto {x.policy_number}&nbsp;· {x.type ?? x.code}{x.carrier ? `\u00a0· ${x.carrier}` : ''}</option>)}
                  </select>
                  <div className="n-hint">{to.length
                    ? 'Links the two policies, so each history shows where the cover went.'
                    : 'No other policy carries these properties yet. To move them, add them to that policy first (Add a property mid-term, on its page), then cancel this one.'}</div>
                </div>
              );
            })()}
            {['financed', 'carrier_installment', 'paid_in_full'].includes(policy.pay_type) && (
              <fieldset className="n-fieldset n-stack tight">
                <legend className="n-strong">The payments still scheduled</legend>
                <PaymentsChoice allowUnknown how={payHow} setHow={setPayHow} ended firstOff={null}
                  later={cash.filter((c: any) => ['installment', 'full_payment'].includes(c.kind))} />
              </fieldset>
            )}
            <WriteOffTable preview={cancelReview.preview} refundLabel="Carrier should return" />
          </form>
        </Drawer>
      )}


      {dlg === 'link' && (
        <Drawer title={isPast ? 'Which earlier past policy came before it?' : 'What does this policy replace?'} onClose={() => setDlg(null)}>
          <p className="n-sub">
            {isPast
              ? <>Tick the past policy that came before this one, on the same property. Only past policies
                  can come before a past policy.</>
              : <>Tick every policy this one took over. Several at once is the normal case when
                  separate policies are consolidated — a Flood and an Excess Flood rewritten as a
                  single Flood policy, for instance. The premium history then reads as one line
                  rather than two that vanish. A past policy, for the record, has to end by the
                  time this one starts.</>}
          </p>
          <div className="n-picklist n-scroll">
            {linkable.length === 0 && (
              <Empty title={isPast ? 'No other past policy covers these properties' : 'No other policies cover these properties'} />
            )}
            {linkable.map((sb: any) => {
              const on = linkPicks.includes(sb.id);
              // A past policy that ends after this one starts can't come before it (lib/past-policy).
              const why = pastLinkProblem(sb, policy);
              return (
                <label key={sb.id} className="n-check">
                  <input type="checkbox" checked={on} disabled={!!why && !on}
                    onChange={() => setLinkPicks(on
                      ? linkPicks.filter((x) => x !== sb.id) : [...linkPicks, sb.id])} />
                  <span>
                    <strong>{sb.policy_number}</strong>{sb.record_only && <>{' '}<Badge tone="neutral">past policy</Badge></>}
                    <span className="n-sub n-block">
                      {sb.carrier ?? 'no carrier'}&nbsp;· {fmtDate(sb.effective_date)} to {fmtDate(sb.expiration_date)}
                    </span>
                    {why && <span className="n-sub n-block">{why}</span>}
                  </span>
                </label>
              );
            })}
          </div>
          <div className="n-field">
            <label htmlFor="linkkind">Relationship</label>
            <select className="n-select" id="linkkind" defaultValue={isPast || linkable.some((x: any) => x.record_only) ? 'renewal' : 'consolidation'}>
              <option value="renewal">Renewal — same coverage, next term</option>
              <option value="rewrite">Rewrite — new carrier, mid-term, no lapse</option>
              <option value="consolidation">Consolidation — several policies became this one</option>
              <option value="split">Split — this is one part of a policy that was divided</option>
            </select>
          </div>
          <div className="n-row end">
            <Button onClick={() => setDlg(null)}>Cancel</Button>
            <Button variant="primary" disabled={busy || !linkPicks.length}
              onClick={() => {
                const kind = (document.getElementById('linkkind') as HTMLSelectElement).value;
                runAndClose(() => linkPolicies(linkPicks, policy.id, kind));
              }}>
              Link {linkPicks.length || ''} polic{linkPicks.length === 1 ? 'y' : 'ies'}
            </Button>
          </div>
        </Drawer>
      )}

      {dlg === 'linknext' && (
        <Drawer title="Which policy came after it?" context={policy.policy_number} onClose={() => setDlg(null)}>
          <p className="n-sub">
            Pick the policy that took over this cover when it ended, on the same property. It has to start
            on or after {fmtDate(policy.expiration_date)}, the day this one ended. This policy then shows as its
            earlier term, and it as this one&rsquo;s next.
          </p>
          <div className="n-picklist n-scroll" role="radiogroup" aria-label="The policy that came after it">
            {siblings.length === 0 && (
              <Empty title="No other policy covers these properties">
                Add the property to this policy first
                (Actions › Add a property), the one the later policy covers.
              </Empty>
            )}
            {(siblings as any[]).map((sb: any) => {
              const why = pastLinkProblem(policy, sb);
              return (
                <label key={sb.id} className="n-check">
                  <input type="radio" name="next-policy" checked={nextPick === sb.id} disabled={!!why}
                    onChange={() => setNextPick(sb.id)} />
                  <span>
                    <strong>{sb.policy_number}</strong>{sb.record_only && <>{' '}<Badge tone="neutral">past policy</Badge></>}
                    <span className="n-sub n-block">
                      {sb.carrier ?? 'no carrier'}&nbsp;· {fmtDate(sb.effective_date)} to {fmtDate(sb.expiration_date)}
                    </span>
                    {why && <span className="n-sub n-block">{why}</span>}
                  </span>
                </label>
              );
            })}
          </div>
          <div className="n-field">
            <label htmlFor="nextkind">Relationship</label>
            <select className="n-select" id="nextkind" defaultValue="renewal">
              <option value="renewal">Renewal — same coverage, next term</option>
              <option value="rewrite">Rewrite — new carrier, no lapse</option>
              <option value="consolidation">Consolidation — it and others became that policy</option>
              <option value="split">Split — it was divided, and that policy is one part</option>
            </select>
          </div>
          <div className="n-row end">
            <Button onClick={() => setDlg(null)}>Cancel</Button>
            <Button variant="primary" disabled={busy || !nextPick}
              onClick={() => {
                const kind = (document.getElementById('nextkind') as HTMLSelectElement).value;
                runAndClose(() => linkPolicies([policy.id], nextPick, kind));
              }}>
              Link it
            </Button>
          </div>
        </Drawer>
      )}

      {confirmSpec && (
        <SysConfirm title={confirmSpec.title} confirmLabel={confirmSpec.confirmLabel} danger={confirmSpec.danger}
          typeToConfirm={confirmSpec.typeToConfirm} busy={busy} onConfirm={() => confirmSpec.onConfirm()}
          onClose={() => setConfirmSpec(null)}>{confirmSpec.body}</SysConfirm>
      )}

      {dlg === 'draftadd' && (
        <Drawer title="Add a property" onClose={() => setDlg(null)}>
          <p className="n-sub">
            This draft has posted nothing, so adding a property just adds a line to the
            breakdown. Enter its share of the premium afterwards.
          </p>
          <form className="n-stack" onSubmit={async (e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            await runAndClose(() =>
              addPropertyToDraft(policy.id, String(fd.get('property_id'))));
          }}>
            <div className="n-field">
              <label htmlFor="prec-property-id">Property</label>
              <select id="prec-property-id" className="n-select" name="property_id" required defaultValue="">
                <option value="">—</option>
                {allProperties
                  .filter((p: any) => !allocRows.some((a: any) => a.property_id === p.id))
                  .map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </div>
            <div className="n-row end">
              <Button onClick={() => setDlg(null)}>Cancel</Button>
              <Button variant="primary" type="submit" disabled={busy}>Add property</Button>
            </div>
          </form>
        </Drawer>
      )}

      {dlg === 'draftremove' && (
        <Drawer title="Remove a property" onClose={() => setDlg(null)}>
          <p className="n-sub">
            Takes the line off the breakdown. Nothing has been posted, so nothing is
            written off.
          </p>
          <form className="n-stack" onSubmit={async (e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            await runAndClose(() =>
              removePropertyFromDraft(policy.id, String(fd.get('allocation_id'))));
          }}>
            <div className="n-field">
              <label htmlFor="prec-allocation-id">Property</label>
              <select id="prec-allocation-id" className="n-select" name="allocation_id" required defaultValue="">
                <option value="">—</option>
                {allocRows.map((a: any) => (
                  <option key={a.id} value={a.id}>
                    {a.properties?.name ?? a.entities?.name}
                    {a.premium != null ? `\u00a0· ${fmtMoney(a.premium)}` : ''}
                  </option>
                ))}
              </select>
            </div>
            <div className="n-row end">
              <Button onClick={() => setDlg(null)}>Cancel</Button>
              <Button variant="primary" type="submit" disabled={busy}>Remove property</Button>
            </div>
          </form>
        </Drawer>
      )}

      {dlg === 'reassign' && (
        <Drawer title="Correct a property" onClose={() => setDlg(null)}>
          <p className="n-sub">
            Use this when the policy was recorded against the wrong property. Coverage did
            not change, so the accrual entries move with it — every month already posted is
            re-attributed, and the old property stops carrying expense it never had.
          </p>
          <p className="n-sub">
            If coverage genuinely started or stopped on a date, use the mid-term actions
            instead.
          </p>
          <form className="n-stack" onSubmit={async (e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            await runAndClose(() => reassignAllocation(policy.id,
              String(fd.get('allocation_id')), String(fd.get('property_id'))));
          }}>
            <div className="n-field">
              <label htmlFor="prec-allocation-id-2">Currently recorded against</label>
              <select id="prec-allocation-id-2" className="n-select" name="allocation_id" required>
                {allocRows.map((a: any) => (
                  <option key={a.id} value={a.id}>
                    {a.properties?.name ?? a.entities?.name ?? 'entity level'}
                    {a.premium != null ? `\u00a0· ${fmtMoney(a.premium)}` : ''}
                  </option>
                ))}
              </select>
            </div>
            <div className="n-field">
              <label htmlFor="prec-property-id-2">Should be</label>
              <select id="prec-property-id-2" className="n-select" name="property_id" required defaultValue="">
                <option value="">—</option>
                {allProperties.map((p: any) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
              <div className="n-hint">
                The owning entity follows the property, so both are corrected at once.
              </div>
            </div>
            <div className="n-row end">
              <Button onClick={() => setDlg(null)}>Cancel</Button>
              <Button variant="primary" type="submit" disabled={busy}>Move it</Button>
            </div>
          </form>
        </Drawer>
      )}

      {dlg === 'endorse' && (
        <Drawer title="Record an endorsement" onClose={() => setDlg(null)}>
          <p className="n-sub">
            A premium change on properties already covered — the carrier inspects and finds
            more units than we declared, values are corrected, an exposure is added. The
            additional premium accrues over the months that <strong>remain</strong>, not over
            the whole year, and nothing already posted is touched.
          </p>
          <p className="n-sub">
            Enter a negative figure for a return premium.
          </p>
          <form className="n-stack" onSubmit={async (e) => {
            e.preventDefault();
            await runAndClose(() => endorsePremium(policy.id, new FormData(e.currentTarget)));
          }}>
            <div className="n-form-grid">
              <div className="n-field">
                <label htmlFor="prec-effective-date-2">Effective from</label>
                <input id="prec-effective-date-2" type="date" name="effective_date" required
                  min={policy.effective_date} max={policy.expiration_date} />
                <div className="n-hint">When the endorsement takes effect.</div>
              </div>
              <div className="n-field">
                <label htmlFor="prec-split">How to apply it</label>
                <select id="prec-split" className="n-select" name="split" value={endorseSplit}
                  onChange={(e) => setEndorseSplit(e.target.value as any)}>
                  <option value="pro_rata">One figure, split across the properties</option>
                  <option value="each">A figure per property</option>
                </select>
              </div>
            </div>

            {endorseSplit === 'pro_rata' ? (
              <div className="n-field">
                <label htmlFor="prec-amount">Additional premium</label>
                <input id="prec-amount" className="n-input money" name="amount" required placeholder="0.00" />
                <div className="n-hint">
                  Split in proportion to what each property already carries.
                </div>
              </div>
            ) : (
              <div className="n-field">
                <label htmlFor="prec-additional-premium-per-p">Additional premium per property</label>
                <div className="n-stack tight">
                  {allocRows.filter((a: any) => !a.ended_date).map((a: any) => (
                    <div key={a.id} className="n-label-field">
                      <span className="n-small">
                        {a.properties?.name ?? a.entities?.name}
                        <span className="n-sub">
                          {'\u00a0'}· now {fmtMoney(a.premium ?? 0)}
                        </span>
                      </span>
                      <input id="prec-additional-premium-per-p" className="n-input money" name={`amount_${a.id}`} placeholder="—" />
                    </div>
                  ))}
                </div>
              </div>
            )}

            {endorseSplit === 'pro_rata' && allocRows.length > 1 && (
              <div className="n-field">
                <label>Which properties</label>
                <div className="n-picklist n-scroll">
                  {allocRows.filter((a: any) => !a.ended_date).map((a: any) => (
                    <label key={a.id} className="n-check">
                      <input type="checkbox" name="allocation_ids" value={a.id}
                        defaultChecked />
                      <span>{a.properties?.name ?? a.entities?.name}</span>
                      <span className="n-tabular n-sub n-push">{fmtMoney(a.premium ?? 0)}</span>
                    </label>
                  ))}
                </div>
                <div className="n-hint">Untick any the endorsement does not touch.</div>
              </div>
            )}

            <div className="n-field">
              <label htmlFor="prec-reason">Reason</label>
              <input id="prec-reason" name="reason"
                placeholder="e.g. carrier inspection found 14 more units at 50 Willard" />
              <div className="n-hint">
                Written onto every journal entry the endorsement creates.
              </div>
            </div>

            <div className="n-row end">
              <Button onClick={() => setDlg(null)}>Cancel</Button>
              <Button variant="primary" type="submit" disabled={busy}>Record the endorsement</Button>
            </div>
          </form>
        </Drawer>
      )}

      {dlg === 'onto' && (
        <Drawer title="Add an expired policy’s properties" context={policy.policy_number} onClose={() => setDlg(null)}>
          <OntoPolicyForm olds={ontoOlds} seesMoney={seesMoney} finCos={finCos}
            targets={[{ id: policy.id, policy_number: policy.policy_number, type: policy.policy_types?.name ?? null,
              carrier: policy.carriers?.name ?? null, effective_date: policy.effective_date,
              expiration_date: policy.expiration_date, pay_type: policy.pay_type }]}
            onDone={() => setDlg(null)} onCancel={() => setDlg(null)} />
        </Drawer>
      )}

      {dlg === 'addprop' && (
        <Drawer title="Add a property mid-term" onClose={() => setDlg(null)}>
          <p className="n-sub">
            Coverage starts on the date you give, so the additional premium accrues over the
            months from then to expiration — not over twelve. Months already posted are not
            touched.
          </p>
          <form className="n-stack" onSubmit={async (e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            const r = await run(() => addPropertyMidTerm(policy.id, fd));
            if (!r.ok) return;
            // Moved from another policy: the two are linked, so each leads to the other.
            const from = String(fd.get('moved_from_policy_id') ?? '');
            if (from) await run(() => linkPropertyMove(from, policy.id,
              allProperties.find((p: any) => p.id === movedProp)?.name ?? 'A property', String(fd.get('effective_date') ?? '')));
            setDlg(null); setMovedProp(''); setMovedFrom(''); setMovedOn('');
          }}>
            <div className="n-field">
              <label htmlFor="prec-property-id-3">Property</label>
              <select id="prec-property-id-3" className="n-select" name="property_id" required
                value={movedProp} onChange={(e) => { setMovedProp(e.target.value); setMovedFrom(''); }}>
                <option value="">—</option>
                {allProperties
                  .filter((p: any) => !allocRows.some((a: any) => a.property_id === p.id))
                  .map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </div>
            {(() => {
              const from = (livePolicies as any[]).filter((x) => movedProp && x.propertyIds.includes(movedProp));
              const picked = from.find((x) => x.id === movedFrom);
              /* A policy that ended by the date the property comes on was not cut short: it expired and this
                 policy took the property on in its place (2-8 Baldwin's Ace policy, expired Nov 1 2026, onto
                 Lexington 019000417-01; owner Dec 2 2026). Removing or cancelling it would write off premium
                 and expect a refund that never comes, so the next step is its renewal, not its page. */
              const ended = picked && picked.expiration_date && (movedOn || todayNY()) >= picked.expiration_date;
              return from.length > 0 ? (
                <div className="n-field">
                  <label htmlFor="prec-moved-from">Moving from another policy?</label>
                  <select id="prec-moved-from" className="n-select" name="moved_from_policy_id" value={movedFrom}
                    onChange={(e) => setMovedFrom(e.target.value)}>
                    <option value="">No — new to Nova’s cover</option>
                    {from.map((x) => <option key={x.id} value={x.id}>{x.policy_number}&nbsp;· {x.type ?? x.code}{x.carrier ? `\u00a0· ${x.carrier}` : ''}{x.expiration_date ? `\u00a0· to ${fmtDate(x.expiration_date)}` : ''}</option>)}
                  </select>
                  {ended && ontoOlds.some((o) => o.id === picked.id) && (
                    <Alert tone="info" title={`${picked.policy_number} ended and its renewal is still open`}
                      action={{ label: 'Do it in one step', onClick: () => { setDlg('onto'); setMovedProp(''); setMovedFrom(''); setMovedOn(''); } }}>
                      Add its properties here and close its renewal together, with “Add an expired policy’s properties and close
                      its renewal”.
                    </Alert>
                  )}
                  <div className="n-hint">{ended
                    ? `Links the two policies, so each leads to the other and both histories show the move. ${picked.policy_number} `
                      + 'ended on its own, so leave it as it is: don’t remove the property or cancel it. Then close its renewal '
                      + 'with “Not renewing: another policy carries this cover” and pick this policy.'
                    : 'Links the two policies, so each leads to the other and both histories show the move. '
                      + 'Then take the property off that policy, on its page: Remove a property mid-term, or, when it was that '
                      + 'policy’s only property, Cancel this policy (and pick this policy as where it went). If that policy '
                      + 'simply expired instead, leave it and close its renewal with “Not renewing: another policy carries this cover”.'}</div>
                </div>
              ) : null;
            })()}
            <div className="n-form-grid">
              <div className="n-field">
                <label htmlFor="prec-effective-date-3">Effective from</label>
                <input id="prec-effective-date-3" type="date" name="effective_date" required
                  min={policy.effective_date} max={policy.expiration_date}
                  value={movedOn} onChange={(e) => setMovedOn(e.target.value)} />
              </div>
              <div className="n-field">
                <label htmlFor="prec-premium">Additional premium</label>
                <input id="prec-premium" className="n-input money" name="premium" required placeholder="0.00" />
                <div className="n-hint">From the endorsement.</div>
              </div>
            </div>
            {payType === 'financed' && (
              <div className="n-field">
                <label id="prec-finance-choice">How is the additional premium financed?</label>
                <Seg label="How is the additional premium financed?" value={financeChoice as any} onChange={(k: any) => setFinanceChoice(k)}
                  items={[{ key: 'existing', label: 'The existing agreement was revised' }, { key: 'new', label: 'A second agreement was written' }]} />
                <input type="hidden" name="finance_choice" value={financeChoice} />
                <div className="n-hint" >
                  {financeChoice === 'existing'
                    ? 'The lender restated the original note. Add the property here, then '
                      + 'update the existing agreement with its new figures.'
                    : financeChoice === 'new'
                    ? 'The lender wrote a second note and left the first running — the usual '
                      + 'case with AFCO. Its charge accrues over its own term, against this '
                      + 'property.'
                    : 'Pick one — the answer changes how the additional premium is paid for, '
                      + 'and neither is a safe default.'}
                </div>
              </div>
            )}

            {payType === 'financed' && financeChoice === 'new' && (
              <>
                <div className="n-form-grid">
                  <div className="n-field">
                    <label htmlFor="prec-fin-down-payment">Down payment</label>
                    <input id="prec-fin-down-payment" className="n-input money" name="fin_down_payment" placeholder="0.00" />
                  </div>
                  <div className="n-field">
                    <label htmlFor="prec-fin-installment-count">Installments</label>
                    <input id="prec-fin-installment-count" className="n-input money" type="number" min={1}
                      name="fin_installment_count" required />
                  </div>
                </div>
                <div className="n-form-grid">
                  <div className="n-field">
                    <label htmlFor="prec-fin-first-installment-date">First installment</label>
                    <input id="prec-fin-first-installment-date" type="date" name="fin_first_installment_date" required />
                  </div>
                  <div className="n-field">
                    <label htmlFor="prec-fin-finance-fee">Finance fee</label>
                    <input id="prec-fin-finance-fee" className="n-input money" name="fin_finance_fee" placeholder="0.00" />
                  </div>
                </div>
                <div className="n-form-grid">
                  <div className="n-field">
                    <label htmlFor="prec-fin-company-id">Lender</label>
                    <select id="prec-fin-company-id" className="n-select" name="fin_company_id" defaultValue="">
                      <option value="">—</option>
                      {finCos.map((f: any) => (
                        <option key={f.id} value={f.id}>{f.name}</option>
                      ))}
                    </select>
                  </div>
                  <div className="n-field">
                    <label htmlFor="prec-fin-agreement-number">Agreement number</label>
                    <input id="prec-fin-agreement-number" name="fin_agreement_number" />
                  </div>
                </div>
                <div className="n-field">
                  <label htmlFor="prec-fin-stated-installment">Installment stated on the agreement</label>
                  <input id="prec-fin-stated-installment" className="n-input money" name="fin_stated_installment" />
                </div>
              </>
            )}

            <div className="n-row end">
              <Button onClick={() => setDlg(null)}>Cancel</Button>
              <Button variant="primary" type="submit"
                disabled={busy || (payType === 'financed' && !financeChoice)}>
                Add property
              </Button>
            </div>
          </form>
        </Drawer>
      )}

      {dlg === 'removeprop' && (
        <Drawer title="Remove a property mid-term" onClose={() => setDlg(null)}>
          <p className="n-sub">
            Months from the removal date forward are written off. Everything earned while the
            property was covered stays exactly where it is.
          </p>
          <form className="n-stack" onSubmit={async (e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            const r = await run(() => removePropertyMidTerm(policy.id, fd));
            if (!r.ok) return;
            if (payHow !== 'unknown' && policy.pay_type !== 'escrow') {
              fd.set('how', payHow);
              await run(() => recordReturnPremium(policy.id, fd));
            }
            setDlg(null); setPayHow('unknown');
          }}>
            <div className="n-field">
              <label htmlFor="prec-allocation-id-3">Property</label>
              <select id="prec-allocation-id-3" className="n-select" name="allocation_id" required>
                <option value="">—</option>
                {allocRows.filter((a: any) => !a.ended_date).map((a: any) => (
                  <option key={a.id} value={a.id}>
                    {a.properties?.name ?? a.entities?.name}&nbsp;· {fmtMoney(a.premium ?? 0)}
                  </option>
                ))}
              </select>
            </div>
            <div className="n-form-grid">
              <div className="n-field">
                <label htmlFor="prec-ended-date">Came off on</label>
                <input id="prec-ended-date" type="date" name="ended_date" required
                  min={policy.effective_date} max={policy.expiration_date} />
              </div>
              <div className="n-field">
                <label htmlFor="prec-return-premium">Return premium</label>
                <input id="prec-return-premium" className="n-input money" name="return_premium" placeholder="unearned" />
                <div className="n-hint">Leave blank to write off the unearned balance.</div>
              </div>
            </div>
            <div className="n-field">
              <label htmlFor="prec-removed-reason">Why it came off</label>
              <input id="prec-removed-reason" name="reason" placeholder="Optional: sold, moved to another policy" />
              <div className="n-hint">Shown on the policy’s record, under Removed mid-term.</div>
            </div>
            {policy.pay_type !== 'escrow' && (
              <fieldset className="n-fieldset n-stack tight">
                <legend className="n-strong">How the payments change</legend>
                <PaymentsChoice allowUnknown how={payHow} setHow={setPayHow} ended={false} firstOff={null}
                  later={cash.filter((c: any) => ['installment', 'full_payment'].includes(c.kind))} />
              </fieldset>
            )}
            <div className="n-row end">
              <Button onClick={() => setDlg(null)}>Cancel</Button>
              <Button variant="primary" type="submit" disabled={busy}>Remove property</Button>
            </div>
          </form>
        </Drawer>
      )}

      {dlg === 'rewrite' && (
        <Drawer title={`Rewrite ${policy.policy_number}`} context={`${policy.policy_types?.name ?? 'Policy'}\u00a0· ${policy.carriers?.name ?? 'no carrier'}`}
          steps={['The details', 'Review what posts, then confirm']} at={rewriteReview.ready ? 1 : 0}
          onClose={() => setDlg(null)} note="You can undo this from Activity."
          footer={<>
            <Button onClick={() => setDlg(null)}>Keep the policy</Button>
            {rewriteReview.ready
              ? <Button variant="danger" type="submit" form="rewrite-policy" disabled={busy}>
                  {busy ? 'Recording…' : <>Record the rewrite and write off <span className="n-amount">{fmtMoney(Math.abs((rewriteReview.preview as any).writtenOff))}</span></>}
                </Button>
              : <Button variant="primary" type="submit" form="rewrite-policy" disabled={rewriteReview.checking}>
                  {rewriteReview.checking ? 'Working it out…' : 'Review the write-off'}
                </Button>}
          </>}>
          <p className="n-sub">
            Use this when coverage moved to a different carrier mid-term and never lapsed.
            The remaining months are written off exactly as a cancellation would write them
            off — but nothing is expected back, so the policy will not sit on the refund
            worklist waiting for money that is not coming.
          </p>
          <form id="rewrite-policy" className="n-stack" onChange={rewriteReview.reset} onSubmit={async (e) => {
            e.preventDefault();
            if (!rewriteReview.ready) { await rewriteReview.review(e.currentTarget); return; }
            const fd = new FormData(e.currentTarget);
            if (rewriteNew) fd.set('replaced_by_id', '');
            const r = await run(() => rewritePolicy(policy.id, fd));
            if (!r.ok) return;
            // The new policy, entered now with the new carrier and linked as the rewrite.
            if (rewriteNew) {
              const d: any = await run(() => draftRewrite(policy.id, fd));
              setDlg(null);
              if (d.ok && d.id) router.push(`/policies/${d.id}`);
              return;
            }
            setDlg(null);
          }}>
            <div className="n-form-grid">
              <div className="n-field">
                <label htmlFor="prec-cancellation-date-2">Date coverage moved</label>
                <input id="prec-cancellation-date-2" type="date" name="cancellation_date" required />
              </div>
              <div className="n-field">
                <label htmlFor="prec-credit-amount">Credit received, if any</label>
                <input id="prec-credit-amount" className="n-input money" name="credit_amount" placeholder="0.00" />
                <div className="n-hint">Leave blank when nothing came back.</div>
              </div>
            </div>
            <div className="n-field">
              <label htmlFor="prec-replaced-by-id">Replaced by</label>
              <select id="prec-replaced-by-id" className="n-select" name="replaced_by_id" defaultValue=""
                onChange={(e) => setRewriteNew(e.target.value === '__new')}>
                <option value="">— record the link later —</option>
                <option value="__new">A new policy, entered now</option>
                {siblings.map((s: any) => (
                  <option key={s.id} value={s.id}>
                    {s.policy_number}&nbsp;· {s.carrier ?? 'no carrier'}&nbsp;· {fmtDate(s.effective_date)}
                  </option>
                ))}
              </select>
              <div className="n-hint">
                Ties the two records together so the history reads continuously, and each opens the other.
              </div>
            </div>
            {rewriteNew && (
              <div className="n-boxed n-stack tight">
                <div className="n-strong">The new policy</div>
                <div className="n-form-grid">
                  <div className="n-field"><label htmlFor="prec-new-carrier">New carrier</label>
                    <select id="prec-new-carrier" className="n-select" name="new_carrier_id" required defaultValue="">
                      <option value="">Choose…</option>
                      {carriers.filter((c: any) => c.id !== policy.carrier_id).map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select></div>
                  <div className="n-field"><label htmlFor="prec-new-number">Policy number</label>
                    <input id="prec-new-number" name="new_policy_number" required /></div>
                </div>
                <div className="n-form-grid">
                  <div className="n-field"><label htmlFor="prec-new-premium">Premium</label>
                    <input id="prec-new-premium" className="n-input money" name="new_total_premium" placeholder="from the new carrier" /></div>
                  <div className="n-field"><label htmlFor="prec-new-exp">Expires</label>
                    <input id="prec-new-exp" type="date" name="new_expiration_date" />
                    <div className="n-hint">Blank: a year from the date coverage moved.</div></div>
                </div>
                <div className="n-hint">Saved as a draft with the same properties and kind of policy, starting the day coverage
                  moved, to finish on its own page.</div>
              </div>
            )}
            <WriteOffTable preview={rewriteReview.preview} refundLabel="Credit applied" />
          </form>
        </Drawer>
      )}

      {dlg === 'delete' && (
        <Drawer title={`Delete ${policy.policy_number}`} onClose={() => setDlg(null)}>
          <p className="n-sub">
            {isPast ? (
              <>This past policy has posted nothing. Deleting it loses only what was typed in. It can&rsquo;t be
                deleted while a claim is recorded on it.</>
            ) : policy.is_draft ? (
              <>This draft has posted nothing — no accruals, no journal entries. Deleting it
                loses only what was typed in.</>
            ) : (
              <><strong>This policy is live.</strong> Deleting it also removes
                {' '}{journal.length} accrual {journal.length === 1 ? 'entry' : 'entries'} and
                {' '}{cash.length} cash {cash.length === 1 ? 'event' : 'events'}. If the policy
                genuinely existed and simply ended early, cancel it instead — that keeps the
                history and produces the refund figures.</>
            )}
          </p>
          <p className="n-sub">
            The change log keeps a full copy of everything removed, so this stays auditable.
          </p>
          <div className="n-field">
            <label htmlFor="prec-type-to-confirm">Type <strong>{policy.policy_number}</strong> to confirm</label>
            <input id="prec-type-to-confirm" value={confirmText} onChange={(e) => setConfirmText(e.target.value)}
              placeholder={policy.policy_number} autoFocus />
          </div>
          <div className="n-row end">
            <Button onClick={() => setDlg(null)}>Keep it</Button>
            <Button variant="danger" disabled={busy || confirmText.trim() !== policy.policy_number}
              onClick={async () => {
                // Through run, so the button shows it is working and stays disabled.
                const r = await run(() => deletePolicy(policy.id, confirmText), false);
                if (r.ok) router.push('/policies');
              }}>
              {busy ? 'Deleting…' : 'Delete permanently'}
            </Button>
          </div>
        </Drawer>
      )}

      {dlg === 'return' && (
        <ReturnPremiumDrawer policy={policy} open={openReturns} ended={['cancelled', 'rewritten'].includes(policy.status)}
          installments={cash.filter((c: any) => ['installment', 'full_payment'].includes(c.kind))} onClose={() => setDlg(null)} />
      )}
    </>
  );
}

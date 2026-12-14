'use client';

import {
  Alert, Badge, Button, Card, CardBody, CardHead, Detail, Drawer, Figures, LinkButton, Mark, Money, Page, PageHead,
  StepList, Tabs, DataTable, fmtMoney, plural, useSticky, type Tone, TextButton, RowButton, Joined, Menu as SysMenu, fmtDate } from '@/components/ui';
/**
 * One renewal, one step at a time.
 *
 * Six steps across the top; underneath, only the step you are on: a title, a
 * sentence on what it is for, the few things to do, and one button. Notes,
 * history and the rest wait at the bottom for whoever wants them.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { ConfirmSpec } from "@/components/ui";
import { Confirm as SysConfirm } from "@/components/ui";
import { useRun } from '@/lib/useRun';
import { useToast } from '@/components/Toast';
import { useCan } from '@/components/Session';
import { PAY_TYPE_LABEL } from '@/lib/format';
import { exclusionQuestions, type Settings } from '@/lib/renewal';
import { compareBound, manualItems, bindProblems, type BindItem, type QuotedTerms } from '@/lib/renewal-bind-check';
import { recordLossRuns, saveBindCheck, renewalCoveredBy, matchAnswered } from '@/lib/renewal-actions';
import { RenewModePicker, PackageForm, SeparateForm, renewModes, type RenewMode } from '../PackageForms';
import { RenewingProperties, PayPlanFields } from '../NewTermFields';
import { OntoPolicyForm } from '../OntoPolicyForm';
import { comparablePremium, structureNote, quoteCarriers, quoteCarrierLabel, partKind, combineOf, type OtherPolicy } from '@/lib/renewal-package';
import { reviewPoints, toReview, answeredKeys, REVIEW_AREAS, OUTCOME_WORDS, type ReviewPoint, type ReviewOutcome } from '@/lib/renewal-review';
import { answerReviewPoints, undoReviewAnswer, suggestReviewAnswers, type AnswerInput } from '@/lib/renewal-answers';
import { askable } from '@/lib/renewal-ai-prompts';
import { todayNY } from '@/lib/dates';
import {
  buildFlow, rateQuotes, comparisonOf, quoteTitle, sideBySideSig, stepMark, type StepKey,
} from '@/lib/renewal-flow';
import { OFFICE_MAILBOX, type EmailKind } from '@/lib/broker-emails';
import {
  toggleRenewalTask, chooseQuote, setRenewalStage, bindRenewal, closeRenewal,
  cancelRenewalCycle, reopenRenewalCycle, deleteRenewalCycle, deleteRenewalEvent,
  recordQuoteDocument, askBrokers, setQuoteStatus, signedDocumentUrl,
  addRenewalTask, deleteRenewalTask,
} from '@/lib/actions';
import {
  QuoteDialog, EmailDialog, EventDialog, Brief, briefOf, compareQuote, compareRenewal, storeFile, emailFor,
  SentEmails, jsonOf,
} from '../shared';
import { Hidden } from '@/components/Hidden';

const VERDICT: Record<string, { label: string; tone: Tone }> = {
  better:        { label: 'Best value', tone: 'ok' },
  incumbent:     { label: 'Current broker', tone: 'info' },
  like_for_like: { label: 'Cheaper, not by enough to move', tone: 'neutral' },
  worse:         { label: 'Costs more', tone: 'warn' },
  unacceptable:  { label: 'Does not meet our standards', tone: 'stop' },
  incomplete:    { label: 'Details missing', tone: 'neutral' },
};

/** Opens a policy on one of its tabs — the policy page remembers its tab per session. */
function PolicyLink({ id, tab, className, children }: {
  id: string; tab?: string; className?: string; children: React.ReactNode;
}) {
  return (
    <Link href={`/policies/${id}`} className={className} onClick={() => {
      if (tab) { try { sessionStorage.setItem(`nova.policy.tab.${id}`, tab); } catch {} }
    }}>{children}</Link>
  );
}

const day = (iso?: string | null) => (iso ? fmtDate(String(iso).slice(0, 10)) : '');

export default function RenewalFlow(props: any) {
  const {
    cycle: c, policy, settings, rawSettings, policyHasDoc, successor, successors = [], agreed = null, past = {},
    exclusions, allExclusions,
    sublimits, standards, brokerages, contacts, carriers, block, budget, startStep,
    lossRuns = [], emails = [], people = {}, neighbours = [], policyTypes = [], ontoTargets = [], finCos = [],
    offersIn = [], movedOut = [],
  } = props as { [k: string]: any; settings: Settings };

  const router = useRouter();
  const { run, busy } = useRun();
  const toast = useToast();
  const canEdit = useCan('insurance.renewals', 'edit');
  const canDelete = useCan('insurance.delete_renewal', 'allow');
  const canEmail = useCan('insurance.email_brokers', 'allow');
  // The policy's premium today is Policies › Money and accruals (security review H2): without it the
  // quotes are compared with the incumbent's quote only, never with the premium.
  const seesMoney = useCan('insurance.policies.money');

  const exclusionById = useMemo(
    () => Object.fromEntries((allExclusions as any[]).map((e) => [e.id, e])), [allExclusions]);
  const sublimitById = useMemo(
    () => Object.fromEntries((sublimits as any[]).map((s) => [s.id, s])), [sublimits]);

  const quotes: any[] = c.renewal_quotes ?? [];
  const incumbentQ = quotes.find((q) => q.is_incumbent);
  /** The current broker offering another carrier: taking it does not change broker. */
  const sameBroker = (q: any) => !q.is_incumbent && !!incumbentQ?.brokerage_id
    && q.brokerage_id === incumbentQ.brokerage_id;

  /* Other ways this policy can be quoted (one package, or a package as separate policies), and what
     each policy it could be packaged with costs today, so a package quote is compared fairly. */
  const ownLines = (policy.policy_allocations ?? []).filter((a: any) => !a.ended_date && a.property_id);
  const ownIds: string[] = [...new Set(ownLines.map((a: any) => a.property_id))] as string[];
  const modes = renewModes({ id: policy.id, code: policy.policy_types?.code ?? null, propertyIds: ownIds,
    expiration_date: policy.expiration_date ?? c.expiration_date, carrier: policy.carriers?.name ?? null }, neighbours);
  const partnerOf = (id: string | null | undefined) => (neighbours as any[]).find((n) => n.id === id) ?? null;
  const partnerPremium = (id: string) => { const p = partnerOf(id); return p?.premium == null ? null : Number(p.premium); };
  /* Every other policy as a quote reads it: its premium and its properties' shares today, so a quote that takes in a
     whole policy or some of its properties is compared for this policy alone (owner, Dec 14 2026). The policy an
     offer adds to may be one in force that is not a partner. */
  const otherOf = (id: string): OtherPolicy | null => {
    const n = partnerOf(id) ?? (ontoTargets as any[]).find((t) => t.id === id);
    return n ? { id: n.id, policy_number: n.policy_number, premium: n.premium == null ? null : Number(n.premium), lines: n.lines ?? [] } : null;
  };
  const ownName = (id: string) => ownLines.find((a: any) => a.property_id === id)?.properties?.name ?? 'a property';
  /** The quote's price for this policy alone: a combined offer less what it takes in costs today. */
  const priceFor = (q: any) => comparablePremium(q, partnerPremium, otherOf);
  const offeredNote = (q: any) => structureNote(q, null, otherOf, ownName);
  const offeredBadge = (q: any) => ({ package: 'Combined', separate: 'Separate policies', onto: 'Onto a policy in force' } as any)[q.structure] ?? null;

  const baseInput = (q: any) => ({
    isIncumbent: q.is_incumbent, sameBroker: sameBroker(q), status: q.status,
    premium: priceFor(q),
    coverage: q.coverage, additionalInsured: q.additional_insured,
    exclusions: (q.quote_exclusions ?? []).map((x: any) => exclusionById[x.exclusion_id])
      .filter(Boolean).map((e: any) => ({ id: e.id, name: e.name, stance: e.stance })),
    sublimits: (q.quote_sublimits ?? []).filter((x: any) => sublimitById[x.sublimit_id])
      .map((x: any) => ({
        id: x.sublimit_id, name: sublimitById[x.sublimit_id].name,
        amount: x.amount == null ? null : Number(x.amount),
        minimum: sublimitById[x.sublimit_id].minimum_amount == null
          ? null : Number(sublimitById[x.sublimit_id].minimum_amount),
      })),
    standards: (standards as any[]).map((st) => ({
      id: st.id, name: st.name, severity: st.severity,
      status: (q.quote_standards ?? []).find((x: any) => x.standard_id === st.id)?.status ?? null,
    })),
    exclusionsConfirmed: !!q.exclusions_confirmed_at,
  });

  /** Everything on a quote to look at, exclusions first (lib/renewal-review). */
  const reviewOf = (q: any): ReviewPoint[] => {
    const inp = baseInput(q);
    return reviewPoints({
      received: ['received', 'revised'].includes(q.status) && q.premium != null,
      exclusions: inp.exclusions, novaExclusions: exclusions as any[], confirmed: !!q.exclusions_confirmed_at,
      standards: inp.standards, sublimits: inp.sublimits, additionalInsured: q.additional_insured, coverage: q.coverage,
      premium: priceFor(q), taxesAndFees: q.taxes_and_fees == null ? null : Number(q.taxes_and_fees),
      expiringPremium: seesMoney && policy.total_premium != null ? Number(policy.total_premium) : null,
      validUntil: q.valid_until ?? null, today: todayNY(), structureNote: offeredNote(q),
      comparison: comparisonOf(q)?.findings ?? null,
      answers: Object.fromEntries((q.quote_review_answers ?? []).map((a: any) => [a.point_key,
        { outcome: a.outcome, note: a.note, at: a.answered_at, value: a.value, text: a.point_text }])),
      // What was agreed for the policy at its own renewal, so what a quote takes away shows.
      expiring: agreed ? { exclusions: agreed.exclusions ?? [], sublimits: agreed.sublimits ?? [],
        additionalInsured: agreed.additional_insured ?? null } : null,
      past,
    });
  };
  /** The quote as it is rated: the broker's answers that still apply to its points count (lib/renewal assess). */
  const toInput = (q: any) => ({ ...baseInput(q), answered: answeredKeys(reviewOf(q)) });

  const base = incumbentQ?.premium != null ? Number(incumbentQ.premium)
    : !seesMoney ? null : c.incumbent_premium != null ? Number(c.incumbent_premium) : Number(policy.total_premium);
  const rated = rateQuotes(quotes, toInput, base, settings);
  const lossThisTerm = (lossRuns as any[]).filter((d) => d.thisTerm).length;
  const flow = buildFlow({ cycle: c, settings, policyHasDoc, successor, rated, lossRunDocs: lossThisTerm, priceOf: priceFor, emails });

  const [sel, setSel] = useState<StepKey>(
    startStep && flow.steps.some((s) => s.key === startStep) ? startStep : flow.currentKey);
  const first = useRef(flow.currentKey);
  useEffect(() => {
    if (flow.currentKey !== first.current) { first.current = flow.currentKey; setSel(flow.currentKey); }
  }, [flow.currentKey]);

  const [quoteDlg, setQuoteDlg] = useState<null | { row?: any; incumbent?: boolean; brokerageId?: string }>(null);
  const [exclDlg, setExclDlg] = useState<any | null>(null);
  // The quote as it is now, not as it was when the review opened: answers recorded show at once.
  const exclQ = exclDlg ? (quotes.find((x) => x.id === exclDlg.id) ?? exclDlg) : null;
  const [checkDlg, setCheckDlg] = useState<null | 'binder' | 'policy'>(null);
  const [emailDlg, setEmailDlg] = useState<null | {
    quote: any; kind: EmailKind; title?: string; custom?: { subject: string; body: string } }>(null);
  const [askDlg, setAskDlg] = useState(false);
  /* Two ways a renewal ends in another policy (owner, Nov 26 2026): renewed together with it as one new
     policy, or not renewed because a policy already in force carries its cover. */
  const [joinDlg, setJoinDlg] = useState<null | 'together' | 'covered' | 'onto'>(null);
  const [eventDlg, setEventDlg] = useState<null | {
    row?: any; preset?: { kind?: string; quoteId?: string; body?: string } }>(null);
  const [bindDlg, setBindDlg] = useState(false);
  const [chooseDlg, setChooseDlg] = useState<any | null>(null);
  const [cmpDlg, setCmpDlg] = useState<any | null>(null);
  const [detailOf, setDetailOf] = useState<string | null>(null);
  const [confirmSpec, setConfirmSpec] = useState<ConfirmSpec | null>(null);
  const [comparing, setComparing] = useState<Record<string, boolean>>({});
  const [picks, setPicks] = useState<Record<string, string>>({});

  const step = flow.steps.find((s) => s.key === sel) ?? flow.steps[0];
  const [more, setMore] = useSticky<'history' | 'emails' | 'summary' | 'checklist'>('ins.renewal.more', 'history');
  /** Whether a request has gone to this broker — added to the list is not the same as asked. */
  const written = (q: any) => (c.renewal_events ?? []).some((e: any) => e.kind === 'email_out' && e.quote_id === q.id)
    || (q.is_incumbent && flow.asked);
  const inc = flow.incumbent;
  const editable = canEdit && !flow.closed;

  /* The side-by-side: one Claude reading of every quote received. It runs by itself
     when a quote, a price or a document has changed since the last one. */
  const side: any = (Array.isArray(c.renewal_side_by_side) ? c.renewal_side_by_side[0]
    : c.renewal_side_by_side) ?? null;
  const sig = sideBySideSig(quotes);
  const sideStale = !!side && side.findings?.sig !== sig;
  const [siding, setSiding] = useState(false);
  const autoTried = useRef<string | null>(null);
  async function compareAll(force = false) {
    setSiding(true);
    const r = await compareRenewal(c.id, force);
    setSiding(false);
    if (!r.ok) { toast(r.error ?? 'The side-by-side did not come back.', false); return; }
    router.refresh();
  }
  useEffect(() => {
    if (!editable || !budget?.on || !sig || siding) return;
    if (side && !sideStale) return;
    if (autoTried.current === sig) return;
    autoTried.current = sig;
    compareAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig, sideStale, editable]);

  async function compare(qid: string, force = false) {
    setComparing((m) => ({ ...m, [qid]: true }));
    const r = await compareQuote(qid, force);
    setComparing((m) => { const n = { ...m }; delete n[qid]; return n; });
    if (!r.ok) { toast(r.error ?? 'The comparison did not come back.', false); return; }
    router.refresh();
  }

  const next = (to: StepKey, label: string) => (
    <div className="n-row end">
      <Button variant="primary" onClick={() => setSel(to)}>{label}</Button>
    </div>
  );

  const propertyLine = policy.properties.length > 1
    ? `${policy.properties[0]} + ${policy.properties.length - 1} more` : policy.properties[0];

  const STEP_LABEL: Record<string, string> = {
    ask: 'Ask current broker', incumbent: 'Their quotes', others: 'Other quotes', match: 'Chance to beat',
    choose: 'Choose', finish: 'Bind and finish',
  };
  /* One line each: what has to be true for the step to count as done (owner's steps, Nov 25 2026). */
  const DONE_WHEN: Record<string, string> = {
    ask: 'The current broker has been asked for their best quote, the loss runs and their market list.',
    incumbent: 'Their quote or quotes are recorded and compared with the expiring policy, the loss runs are filed, and other brokers are asked (or you decide not to shop it).',
    others: 'Every other broker asked has quoted or declined, each compared with the expiring policy and the rest.',
    match: 'Where another broker is cheaper, the current broker has had the chance to beat it.',
    choose: 'One quote is chosen, with the reason kept.',
    finish: 'The new policy is bound and entered, live, the binder and the issued policy are each checked against the quote, and the other brokers are told.',
  };
  /* A quote with points still to answer with its broker, exclusions first (owner, Dec 2 2026: every point
     answered, not only the exclusions). */
  const exclOpen = (q: any) => ['received', 'revised'].includes(q.status) && q.premium != null && toReview(reviewOf(q)).length > 0;
  const exclNames = (q: any) => (q.quote_exclusions ?? []).map((x: any) => exclusionById[x.exclusion_id]?.name).filter(Boolean) as string[];
  /** Asks the broker to confirm a quote's exclusions: those it shows, and ours it is silent on. */
  const askExclusions = (q: any) => {
    // The exclusions first, then every other point to check, each as a question.
    const qs = [...exclusionQuestions(exclNames(q), exclusions as any[]),
      ...toReview(reviewOf(q)).filter((p) => p.area !== 'Exclusions' && p.area !== 'How it is offered')
        .map((p) => `Please confirm or correct: ${p.text}.`)];
    const first = q.broker_contacts?.name ? String(q.broker_contacts.name).split(' ')[0] : 'there';
    setEmailDlg({ quote: q, kind: 'quote_questions', title: `Questions for ${q.brokerages?.name ?? 'the broker'} on the quote`, custom: {
      subject: `Re: Renewal — ${policy.policy_number}${propertyLine ? ` — ${propertyLine}` : ''} — questions on the quote`,
      body: `Hello ${first},\n\nThank you for the quote${quoteCarriers(q).length ? ` from ${quoteCarriers(q).join(' and ')}` : ''} on ${policy.policy_number}. `
        + `Before we rely on it, please confirm the following in writing, starting with the exclusions:\n\n`
        + qs.map((x, i) => `${i + 1}. ${x}`).join('\n')
        + `\n\nPlease reply to ${OFFICE_MAILBOX}, so the whole office sees your answer.`,
    } });
  };
  const followUp = (q: any, e: any) => {
    const t = emailFor('reminder', q, c, policy, flow.milestones, rawSettings);
    setEmailDlg({ quote: q, kind: 'reminder', title: `Follow up with ${q.brokerages?.name ?? 'the broker'}`, custom: {
      subject: String(e.subject ?? '').startsWith('Re:') ? e.subject : `Re: ${e.subject ?? t.subject}`, body: t.body } });
  };
  // The marks are lib/renewal-flow's (stepMark), the same as the Renewals list: one step in hand.
  const tagOf = (s: { status: string; waiting?: boolean }) => (s.waiting ? 'Waiting' : s.status === 'skipped' ? 'Skipped' : undefined);
  const inHandQ = (q: any) => ['received', 'revised'].includes(q.status) && q.premium != null;
  const inHandN = quotes.filter((q) => ['received', 'revised'].includes(q.status) && q.premium != null).length;
  // The lowest price in hand, whoever it is from (the best value can differ: see Choose).
  const lowestQ = quotes.filter((q) => ['received', 'revised'].includes(q.status) && q.premium != null)
    .sort((a, b) => Number(a.premium) - Number(b.premium))[0] ?? null;

  return (
    <Page template="flow">
      <PageHead
        crumbs={[{ label: 'Renewals', href: '/renewals' }, { label: policy.policy_number, href: `/policies/${policy.id}` }]}
        title={propertyLine ?? policy.policy_number}
        badge={flow.closed ? <Badge tone={flow.abandoned ? 'neutral' : 'ok'}>{flow.abandoned ? 'Cancelled' : 'Finished'}</Badge>
          : <Badge tone={flow.expiresIn < 0 ? 'stop' : flow.expiresIn <= 21 ? 'warn' : 'neutral'}>
              {flow.expiresIn < 0 ? `Expired ${plural(-flow.expiresIn, 'day')} ago` : `${plural(flow.expiresIn, 'day')} left`}</Badge>}
        /* The step is said once, over the step in hand (and marked on the map): in the head it
           repeated it, and followed whichever step was clicked rather than where the renewal is. */
        lede={[<>{policy.policy_types?.name ?? 'Policy'} renewal&nbsp;· expires {day(c.expiration_date)}</>,
          <Joined key="w" items={[policy.policy_number, policy.carriers?.name ?? 'carrier not recorded', policy.brokerages?.name]} />]}
        value={seesMoney ? <Money value={policy.total_premium} whole /> : <Hidden />} term="premium today" />

      <Figures label="Where the renewal stands" items={[
        { label: 'Quotes in hand', value: `${inHandN} of ${quotes.length}`, sub: quotes.length ? 'brokers asked' : 'nobody asked yet' },
        { label: 'Lowest quote', value: lowestQ ? <Money value={lowestQ.premium} /> : 'None yet', word: !lowestQ,
          sub: lowestQ ? quoteTitle(lowestQ) : undefined },
        { label: 'Current broker due', value: day(flow.milestones.incumbentDue), word: true, sub: `others due ${day(flow.milestones.othersDue)}` },
      ]} />

      {flow.abandoned && (
        <Alert tone="warn" title="This renewal was cancelled."
          action={canEdit ? { label: 'Reopen it', onClick: () => run(() => reopenRenewalCycle(c.id)) } : undefined}>
          Everything recorded stays on file.
        </Alert>
      )}
      {block && !flow.closed && (
        <Alert tone="stop" title="The carrier won’t quote until its inspection items are done." action={{ href: '/recs', label: 'See them' }} />
      )}
      {/* A quote on another policy's renewal that takes this one in, whole or some of its properties (owner,
          Dec 14 2026): shown here, so this renewal is not worked on its own while that is decided. */}
      {!flow.closed && (offersIn as any[]).filter((o) => !o.closed || o.chosen).map((o) => (
        <Alert key={o.quoteId} tone={o.chosen ? 'warn' : 'neutral'}
          title={`${o.chosen ? 'Chosen' : 'Offered'} on ${o.policyNumber}’s renewal: ${o.properties ? o.properties.join(', ') : 'this policy'} combined into one policy with it.`}
          action={{ href: `/renewals/${o.cycleId}`, label: `Open ${o.policyNumber}’s renewal` }}>
          {[o.carrier, o.broker ? `via ${o.broker}` : null, seesMoney && o.premium != null ? `${fmtMoney(o.premium)} for everything it covers` : null]
            .filter(Boolean).join(' · ')}.{' '}
          {o.chosen
            ? o.properties ? 'When it is entered there, this renewal goes on for the other properties only.'
              : 'When it is entered there, this renewal closes as renewed in it.'
            : 'If it is chosen there, this renewal is told.'}
        </Alert>
      ))}

      <div className="n-flow">
        <div className="n-flow-map">
          <StepList label="Renewal steps" phases={[{ title: 'The renewal', steps: flow.steps.map((s) => ({
            key: s.key, label: STEP_LABEL[s.key] ?? s.short, state: stepMark(s, flow.currentKey), n: s.n, tag: tagOf(s),
            current: s.key === sel, onClick: () => setSel(s.key),
          })) }]} />
        </div>
        <div className="n-flow-main">
          <Detail
            main={<>
              <Card aria-labelledby="step-title">
                <CardBody>
                  <div className="n-stack">
                    <div className="n-label">Step {step.n} of {flow.steps.length}&nbsp;· {STEP_LABEL[step.key]}</div>
                    <h2 id="step-title" className="n-h2">{step.title}</h2>
                    <p className="n-sub"><span className="n-strong">Done when:</span> {DONE_WHEN[step.key]}</p>
                    {body(step.key)}
                  </div>
                </CardBody>
              </Card>

              <Card clip>
                <Tabs label="More about this renewal" value={more} onChange={setMore} idPrefix="rnmore" items={[
                  { key: 'history', label: 'History', count: (c.renewal_events ?? []).length || null },
                  { key: 'emails', label: 'Sent emails', count: (emails as any[]).length || null },
                  { key: 'summary', label: 'Claude’s summary' },
                  { key: 'checklist', label: 'Checklist' },
                ]} />
                <CardBody>
                  <div role="tabpanel" id={`rnmore-panel-${more}`} aria-labelledby={`rnmore-${more}`}>
                  {more === 'history' && (
                    <div className="n-stack">
                      {editable && <div className="n-row end"><Button size="sm" onClick={() => setEventDlg({})}>Add a note</Button></div>}
                      {(c.renewal_events ?? []).length === 0 ? <p className="n-sub">Nothing yet.</p> : (
                        <ol className="n-timeline">
                          {[...(c.renewal_events ?? [])]
                            .sort((a: any, b: any) => +new Date(b.occurred_at) - +new Date(a.occurred_at))
                            .map((ev: any) => (
                              <li key={ev.id}>
                                <span className="n-timeline-when">{day(ev.occurred_at)}</span>
                                <span>{ev.body ?? ev.kind.replace('_', ' ')}
                                  {ev.indicated_premium != null && <>&nbsp;· <Money value={ev.indicated_premium} /></>}
                                  {(ev.profiles?.full_name || editable) && (
                                    <div className="n-timeline-who">{ev.profiles?.full_name ?? ''}
                                      {editable && <> {ev.profiles?.full_name ? '· ' : ''}<TextButton onClick={() => setEventDlg({ row: ev })}>Edit</TextButton></>}
                                    </div>
                                  )}
                                </span>
                              </li>
                            ))}
                        </ol>
                      )}
                    </div>
                  )}
                  {more === 'emails' && (
                    <SentEmails emails={emails} quotes={quotes} people={people} editable={editable} onFollowUp={followUp}
                      events={c.renewal_events ?? []} cycles={[c]} />
                  )}
                  {more === 'summary' && (briefOf(c)?.findings?.position ? <Brief b={briefOf(c)} />
                    : <p className="n-sub">Written each weekday morning once there is something to say.</p>)}
                  {more === 'checklist' && (
                    <Checklist tasks={c.renewal_tasks ?? []} editable={editable} cycleId={c.id} auto={{
                      // What the portal can see for itself, step by step (lib/renewal-flow).
                      policy_doc: !!policyHasDoc,
                      incumbent_asked: flow.asked,
                      incumbent_quoted: flow.incumbentQuoted,
                      loss_runs: flow.ready.lossRunsFiled,
                      market_list: quotes.some((q) => (q.quote_documents ?? []).some((d: any) => d.kind === 'market_list')),
                      incumbent_compared: flow.mine.some(inHandQ) && flow.mine.filter(inHandQ)
                        .every((q: any) => q.coverage !== 'unknown' || !!comparisonOf(q)),
                      others_asked: flow.others.length >= 2,
                      others_quoted: flow.others.length > 0 && flow.others.every((q) =>
                        ['received', 'revised', 'declined', 'no_market', 'withdrawn'].includes(q.status)),
                      coverage_compared: flow.received.length > 0 && flow.received.every((q) => q.coverage !== 'unknown' || !!comparisonOf(q)),
                      quotes_reviewed: flow.received.length > 0 && flow.received.every((q) => toReview(reviewOf(q)).length === 0),
                      match_not_needed: flow.steps.find((s) => s.key === 'match')?.status === 'skipped',
                      decided: !!flow.chosen,
                      bound: flow.bound,
                      bind_checked: !!flow.chosen?.bind_check?.accepted,
                      binder_received: flow.binderIn,
                      policy_received: c.stage === 'policy_received' || (successors as any[]).some((x) => x.hasDoc),
                      policy_checked: !!flow.chosen?.policy_check?.accepted,
                      policy_live: (successors as any[]).length > 0 && (successors as any[]).every((x) => !x.is_draft),
                      // Every quote not chosen has had its decline email (or the line was ticked by hand).
                      others_told: !!flow.chosen && quotes.filter((q) => q.id !== flow.chosen.id && ['received', 'revised'].includes(q.status))
                        .every((q) => (emails as any[]).some((e) => e.quote_id === q.id && e.kind === 'decline_notice')),
                    }} />
                  )}
                  </div>
                </CardBody>
              </Card>
            </>}
            side={<>
              {/* The renewal's actions in one button, level with the step's card and as wide as the
                  Brokers card under it, so it moves with that column on a narrow window (owner, Nov 26 2026). */}
              <SysMenu block text="Actions" label={`Actions for the renewal of ${policy.policy_number}`} items={[
          { label: 'View the policy', onSelect: () => router.push(`/policies/${policy.id}`) },
          ...(editable ? [
            { label: 'Add a note to the history', onSelect: () => setEventDlg({}) },
            { label: 'Add a quote from another broker', onSelect: () => setQuoteDlg({}) },
            ...(quotes.length ? [{ label: 'Email a broker', onSelect: () => setEmailDlg({ quote: inc ?? quotes[0], kind: 'reminder' }) }] : []),
            ...(modes.partners.length || ontoTargets.length ? [
              'divider' as const,
              { heading: 'Ends in another policy' },
              // One step: on the other policy mid-term and this renewal closed (owner, Dec 2 2026).
              ...(ontoTargets.length ? [{ label: 'Added to a policy already in force', onSelect: () => setJoinDlg('onto') }] : []),
              ...(modes.partners.length ? [
                { label: 'Renew together with another policy, as one', onSelect: () => setJoinDlg('together') },
                { label: 'Not renewing: another policy carries this cover', onSelect: () => setJoinDlg('covered') },
              ] : []),
            ] : []),
            'divider' as const,
            { label: 'Cancel this renewal', danger: true, onSelect: () => setConfirmSpec({
              title: 'Cancel this renewal?', danger: true,
              body: <p>It stops here and leaves the renewals list. Everything recorded stays, and it can be reopened.</p>,
              confirmLabel: 'Cancel the renewal',
              onConfirm: async () => { await run(() => cancelRenewalCycle(c.id, '')); setConfirmSpec(null); },
            }) },
            ...(canDelete ? [{ label: 'Delete this renewal', danger: true, onSelect: () => setConfirmSpec({
              title: 'Delete this renewal?', danger: true, typeToConfirm: 'DELETE',
              body: <p>Removes it with every quote and note. Only for one opened by mistake; for a real renewal, cancel it instead.</p>,
              confirmLabel: 'Delete the renewal',
              onConfirm: async () => {
                const r = await run(() => deleteRenewalCycle(c.id), false);
                setConfirmSpec(null);
                if (r.ok) router.push('/renewals');
              },
            }) }] : []),
          ] : []),
        ]} />
              <Card clip aria-labelledby="brokers-title">
                <CardHead id="brokers-title" title="Brokers" sub={quotes.length ? `${inHandN} of ${quotes.length} quoted` : 'Nobody asked yet'} />
                {quotes.length > 0 && (
                  <ul className="n-linklist">
                    {[...quotes].sort((a, b) => Number(b.is_incumbent) - Number(a.is_incumbent)).map((q) => {
                      const got = ['received', 'revised'].includes(q.status) && q.premium != null;
                      const said = ['declined', 'no_market', 'withdrawn'].includes(q.status);
                      return (
                        <li key={q.id}>
                          <RowButton onClick={() => setDetailOf(q.id)}>
                            <span className="n-grow">
                              <span className="n-strong">{quoteTitle(q)}</span>
                              {q.is_incumbent && <> <Badge>Current</Badge></>}
                              <span className="n-sub n-block">{q.broker_contacts?.name ?? 'No contact on file'}</span>
                            </span>
                            <span className={got ? 'n-tabular n-nowrap' : 'n-sub n-nowrap'}>{got ? fmtMoney(q.premium) : said ? 'Declined' : 'Waiting'}</span>
                          </RowButton>
                        </li>
                      );
                    })}
                  </ul>
                )}
                {editable && (
                  <div className="n-card-foot n-stack tight">
                    {inc && !['received', 'revised'].includes(inc.status) && (
                      <Button size="sm" block onClick={() => setQuoteDlg({ row: inc })}>Add the current broker’s quote</Button>
                    )}
                    {!inc && <Button size="sm" block onClick={() => setQuoteDlg({ incumbent: true })}>Add the current broker</Button>}
                  </div>
                )}
              </Card>

            </>} />
        </div>
      </div>

      {/* ---------------------------------------------------------- dialogs */}
      {quoteDlg && (
        <QuoteDialog cycle={c} row={quoteDlg.row} policyTypeId={policy.policy_type_id}
          exclusions={exclusions} sublimits={sublimits} standards={standards}
          brokerages={brokerages} contacts={contacts} carriers={carriers}
          defaultIncumbent={quoteDlg.incumbent} defaultBrokerageId={quoteDlg.brokerageId}
          modes={{ partners: modes.package ? modes.partners : [], separate: modes.separate, onto: ontoTargets,
            own: { code: policy.policy_types?.code ?? null, propertyIds: ownIds, names: Object.fromEntries(ownIds.map((id) => [id, ownName(id)])) } }}
          types={policyTypes}
          onClose={() => setQuoteDlg(null)}
          onSaved={() => { /* the side-by-side notices the new quote by itself */ }} />
      )}
      {emailDlg && (
        <EmailDialog cycle={c} quote={emailDlg.quote} kind={emailDlg.kind} title={emailDlg.title}
          custom={emailDlg.custom}
          policy={policy} milestones={flow.milestones} settings={rawSettings}
          onClose={() => setEmailDlg(null)} />
      )}
      {askDlg && (
        <AskDialog busy={busy} onClose={() => setAskDlg(false)}
          list={Object.entries(picks).map(([bid, cid]) => {
            const b = (brokerages as any[]).find((x) => x.id === bid);
            const p = (contacts as any[]).find((x) => x.id === cid) ?? null;
            const q = { is_incumbent: false, brokerages: { name: b?.name }, broker_contacts: p };
            return { b, p, t: emailFor('new_broker_request', q, c, policy, flow.milestones, rawSettings) };
          })}
          canSend={canEmail}
          onSend={async (sends, outside) => {
            /* Sent from the portal, or recorded as sent from someone's own mailbox. Without Email brokers
               and not sent outside, the brokers are still added and nothing is recorded as sent. */
            const r = await run(() => askBrokers(c.id,
              canEmail || outside ? sends : sends.map((x) => ({ ...x, to: '' })), outside));
            if (r.ok) { setAskDlg(false); setPicks({}); }
          }} />
      )}
      {joinDlg === 'together' && (
        <Drawer title="Renew together with another policy" context={policy.policy_number} onClose={() => setJoinDlg(null)}>
          <PackageForm cycleId={c.id} policy={policy} partners={modes.partners} types={policyTypes} carriers={carriers}
            premium={flow.chosen?.premium == null ? null : Number(flow.chosen.premium)} carrierId={flow.chosen?.carrier_id ?? null}
            start={c.expiration_date} onDone={(id) => { setJoinDlg(null); router.push(`/policies/${id}`); }}
            onCancel={() => setJoinDlg(null)} />
        </Drawer>
      )}
      {joinDlg === 'onto' && (
        <Drawer title="Added to a policy already in force" context={policy.policy_number} onClose={() => setJoinDlg(null)}>
          <OntoPolicyForm seesMoney={seesMoney} finCos={finCos} targets={ontoTargets}
            defaultTargetId={flow.chosen?.structure === 'onto' ? flow.chosen.onto_policy_id ?? null : null}
            olds={[{ id: policy.id, policy_number: policy.policy_number, type: policy.policy_types?.name ?? null,
              carrier: policy.carriers?.name ?? null, expiration_date: c.expiration_date, renewalOpen: !c.closed_at,
              premium: policy.total_premium == null ? null : Number(policy.total_premium),
              properties: [...new Map((policy.policy_allocations ?? []).filter((a: any) => !a.ended_date && a.property_id)
                .map((a: any) => [a.property_id, { propertyId: a.property_id, name: a.properties?.name ?? 'A property',
                  premium: a.premium == null ? null : Number(a.premium) }])).values()] as any }]}
            onDone={() => setJoinDlg(null)} onCancel={() => setJoinDlg(null)} />
        </Drawer>
      )}
      {joinDlg === 'covered' && <CoveredByDialog cycle={c} policy={policy}
        partners={modes.partners.filter((p: any) => p.is_draft || !p.expiration_date || p.expiration_date > c.expiration_date)}
        onClose={() => setJoinDlg(null)} />}
      {eventDlg && <EventDialog cycle={c} row={eventDlg.row} preset={eventDlg.preset}
        onClose={() => setEventDlg(null)} />}
      {bindDlg && flow.chosen && (
        <BindDialog cycle={c} policy={policy} chosen={flow.chosen} onClose={() => setBindDlg(false)}
          neighbours={neighbours} types={policyTypes} carriers={carriers} modes={modes}
          movedOut={movedOut} onto={() => { setBindDlg(false); setJoinDlg('onto'); }} />
      )}
      {checkDlg && flow.chosen && (
        <BindCheckDialog cycle={c} chosen={flow.chosen} terms={quotedTerms(flow.chosen)} budget={budget} which={checkDlg}
          newPolicyDocs={(successors as any[]).flatMap((x) => x.docs ?? [])}
          onAsk={(items) => { const w = checkDlg; setCheckDlg(null); askToCorrect(flow.chosen, items, w); }}
          onClose={() => setCheckDlg(null)} />
      )}
      {exclQ && (
        <ReviewDialog q={exclQ} names={exclNames(exclQ)} points={reviewOf(exclQ)} busy={busy} onClose={() => setExclDlg(null)}
          aiOn={!!budget?.on} canEdit={editable}
          asked={(emails as any[]).filter((e) => e.quote_id === exclQ.id && e.kind === 'quote_questions')
            .sort((a, b) => String(b.sent_at ?? b.created_at).localeCompare(String(a.sent_at ?? a.created_at)))[0] ?? null}
          onAsk={() => { const q = exclQ; setExclDlg(null); askExclusions(q); }}
          onSave={(answers) => run(() => answerReviewPoints(exclQ.id, answers))}
          onUndo={(key) => run(() => undoReviewAnswer(exclQ.id, key))}
          onSuggest={(reply, pts) => suggestReviewAnswers(exclQ.id, reply, pts)} />
      )}
      {chooseDlg && (
        <ChooseDialog q={chooseDlg} note={c.decision_note ?? ''} busy={busy}
          warn={[!chooseDlg.is_incumbent && !sameBroker(chooseDlg) && inc && !flow.matchOffered
            ? `${inc.brokerages?.name ?? 'The current broker'} hasn’t been given the chance to beat it yet.` : null,
            exclOpen(chooseDlg) ? `${plural(toReview(reviewOf(chooseDlg)).length, 'point')} on its review ${toReview(reviewOf(chooseDlg)).length === 1 ? 'is' : 'are'} not answered by the broker yet.` : null]
            .filter(Boolean).join(' ') || null}
          fails={rated.find((r) => r.q.id === chooseDlg.id)?.a.blockers ?? []}
          onClose={() => setChooseDlg(null)}
          onChoose={async (why) => {
            const fails = rated.find((r) => r.q.id === chooseDlg.id)?.a.blockers ?? [];
            // Going against our standards is allowed, but the reason is kept with it.
            const note = fails.length ? `Override (${fails.join('; ')}): ${why}` : why;
            const r = await run(() => chooseQuote(c.id, chooseDlg.id, note));
            if (r.ok) setChooseDlg(null);
          }} />
      )}
      {cmpDlg && <ComparisonDialog q={cmpDlg} />}
      {detailOf && quotes.some((q) => q.id === detailOf) && (() => {
        const q = quotes.find((x) => x.id === detailOf)!;
        const r = rated.find((x) => x.q.id === q.id);
        return (
          <QuoteDetails q={q} a={r?.a ?? null} exclusionById={exclusionById} sublimits={sublimits}
            standards={standards} editable={editable} busy={busy}
            onExclusions={() => { setDetailOf(null); setExclDlg(q); }}
            onClose={() => setDetailOf(null)}
            onEdit={() => { setDetailOf(null); setQuoteDlg({ row: q }); }}
            onEmail={() => { setDetailOf(null); setEmailDlg({ quote: q, kind: 'reminder' }); }}
            onCompare={comparisonOf(q) ? () => { setDetailOf(null); setCmpDlg(q); } : null}
            onStatus={(st) => run(() => setQuoteStatus(q.id, st))} />
        );
      })()}
      {confirmSpec && <SysConfirm title={confirmSpec.title} confirmLabel={confirmSpec.confirmLabel} danger={confirmSpec.danger}
          typeToConfirm={confirmSpec.typeToConfirm} busy={busy} onConfirm={() => confirmSpec.onConfirm()}
          onClose={() => setConfirmSpec(null)}>{confirmSpec.body}</SysConfirm>}
    </Page>
  );

  /* ============================================================ the steps */

  function body(key: StepKey) {
    switch (key) {
      /* ---------------------------------------------------------- 1 */
      case 'ask':
        if (!inc) {
          return (
            <>
              <p>No broker is recorded on this policy. Add the broker who placed it.</p>
              {editable && <div className="n-row end"><Button variant="primary"
                onClick={() => setQuoteDlg({ incumbent: true })}>Add the current broker</Button></div>}
            </>
          );
        }
        return (
          <>
            <p>The broker who placed this policy shops the renewal first. Ask them to start, and to send
              their best quote together with five years of loss runs and their market list, by{' '}
              <strong>{day(flow.milestones.incumbentDue)}</strong>.</p>
            <BrokerCard q={inc} />
            <div>
              <Row done={flow.ready.policyDoc} title="The policy that is expiring, on file"
                sub={flow.ready.policyDoc ? 'Attached to the policy, to compare the quotes with' : 'Not attached yet — the quotes are compared with it'}>
                {!flow.ready.policyDoc && editable && (
                  <PolicyLink id={policy.id} tab="docs" className="n-btn sm">Attach it</PolicyLink>
                )}
              </Row>
              <Row done={flow.asked} title="Ask them to shop it"
                sub={flow.asked ? `Asked${flow.askedAt ? ` on ${day(flow.askedAt)}` : ''}`
                  : 'Best quote, loss runs and market list — the request is written for you'}>
                {editable && !flow.asked && (
                  <>
                    {flow.askTask && <TextButton onClick={() =>
                      run(() => toggleRenewalTask(flow.askTask!, true, 'Asked outside the portal'))}>
                      Already asked</TextButton>}
                    <Button variant="primary" size="sm" onClick={() => setEmailDlg({ quote: inc, kind: 'shop_request',
                      title: `Ask ${inc.brokerages?.name ?? 'the broker'} to shop it` })}>Write the request</Button>
                  </>
                )}
              </Row>
            </div>
            {flow.asked && next('incumbent', 'Next: their quotes')}
          </>
        );

      /* ---------------------------------------------------------- 2 */
      case 'incumbent': {
        if (!inc) return <p>Add the current broker first (step 1).</p>;
        const mineIn = flow.mine.filter((q: any) => ['received', 'revised'].includes(q.status) && q.premium != null);
        return (
          <>
            <p>Record each quote {inc.brokerages?.name ?? 'the current broker'} sends — they may offer more than one
              carrier — and compare it with the expiring policy. File the loss runs on the policy so they are there
              next year, then ask other brokers for competing quotes.</p>

            <section className="n-stack tight">
              <h3 className="n-h3">Their quotes</h3>
              <QuoteRows list={flow.mine} />
              {editable && <TextButton onClick={() => setQuoteDlg({ brokerageId: inc.brokerage_id })}>
                + Another quote from {inc.brokerages?.name ?? 'them'} (a different carrier)</TextButton>}
            </section>
            {mineIn.length > 0 && <SideBySide cols={mineIn} label="Their quotes against the expiring policy" />}

            <section className="n-stack tight">
              <h3 className="n-h3">Loss runs and market list</h3>
              <Row done={flow.ready.lossRuns} title="Loss runs for the last five years"
                sub={flow.ready.lossRunsFiled ? 'Filed on the policy'
                  : flow.ready.lossRuns ? 'In hand (not filed on the policy)' : 'File them here so the next renewal finds them'}>
                {editable && (
                  <>
                    {!flow.ready.lossRuns && <Button size="sm" onClick={() => setEmailDlg({ quote: inc,
                      kind: 'market_list_request', title: 'Ask for the loss runs' })}>Ask for them</Button>}
                    {!flow.ready.lossRuns && flow.ready.lossRunsTask && <TextButton onClick={() =>
                      run(() => toggleRenewalTask(flow.ready.lossRunsTask!, true, 'In hand on paper'))}>On paper</TextButton>}
                    {flow.ready.lossRuns && !flow.ready.lossRunsFiled && flow.ready.lossRunsTask && <TextButton onClick={() =>
                      run(() => toggleRenewalTask(flow.ready.lossRunsTask!, false))}>Undo</TextButton>}
                    <label className={`n-btn sm${flow.ready.lossRunsFiled ? '' : ' primary'}`}>{flow.ready.lossRunsFiled ? 'File more' : 'File them'}
                      <input type="file" accept="application/pdf,image/*,.xlsx,.xls,.csv" className="n-sr"
                        onChange={async (e) => {
                          const f = e.target.files?.[0];
                          if (!f) return;
                          await run(async () => {
                            const path = await storeFile(f, `policies/${policy.id}/loss-runs`);
                            const fd = new FormData();
                            fd.set('storage_path', path); fd.set('file_name', f.name);
                            fd.set('mime_type', f.type); fd.set('byte_size', String(f.size));
                            fd.set('notes', `Loss runs for the renewal of the term ending ${c.expiration_date}`);
                            return recordLossRuns(policy.id, c.id, fd);
                          });
                        }} />
                    </label>
                  </>
                )}
              </Row>
              {(lossRuns as any[]).length > 0 && (
                <ul className="n-stack tight">
                  {(lossRuns as any[]).map((d) => (
                    <li key={d.id} className="n-row between n-small">
                      <span>{d.file_name}<span className="n-hint">&nbsp;· {d.thisTerm ? 'this term' : `term ${day(d.term?.effective_date)} – ${day(d.term?.expiration_date)}`}
                        &nbsp;· filed {day(d.uploaded_at)}</span></span>
                      <TextButton onClick={async () => { const u = await signedDocumentUrl(d.storage_path); if (u) window.open(u, '_blank', 'noopener'); }}>Open</TextButton>
                    </li>
                  ))}
                </ul>
              )}
              <Row done={flow.marketList} title="Their market list"
                sub={flow.marketList ? 'In hand' : 'Which carriers they went to, so new brokers don’t go to the same ones'}>
                {editable && flow.marketListTask && (flow.marketList ? (
                  <TextButton onClick={() => run(() => toggleRenewalTask(flow.marketListTask!, false))}>Undo</TextButton>
                ) : (
                  <>
                    <Button size="sm" onClick={() => setEmailDlg({ quote: inc, kind: 'market_list_request' })}>Ask for it</Button>
                    <Button size="sm" onClick={() => run(() => toggleRenewalTask(flow.marketListTask!, true))}>I have it</Button>
                  </>
                ))}
              </Row>
            </section>

            <section className="n-stack tight">
              <h3 className="n-h3">Ask other brokers for competing quotes</h3>
              <BrokerPicker />
            </section>
            {flow.othersAsked && Object.keys(picks).length === 0 && next('others', 'Next: the other brokers’ quotes')}
          </>
        );
      }

      /* ---------------------------------------------------------- 3 */
      case 'others': {
        const allIn = quotes.filter((q) => ['received', 'revised'].includes(q.status) && q.premium != null);
        return (
          <>
            <p>As each competing quote arrives, upload it. Claude reads it, and it is compared with the expiring
              policy and every other quote in hand.</p>
            {flow.brokersSkipped ? <p className="n-sub">Not shopped further this time.</p>
              : flow.others.length === 0 ? <p className="n-hint">No other broker has been asked yet — that is step 2.</p>
              : <QuoteRows list={flow.others} />}
            {editable && <TextButton onClick={() => setQuoteDlg({})}>+ A quote from someone not listed</TextButton>}
            {allIn.length > 0 && <SideBySide cols={allIn} label="Every quote against the expiring policy" />}
            {(flow.othersDone || flow.received.length > 0) && next('match', 'Next: give the current broker the chance to beat them')}
          </>
        );
      }

      /* ---------------------------------------------------------- 4 */
      case 'match': {
        const beat = flow.toBeat;
        if (!beat) {
          return (
            <>
              <p>{flow.mineBest
                ? <>Nothing from another broker is cheaper than {quoteTitle(flow.mineBest)} at {fmtMoney(flow.mineBest.premium)},
                    so there is nothing for {inc?.brokerages?.name ?? 'the current broker'} to beat.</>
                : 'Once the other quotes are in, any that is cheaper than the current broker’s shows here.'}</p>
              {flow.received.length > 0 && next('choose', 'Next: choose')}
            </>
          );
        }
        const gap = flow.mineBest ? (priceFor(flow.mineBest) ?? 0) - (priceFor(beat) ?? 0) : null;
        return (
          <>
            <p><strong>{quoteTitle(beat)}</strong> is {fmtMoney(priceFor(beat))}{beat.structure === 'package' ? ' for this policy (it is offered as one policy with others)' : ''}
              {gap != null ? <>, {fmtMoney(gap)} less than {quoteTitle(flow.mineBest)}</> : ''}. Before choosing,
              give {inc?.brokerages?.name ?? 'the current broker'} the chance to beat it.</p>
            <div>
              <Row done={!!flow.matchAskedAt || flow.matchOffered} title={`Ask ${inc?.brokerages?.name ?? 'them'} to beat it`}
                sub={flow.matchAskedAt ? `Asked ${day(flow.matchAskedAt)}; due back by ${day(flow.milestones.othersDue)}`
                  : flow.matchOffered ? 'They have had the chance' : `Due back by ${day(flow.milestones.othersDue)}`}>
                {editable && inc && !flow.matchOffered && (
                  <Button variant={flow.matchAskedAt ? undefined : 'primary'} size="sm" onClick={() => setEmailDlg({ quote: inc, kind: 'match_invitation',
                    title: `Ask ${inc.brokerages?.name ?? 'them'} to beat it` })}>{flow.matchAskedAt ? 'Write again' : 'Write to them'}</Button>
                )}
              </Row>
              <Row done={flow.matchOffered || (!!flow.mineBest && (priceFor(flow.mineBest) ?? Infinity) <= (priceFor(beat) ?? 0))} title="Their answer"
                sub={flow.matchOffered ? ((c.renewal_tasks ?? []).find((t: any) => t.sort === 100)?.note || 'They have had the chance')
                  : flow.mineBest && (priceFor(flow.mineBest) ?? Infinity) <= (priceFor(beat) ?? 0) ? `Beaten: ${fmtMoney(flow.mineBest.premium)}`
                  : 'Beat it: update their quote (the old price stays in its history). Can’t: record it, and the step is done.'}>
                {editable && (flow.matchOffered ? (
                  flow.matchTask && <TextButton onClick={() => run(() => toggleRenewalTask(flow.matchTask!, false))}>Undo</TextButton>
                ) : (
                  <>
                    {inc && <TextButton onClick={() => run(() => matchAnswered(c.id, inc.id, ''))}>They can’t beat it</TextButton>}
                    {flow.mineBest && <Button size="sm" onClick={() => setQuoteDlg({ row: flow.mineBest })}>They beat it: update their quote</Button>}
                  </>
                ))}
              </Row>
            </div>
            {flow.matchOffered && next('choose', 'Next: choose')}
          </>
        );
      }

      /* ---------------------------------------------------------- 5 */
      case 'choose': {
        const inHand = rated.filter((r) => ['received', 'revised'].includes(r.q.status) && r.q.premium != null);
        /* Not renewed but added to a policy already in force is chosen here like a quote (owner, Dec 2 2026). */
        const onto = editable && !flow.chosen && ontoTargets.length > 0 && (
          <Alert tone="neutral" title="Or the carrier added it to a policy you already have"
            action={{ label: 'Add it to that policy', onClick: () => setJoinDlg('onto') }} />
        );
        if (!inHand.length) return <><p>The quotes appear here as they arrive.</p>{onto}</>;
        const best = flow.best;
        // The bar to move broker; a quote from the current broker on another carrier has none.
        const hurdle = Math.max(0, ...rated.map((r) => r.a.hurdlePct ?? 0));
        const bestSame = !!best && sameBroker(best.q);
        const f = side?.findings;
        const head = (q: any) => quoteCarriers(q).join(' + ') || q.brokerages?.name || 'Quote';
        const replyTo = OFFICE_MAILBOX;
        const askEmail = (bid: string, questions: string[]) => {
          const qs = quotes.filter((q) => q.brokerage_id === bid);
          const q = qs.find((x) => x.is_incumbent) ?? qs[0];
          if (!q) return;
          const name = q.brokerages?.name ?? 'the broker';
          const first = q.broker_contacts?.name ? String(q.broker_contacts.name).split(' ')[0] : 'there';
          const which = qs.filter((x) => ['received', 'revised'].includes(x.status)).map(head);
          setEmailDlg({ quote: q, kind: 'reminder', title: `Questions for ${name}`, custom: {
            subject: `Re: Renewal — ${policy.policy_number}${propertyLine ? ` — ${propertyLine}` : ''}`,
            body: `Hello ${first},\n\nThank you for the ${which.length > 1 ? `quotes (${which.join(' and ')})`
              : 'quote'} on ${policy.policy_number}. Before we decide, please confirm the following in writing:\n\n`
              + questions.map((x, i) => `${i + 1}. ${x}`).join('\n')
              + `\n\nPlease reply to ${replyTo}, so the whole office sees your answer.`,
          } });
        };
        return (
          <>
            <p>
              {best
                ? bestSame
                  ? <><strong>{quoteTitle(best.q)}</strong> is {fmtMoney(best.a.savingAmount)} cheaper
                      ({best.a.savingPct!.toFixed(0)}%) than {quoteTitle(inc)}. Same broker, so there is no
                      switching bar — it comes down to the cover.</>
                  : <><strong>{quoteTitle(best.q)}</strong> is {fmtMoney(best.a.savingAmount)} cheaper
                      ({best.a.savingPct!.toFixed(0)}%) — enough to be worth moving broker.</>
                : inc?.premium != null
                  ? <>Nothing from another broker beats {inc.brokerages?.name ?? 'the current broker'} by
                      the {hurdle}% it takes to move.</>
                  : 'Here is what came in.'}
            </p>
            {best && !bestSame && inc && editable && !flow.chosen && !flow.matchOffered && (
              <Alert tone="warn" title={`${inc.brokerages?.name ?? 'The current broker'} hasn’t had the chance to beat it yet.`}
                action={{ label: 'Go to step 4', onClick: () => setSel('match') }} />
            )}

            <div className="n-tiles">
              {inHand.map(({ q, a }) => {
                const v = VERDICT[a.verdict];
                const isChosen = flow.chosen?.id === q.id;
                return (
                  <div key={q.id} className="n-tile" aria-current={isChosen ? 'true' : undefined}>
                    <div className="n-strong">{quoteCarrierLabel(q) ?? 'Carrier not named'}</div>
                    <div className="n-sub">via {q.brokerages?.name ?? 'unnamed broker'}
                      {q.is_incumbent ? ' · current' : sameBroker(q) ? ' · same broker' : ''}</div>
                    <div className="n-tile-figure"><Money value={q.premium} /></div>
                    <div className="n-sub">
                      {q.is_incumbent ? 'their renewal'
                        : a.savingAmount == null ? '—'
                        : a.savingAmount === 0 ? 'same price'
                        : `${fmtMoney(Math.abs(a.savingAmount))} ${a.savingAmount > 0 ? 'cheaper' : 'more'}`}
                    </div>
                    <span><Badge tone={v.tone}>{v.label}</Badge></span>
                    {a.blockers.length > 0 && <div className="n-sub">{a.blockers.join('; ')}</div>}
                    {a.warnings.length > 0 && (
                      <div className="n-hint">{a.warnings.length === 1 ? a.warnings[0]
                        : `${a.warnings.length} things to confirm with the broker`}</div>
                    )}
                    {offeredBadge(q) && <span><Badge tone="info">{offeredBadge(q)}</Badge></span>}
                    {editable && (toReview(reviewOf(q)).length > 0 || exclOpen(q)) && <TextButton onClick={() => setExclDlg(q)}>
                      Review it ({toReview(reviewOf(q)).length} to check)</TextButton>}
                    <TextButton
                      onClick={() => setDetailOf(q.id)}>Details</TextButton>
                    {editable && (isChosen
                      ? <Badge tone="ok">Chosen</Badge>
                      : a.blockers.length > 0 ? (
                        <Button onClick={() => setChooseDlg(q)}>Choose anyway…</Button>
                      ) : (
                        <Button variant={best?.q.id === q.id || (!best && q.is_incumbent) ? 'primary' : undefined}
                          onClick={() => setChooseDlg(q)}>Choose this one</Button>
                      ))}
                  </div>
                );
              })}
            </div>

            {onto}

            <SideBySide cols={inHand.map((r) => r.q)} label="Side by side with today’s policy" />

            {(f?.ask ?? []).length > 0 && (
              <div className="n-stack">
                {f.ask.map((x: any) => {
                  const name = quotes.find((q) => q.brokerage_id === x.brokerage_id)?.brokerages?.name ?? 'The broker';
                  return (
                    <div key={x.brokerage_id} className="n-stack tight">
                      <div className="n-section-title">
                        <h3 className="n-h3">Ask {name}</h3>
                        {editable && <Button size="sm" onClick={() => askEmail(x.brokerage_id, x.questions)}>
                          Email these questions</Button>}
                      </div>
                      <ol>{x.questions.map((t: string, i: number) => <li key={i}>{t}</li>)}</ol>
                    </div>
                  );
                })}
              </div>
            )}
            {flow.chosen && next('finish', 'Next: bind and finish')}
          </>
        );
      }

      /* ---------------------------------------------------------- 6 */
      case 'finish': {
        const ch = flow.chosen;
        if (flow.closed && !flow.abandoned) {
          return (
            <>
              <p>This renewal is finished. It has left the renewals list and stays in
                the policy’s history, with every quote that was offered.</p>
              {successor && <div className="n-row end"><Link className="n-btn primary" href={`/policies/${successor.id}`}>
                Open the new policy {successor.policy_number}</Link></div>}
            </>
          );
        }
        if (!ch) return <p>Choose a quote first.</p>;
        const others = quotes.filter((q) => q.id !== ch.id && ['received', 'revised'].includes(q.status));
        const chk = ch.bind_check;
        const problems = chk ? bindProblems(chk.items ?? []) : [];
        const checked = !!chk?.accepted;
        const pchk = ch.policy_check;
        const pproblems = pchk ? bindProblems(pchk.items ?? []) : [];
        const pchecked = !!pchk?.accepted;
        // An issued policy to check: attached to the quote here, or to the new policy on its own page.
        const issuedIn = (ch.quote_documents ?? []).some((d: any) => d.kind === 'issued_policy')
          || (successors as any[]).some((x) => x.hasDoc);
        const drafts = (successors as any[]).filter((x) => x.is_draft);
        const live = successors.length > 0 && drafts.length === 0;
        /** A correction asked of the broker after this check, and not yet checked again. */
        const correctionAsked = (at: string | null | undefined) => at ? (emails as any[])
          .filter((e) => e.quote_id === ch.id && e.kind === 'bind_correction' && String(e.sent_at ?? e.created_at) > String(at))
          .sort((x, y) => String(y.sent_at ?? y.created_at).localeCompare(String(x.sent_at ?? x.created_at)))[0] ?? null : null;
        const binderAsk = chk && !checked ? correctionAsked(ch.bind_checked_at) : null;
        const policyAsk = pchk && !pchecked ? correctionAsked(ch.policy_checked_at) : null;
        const toldAt = (q: any) => (emails as any[]).find((e) => e.quote_id === q.id && e.kind === 'decline_notice')?.sent_at
          ?? (emails as any[]).find((e) => e.quote_id === q.id && e.kind === 'decline_notice')?.created_at ?? null;
        const untold = others.filter((q) => !toldAt(q));
        const toldTask = (c.renewal_tasks ?? []).find((t: any) => t.auto_key === 'others_told') ?? null;
        const allTold = untold.length === 0 || !!toldTask?.done_at;
        const checkSub = (k: any, ok: boolean, ps: BindItem[], ask: any, what: string) => !k
          ? `Every figure, exclusion and limit as quoted and as the broker confirmed, nothing below our standards`
          : ok ? (ps.length ? `${plural(ps.length, 'difference')} accepted: ${k.note}` : 'Everything as quoted')
          : ask ? `${plural(ps.length, 'difference')}: correction asked ${day(ask.sent_at ?? ask.created_at)}, waiting for the corrected ${what}`
          : `${plural(ps.length, 'difference')} to correct with the broker`;
        return (
          <>
            <p>Going with <strong>{quoteTitle(ch)}</strong> at {fmtMoney(ch.premium)}
              {c.decision_note ? <> — “{c.decision_note}”</> : ''}. These and it’s done.</p>
            {exclOpen(ch) && (
              <Alert tone="warn" title={`${plural(toReview(reviewOf(ch)).length, 'point')} on this quote ${toReview(reviewOf(ch)).length === 1 ? 'is' : 'are'} not answered by the broker yet.`}
                action={editable ? { label: 'Review it', onClick: () => setExclDlg(ch) } : undefined}>
                Get them answered before it is bound, so the binder is checked against what the broker confirmed.
              </Alert>
            )}
            <div>
              <Row done={flow.bound} title={`Tell ${ch.brokerages?.name ?? 'the broker'} to bind it`}
                sub={flow.bound ? 'Bound' : 'They confirm the cover starts on the expiry date'}>
                {editable && !flow.bound && (
                  <>
                    <TextButton onClick={() => run(() => setRenewalStage(c.id, 'bound'))}>It’s bound</TextButton>
                    <Button variant="primary" size="sm" onClick={() => setEmailDlg({ quote: ch, kind: 'bind_instruction',
                      title: `Tell ${ch.brokerages?.name ?? 'them'} to bind` })}>Email them</Button>
                  </>
                )}
              </Row>
              <Row done={flow.binderIn} title="Binder received" sub={flow.binderIn
                // Said only when it is there: a renewal marked as having its binder may have no file of it.
                ? `Proof of cover until the policy is issued${(successors as any[]).some((x) => (x.docs ?? []).some((d: any) => d.kind === 'binder'))
                  ? '; filed on the new policy too' : ''}` : 'Proof of cover until the policy is issued'}>
                {editable && !flow.binderIn && flow.bound && (
                  <label className="n-btn sm">Attach it
                    <input type="file" accept="application/pdf,image/*" className="n-sr"
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        if (!f) return;
                        await run(async () => {
                          const path = await storeFile(f, `quotes/${ch.id}`);
                          const d = await recordQuoteDocument(ch.id, f.name, path, 'binder');
                          return d.ok ? setRenewalStage(c.id, 'binder_received') : d;
                        });
                      }} />
                  </label>
                )}
              </Row>
              <Row done={checked} title="The binder checked against the quote" sub={checkSub(chk, checked, problems, binderAsk, 'binder')}>
                {editable && (flow.bound || flow.binderIn) && (
                  <Button size="sm" variant={!checked && flow.binderIn ? 'primary' : undefined}
                    onClick={() => setCheckDlg('binder')}>{chk ? (binderAsk ? 'Check the corrected binder' : 'Check again') : 'Check it'}</Button>
                )}
              </Row>
              {/* What it costs now against last term, whoever the carrier (owner, Nov 30 2026): a new carrier's
                  first term is still this coverage's next term. */}
              {seesMoney && (() => {
                const was = Number(policy.total_premium);
                const now = successor?.total_premium ?? (flow.chosen?.premium != null ? Number(flow.chosen.premium) : null);
                if (!was || now == null) return null;
                const diff = Math.round((now - was) * 100) / 100;
                const newCarrier = successor?.carrier ?? (flow.chosen ? quoteCarriers(flow.chosen).join(' and ') || null : null);
                return (
                  <p className="n-small n-m0">
                    Premium: last term <strong>{fmtMoney(was)}</strong>{policy.carriers?.name ? ` with ${policy.carriers.name}` : ''}, now{' '}
                    <strong>{fmtMoney(now)}</strong>{newCarrier && newCarrier !== policy.carriers?.name ? ` with ${newCarrier}` : ''}:{' '}
                    <strong>{diff === 0 ? 'the same' : `${diff > 0 ? 'up' : 'down'} ${fmtMoney(Math.abs(diff))} (${(Math.abs(diff) / was * 100).toFixed(1)}%)`}</strong>
                    {successor ? '' : ' (the chosen quote, until the new policy is entered)'}.
                  </p>
                );
              })()}
              <Row done={!!successor} title="Enter the new policy"
                sub={successor ? `Entered as ${(successors as any[]).map((x) => x.policy_number).join(' and ')}` : 'Filled in for you from the chosen quote — as it is, as one package, or as separate policies'}>
                {successor
                  ? <Link className="n-btn sm" href={`/policies/${successor.id}`}>Open</Link>
                  : editable && <Button size="sm" onClick={() => setBindDlg(true)}>Enter it</Button>}
              </Row>
              <Row done={live} title="The new policy finished and live"
                sub={!successor ? 'Once it is entered' : live ? 'Live: its payments are on the schedule'
                  : `${drafts.map((x: any) => x.policy_number).join(' and ')} ${drafts.length === 1 ? 'is' : 'are'} still a draft: its payments are not on the schedule until it goes live`}>
                {drafts[0] && <PolicyLink id={drafts[0].id} className="n-btn sm">Finish it</PolicyLink>}
              </Row>
              <Row done={(successors as any[]).length > 0 && (successors as any[]).every((x) => x.hasDoc)} title="The issued policy, on file"
                sub={successor?.hasDoc ? 'Attached to the new policy' : 'Attach it to the new policy when it arrives'}>
                {successor && !successor.hasDoc && editable && (
                  <PolicyLink id={successor.id} tab="docs" className="n-btn sm">Attach it</PolicyLink>
                )}
              </Row>
              <Row done={pchecked} title="The issued policy checked against the quote" sub={!issuedIn
                ? 'Once it arrives: the binder is short, the policy is what we are covered by' : checkSub(pchk, pchecked, pproblems, policyAsk, 'policy')}>
                {editable && issuedIn && (
                  <Button size="sm" variant={!pchecked && (checked || !flow.binderIn) ? 'primary' : undefined}
                    onClick={() => setCheckDlg('policy')}>{pchk ? (policyAsk ? 'Check the corrected policy' : 'Check again') : 'Check it'}</Button>
                )}
              </Row>
              {others.length > 0 && (
                <Row done={allTold} title="The other brokers told"
                  sub={allTold ? (untold.length ? 'Marked done' : 'Each told it was not chosen')
                    : `Not told yet: ${untold.map((q) => q.brokerages?.name ?? 'a broker').join(', ')}`}>
                  {editable && !allTold && (
                    <>
                      {untold.map((q) => (
                        <TextButton key={q.id} onClick={() =>
                          setEmailDlg({ quote: q, kind: 'decline_notice', title: `Let ${q.brokerages?.name ?? 'them'} know` })}>
                          Tell {q.brokerages?.name ?? 'them'}</TextButton>
                      ))}
                      {toldTask && <TextButton onClick={() => run(() => toggleRenewalTask(toldTask.id, true, 'Told outside the portal'))}>Done another way</TextButton>}
                    </>
                  )}
                </Row>
              )}
            </div>
            {editable && (
              <div className="n-row end">
                <Button variant={live && successor?.hasDoc && pchecked ? 'primary' : undefined} disabled={busy || !flow.bound || !live}
                  onClick={() => setConfirmSpec({
                    title: 'Close this renewal?',
                    body: <>
                      {!checked && <p><strong>The binder has not been checked against the quote.</strong></p>}
                      {!pchecked && <p><strong>The issued policy has not been checked against the quote.</strong> Check it first
                        unless you have compared them another way.</p>}
                      <p>It leaves the renewals list and stays in the policy’s history; what was agreed is kept on the new policy.</p>
                    </>,
                    confirmLabel: checked && pchecked ? 'Close it' : 'Close it anyway',
                    onConfirm: async () => { await run(() => closeRenewal(c.id)); setConfirmSpec(null); },
                  })}>Close the renewal</Button>
                <span className="n-hint">{live ? 'Closes by itself once the issued policy is on file and checked.'
                  : 'Can be closed once the new policy is live.'}</span>
              </div>
            )}
          </>
        );
      }
    }
  }

  /* ============================================================ helpers */

  /** What the chosen quote promised, in the shape the binder is checked against. */
  function quotedTerms(q: any): QuotedTerms {
    const d = new Date(`${c.expiration_date}T00:00:00Z`); d.setUTCFullYear(d.getUTCFullYear() + 1);
    return {
      premium: q.premium == null ? null : Number(q.premium),
      carrier: quoteCarriers(q).join(' and ') || null,
      // A split is bound as separate policies, each with its own binder: each is checked against its own part.
      parts: q.structure === 'separate' ? (q.structure_parts ?? []).map((p: any) => ({
        kind: partKind(p.type_code), carrier: p.carrier_name ?? q.carriers?.name ?? null,
        premium: p.premium == null ? null : Number(p.premium) })) : undefined,
      effective: c.expiration_date, expiration: d.toISOString().slice(0, 10),
      exclusions: (q.quote_exclusions ?? []).map((x: any) => exclusionById[x.exclusion_id]).filter(Boolean)
        .map((e: any) => ({ id: e.id, name: e.name })),
      sublimits: (q.quote_sublimits ?? []).filter((x: any) => sublimitById[x.sublimit_id])
        .map((x: any) => ({ id: x.sublimit_id, name: sublimitById[x.sublimit_id].name, amount: x.amount == null ? null : Number(x.amount) })),
      additionalInsured: q.additional_insured,
      standards: (standards as any[]).map((st) => ({ id: st.id, name: st.name, severity: st.severity,
        status: (q.quote_standards ?? []).find((x: any) => x.standard_id === st.id)?.status ?? null })),
    };
  }

  /** The broker is asked to correct what the binder (or the issued policy) got wrong; followed up until checked again. */
  function askToCorrect(q: any, items: BindItem[], which: 'binder' | 'policy' = 'binder') {
    const first = q.broker_contacts?.name ? String(q.broker_contacts.name).split(' ')[0] : 'there';
    const doc = which === 'policy' ? 'issued policy' : 'binder';
    setEmailDlg({ quote: q, kind: 'bind_correction', title: `Ask ${q.brokerages?.name ?? 'the broker'} to correct the ${doc}`, custom: {
      subject: `Re: Renewal — ${policy.policy_number}${propertyLine ? ` — ${propertyLine}` : ''} — ${doc}`,
      body: `Hello ${first},\n\nThank you for the ${doc} on ${policy.policy_number}. It does not match the quote we accepted:\n\n`
        + items.map((i, n) => `${n + 1}. ${i.item}: quoted ${i.quoted}, the ${doc} shows ${i.bound || 'nothing'}.`).join('\n')
        + `\n\nPlease have it corrected${which === 'policy' ? ' by endorsement' : ' before the policy is issued'}, or tell us why it differs.`
        + `\n\nPlease reply to ${OFFICE_MAILBOX}, so the whole office sees your answer.`,
    } });
  }

  /** One row per quote, with what can be done to it. */
  function QuoteRows({ list }: { list: any[] }) {
    if (!list.length) return <p className="n-hint">None yet.</p>;
    return (
      <div>
        {list.map((q) => {
          const got = ['received', 'revised'].includes(q.status) && q.premium != null;
          const said = ['declined', 'no_market', 'withdrawn'].includes(q.status);
          return (
            <Row key={q.id} done={got} muted={said}
              title={<>{quoteTitle(q)}{q.is_incumbent && <> <Badge>Current</Badge></>}
                {offeredBadge(q) && <> <Badge tone="info">{offeredBadge(q)}</Badge></>}
                {flow.chosen && flow.chosen.id !== q.id && got && <> <Badge>Not chosen</Badge></>}
                {exclOpen(q) && !(flow.chosen && flow.chosen.id !== q.id) && <> <Badge tone="warn">{plural(toReview(reviewOf(q)).length, 'point')} to answer</Badge></>}</>}
              sub={got ? `${fmtMoney(q.premium)}${seesMoney && policy.total_premium != null
                  ? ` · ${Number(q.premium) <= Number(policy.total_premium) ? '' : '+'}${fmtMoney(Number(q.premium) - Number(policy.total_premium))} on today` : ''}`
                : said ? 'Declined to quote'
                : !written(q) ? 'Added, but not written to yet'
                : `Waiting for their quote · due ${day(q.is_incumbent || sameBroker(q)
                  ? flow.milestones.incumbentDue : flow.milestones.othersDue)}`}>
              {editable && (got || said ? (
                <>
                  {got && <TextButton onClick={() => setExclDlg(q)}>{exclOpen(q) ? 'Review it' : 'See the review'}</TextButton>}
                  <Button size="sm" onClick={() => setDetailOf(q.id)}>Details</Button>
                </>
              ) : (
                <>
                  <Menu items={[
                    ['Details', () => setDetailOf(q.id)],
                    written(q)
                      ? ['Send a reminder', () => setEmailDlg({ quote: q, kind: 'reminder', title: `Remind ${q.brokerages?.name ?? 'the broker'}` })]
                      : ['Write to them', () => setEmailDlg({ quote: q, kind: q.is_incumbent ? 'shop_request' : 'new_broker_request' })],
                    ['They declined', () => run(() => setQuoteStatus(q.id, 'declined'))],
                    ['No market found', () => run(() => setQuoteStatus(q.id, 'no_market'))],
                  ]} />
                  <Button variant="primary" size="sm" onClick={() => setQuoteDlg({ row: q })}>Upload quote</Button>
                </>
              ))}
            </Row>
          );
        })}
      </div>
    );
  }

  /** The quotes given, next to today's policy: price, then Claude's reading of the cover. */
  function SideBySide({ cols, label }: { cols: any[]; label: string }) {
    const f = side?.findings;
    const head = (q: any) => quoteCarriers(q).join(' + ') || q.brokerages?.name || 'Quote';
    const cell = (row: any, q: any) => row.offers?.find((o: any) => o.quote_id === q.id);
    return (
      <section className="n-stack tight">
        <div className="n-section-title">
          <h3 className="n-h3">{label}</h3>
          <span className="n-hint">
            {siding ? <>Claude is reading the quotes…</>
              : f ? <>Claude, {day(side.written_at)}{sideStale ? ' · out of date' : ''}
                {editable && budget?.on && <>&nbsp;· <TextButton onClick={() => compareAll(true)}>
                  Compare again</TextButton></>}</>
              : editable && budget?.on ? <TextButton onClick={() => compareAll()}>
                  Compare them with Claude</TextButton>
              : 'Not compared yet'}
          </span>
        </div>
        {f?.headline && <p>{f.headline}</p>}
        <div className="n-table-wrap" tabIndex={0} role="region" aria-label={label}>
          <table className="n-table compact">
            <thead>
              <tr>
                <th />
                <th>Today<span className="n-sub n-block">{policy.carriers?.name ?? ''}</span></th>
                {cols.map((q) => <th key={q.id}>{head(q)}<span className="n-sub n-block">via {q.brokerages?.name ?? '—'}</span></th>)}
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Price</td>
                <td>{seesMoney ? fmtMoney(policy.total_premium) : <Hidden />}</td>
                {cols.map((q) => {
                  if (!seesMoney) return <td key={q.id}>{fmtMoney(q.premium)}</td>;
                  // A combined offer is compared for this policy alone: its price less what it takes in costs today.
                  const own = priceFor(q);
                  if (own == null) return <td key={q.id}>{fmtMoney(q.premium)}<span className="n-sub n-block">not comparable</span></td>;
                  const d = own - Number(policy.total_premium);
                  return <td key={q.id} className={d < 0 ? 'better' : d > 0 ? 'worse' : 'same'}>
                    {fmtMoney(q.premium)}<span className="n-sub n-block">{q.structure === 'package' ? `${fmtMoney(own)} for this policy, ` : q.structure === 'onto' ? 'a year added, ' : ''}{d === 0 ? 'same' : `${d < 0 ? '−' : '+'}${fmtMoney(Math.abs(d))}`}</span></td>;
                })}
              </tr>
              {cols.some((q) => q.structure && q.structure !== 'same') && (
                <tr>
                  <td>How it is offered</td>
                  <td>{policy.policy_types?.name ?? 'As today'}</td>
                  {cols.map((q) => <td key={q.id}>{offeredNote(q) ?? 'As today'}</td>)}
                </tr>
              )}
              <tr>
                <td>Exclusions</td>
                <td>—</td>
                {cols.map((q) => <td key={q.id}>{exclNames(q).join('; ') || 'none stated'}
                  <span className="n-sub n-block">{q.exclusions_confirmed_at ? 'confirmed with the broker' : 'not confirmed'}</span></td>)}
              </tr>
              {(f?.rows ?? []).map((row: any, i: number) => (
                <tr key={i}>
                  <td>{row.item}</td>
                  <td>{row.today}</td>
                  {cols.map((q) => {
                    const o = cell(row, q);
                    return <td key={q.id} className={o?.direction ?? ''}>{o?.value ?? '—'}</td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!f && !siding && <p className="n-hint">Once Claude has read the quotes, the limits, cover and
          endorsements appear here next to today’s policy.</p>}
      </section>
    );
  }

  /** Other brokers to ask: tick them, check the request, send. */
  function BrokerPicker() {
    const askedIds = new Set(quotes.map((q) => q.brokerage_id));
    const choices = (brokerages as any[]).filter((b) => !askedIds.has(b.id));
    const chosenN = Object.keys(picks).length;
    return (
      <>
        <p className="n-sub">Ask two other brokers to quote the same cover. You can do this while you wait for the
          current broker.{!flow.marketList && flow.incumbent && <> Their market list isn’t in yet — without it, a new
            broker may go to a carrier the current broker already tried.</>}</p>
        {flow.others.length > 0 && (
          <p className="n-sub">✓ Asked: {flow.others.map((q: any) => q.brokerages?.name ?? 'a broker').join(', ')}</p>
        )}
        {flow.brokersSkipped ? (
          <p className="n-sub">Not shopping it elsewhere this time.{' '}
            {editable && <TextButton onClick={() =>
              run(() => toggleRenewalTask(flow.brokersSkipTask!, false))}>Ask someone after all</TextButton>}</p>
        ) : editable && (
          choices.length === 0 ? (
            <p className="n-hint">Every broker on your list has been asked. New brokers are added on
              <Link className="n-btn primary" href="/manage#brokerages">Insurance setup</Link>.</p>
          ) : (
            <>
              <div className="n-picklist">
                {choices.map((b) => {
                  const people = (contacts as any[]).filter((p) => p.brokerage_id === b.id);
                  const on = b.id in picks;
                  const who = people.find((p) => p.id === picks[b.id]) ?? people[0];
                  return (
                    <label key={b.id} className="n-check">
                      <input type="checkbox" checked={on} onChange={() => setPicks((m) => {
                        const n = { ...m };
                        if (on) delete n[b.id]; else n[b.id] = people[0]?.id ?? '';
                        return n;
                      })} />
                      <span className="n-grow"><span className="n-strong">{b.name}</span>
                      <span className="n-sub n-block">{who ? `${who.name}${who.email ? '' : ' · no email on file'}`
                        : 'no contact on file'}</span></span>
                      {on && people.length > 1 && (
                        <select className="n-select sm" aria-label={`Who at ${b.name}`} value={picks[b.id]} onClick={(e) => e.preventDefault()}
                          onChange={(e) => setPicks((m) => ({ ...m, [b.id]: e.target.value }))}>
                          {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                        </select>
                      )}
                    </label>
                  );
                })}
              </div>
              <div className="n-row end">
                {chosenN > 0 ? (
                  <Button variant="primary" onClick={() => setAskDlg(true)}>
                    {`Ask ${chosenN} broker${chosenN === 1 ? '' : 's'}`}</Button>
                ) : flow.others.length === 0 && (
                  <span className="n-hint">Tick the brokers to ask.</span>
                )}
                {flow.others.length < 2 && flow.brokersSkipTask && (
                  <TextButton onClick={() =>
                    run(() => toggleRenewalTask(flow.brokersSkipTask!, true, 'Not shopped further'))}>
                    {flow.others.length ? 'That’s enough this time' : 'Not asking anyone else this time'}</TextButton>
                )}
              </div>
            </>
          )
        )}
      </>
    );
  }

  /* ============================================================ pieces */

  function BrokerCard({ q }: { q: any }) {
    return (
      <div>
        <div className="n-strong">{q.brokerages?.name ?? 'Broker'}</div>
        <div className="n-sub">{q.broker_contacts?.name ?? 'No contact on file'}
          {q.broker_contacts?.email ? `\u00a0· ${q.broker_contacts.email}` : ''}</div>
      </div>
    );
  }

  function ComparisonDialog({ q }: { q: any }) {
    const f = comparisonOf(q)?.findings ?? {};
    const stName = (id: string) => (standards as any[]).find((s) => s.id === id)?.name ?? 'A standard';
    const gaps = (f.standards ?? []).filter((s: any) => s.status !== 'met');
    return (
      <Drawer title={`${q.brokerages?.name ?? 'This quote'}, compared`} wide onClose={() => setCmpDlg(null)}>
        {f.position && <p>{f.position}</p>}
        {(f.differences ?? []).length > 0 && (
          <div className="n-table-wrap">
            <table className="n-table">
              <thead><tr><th>What</th><th>Today</th><th>This quote</th></tr></thead>
              <tbody>
                {f.differences.map((d: any, i: number) => (
                  <tr key={i} className={`dir-${d.direction}`}>
                    <td>{d.item}</td>
                    <td>{d.expiring || <span className="n-hint">not known</span>}</td>
                    <td>{d.offered || <span className="n-hint">not stated</span>}
                      {d.direction === 'worse' && <> <Badge tone="stop">worse</Badge></>}
                      {d.direction === 'better' && <> <Badge tone="ok">better</Badge></>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {gaps.length > 0 && (
          <><h4>Our standards it does not show</h4>
            <ul>{gaps.map((s: any, i: number) => <li key={i}>{stName(s.id)}{s.evidence ? ` — ${s.evidence}` : ''}</li>)}</ul></>
        )}
        {(f.questions ?? []).length > 0 && (
          <><h4>Worth asking the broker</h4><ul>{f.questions.map((x: string, i: number) => <li key={i}>{x}</li>)}</ul></>
        )}
        <div className="n-row end">
          {editable && <TextButton disabled={!!comparing[q.id]}
            onClick={() => { setCmpDlg(null); compare(q.id, true); }}>Compare again</TextButton>}
                    <Button onClick={() => setCmpDlg(null)}>Close</Button>
        </div>
      </Drawer>
    );
  }

}

/* ================================================================ shared */

function Row({ done, muted, title, sub, children }: {
  done: boolean; muted?: boolean; title: React.ReactNode; sub?: React.ReactNode; children?: React.ReactNode;
}) {
  return (
    <div className="n-queue-row">
      <Mark state={done ? 'done' : 'todo'} label={done ? 'Done' : muted ? 'Closed' : 'To do'} />
      <div className="n-grow"><div className={muted ? 'n-queue-title n-muted' : 'n-queue-title'}>{title}</div>{sub && <div className="n-queue-line">{sub}</div>}</div>
      <div className="n-queue-end">{children}</div>
    </div>
  );
}

/** A few rarely needed actions behind one small button: the system Menu (keyboard, Escape,
    placed against the window), fed the [label, action] pairs this page writes. */
function Menu({ items, label }: { items: [string, () => void][]; label?: string }) {
  return <SysMenu label={label ?? 'More actions'} text={label} items={items.map(([l, fn]) => ({ label: l, onSelect: fn }))} />;
}

/** The new policy, filled in from the chosen quote, the way it was offered (owner, Nov 25 2026; every shape since
    Dec 14 2026): as it is, combined with other policies into one, divided into separate policies, or (onto) added
    to a policy already in force, which has its own form. */
function BindDialog({ cycle, policy, chosen, onClose, types, carriers, modes, movedOut = [], onto }: {
  cycle: any; policy: any; chosen: any; onClose: () => void; neighbours: any[]; types: any[]; carriers: any[];
  modes: ReturnType<typeof renewModes>; movedOut?: string[]; onto: () => void;
}) {
  const { run, busy } = useRun();
  const router = useRouter();
  // Entered the way the chosen quote was offered: as it is, combined, or separate policies.
  const [mode, setMode] = useState<RenewMode>(chosen.structure === 'package' && modes.package ? 'package'
    : chosen.structure === 'separate' && modes.separate ? 'separate' : 'same');
  const eff = cycle.expiration_date;
  const d = new Date(`${eff}T00:00:00Z`); d.setUTCFullYear(d.getUTCFullYear() + 1);
  const exp = d.toISOString().slice(0, 10);
  // The new policy carries its premium and each property's share: Money and accruals at Edit (review H5).
  const editsMoney = useCan('insurance.policies.money', 'edit');
  if (!editsMoney) {
    return (
      <Drawer title="Enter the new policy" onClose={onClose}>
        <p>The new policy carries its premium, which needs Policies › Money and accruals at Edit. Ask someone who has it
          to enter the new policy from this renewal.</p>
      </Drawer>
    );
  }
  // Added to a policy in force: not a new policy, the properties go onto that one (lib/renewal-onto).
  if (chosen.structure === 'onto') {
    return (
      <Drawer title="Enter the new policy" onClose={onClose}>
        <p>The chosen quote adds this policy’s properties to a policy already in force instead of renewing it. Add them to that
          policy with the endorsement’s premium; the renewal then closes as not renewed and the two policies are linked.</p>
        <div className="n-row end">
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={onto}>Add them to that policy</Button>
        </div>
      </Drawer>
    );
  }
  const done = (id: string) => { onClose(); router.push(`/policies/${id}`); };
  if (mode !== 'same') {
    const asQuoted = chosen.structure === 'package';
    return (
      <Drawer title="Enter the new policy" onClose={onClose}>
        <RenewModePicker value={mode} onChange={setMode} modes={modes} />
        {mode === 'package'
          ? <PackageForm cycleId={cycle.id} policy={policy} partners={modes.partners} types={types} carriers={carriers}
              defaultOther={chosen.package_with_policy_id ?? null}
              combine={asQuoted ? combineOf(chosen) : null} typeCode={asQuoted ? chosen.combined_type_code ?? null : null}
              premium={chosen.premium == null ? null : Number(chosen.premium)} carrierId={chosen.carrier_id ?? null}
              start={cycle.expiration_date} onDone={done} onCancel={onClose} />
          : <SeparateForm cycleId={cycle.id} policy={policy} types={types} carriers={carriers}
              parts={chosen.structure === 'separate' ? chosen.structure_parts ?? null : null}
              carrierId={chosen.carrier_id ?? null} start={cycle.expiration_date} onDone={done} onCancel={onClose} />}
      </Drawer>
    );
  }
  return (
    <Drawer title="Enter the new policy" onClose={onClose}>
      <RenewModePicker value={mode} onChange={setMode} modes={modes} />
      <p>Filled in from the chosen quote. Check the policy number on the binder; it is saved as a draft, to finish on
        its own page, with the properties ticked below and the payment plan you give.</p>
      <form className="n-stack" onSubmit={async (e) => {
        e.preventDefault();
        const r: any = await run(() => bindRenewal(cycle.id, new FormData(e.currentTarget)), false);
        if (r.ok) { onClose(); router.refresh(); }
      }}>
        <div className="n-field"><label htmlFor="rflow-policy-number">Policy number</label>
          <input id="rflow-policy-number" name="policy_number" defaultValue={policy.policy_number} required /></div>
        <div className="n-form-grid">
          <div className="n-field"><label htmlFor="rflow-effective-date">Starts</label><input id="rflow-effective-date" type="date" name="effective_date" defaultValue={eff} required /></div>
          <div className="n-field"><label htmlFor="rflow-expiration-date">Expires</label><input id="rflow-expiration-date" type="date" name="expiration_date" defaultValue={exp} required /></div>
        </div>
        <RenewingProperties lines={(policy.policy_allocations ?? []).filter((a: any) => !a.ended_date).map((a: any) => ({
          key: a.id, name: a.properties?.name ?? a.entities?.name ?? 'Entity level',
          premium: a.premium == null ? null : Number(a.premium) }))}
          startOff={(policy.policy_allocations ?? []).filter((a: any) => !a.ended_date && movedOut.includes(a.property_id)).map((a: any) => a.id)} />
        <PayPlanFields premium={chosen.premium == null ? null : Number(chosen.premium)} start={eff} payType={policy.pay_type ?? null} />
        <input type="hidden" name="taxes_and_fees" defaultValue={chosen.taxes_and_fees ?? ''} />
        <div className="n-row end">
                    <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" disabled={busy}>Enter it</Button>
        </div>
      </form>
    </Drawer>
  );
}

/** Sends the request to every broker picked, each with their own name on it. */
function AskDialog({ list, busy, canSend, onClose, onSend }: {
  list: { b: any; p: any; t: { subject: string; body: string } }[];
  busy: boolean; canSend: boolean; onClose: () => void;
  onSend: (sends: { brokerageId: string; contactId: string | null; to: string;
    subject: string; body: string }[], outside: boolean) => void;
}) {
  const [body, setBody] = useState(list[0]?.t.body ?? '');
  const toast = useToast();
  const copy = (what: string, text: string) => navigator.clipboard.writeText(text)
    .then(() => toast(`${what} copied.`), () => toast('Could not copy — select the text and copy it.', false));
  // The greeting is each broker's own; the rest is the message as edited here.
  const greeting = (t: { body: string }) => t.body.split('\n')[0];
  const sends = () => {
    const first = greeting(list[0].t);
    return list.map((x) => ({
      brokerageId: x.b.id, contactId: x.p?.id ?? null, to: x.p?.email ?? '',
      subject: x.t.subject,
      body: body.startsWith(first) ? greeting(x.t) + body.slice(first.length) : body,
    }));
  };
  return (
    <Drawer title={`Ask ${list.length} broker${list.length === 1 ? '' : 's'} for a quote`}
      onClose={onClose}>
      <p>To {list.map((x) => x.p?.email
        ? `${x.b?.name} (${x.p.email})` : `${x.b?.name} — no email on file, so only added`).join(', ')}.</p>
      <div className="n-field">
        <label htmlFor="rflow-the-message">The message {list.length > 1 && <span className="n-hint">— each gets it with their own name</span>}</label>
        <textarea id="rflow-the-message" rows={12} value={body} onChange={(e) => setBody(e.target.value)} />
      </div>
      <div className="n-row">
        <Button onClick={() => copy('The message', body)}>Copy the message</Button>
        <Button onClick={() => copy('The subject', list[0]?.t.subject ?? '')}>Copy the subject</Button>
        <Button onClick={() => copy('The addresses', list.map((x) => x.p?.email).filter(Boolean).join(', '))}>Copy the addresses</Button>
      </div>
      <p className="n-hint">{canSend ? 'Sent from the portal, a copy of each lands in the office mailbox. ' : ''}Sending them from your
        own email instead? Copy the text, send it, then record it here so the office can see it was sent.</p>
      <div className="n-row end">
        <Button onClick={onClose}>Cancel</Button>
        <Button disabled={busy} onClick={() => onSend(sends(), true)}>I sent them myself</Button>
        {canSend && <Button variant="primary" disabled={busy} onClick={() => onSend(sends(), false)}>Send</Button>}
      </div>
    </Drawer>
  );
}

/**
 * Everything on a quote to look at, exclusions first, and the review gone through with the broker:
 * the exclusions shown are all of them (or there are none) and the rest is answered (owner, Nov 25 2026).
 */
/** What a correction needs filled in, by the kind of point (lib/renewal-answers writes it to the quote). */
function CorrectionField({ k, value, onChange }: { k: string; value: any; onChange: (v: any) => void }) {
  const id = `fix-${k}`;
  if (k.startsWith('sub:')) return (
    <div className="n-field"><label htmlFor={id}>The sub-limit the broker confirmed</label>
      <input id={id} className="n-input" inputMode="decimal" value={value?.amount ?? ''} placeholder="e.g. 25,000"
        onChange={(e) => onChange({ amount: e.target.value })} /></div>);
  if (k.startsWith('std:')) return (
    <div className="n-field"><label htmlFor={id}>After the broker’s answer, the quote</label>
      <select id={id} className="n-select" value={value?.status ?? ''} onChange={(e) => onChange({ status: e.target.value })}>
        <option value="">Choose…</option><option value="met">Meets it</option><option value="not_met">Does not meet it</option>
      </select></div>);
  if (k === 'ai') return (
    <div className="n-field"><label htmlFor={id}>Nova Realty Management as additional insured</label>
      <select id={id} className="n-select" value={value?.value == null ? '' : value.value ? 'yes' : 'no'}
        onChange={(e) => onChange({ value: e.target.value === '' ? null : e.target.value === 'yes' })}>
        <option value="">Choose…</option><option value="yes">Named</option><option value="no">Not named</option>
      </select></div>);
  if (k === 'cover') return (
    <div className="n-field"><label htmlFor={id}>Its cover against today’s policy</label>
      <select id={id} className="n-select" value={value?.coverage ?? ''} onChange={(e) => onChange({ coverage: e.target.value })}>
        <option value="">Choose…</option><option value="broader">Broader</option><option value="equivalent">The same</option>
        <option value="narrower">Narrower</option>
      </select></div>);
  if (k === 'terms:valid') return (
    <div className="n-field"><label htmlFor={id}>Now good until</label>
      <input id={id} type="date" className="n-input" value={value?.validUntil ?? ''} onChange={(e) => onChange({ validUntil: e.target.value })} /></div>);
  if (k.startsWith('excl:') && k !== 'excl:list') return (
    <div className="n-field"><label htmlFor={id}>The broker says it is</label>
      <select id={id} className="n-select" value={value?.excluded == null ? '' : value.excluded ? 'yes' : 'no'}
        onChange={(e) => onChange({ excluded: e.target.value === '' ? null : e.target.value === 'yes' })}>
        <option value="">Choose…</option><option value="yes">Excluded</option><option value="no">Not excluded</option>
      </select></div>);
  return null;
}

type Draft = { outcome: ReviewOutcome | ''; note: string; value: any };

/**
 * Everything on a quote to look at, exclusions first, each answered with the broker one by one (owner,
 * Dec 2 2026): confirmed fine, corrected (written to the quote), accepted as it is with the reason, or still
 * open. The broker's reply can be pasted for Claude to suggest the answers, which a person then records.
 */
function ReviewDialog({ q, names, points, busy, aiOn, canEdit, asked, onClose, onAsk, onSave, onUndo, onSuggest }: {
  q: any; names: string[]; points: ReviewPoint[]; busy: boolean; aiOn: boolean; canEdit: boolean; asked: any | null;
  onClose: () => void; onAsk: () => void;
  onSave: (answers: AnswerInput[]) => Promise<{ ok: boolean }>;
  onUndo: (key: string) => Promise<{ ok: boolean }>;
  onSuggest: (reply: string, pts: { key: string; text: string }[]) => Promise<any>;
}) {
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [editing, setEditing] = useState<Record<string, boolean>>({});
  const [reply, setReply] = useState('');
  const [reading, setReading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const groups = REVIEW_AREAS.map((area) => ({ area, items: points.filter((p) => p.area === area) })).filter((g) => g.items.length);
  const open = toReview(points);
  // What can be answered: everything that needs someone, and anything already answered.
  const answerable = (p: ReviewPoint) => p.level !== 'info' || !!p.answer || p.key.startsWith('excl:silent:');
  const set = (k: string, d: Partial<Draft>) => setDrafts((x) => ({ ...x, [k]: { outcome: '', note: '', value: null, ...x[k], ...d } }));
  const ready = Object.entries(drafts).filter(([, d]) => d.outcome);

  async function suggest() {
    setReading(true); setErr(null);
    try {
      const r = await onSuggest(reply, points.filter(answerable).filter((p) => askable(p.key)).map((p) => ({ key: p.key, text: p.text })));
      if (!r.ok) { setErr(r.error); return; }
      if (!r.answers.length) { setErr('Claude found no answer to these points in it. Record them by hand.'); return; }
      const next: Record<string, Draft> = { ...drafts };
      for (const a of r.answers) {
        // The broker confirming something we never accept is not an answer that settles it: the office accepts
        // it with a reason, or not. Their words are kept in the note for whoever decides.
        const stop = points.find((p) => p.key === a.key)?.level === 'stop';
        next[a.key] = stop && a.outcome === 'confirmed' ? { outcome: '', note: `Broker: ${a.note ?? ''}`, value: null }
          : { outcome: a.outcome, note: a.note ?? '', value: a.value ?? null };
      }
      setDrafts(next);
      setEditing((x) => ({ ...x, ...Object.fromEntries(r.answers.map((a: any) => [a.key, true])) }));
    } finally { setReading(false); }
  }
  async function save() {
    const r = await onSave(ready.map(([key, d]) => ({ key, text: points.find((p) => p.key === key)?.text ?? key,
      outcome: d.outcome as ReviewOutcome, note: d.note || null, value: d.value, emailId: asked?.id ?? null })));
    if (r.ok) { setDrafts({}); setEditing({}); }
  }

  return (
    <Drawer title={`Review ${quoteTitle(q)}`} wide onClose={onClose}>
      <p>{open.length ? `${plural(open.length, 'point')} to answer with the broker before relying on this quote` : 'Every point is answered'}
        {points.length > open.length ? `; ${plural(points.length - open.length, 'other')} answered or worth knowing` : ''}.
        Exclusions come first: they decide what is not covered.</p>
      {!names.length && !q.exclusions_confirmed_at && (
        <Alert tone="warn" title="No exclusions are stated on this quote.">That rarely means there are none.</Alert>
      )}
      {asked && <p className="n-sub">Asked by email on {day(asked.sent_at ?? asked.created_at)}. Record each answer as it comes back.</p>}

      {canEdit && aiOn && open.length > 0 && (
        <section className="n-stack tight">
          <div className="n-field">
            <label htmlFor="review-reply">Their reply (optional): paste it and Claude suggests the answers for you to check</label>
            <textarea id="review-reply" className="n-textarea" rows={4} value={reply} onChange={(e) => setReply(e.target.value)}
              placeholder="Paste the broker’s email here" />
          </div>
          <div className="n-row"><Button size="sm" disabled={reading || !reply.trim()} onClick={suggest}>
            {reading ? 'Reading…' : 'Suggest the answers'}</Button></div>
          {err && <Alert tone="stop" title={err} />}
        </section>
      )}

      {groups.map((g) => (
        <section key={g.area} className="n-stack tight">
          <h3 className="n-h3">{g.area}</h3>
          <ul className="n-stack">
            {g.items.map((p) => {
              const d = drafts[p.key];
              const showForm = canEdit && answerable(p) && (!p.answer || editing[p.key]);
              return (
                <li key={p.key} className="n-stack tight">
                  <span><Badge tone={p.answer && p.answer.outcome !== 'open' ? 'ok' : p.level === 'stop' ? 'stop' : p.level === 'warn' ? 'warn' : 'neutral'}>
                    {p.answer && p.answer.outcome !== 'open' ? 'Answered' : p.level === 'stop' ? 'Does not meet' : p.level === 'warn' ? 'Check' : 'Note'}</Badge> {p.text}</span>
                  {p.answer && (
                    <span className="n-sub">{OUTCOME_WORDS[p.answer.outcome]}{p.answer.note ? `: ${p.answer.note}` : ''}
                      {p.answer.at ? ` (${day(p.answer.at)})` : ''}{' '}
                      {canEdit && !editing[p.key] && <>
                        <TextButton onClick={() => { setEditing((x) => ({ ...x, [p.key]: true }));
                          set(p.key, { outcome: p.answer!.outcome, note: p.answer!.note ?? '', value: p.answer!.value ?? null }); }}>Change</TextButton>{' '}
                        <TextButton onClick={() => onUndo(p.key)}>Take back</TextButton></>}</span>
                  )}
                  {p.stale && <span className="n-hint">Answered before the quote changed: {OUTCOME_WORDS[p.stale.outcome].toLowerCase()}
                    {p.stale.note ? ` (“${p.stale.note}”)` : ''}. The point now reads differently: answer it again.</span>}
                  {p.answer && p.level === 'stop' && p.answer.outcome !== 'accepted' && p.answer.outcome !== 'open' && (
                    <span className="n-hint">Still rules the quote out: only accepting it, with the reason, does that.</span>)}
                  {p.past && <span className="n-hint">{p.past}</span>}
                  {showForm && (
                    <div className="n-grid c2">
                      <div className="n-field">
                        <label htmlFor={`out-${p.key}`}>The broker’s answer</label>
                        <select id={`out-${p.key}`} className="n-select" value={d?.outcome ?? ''}
                          onChange={(e) => set(p.key, { outcome: e.target.value as any })}>
                          <option value="">Not answered yet</option>
                          {/* A broker confirming something we never accept does not make it fine (owner's reviewers, Dec 2 2026). */}
                          {p.level !== 'stop' && <option value="confirmed">Confirmed fine</option>}
                          <option value="corrected">Corrected by the broker</option>
                          <option value="accepted">Accept as it is</option>
                          <option value="open">Asked, still open</option>
                        </select>
                      </div>
                      <div className="n-field">
                        <label htmlFor={`note-${p.key}`}>{d?.outcome === 'accepted' ? 'Why we accept it (required)' : 'What they said'}</label>
                        <input id={`note-${p.key}`} className="n-input" value={d?.note ?? ''} onChange={(e) => set(p.key, { note: e.target.value })}
                          placeholder={d?.outcome === 'accepted' ? 'e.g. no carrier offers more on this building' : 'e.g. the broker’s email of Dec 2'} />
                      </div>
                      {d?.outcome === 'corrected' && <CorrectionField k={p.key} value={d.value} onChange={(v) => set(p.key, { value: v })} />}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {/* Answers whose point is gone because the broker's correction fixed the quote: still shown, as the record. */}
      {(() => {
        const gone = (q.quote_review_answers ?? []).filter((a: any) => !points.some((p) => p.key === a.point_key));
        return gone.length > 0 && (
          <section className="n-stack tight">
            <h3 className="n-h3">Answered, and the quote corrected</h3>
            <ul className="n-stack tight">
              {gone.map((a: any) => (
                <li key={a.point_key} className="n-small"><Badge tone="ok">Answered</Badge> {a.point_text}
                  <span className="n-sub n-block">{OUTCOME_WORDS[a.outcome as ReviewOutcome]}{a.note ? `: ${a.note}` : ''}
                    {a.answered_at ? ` (${day(a.answered_at)})` : ''}</span></li>
              ))}
            </ul>
          </section>
        );
      })()}
      {canEdit && open.some((p) => p.key === 'excl:list') && (
        <p className="n-hint">If they name more exclusions, tick them on the quote (Details › Edit), then answer “whether these are all”.</p>
      )}
      <div className="n-row end">
        {canEdit && open.length > 0 && <Button onClick={onAsk}>Ask the broker about {open.length === 1 ? 'it' : 'these'}</Button>}
        <Button onClick={onClose}>Close</Button>
        {canEdit && <Button variant="primary" disabled={busy || !ready.length} onClick={save}>
          {ready.length ? `Record ${plural(ready.length, 'answer')}` : 'Record answers'}</Button>}
      </div>
    </Drawer>
  );
}

/**
 * The binder, or the issued policy, checked against the chosen quote: read by Claude and compared
 * item by item, or gone through by hand. Differences are corrected by the broker or accepted with
 * a reason (owner, Nov 25 2026).
 */
function BindCheckDialog({ cycle, chosen, terms, budget, which, newPolicyDocs, onAsk, onClose }: {
  cycle: any; chosen: any; terms: QuotedTerms; budget: any; which: 'binder' | 'policy'; newPolicyDocs: any[];
  onAsk: (items: BindItem[]) => void; onClose: () => void;
}) {
  const { run, busy } = useRun();
  const kept = which === 'policy' ? chosen.policy_check : chosen.bind_check;
  const what = which === 'policy' ? 'issued policy' : 'binder';
  const [items, setItems] = useState<BindItem[] | null>(kept?.items ?? null);
  const [source, setSource] = useState<'claude' | 'manual'>(kept?.source ?? 'claude');
  const [file, setFile] = useState<string | null>(kept?.file_name ?? null);
  const [reading, setReading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState('');
  /* The documents of this kind, newest first: on the quote, and on the new policy (the issued policy is
     usually attached there). A corrected one is simply the newest. */
  const docs: any[] = [
    ...(chosen.quote_documents ?? []).filter((d: any) => d.kind === (which === 'policy' ? 'issued_policy' : 'binder')),
    ...newPolicyDocs.filter((d: any) => d.kind === (which === 'policy' ? 'policy' : 'binder')),
  ].filter((d, i, all) => all.findIndex((x) => x.storage_path === d.storage_path) === i)
    .sort((x, y) => String(y.uploaded_at ?? '').localeCompare(String(x.uploaded_at ?? '')));

  async function read(path: string, name: string) {
    setReading(true); setErr(null);
    try {
      const res = await fetch('/api/quote-read', { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ storage_path: path, file_name: name, cycle_id: cycle.id,
          context: 'This is the binder or the issued policy for a renewal; read what it actually binds.' }) });
      const data = await jsonOf(res);
      if (!res.ok || data.error) throw new Error(data.error ?? 'Could not read it.');
      if (!data.ai) throw new Error(data.aiUnavailable ? `Claude could not read it (${data.aiUnavailable}). Check it by hand.`
        : 'Nothing readable was found in it. Check it by hand.');
      setItems(compareBound(terms, data.ai)); setSource('claude'); setFile(name);
    } catch (e: any) { setErr(e.message); } finally { setReading(false); }
  }
  async function upload(f: File) {
    const path = await storeFile(f, `quotes/${chosen.id}`);
    await recordQuoteDocument(chosen.id, f.name, path, which === 'policy' ? 'issued_policy' : 'binder');
    if (budget?.on) await read(path, f.name); else { setItems(manualItems(terms)); setSource('manual'); setFile(f.name); }
  }
  const problems = items ? bindProblems(items) : [];
  const unset = source === 'manual' && (items ?? []).some((i) => i.status === 'not_shown');
  const save = (accepted: boolean) => run(() => saveBindCheck(chosen.id,
    { source, file_name: file, items: items ?? [], accepted, note }, which)).then((r) => { if (r.ok) onClose(); return r; });

  return (
    <Drawer title={`Check the ${what} against the quote`} wide onClose={onClose}>
      <p>Everything the broker quoted, and confirmed in answer to our questions, should be on the {what}: the price,
        the carrier, the dates, the exclusions, the sub-limits and Nova as additional insured, and nothing below our standards.</p>
      {!items && (
        <div className="n-stack tight">
          {docs.map((d, i) => (
            <div key={d.id} className="n-row between">
              <span>{d.file_name}<span className="n-hint">&nbsp;· {what}{d.uploaded_at ? `, ${day(d.uploaded_at)}` : ''}{i === 0 && docs.length > 1 ? ' (newest)' : ''}</span></span>
              {budget?.on
                ? <Button size="sm" variant="primary" disabled={reading} onClick={() => read(d.storage_path, d.file_name)}>Read it and compare</Button>
                : <Button size="sm" onClick={() => { setItems(manualItems(terms)); setSource('manual'); setFile(d.file_name); }}>Check it by hand</Button>}
            </div>
          ))}
          <label className="n-btn sm">{docs.length ? `Attach a corrected ${what}` : `Attach the ${what}`}
            <input type="file" accept="application/pdf" className="n-sr" disabled={reading}
              onChange={(e) => { const f = e.target.files?.[0]; if (f) upload(f); }} />
          </label>
          <TextButton onClick={() => { setItems(manualItems(terms)); setSource('manual'); }}>Check it by hand instead</TextButton>
          {reading && <p className="n-hint">Claude is reading it… this takes up to a minute.</p>}
          {err && <Alert tone="stop" title={err} />}
        </div>
      )}
      {items && (
        <>
          <DataTable caption={`The ${what} against the quote`} compact defaultSort={null}
            rows={items.map((i, n) => ({ ...i, n }))} rowKey={(r: any) => String(r.n)}
            columns={[
              { key: 'item', label: 'What', noSort: true },
              { key: 'quoted', label: 'Quoted', noSort: true },
              { key: 'bound', label: 'Bound', noSort: true, render: (r: any) => (source === 'manual' ? (
                <input className="n-input sm" aria-label={`What the ${what} shows: ${r.item}`} value={r.bound}
                  onChange={(e) => setItems(items.map((x, k) => (k === r.n ? { ...x, bound: e.target.value } : x)))} />
              ) : r.bound) },
              { key: 'status', label: 'Result', noSort: true, render: (r: any) => (source === 'manual' ? (
                <select className="n-select sm" aria-label={`Result: ${r.item}`} value={r.status}
                  onChange={(e) => setItems(items.map((x, k) => (k === r.n ? { ...x, status: e.target.value as any } : x)))}>
                  <option value="not_shown">Not checked</option>
                  <option value="same">As quoted</option>
                  <option value="differs">Different</option>
                  <option value="missing">Missing</option>
                </select>
              ) : <Badge tone={r.status === 'same' ? 'ok' : r.status === 'not_shown' ? 'neutral' : 'stop'}>
                {r.status === 'same' ? 'As quoted' : r.status === 'not_shown' ? 'Not shown' : r.status === 'missing' ? 'Missing' : 'Different'}</Badge>) },
            ]} />
          {source === 'claude' && which === 'binder' && <p className="n-hint">“Not shown” is not a difference — binders are short. Those
            items are checked again on the issued policy when it arrives.</p>}
          {problems.length > 0 ? (
            <>
              <Alert tone="stop" title={`${plural(problems.length, 'thing')} not as quoted.`}>Ask the broker to correct it, or
                accept it with the reason.</Alert>
              <div className="n-field"><label htmlFor="bind-why">Why it is acceptable <span className="n-hint">— only to accept it</span></label>
                <input id="bind-why" value={note} onChange={(e) => setNote(e.target.value)}
                  placeholder="e.g. carrier’s filed rate; broker confirmed by email Dec 2" /></div>
              <div className="n-row end">
                <Button onClick={() => { setItems(null); setErr(null); }}>Start again</Button>
                <Button disabled={busy || !note.trim()} onClick={() => save(true)}>Accept with this reason</Button>
                <Button variant="primary" disabled={busy} onClick={async () => { const r = await save(false); if (r.ok) onAsk(problems); }}>
                  Ask the broker to correct it</Button>
              </div>
            </>
          ) : (
            <div className="n-row end">
              <Button onClick={() => { setItems(null); setErr(null); }}>Start again</Button>
              <Button variant="primary" disabled={busy || unset} onClick={() => save(true)}>
                {unset ? 'Mark every item first' : 'It matches the quote'}</Button>
            </div>
          )}
        </>
      )}
    </Drawer>
  );
}

function ChooseDialog({ q, note, warn, fails, busy, onClose, onChoose }: {
  q: any; note: string; warn: string | null; fails: string[]; busy: boolean; onClose: () => void;
  onChoose: (why: string) => void;
}) {
  const override = fails.length > 0;
  const [why, setWhy] = useState(override ? '' : note);
  return (
    <Drawer title={`Go with ${quoteTitle(q)}?`} onClose={onClose}>
      {override && (
        <div className="n-alert stop" role="alert">
          <strong>This quote does not meet our standards:</strong>
          <ul>{fails.map((f, i) => <li key={i}>{f}</li>)}</ul>
          <div>You can still choose it. The reason you give is kept with the decision.</div>
        </div>
      )}
      {warn && <div className="n-alert warn">{warn} You can still go ahead.</div>}
      <p>{fmtMoney(q.premium)}{quoteCarrierLabel(q) ? ` with ${quoteCarrierLabel(q)}` : ''}.
        The other quotes stay on file.</p>
      <div className="n-field">
        <label htmlFor="rflow-why-in-a-line">Why, in a line {override
          ? <span className="n-hint">— required when going against our standards</span>
          : <span className="n-hint">— optional</span>}</label>
        <input id="rflow-why-in-a-line" value={why} onChange={(e) => setWhy(e.target.value)} autoFocus={override}
          placeholder={override ? 'e.g. only market willing to write it; A&B buy-back to follow'
            : 'e.g. matched the price, same forms'} />
      </div>
      <div className="n-row end">
        <Button onClick={onClose}>Cancel</Button>
        <Button variant={override ? 'danger' : 'primary'} disabled={busy || (override && !why.trim())}
          onClick={() => onChoose(why.trim())}>{override ? 'Choose it anyway' : 'Choose it'}</Button>
      </div>
    </Drawer>
  );
}

/** Everything recorded about one quote, and everything that can be done with it. */
function QuoteDetails({ q, a, exclusionById, sublimits, standards, editable, busy, onClose, onEdit,
  onEmail, onCompare, onStatus, onExclusions }: {
  q: any; a: any; exclusionById: Record<string, any>; sublimits: any[]; standards: any[];
  editable: boolean; busy: boolean; onClose: () => void; onEdit: () => void; onEmail: () => void;
  onCompare: (() => void) | null; onStatus: (s: string) => void; onExclusions: () => void;
}) {
  const docs: any[] = q.quote_documents ?? [];
  const revisions: any[] = [...(q.quote_revisions ?? [])]
    .sort((x, y) => String(x.noted_at).localeCompare(String(y.noted_at)));
  const exs = (q.quote_exclusions ?? []).map((x: any) => exclusionById[x.exclusion_id]).filter(Boolean);
  const subs = (q.quote_sublimits ?? []).map((x: any) => ({
    ...x, sl: sublimits.find((s: any) => s.id === x.sublimit_id) })).filter((x: any) => x.sl);
  const STATUS: Record<string, string> = { requested: 'Waiting for the quote', received: 'Quote received',
    revised: 'Revised quote received', declined: 'Declined to quote', no_market: 'No market found',
    withdrawn: 'Withdrawn' };
  const open = async (path: string) => {
    const url = await signedDocumentUrl(path);
    if (url) window.open(url, '_blank', 'noopener');
  };
  return (
    <Drawer title={`${quoteTitle(q)}${q.is_incumbent ? ' (current broker)' : ''}`} wide
      onClose={onClose}>
      <div className="n-row between">
        <div><div className="n-tile-figure">{q.premium != null ? <Money value={q.premium} /> : <span className="n-muted">No premium given</span>}</div>
          <div className="n-hint">{quoteCarrierLabel(q) ?? 'carrier not named'}&nbsp;· {STATUS[q.status] ?? q.status}
            {q.broker_contacts?.name ? `\u00a0· ${q.broker_contacts.name}` : ''}</div></div>
        {a && a.savingAmount != null && !q.is_incumbent && (
          <div className="n-strong">
            {fmtMoney(Math.abs(a.savingAmount))} {a.savingAmount > 0 ? 'cheaper' : 'more'}
            <span className="n-sub">&nbsp;· {Math.abs(a.savingPct).toFixed(1)}%</span></div>
        )}
      </div>
      {a && [...a.blockers, ...a.warnings].length > 0 && (
        <ul className="n-stack tight">
          {a.blockers.map((x: string, i: number) => <li key={`b${i}`}><Badge tone="stop">does not meet</Badge> {x}</li>)}
          {a.warnings.map((x: string, i: number) => <li key={`w${i}`}>{x}</li>)}
        </ul>
      )}

      <div className="n-grid c2">
        <section>
          <h4>Documents</h4>
          {docs.length === 0 ? <p className="n-hint">None attached.</p> : docs.map((d: any) => (
            <div key={d.id} className="n-row between n-small"><span>{d.file_name}<span className="n-hint">&nbsp;· {d.kind}</span></span>
              <TextButton onClick={() => open(d.storage_path)}>Open</TextButton></div>
          ))}
          <h4>Price history</h4>
          {revisions.length === 0 ? <p className="n-hint">No price recorded yet.</p> : revisions.map((r: any, i: number) => (
            <div key={i} className="n-row between n-small"><span>{day(r.noted_at)}{r.note ? <span className="n-hint">&nbsp;· {r.note}</span> : null}</span>
              <span className="n-tabular">{fmtMoney(r.premium)}</span></div>
          ))}
          {q.notes && (<><h4>Notes</h4><p className="n-small n-prewrap">{q.notes}</p></>)}
        </section>
        <section>
          <h4>Exclusions</h4>
          {exs.length === 0 ? <p className="n-hint">None stated on the quote.</p> : (
            <div className="n-row">
              {exs.map((e: any) => <span key={e.id} className={`n-badge ${e.stance === 'never' ? 'stop'
                : e.stance === 'prefer_not' ? 'warn' : ''}`}>{e.name}</span>)}
            </div>
          )}
          <p className="n-small">{q.exclusions_confirmed_at
            ? <>Confirmed with the broker {fmtDate(String(q.exclusions_confirmed_at).slice(0, 10))}: {q.exclusions_note}</>
            : <Badge tone="warn">Not confirmed with the broker</Badge>}{' '}
            {editable && <TextButton onClick={onExclusions}>{q.exclusions_confirmed_at ? 'See the review' : 'Review it'}</TextButton>}</p>
          <h4>Sub-limits</h4>
          {subs.length === 0 ? <p className="n-hint">None recorded.</p> : subs.map((x: any) => {
            const short = x.amount != null && x.sl.minimum_amount != null && Number(x.amount) < Number(x.sl.minimum_amount);
            return (
              <div key={x.sublimit_id} className="n-row between n-small"><span>{x.sl.name}</span>
                <span className={short ? 'n-tabular n-strong' : 'n-tabular'}>
                  {x.amount == null ? 'not stated' : fmtMoney(x.amount)}
                  {x.sl.minimum_amount != null && <span className="n-hint"> / {fmtMoney(x.sl.minimum_amount)}</span>}</span></div>
            );
          })}
          {standards.length > 0 && (<>
            <h4>Our standards</h4>
            {standards.map((st: any) => {
              const got = (q.quote_standards ?? []).find((x: any) => x.standard_id === st.id)?.status;
              return (
                <div key={st.id} className="n-row between n-small"><span>{st.name}</span>
                  <span className={`n-badge ${got === 'met' ? 'ok' : got === 'not_met' ? 'stop' : ''}`}>
                    {got === 'met' ? 'meets it' : got === 'not_met' ? 'does not' : 'not stated'}</span></div>
              );
            })}
          </>)}
        </section>
      </div>

      <div className="n-row end">
        {editable && (
          <Menu items={[
            ['Back to waiting', () => onStatus('requested')],
            ['They declined', () => onStatus('declined')],
            ['No market found', () => onStatus('no_market')],
            ['Withdrawn', () => onStatus('withdrawn')],
          ]} label="Status" />
        )}
        {onCompare && <TextButton onClick={onCompare}>Claude’s comparison</TextButton>}
                {editable && <Button onClick={onEmail}>Email them</Button>}
        {editable && <Button variant="primary" disabled={busy} onClick={onEdit}>Edit or upload</Button>}
      </div>
    </Drawer>
  );
}

/** The checklist under the six steps, by its numbers (scripts/sql/2026-12-08-insurance-renewal-checklist.sql). */
const CHECK_GROUPS = [
  { title: '1. Ask the current broker', after: -Infinity, upTo: 40 },
  { title: '2. The current broker’s quotes', after: 40, upTo: 70 },
  { title: '3. Other brokers’ quotes', after: 70, upTo: 95 },
  { title: '4. Chance to beat', after: 95, upTo: 100 },
  { title: '5. Choose', after: 100, upTo: 110 },
  { title: '6. Bind and finish', after: 110, upTo: 140 },
  { title: 'Your own steps', after: 140, upTo: Infinity },
];

/** Every tick behind the steps, for whoever wants them — and any step of their own. */
function Checklist({ tasks, editable, cycleId, auto }: {
  tasks: any[]; editable: boolean; cycleId: string; auto: Record<string, boolean>;
}) {
  const { run, busy } = useRun();
  const [label, setLabel] = useState('');
  const sorted = [...tasks].sort((a, b) => a.sort - b.sort);
  const doneN = sorted.filter((t) => t.done_at || auto[t.auto_key]).length;
  const [open, setOpen] = useState(true);
  return (
    <div className="n-stack">
      <div className="n-row between">
        <span className="n-sub">{doneN} of {sorted.length} done. A tick the portal can see for itself is set by itself.</span>
        <TextButton onClick={() => setOpen(!open)}>{open ? 'Hide' : 'Show'}</TextButton>
      </div>
      {open && <>
      {CHECK_GROUPS.map((g) => {
        const items = sorted.filter((t) => t.sort > g.after && t.sort <= g.upTo);
        if (!items.length) return null;
        return (
          <div key={g.title} className="n-stack tight">
            <div className="n-label">{g.title}</div>
            <ul className="n-checklist">
              {items.map((t) => (
                <li key={t.id}>
                  <label className="n-check n-grow" title={auto[t.auto_key] ? 'Ticked by itself — the portal can see this is done' : undefined}>
                    <input type="checkbox" checked={!!t.done_at || !!auto[t.auto_key]}
                      disabled={!editable || busy || !!auto[t.auto_key]}
                      onChange={(e) => run(() => toggleRenewalTask(t.id, e.target.checked))} />
                    <span>{t.label}{t.note && <span className="n-hint"> — {t.note}</span>}</span>
                  </label>
                  {editable && !t.auto_key && t.sort > 140 && (
                    <TextButton onClick={() => run(() => deleteRenewalTask(t.id))}>Remove</TextButton>
                  )}
                </li>
              ))}
            </ul>
          </div>
        );
      })}
      {editable && (
        <form className="n-row" onSubmit={async (e) => {
          e.preventDefault();
          const r = await run(() => addRenewalTask(cycleId, label));
          if (r.ok) setLabel('');
        }}>
          <input className="n-input sm n-grow" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Add a step of your own" aria-label="A step of your own" />
          <Button size="sm" type="submit" disabled={busy || !label.trim()}>Add</Button>
        </form>
      )}
      </>}
    </div>
  );
}

/**
 * Not renewed, because a policy already in force carries this cover now (owner, Nov 26 2026: Willard's
 * umbrella, whose cover went onto the excess policy). Links the two and closes the renewal saying why.
 */
function CoveredByDialog({ cycle, policy, partners, onClose }: {
  cycle: any; policy: any; partners: any[]; onClose: () => void;
}) {
  const { run, busy } = useRun();
  const [other, setOther] = useState<string>(partners[0]?.id ?? '');
  if (!partners.length) return (
    <Drawer title="Not renewing: another policy carries this cover" context={policy.policy_number} onClose={onClose}>
      <p className="n-sub">No policy on this property runs past {fmtDate(cycle.expiration_date)}, so none can carry this cover on.
        If this policy and another are being replaced by one new policy, use “Renew together with another policy, as one”.</p>
      {/* The policy that took the property on only shows here once the property is on it (2-8 Baldwin onto
          Lexington 019000417-01, owner Dec 2 2026), so say how to get it there. */}
      <p className="n-sub">If the carrier added this property to a policy you already have, use Actions › Added to a
        policy already in force: it puts the property on that policy and closes this renewal in one step.</p>
    </Drawer>
  );
  return (
    <Drawer title="Not renewing: another policy carries this cover" context={policy.policy_number} onClose={onClose}
      footer={<>
        <Button onClick={onClose}>Keep the renewal open</Button>
        <Button variant="primary" disabled={busy || !other}
          onClick={async () => { const r = await run(() => renewalCoveredBy(cycle.id, other)); if (r.ok) onClose(); }}>
          Close the renewal and link them</Button>
      </>}>
      <p className="n-sub">Use this when {policy.policy_number} is not renewed because a policy you already have now carries its
        cover: the carrier added it to that policy. The renewal closes as not renewed, the two policies are linked so
        each history leads to the other, and {policy.policy_number} ends at its expiry on {fmtDate(cycle.expiration_date)} as
        any policy does. The other policy offered here must already carry this property: if the carrier charged for
        adding it, that premium was entered with Add a property mid-term on that policy, which spreads it over the
        months left on that policy.</p>
      <p className="n-sub">If instead the carrier is writing both as one new policy from now on, use “Renew together with
        another policy, as one”.</p>
      <div className="n-field"><label htmlFor="covered-by">The policy that carries it now</label>
        <select id="covered-by" className="n-select" value={other} onChange={(e) => setOther(e.target.value)}>
          {partners.map((p: any) => <option key={p.id} value={p.id}>{p.policy_number}&nbsp;· {p.type ?? p.code}
            {p.carrier ? `\u00a0· ${p.carrier}` : ''}{p.is_draft ? '\u00a0· draft' : p.expiration_date ? `\u00a0· to ${fmtDate(p.expiration_date)}` : ''}</option>)}
        </select>
        <div className="n-hint">Policies on the same property that run past {fmtDate(cycle.expiration_date)}, or drafts.</div></div>
    </Drawer>
  );
}

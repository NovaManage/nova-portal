import { notFound } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { DEFAULTS, appliesTo, type Settings } from '@/lib/renewal';
import { spentThisMonth, aiSettings } from '@/lib/ai';
import { ontoTargets } from '@/lib/renewal-onto';
import RenewalFlow from './RenewalFlow';
import { isLimited } from '@/lib/permissions/server';
import { WholeOnly } from '../../policies/PolicyParts';
import { pastAnswers } from '@/lib/renewal-learning';

export const dynamic = 'force-dynamic';

/** One renewal, as a guided sequence of steps. */
export default async function RenewalPage(
  { params, searchParams }: {
    params: Promise<{ id: string }>; searchParams: Promise<{ step?: string }>;
  },
) {
  const { id } = await params;
  const { step } = await searchParams;
  const sb = await supabaseServer();
  // A renewal is its quotes, for every property on the policy: not shown to a limited person.
  if (await isLimited()) return <WholeOnly title="Renewal" what="A renewal’s quotes and comparison" back={{ href: '/renewals', label: 'Renewals' }} />;

  const { data: cycle } = await sb.from('renewal_cycles_seen')
    .select(`*,
             policies:policies_seen!renewal_cycles_policy_id_fkey(id, policy_number, effective_date,
               expiration_date, total_premium, status, pay_type, policy_type_id,
               policy_types(code, name), carriers(name), brokerages(name),
               broker_contacts(name, email),
               policy_allocations:policy_allocations_seen(id, property_id, ended_date, premium, properties(name), entities(name))),
             renewal_quotes(*, brokerages(name), broker_contacts(name, email), carriers(name),
               quote_exclusions(exclusion_id), quote_sublimits(sublimit_id, amount),
               quote_standards(standard_id, status, note),
               quote_documents(id, file_name, kind, storage_path, uploaded_at),
               quote_review_answers(point_key, point_text, outcome, note, value, answered_at, email_id),
               quote_revisions(premium, noted_at, note),
               renewal_comparisons(findings, written_at, input_hash, cost_usd)),
             renewal_events(*, profiles(full_name)),
             renewal_tasks(*),
             renewal_briefs(findings, written_at),
             renewal_side_by_side(findings, written_at, input_hash)`)
    .eq('id', id).maybeSingle();
  if (!cycle) notFound();
  const pol: any = (cycle as any).policies;

  const [{ data: cfg }, { data: excl }, { data: subs }, { data: stds },
         { data: docs }, { data: links }, refs, { data: blocks }] = await Promise.all([
    sb.from('renewal_settings').select('*').single(),
    sb.from('exclusions').select('*').eq('active', true).order('stance').order('name'),
    sb.from('sublimits').select('*').eq('active', true).order('name'),
    sb.from('coverage_standards').select('*').eq('active', true).order('sort').order('name'),
    sb.from('policy_documents').select('id, kind, file_name, storage_path, uploaded_at').eq('policy_id', pol.id).eq('active', true),
    sb.from('policy_links')
      .select('successor_id, policies:policies_seen!policy_links_successor_id_fkey(id, policy_number, is_draft, total_premium, carriers(name))')
      .eq('predecessor_id', pol.id).neq('kind', 'property_move'),
    Promise.all([
      sb.from('brokerages').select('id, name').eq('active', true).order('name'),
      sb.from('broker_contacts').select('id, name, email, brokerage_id').eq('active', true).order('name'),
      sb.from('carriers').select('id, name').eq('active', true).order('name'),
    ]),
    sb.from('v_renewal_blocks').select('*').eq('policy_id', pol.id),
  ]);

  /* The new policy (or policies, when a package was split), each with its issued policy if filed: the
     issued policy, not a binder (owner, Nov 26 2026), is what the renewal is checked and closed on. */
  const succs: any[] = (links ?? []).map((l: any) => l.policies).filter(Boolean);
  const { data: succDocs } = succs.length
    ? await sb.from('policy_documents').select('id, policy_id, kind, file_name, storage_path, uploaded_at')
        .in('policy_id', succs.map((s) => s.id)).eq('active', true).in('kind', ['policy', 'binder'])
        .order('uploaded_at', { ascending: false })
    : { data: [] as any[] };
  const successors = succs.map((s) => {
    const mine = (succDocs ?? []).filter((d: any) => d.policy_id === s.id);
    return { id: s.id, policy_number: s.policy_number, is_draft: s.is_draft,
      hasDoc: mine.some((d: any) => d.kind === 'policy'), docs: mine,
      total_premium: s.total_premium == null ? null : Number(s.total_premium), carrier: s.carriers?.name ?? null };
  });
  const successor = successors[0] ?? null;

  /* What was agreed for this policy at its own renewal, so a quote that takes something away says so, and
     how each point was answered on every other quote before, so the office sees its own past decisions. */
  const myQuotes = new Set(((cycle as any).renewal_quotes ?? []).map((q: any) => q.id));
  const [{ data: agreed }, { data: earlierAnswers }] = await Promise.all([
    sb.from('policy_coverage_terms').select('*').eq('policy_id', pol.id).maybeSingle(),
    sb.from('quote_review_answers').select('quote_id, point_key, outcome, note, answered_at')
      .order('answered_at', { ascending: false }).limit(1000),
  ]);
  const past = pastAnswers((earlierAnswers ?? []) as any[], myQuotes as Set<string>);

  /* Loss runs on this policy and on every earlier term, newest first, so last year's are a click
     away when this year's arrive (owner, Nov 25 2026). The chain leaves property moves out. */
  const { data: roots } = await sb.from('v_policy_chain').select('root_id').eq('policy_id', pol.id);
  const rootIds = [...new Set((roots ?? []).map((r: any) => r.root_id))];
  const { data: terms } = rootIds.length
    ? await sb.from('v_policy_chain').select('policy_id, policy_number, effective_date, expiration_date').in('root_id', rootIds)
    : { data: [] as any[] };
  const earlier = [...new Map((terms ?? []).filter((t: any) => t.effective_date <= pol.effective_date)
    .map((t: any) => [t.policy_id, t])).values()];
  const { data: lossDocs } = earlier.length
    ? await sb.from('policy_documents').select('id, policy_id, file_name, storage_path, uploaded_at')
        .eq('kind', 'loss_runs').eq('active', true).in('policy_id', earlier.map((t: any) => t.policy_id))
        .order('uploaded_at', { ascending: false })
    : { data: [] as any[] };
  const lossRuns = (lossDocs ?? []).map((d: any) => ({ ...d,
    term: earlier.find((t: any) => t.policy_id === d.policy_id) ?? null, thisTerm: d.policy_id === pol.id }));

  /* Every email to a broker on this renewal, and who sent each (Renewal work owns the table). */
  const { data: emails } = await sb.from('broker_emails').select('*').eq('cycle_id', id);
  const senders = [...new Set((emails ?? []).map((e: any) => e.sent_by).filter(Boolean))];
  const { data: names } = senders.length
    ? await sb.from('profiles').select('id, full_name').in('id', senders) : { data: [] as any[] };

  /* Policies a quote can combine with this one: any policy in force during this term, not only one sharing a
     property (owner, Dec 14 2026: Berkley's two GL policies had nothing in common), each with its properties and
     their shares, so a quote taking in some of them is compared fairly; and the kinds of policy. */
  const propIds = (pol.policy_allocations ?? []).filter((a: any) => !a.ended_date).map((a: any) => a.property_id).filter(Boolean);
  const [{ data: neighbours }, { data: types }] = await Promise.all([
    sb.from('policies_seen').select(`id, policy_number, expiration_date, is_draft, status, total_premium, policy_types(code, name),
        carriers(name), policy_allocations:policy_allocations_seen(property_id, ended_date, premium, properties(name))`)
      .neq('id', pol.id).gte('expiration_date', pol.effective_date).not('status', 'in', '(cancelled,rewritten)')
      // A past policy, for the record, is never a partner to renew with (lib/past-policy).
      .eq('record_only', false).order('policy_number'),
    sb.from('policy_types').select('id, code, name').eq('active', true).order('sort_order').order('code'),
  ]);

  /* Quotes on other renewals that take this policy in, whole or some of its properties (owner, Dec 14 2026):
     shown here, so this renewal is not worked on its own while one of them is being decided. */
  const [{ data: inByList }, { data: inByOld }] = await Promise.all([
    sb.from('renewal_quotes').select('id, cycle_id, status, premium, structure, combine_with, carriers(name), brokerages(name)')
      .eq('structure', 'package').contains('combine_with', JSON.stringify([{ policy_id: pol.id }])),
    sb.from('renewal_quotes').select('id, cycle_id, status, premium, structure, combine_with, carriers(name), brokerages(name)')
      .eq('structure', 'package').eq('package_with_policy_id', pol.id).is('combine_with', null),
  ]);
  const incoming = [...(inByList ?? []), ...(inByOld ?? [])].filter((q: any) => q.cycle_id !== id);
  const { data: inCycles } = incoming.length
    ? await sb.from('renewal_cycles_seen').select('id, chosen_quote_id, closed_at, stage, policies:policies_seen(id, policy_number)')
        .in('id', [...new Set(incoming.map((q: any) => q.cycle_id))])
    : { data: [] as any[] };
  const offersIn = incoming.map((q: any) => {
    const c = (inCycles ?? []).find((x: any) => x.id === q.cycle_id);
    const e = (q.combine_with ?? []).find((x: any) => x.policy_id === pol.id) ?? { policy_id: pol.id, property_ids: null };
    return c && c.stage !== 'abandoned' ? { quoteId: q.id, cycleId: c.id, policyNumber: c.policies?.policy_number ?? 'another policy',
      chosen: c.chosen_quote_id === q.id, closed: !!c.closed_at, status: q.status,
      premium: q.premium == null ? null : Number(q.premium), carrier: q.carriers?.name ?? null, broker: q.brokerages?.name ?? null,
      properties: e.property_ids == null ? null : e.property_ids.map((pid: string) =>
        (pol.policy_allocations ?? []).find((a: any) => a.property_id === pid)?.properties?.name ?? 'a property') } : null;
  }).filter(Boolean);

  /* Properties already renewed on another policy, combined there (a property move at this renewal): the new
     policy here is entered without them. */
  const { data: moves } = await sb.from('policy_links').select('successor_id, effective_date')
    .eq('predecessor_id', pol.id).eq('kind', 'property_move').gte('effective_date', pol.effective_date);
  const { data: movedLines } = (moves ?? []).length
    ? await sb.from('policy_allocations_seen').select('property_id').in('policy_id', (moves ?? []).map((m: any) => m.successor_id))
    : { data: [] as any[] };
  const movedOut = [...new Set((movedLines ?? []).map((l: any) => l.property_id).filter((x: any) => propIds.includes(x)))];

  /* Policies in force on the day this one ends, any property: the carrier may add this policy's
     properties to one of them instead of renewing it (owner, Dec 2 2026; lib/renewal-onto). */
  const [{ data: inForce }, { data: finCos }] = await Promise.all([
    sb.from('policies_seen').select('id, policy_number, effective_date, expiration_date, is_draft, status, pay_type, policy_types(code, name), carriers(name)')
      .eq('is_draft', false).not('status', 'in', '(cancelled,rewritten)')
      .lte('effective_date', pol.expiration_date).gt('expiration_date', pol.expiration_date).neq('id', pol.id)
      .order('policy_number'),
    sb.from('finance_companies').select('id, name').eq('active', true).order('name'),
  ]);

  const [ai, spent] = await Promise.all([aiSettings(sb), spentThisMonth(sb)]);
  const typeId = pol.policy_type_id;
  const settings: Settings = { ...DEFAULTS, ...(cfg ?? {}) };
  const [brokerages, contacts, carriers] = refs as any[];

  return (
    <RenewalFlow
      cycle={cycle}
      policy={{
        ...pol,
        properties: [...new Set((pol.policy_allocations ?? [])
          .filter((a: any) => !a.ended_date)
          .map((a: any) => a.properties?.name ?? a.entities?.name).filter(Boolean))],
      }}
      settings={settings}
      rawSettings={cfg}
      policyHasDoc={(docs ?? []).some((d: any) => d.kind === 'policy')}
      lossRuns={lossRuns}
      emails={emails ?? []}
      people={Object.fromEntries((names ?? []).map((n: any) => [n.id, n.full_name]))}
      // Only policies in force during this term: an older term of a neighbour is not a partner.
      neighbours={(neighbours ?? []).map((n: any) => {
        const live = (n.policy_allocations ?? []).filter((a: any) => !a.ended_date);
        return { id: n.id, policy_number: n.policy_number, status: n.status,
          is_draft: n.is_draft, code: n.policy_types?.code ?? null, type: n.policy_types?.name ?? null,
          // Read through the twin view: null without Money and accruals, and a combined offer is then not compared.
          premium: n.total_premium == null ? null : Number(n.total_premium),
          carrier: n.carriers?.name ?? null, expiration_date: n.expiration_date,
          propertyIds: [...new Set(live.map((a: any) => a.property_id).filter(Boolean))],
          lines: live.map((a: any) => ({ property_id: a.property_id, premium: a.premium == null ? null : Number(a.premium),
            name: a.properties?.name ?? null })) };
      })}
      offersIn={offersIn as any[]}
      movedOut={movedOut as string[]}
      policyTypes={types ?? []}
      ontoTargets={ontoTargets({ id: pol.id, code: pol.policy_types?.code ?? null, effective_date: pol.effective_date,
        expiration_date: pol.expiration_date }, (inForce ?? []).map((n: any) => ({ ...n, code: n.policy_types?.code ?? null })))
        // The same kind first (a GL onto a GL), then packages.
        .sort((a: any, b: any) => Number(b.code === pol.policy_types?.code) - Number(a.code === pol.policy_types?.code))
        .map((n: any) => ({ id: n.id, policy_number: n.policy_number, effective_date: n.effective_date,
        expiration_date: n.expiration_date, pay_type: n.pay_type, type: n.policy_types?.name ?? null, carrier: n.carriers?.name ?? null }))}
      finCos={finCos ?? []}
      successor={successor}
      successors={successors}
      agreed={agreed ?? null}
      past={past}
      exclusions={(excl ?? []).filter((e: any) => appliesTo(e, typeId))}
      allExclusions={excl ?? []}
      sublimits={(subs ?? []).filter((s: any) => appliesTo(s, typeId))}
      standards={(stds ?? []).filter((s: any) => appliesTo(s, typeId))}
      brokerages={brokerages.data ?? []}
      contacts={contacts.data ?? []}
      carriers={carriers.data ?? []}
      block={(blocks ?? [])[0] ?? null}
      budget={{ spent: Number(spent.toFixed(2)), cap: ai.monthly_cap_usd, on: ai.reading_active }}
      startStep={step ?? null}
    />
  );
}
